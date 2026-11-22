// MCP endpoint (Streamable HTTP, stateless): tools for an AI assistant to look
// things up in the stock and to turn a PCB BOM into a stock event. It acts as
// the authenticated user; tools that change data need a token that may write.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Actor, BomCandidate, BomMatchLine, BomPlan, BomPlanLine, ItemWithLocation } from '@stash/shared/model';
import type { Services } from '../services.ts';
import { AppError } from '../errors.ts';
import { message } from '../messages.ts';
import { oneLine } from '../domain/locations.ts';

const INSTRUCTIONS = `stash is a home inventory of electronic parts, screws and household supplies.
Items have a type (catalog), typed fields (value, package, mpn…), a location and a whole-number quantity.
Every stock change is logged; changes can be grouped into a named event (e.g. building a board).

BOM workflow (building PCBs) – keep the user in the loop, but keep it short:
1. bom_build with the BOM file's text, the event name and the number of boards. Lines matched with confidence
   (remembered earlier or an exact value + package) are decided automatically; connectors made from stock pieces
   (pin header strips, stackable terminal blocks) are listed for booking by hand; DNP lines are skipped.
   If some lines are undecided it returns only those, with candidates – nothing is planned yet.
2. The comment (Altium Comment / KiCad Value) is the exact part and is trusted. LibRef is only a hint and may name a
   near-equivalent part. Substitutes (e.g. MOC3041 for MOC3041M, a 50 V capacitor for 35 V) only when the user agrees.
3. Ask the user about the undecided lines, then call bom_build again with their decisions
   ({key, action: item|manual|skip, itemId, remember}); remember: false for parts that are still to be bought.
4. Show the plan (takes, shortages, manual reminders, skipped lines) and only after the user explicitly approves, bom_commit.
   Manual connectors can be booked afterwards with stock_change into the same event.
5. A booked event can be undone with revert_event (after the user asks): a new event gives every stock change back.
6. Offer to put the parts still to buy (and any shortages) on the shopping list with shopping_add.
bom_analyze + bom_plan are the same steps separately, when you need every line in detail.

Recording a purchase (invoice, order confirmation, a list from the user):
1. For every line search_items (part number, value + package). Read the catalog with list_types and the locations
   with list_locations (holds = types allowed there) for parts that are new.
2. Show the user one table first: lines matched to existing items (+ quantity), new items with their type, fields and
   location, anything unclear. Fill fields from the invoice and your own knowledge (package, rating, manufacturer, mpn).
3. After the user approves: stock_change (delta = received pieces) for existing items and create_item for new ones,
   all into one event named after the purchase (e.g. "Lomex 2026-11-20 #12345").
4. Offer to check off the matching shopping list entries (shopping_list); the user does it on the Shopping page.

Expiry dates: types with "expiry" in list_types (food, supplies, resin…) keep the pieces in lots by date. Pass
"expires" (YYYY-MM-DD, or YYYY-MM when only the month is printed; from the package or the user) when adding them with stock_change or create_item; taking uses up
the earliest lots first. expiring_items lists what is expired or expires soon.`;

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
  ...(it.expiry ? { lots: it.expiry.lots, undated: it.expiry.undated } : {}),
});
/** A match candidate in brief: the title carries value, rating and package. */
const candidate = (c: BomCandidate) => ({
  id: c.item.id,
  title: c.item.title,
  quantity: c.item.quantity,
  location: oneLine(c.item.location.shortName || c.item.location.name),
  score: c.score,
  reasons: c.reasons,
});

/**
 * A BOM line for tool results: decided lines in brief (the chosen item only),
 * undecided ones with everything needed to decide (LibRef, candidates…).
 */
