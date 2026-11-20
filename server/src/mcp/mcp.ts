// MCP endpoint (Streamable HTTP, stateless): tools for an AI assistant to look
// things up in the stock and to turn a PCB BOM into a stock event. It acts as
// the authenticated user; tools that change data need a token that may write.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Actor, BomCandidate, ItemWithLocation } from '@stash/shared/model';
import type { Services } from '../services.ts';
import { AppError } from '../errors.ts';
import { message } from '../messages.ts';
import { oneLine } from '../domain/locations.ts';

const INSTRUCTIONS = `stash is a home inventory of electronic parts, screws and household supplies.
Items have a type (catalog), typed fields (value, package, mpn…), a location and a whole-number quantity.
Every stock change is logged; changes can be grouped into a named event (e.g. building a board).

BOM workflow (building PCBs):
1. bom_analyze with the BOM file's text. Each line comes with a suggested decision:
   - action "item" (source remembered or auto): a confident match;
   - action "manual": a connector made from stock pieces (pin header strip, stackable terminal block) – not booked, only listed as a reminder;
   - action "skip": not placed (DNP) or decided earlier as not stocked;
   - action null: undecided – pick from the candidates, search_items, or decide skip/manual.
2. The comment (Altium Comment / KiCad Value) is the exact part and is trusted. LibRef is only a hint and may name a near-equivalent part.
   Substitutes (e.g. MOC3041 for MOC3041M, a 50 V capacitor for 35 V) are acceptable only when the user agrees.
3. Show the user every undecided line and every substitute, get their decisions, then bom_plan for the number of boards.
4. Show the plan (takes, shortages, manual reminders) and only after the user explicitly approves, bom_commit.
   Decisions are remembered for the next BOM; send remember: false for lines skipped only because the part is still to be bought.
   Manual connectors can be booked afterwards with stock_change into the same event.
5. A booked event can be undone with revert_event (after the user asks): a new event gives every stock change back.`;

const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 1) }] });

/** Compact item for tool results. */
const item = (it: ItemWithLocation) => ({
  id: it.id,
  title: it.title,
  type: it.type,
  quantity: it.quantity,
  low: it.low,
  location: { id: it.location.id, name: oneLine(it.location.shortName || it.location.name) },
  data: it.data,
});
const candidate = (c: BomCandidate) => ({ ...item(c.item), score: c.score, reasons: c.reasons });

export function createMcpServer(s: Services, user: Actor, canWrite: boolean): McpServer {
  const server = new McpServer({ name: 'stash', version: '1.0.0' }, { instructions: INSTRUCTIONS });

  /** Runs a tool; app errors come back as tool errors in the user's language. */
  const run = (write: boolean, fn: () => unknown) => {
    try {
      if (write && !canWrite) throw new AppError(403, 'auth.readOnlyToken');
      return text(fn());
    } catch (e) {
      const msg = e instanceof AppError ? message(e.code, e.params, user.lang) : (e as Error).message;
      const details =
        e instanceof AppError && e.fieldErrors.length ? e.fieldErrors.map((f) => message(f.code, f.params, user.lang)) : [];
      return { isError: true, content: [{ type: 'text' as const, text: [msg, ...details].join('\n') }] };
    }
  };
  const readOnly = { readOnlyHint: true, openWorldHint: false };

  server.registerTool(
    'search_items',
    {
      title: 'Search the stock',
      description:
        'Full-text search over item titles and fields. Values match in any notation (4k7, 4.7k, 4700; 100n, 100nF). ' +
        'Without a query: filter by type or low stock. Returns id, title, type, quantity, location and fields.',
      inputSchema: {
        query: z.string().optional().describe('e.g. "10k 0805", "BC817", "MOC3041"'),
        type: z.string().optional().describe('catalog type name incl. descendants, e.g. "Capacitor", "SMD Resistor"'),
        low: z.boolean().optional().describe('only items below their minimum stock'),
        limit: z.number().int().min(1).max(200).optional(),
      },
      annotations: readOnly,
    },
    async ({ query, type, low, limit }) =>
      run(false, () => s.items.search(user, { q: query, type, low, limit: limit ?? 30 }).map(item)),
  );

  server.registerTool(
    'get_item',
    {
      title: 'Item details',
      description: 'One item with all fields, its location path and its recent stock movements.',
      inputSchema: { id: z.number().int() },
      annotations: readOnly,
    },
    async ({ id }) =>
      run(false, () => {
        const it = s.items.get(user, id);
        return {
          ...item(it),
          path: it.path.map((p) => oneLine(p.name)).join(' / '),
          minStock: it.minStock,
          movements: s.stock.movements(user, { itemId: id, limit: 15 }),
        };
      }),
  );

  server.registerTool(
    'list_locations',
    {
      title: 'Locations',
      description: 'All locations the user can see: id, path, short name, allowed types, item count.',
      inputSchema: {},
      annotations: readOnly,
    },
    async () =>
      run(false, () =>
        s.locations
          .tree(user)
          .filter((l) => !('stub' in l && l.stub))
          .map((l) => ({
            id: l.id,
            path: s.locations.path(l.id),
            shortName: 'shortName' in l && l.shortName ? oneLine(l.shortName) : null,
            itemCount: 'itemCount' in l ? l.itemCount : 0,
          })),
      ),
  );

  server.registerTool(
    'list_events',
    {
      title: 'Events',
      description: 'Stock events (e.g. board builds), most recently used first.',
      inputSchema: { query: z.string().optional(), limit: z.number().int().min(1).max(200).optional() },
      annotations: readOnly,
    },
    async ({ query, limit }) => run(false, () => s.stock.events(user, { q: query, limit: limit ?? 20 })),
  );

  server.registerTool(
    'get_event',
    {
      title: 'Event details',
      description: 'One event with its note (e.g. connectors to book by hand) and all its stock movements.',
      inputSchema: { id: z.number().int() },
      annotations: readOnly,
    },
    async ({ id }) => run(false, () => s.stock.getEvent(user, id)),
  );

  server.registerTool(
    'bom_analyze',
    {
      title: 'Analyze a BOM',
      description:
        'Parses a BOM exported from a PCB tool (Altium, KiCad, Eagle; CSV or tab separated) and suggests a stock item per line. ' +
        'Pass the file content as text. See the server instructions for the workflow. Writes nothing.',
      inputSchema: { bom_text: z.string().describe('the BOM file content') },
      annotations: readOnly,
    },
    async ({ bom_text }) =>
      run(false, () => {
        const a = s.bom.analyze(user, bom_text);
        return {
          profile: a.profile,
          lines: a.lines.map((l) => ({
            key: l.key,
            designators: l.designators,
            quantity: l.quantity,
            comment: l.comment,
            footprint: l.footprint,
            package: l.package,
            description: l.description,
            libref: l.libref,
            mpn: l.mpn,
            dnp: l.dnp,
            action: l.action,
            itemId: l.itemId,
            source: l.source,
            pins: l.pins,
            pitch: l.pitch,
            candidates: l.candidates.map(candidate),
          })),
        };
      }),
  );

  const planLine = z.object({
    key: z.string().describe('the line key from bom_analyze'),
    designators: z.array(z.string()),
    comment: z.string(),
    footprint: z.string(),
    quantity: z.number().int().min(0).describe('per board'),
    action: z.enum(['item', 'manual', 'skip']),
    itemId: z.number().int().nullable().optional().describe('required for action "item"'),
    pins: z.number().int().nullable().optional(),
    pitch: z.number().nullable().optional(),
    dnp: z.boolean().optional(),
    remember: z
      .boolean()
      .optional()
      .describe('remember this decision for later BOMs (default true); false for a part that is still to be bought'),
  });

  server.registerTool(
    'bom_plan',
    {
      title: 'Plan a board build',
      description:
        'Decided BOM lines for N boards -> what would be taken per item, shortages, connectors to book by hand. ' +
        'Writes nothing; returns a plan id (valid 30 minutes) for bom_commit. The event name must be new.',
      inputSchema: {
        name: z.string().describe('event name, e.g. "espgreenhouse v1 ×2"'),
        boards: z.number().int().min(1),
        lines: z.array(planLine),
      },
      annotations: readOnly,
    },
    async ({ name, boards, lines }) => run(false, () => s.bom.plan(user, { name, boards, lines })),
  );

  server.registerTool(
    'bom_commit',
    {
      title: 'Book a board build',
      description:
        'Books a plan from bom_plan as one event: takes every item, notes the connectors to book by hand, remembers the decisions. ' +
        'Only after the user has seen the plan and explicitly approved it. Fails without changes if the stock no longer covers it.',
      inputSchema: {
        plan_id: z.string(),
        remember: z.boolean().optional().describe('remember the line decisions for later BOMs (default true)'),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ plan_id, remember }) => run(true, () => s.bom.commit(user, plan_id, { remember })),
  );

  server.registerTool(
    'revert_event',
    {
      title: 'Revert an event',
      description:
        'Gives back every stock change of an event (e.g. a board build booked by mistake) in a new event that points to it. ' +
        'Once per event; moves are not undone. Only when the user asks for it.',
      inputSchema: { id: z.number().int() },
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => run(true, () => s.stock.revertEvent(user, id)),
  );

  server.registerTool(
    'stock_change',
    {
      title: 'Change stock',
      description:
        'Adds or takes pieces of one item (delta), or records a stocktake (set). Optionally into an event (by name; created if new) with a note. ' +
        'Use it e.g. for connectors to book by hand after a board build. Ask the user first.',
      inputSchema: {
        item_id: z.number().int(),
        delta: z.number().int().optional().describe('negative to take'),
        set: z.number().int().min(0).optional().describe('actual count (stocktake)'),
        event: z.string().optional(),
        note: z.string().optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ item_id, delta, set, event, note }) =>
      run(true, () => {
        const it = s.stock.change(user, item_id, { delta, set, event, note });
        return { id: it.id, title: it.title, quantity: it.quantity };
      }),
  );

  return server;
}