function bomLine(l: BomMatchLine) {
  const base = {
    key: l.key,
    designators: l.designators.join(', '),
    quantity: l.quantity,
    comment: l.comment,
    footprint: l.footprint,
  };
  if (l.action === 'item') {
    const c = l.candidates.find((x) => x.item.id === l.itemId);
    return {
      ...base,
      action: l.action,
      source: l.source,
      item: c ? { id: c.item.id, title: c.item.title, quantity: c.item.quantity } : { id: l.itemId },
    };
  }
  if (l.action === 'manual') return { ...base, action: l.action, source: l.source, pins: l.pins, pitch: l.pitch };
  if (l.action === 'skip') return { ...base, action: l.action, source: l.source, dnp: l.dnp || undefined };
  return {
    ...base,
    package: l.package,
    description: l.description,
    libref: l.libref,
    mpn: l.mpn,
    action: null,
    candidates: l.candidates.slice(0, 3).map(candidate),
  };
}

/** A plan in brief: what is taken (and short), connectors by hand, skipped lines. */
const brief = (p: BomPlan) => ({
  planId: p.id,
  name: p.name,
  boards: p.boards,
  ok: p.ok,
  expiresAt: p.expiresAt,
  takes: p.takes.map((t) => ({
    itemId: t.itemId,
    title: t.title,
    location: t.location,
    designators: t.designators.join(', '),
    need: t.need,
    available: t.available,
    ...(t.short ? { short: t.short } : {}),
  })),
  manual: p.manual.map(
    (m) =>
      `${m.designators.join(', ')} ${m.comment}: ${m.pins ?? '?'} pins${m.pitch ? `, ${m.pitch} mm` : ''} (${m.footprint}) ×${m.perBoard * p.boards}`,
  ),
  skipped: p.skipped.map((x) => `${x.designators.join(', ')} ${x.comment}`),
});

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
      description:
        'All locations the user can see: id, path, short name, item count, and the types they hold ' +
        '(an item fits where its type or one of its ancestors is listed).',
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
            // types that may be placed here (inherited from the parents if not set)
            holds: s.locations.effectiveAllowedTypes(l.id),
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
        'Parses a BOM exported from a PCB tool (Altium, KiCad, Eagle; CSV or tab separated) and suggests a stock item per line: ' +
        'decided lines in brief, undecided ones with candidates. Usually bom_build is simpler. Writes nothing.',
      inputSchema: { bom_text: z.string().describe('the BOM file content') },
      annotations: readOnly,
    },
    async ({ bom_text }) =>
      run(false, () => {
        const a = s.bom.analyze(user, bom_text);
        return { profile: a.profile, lines: a.lines.map(bomLine) };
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
    async ({ name, boards, lines }) => run(false, () => brief(s.bom.plan(user, { name, boards, lines }))),
  );

  server.registerTool(
    'bom_build',
    {
      title: 'Plan a board build from a BOM',
      description:
        'One step from BOM text to a plan for N boards. Confident lines are decided automatically; ' +
        'if any line is undecided, returns only those (with candidates) and no plan – call again with decisions for them. ' +
        'Writes nothing; the plan id (valid 30 minutes) is for bom_commit after the user approves.',
      inputSchema: {
        bom_text: z.string().describe('the BOM file content'),
        name: z.string().describe('event name, must be new, e.g. "espgreenhouse v1 ×2"'),
        boards: z.number().int().min(1),
        decisions: z
          .array(
            z.object({
              key: z.string().describe('line key'),
              action: z.enum(['item', 'manual', 'skip']),
              itemId: z.number().int().nullable().optional().describe('for action "item"'),
              remember: z.boolean().optional().describe('default true; false e.g. for parts still to be bought'),
            }),
          )
          .optional()
          .describe('decisions for undecided lines, or to override a suggestion'),
      },
      annotations: readOnly,
    },
    async ({ bom_text, name, boards, decisions = [] }) =>
      run(false, () => {
        const a = s.bom.analyze(user, bom_text);
        const byKey = new Map(decisions.map((d) => [d.key, d]));
        const unknown = decisions.filter((d) => !a.lines.some((l) => l.key === d.key)).map((d) => d.key);
        const lines: BomPlanLine[] = [];
        const open: ReturnType<typeof bomLine>[] = [];
        for (const l of a.lines) {
          const d = byKey.get(l.key);
          const action = d?.action ?? l.action;
          const itemId = d ? (d.itemId ?? null) : l.itemId;
          if (!action || (action === 'item' && !itemId)) {
            open.push(bomLine(l));
            continue;
          }
          lines.push({
            key: l.key,
            designators: l.designators,
            comment: l.comment,
            footprint: l.footprint,
            quantity: l.quantity,
            action,
            itemId: action === 'item' ? itemId : null,
            pins: l.pins,
            pitch: l.pitch,
            dnp: l.dnp,
            remember: d?.remember,
          });
        }
        if (open.length || unknown.length)
          return { decided: lines.length, needsDecision: open, ...(unknown.length ? { unknownKeys: unknown } : {}) };
        return brief(s.bom.plan(user, { name, boards, lines }));
      }),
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
    async ({ plan_id, remember }) =>
      run(true, () => {
        const ev = s.bom.commit(user, plan_id, { remember });
        return { eventId: ev.id, name: ev.name, note: ev.note, takes: ev.movements.length };
      }),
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
    'shopping_list',
    {
      title: 'Shopping list',
      description: 'The open shopping list entries and the items below their minimum stock.',
      inputSchema: {},
      annotations: readOnly,
    },
    async () =>
      run(false, () => {
        const l = s.shopping.list(user);
        return {
          entries: l.entries
            .filter((e) => !e.doneAt)
            .map((e) => ({
              id: e.id,
              text: e.text,
              quantity: e.quantity,
              itemId: e.item?.id ?? null,
              supplier: e.supplier,
              note: e.note,
              source: e.source,
            })),
          low: l.low.map((i) => ({
            id: i.id,
            title: i.title,
            quantity: i.quantity,
            minStock: i.minStock,
            supplier: i.data.supplier ?? null,
          })),
        };
      }),
  );

  server.registerTool(
    'shopping_add',
    {
      title: 'Add to the shopping list',
      description:
        'Puts parts on the shopping list: a stock item (item_id) or free text for parts not in the stock yet ' +
        '(e.g. "S1M dióda SMA"), with the quantity, supplier and where it comes from (e.g. the board build). ' +
        'E.g. after a BOM, the missing parts and the shortages. Ask the user first.',
      inputSchema: {
        entries: z.array(
          z.object({
            text: z.string().optional().describe('required without item_id'),
            item_id: z.number().int().optional(),
            quantity: z.number().int().min(1),
            supplier: z.string().optional(),
            note: z.string().optional(),
            source: z.string().optional(),
          }),
        ),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ entries }) =>
      run(true, () => {
        const added = s.db.transaction(() => entries.map((e) => s.shopping.add(user, { ...e, itemId: e.item_id })))();
        return { added: added.map((e) => ({ id: e.id, text: e.text, quantity: e.quantity })) };
      }),
  );

  server.registerTool(
    'list_types',
    {
      title: 'Item types',
      description:
        'The item type catalog. Without a name: every usable type with its parent and field keys. ' +
        'With a name: that type in full – fields with type, unit, required, enum values and suggestions (keys with labels).',
      inputSchema: { name: z.string().optional().describe('type name, e.g. "SMD Resistor"') },
      annotations: readOnly,
    },
    async ({ name }) =>
      run(false, () => {
        const all = s.catalog.toJSON(user.lang);
        if (!name)
          return all
            .filter((t) => !t.abstract)
            .map((t) => ({ name: t.name, label: t.label, parent: t.parent, fields: t.fields.map((f) => f.key) }));
        const t = all.find((x) => x.name.toLowerCase() === name.toLowerCase());
        if (!t) throw new AppError(404, 'import.typeUnknown', { type: name });
        return {
          name: t.name,
          label: t.label,
          ancestors: t.ancestors,
          abstract: t.abstract,
          title: t.title,
          minStock: t.minStock,
          // the quantity counts this unit (e.g. cm of fabric, skeins of yarn); null: pieces
          quantityUnit: t.quantityUnit?.key ?? null,
          // expiry dates are kept per lot; pass "expires" when adding stock
          expiry: t.expiry,
          fields: t.fields.map((f) => ({
            key: f.key,
            label: f.label,
            type: f.type,
            unit: f.unit,
            required: f.required || undefined,
            default: f.default,
            values: f.values ? Object.entries(f.valueLabels ?? {}).map(([k, v]) => `${k} (${v})`) : undefined,
            suggestions: f.suggestions
              ? Object.entries(f.valueLabels ?? {}).map(([k, v]) => (k === v ? k : `${k} (${v})`))
              : undefined,
          })),
        };
      }),
  );

  server.registerTool(
    'create_item',
    {
      title: 'Create an item',
      description:
        'A new stock item: a concrete type (list_types), a location that holds it (list_locations), the quantity and the fields ' +
        '(SI values like "4k7", "100n"; enum keys; numbers). The opening quantity can go into an event (e.g. a purchase). ' +
        'Search first so that nothing is created twice; ask the user before creating.',
      inputSchema: {
        type: z.string(),
        location_id: z.number().int(),
        quantity: z.number().int().min(0),
        data: z.record(z.string(), z.unknown()).describe('field key -> value'),
        min_stock: z.number().int().min(0).nullable().optional(),
        event: z.string().optional().describe('event name; created if new'),
        note: z.string().optional(),
        expires: z
          .string()
          .optional()
          .describe('expiry date YYYY-MM-DD, or YYYY-MM = end of that month (types with expiry only)'),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ type, location_id, quantity, data, min_stock, event, note, expires }) =>
      run(true, () => {
        const eventId = event ? s.stock.resolveEvent(user, { event }) : null;
        const it = s.items.create(
          user,
          { type, locationId: location_id, quantity, data, minStock: min_stock, note, expires },
          eventId,
        );
        return { ...item(it), path: it.path.map((p) => oneLine(p.name)).join(' / ') };
      }),
  );

  server.registerTool(
    'update_item',
    {
      title: 'Update an item',
      description:
        'Changes fields of an item: the given keys are set, null removes a field, others stay. ' +
        'Also the type or the minimum stock. Quantity changes go through stock_change. Ask the user first.',
      inputSchema: {
        id: z.number().int(),
        data: z.record(z.string(), z.unknown()).optional().describe('field key -> new value, null to remove'),
        type: z.string().optional(),
        min_stock: z.number().int().min(0).nullable().optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ id, data, type, min_stock }) =>
      run(true, () => {
        const current = s.items.get(user, id);
        const merged = { ...current.data };
        for (const [k, v] of Object.entries(data ?? {})) {
          if (v === null) delete merged[k];
          else merged[k] = v;
        }
        const it = s.items.update(user, id, { data: merged, type, minStock: min_stock });
        return item(it);
      }),
  );

  server.registerTool(
    'move_item',
    {
      title: 'Move an item',
      description: 'Moves an item to another location that holds its type. Ask the user first.',
      inputSchema: { id: z.number().int(), location_id: z.number().int(), note: z.string().optional() },
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ id, location_id, note }) => run(true, () => item(s.stock.move(user, id, { locationId: location_id, note }))),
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
        expires: z
          .string()
          .optional()
          .describe('expiry date YYYY-MM-DD of the pieces added, or YYYY-MM = end of that month (types with expiry only)'),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ item_id, delta, set, event, note, expires }) =>
      run(true, () => {
        const it = s.stock.change(user, item_id, { delta, set, event, note, expires });
        return { id: it.id, title: it.title, quantity: it.quantity, ...(it.expiry ? { lots: it.expiry.lots } : {}) };
      }),
  );

  server.registerTool(
    'expiring_items',
    {
      title: 'Expiring items',
      description:
        "Lots that are past their expiry date or expire within their type's warning days (all: every dated lot), earliest first.",
      inputSchema: { all: z.boolean().optional(), location_id: z.number().int().optional() },
      annotations: readOnly,
    },
    async ({ all, location_id }) =>
      run(false, () =>
        s.items.expiring(user, { all, locationId: location_id }).map((l) => ({
          expires: l.expires,
          status: l.status,
          quantity: l.quantity,
          item: { id: l.item.id, title: l.item.title, quantity: l.item.quantity },
          location: oneLine(l.item.location.shortName || l.item.location.name),
        })),
      ),
  );

  return server;
}
