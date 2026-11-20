// BOM import: lines -> stock items (remembered decisions, then value + package),
// a plan for N boards with shortages, and booking it as one event. Planning
// writes nothing; booking needs the plan id, so nothing is taken unseen.

import { randomUUID } from 'node:crypto';
import type { Db } from '../db/database.ts';
import type { Catalog } from '../catalog/catalog.ts';
import { parseSi } from '../catalog/si.ts';
import { invalid, notFound } from '../errors.ts';
import { message } from '../messages.ts';
import type { Items } from '../domain/items.ts';
import { oneLine } from '../domain/locations.ts';
import type { Stock } from '../domain/stock.ts';
import type {
  Actor,
  BomAction,
  BomAnalysis,
  BomCandidate,
  BomLine,
  BomMatchLine,
  BomPlan,
  BomPlanLine,
  ItemWithLocation,
  StockEventDetail,
} from '@stash/shared/model';
import { parseBom } from './parse.ts';
import { connectorShape, isManual, packageOf, samePackage, type BomConfig } from './footprint.ts';

const PLAN_TTL_MS = 30 * 60_000;
const AUTO_SCORE = 0.8;

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** Identity of a BOM line for remembered decisions. */
export const lineKey = (comment: string, footprint: string) => `${norm(comment)}|${norm(footprint)}`;

interface StoredPlan extends BomPlan {
  userId: number;
  lines: BomPlanLine[];
}

export type Bom = ReturnType<typeof createBom>;

export function createBom(db: Db, catalog: Catalog, items: Items, stock: Stock, getConfig: () => BomConfig) {
  const plans = new Map<string, StoredPlan>();

  /** Stock types a designator prefix points to (R -> resistors, Q -> transistors…). */
  const PREFIX_TYPES: Array<[RegExp, string[]]> = [
    [/^(LD|LED)$/, ['LED']],
    [/^(FB)$/, ['Ferrite Bead']],
    [/^(RL|K)$/, []],
    [/^R$/, ['Resistor']],
    [/^C$/, ['Capacitor']],
    [/^L$/, ['Inductor', 'Ferrite Bead']],
    [/^D$/, ['Diode', 'LED']],
    [/^(Q|T)$/, ['Transistor']],
    [/^(U|IC)$/, ['IC', 'Optocoupler', 'Module']],
    [/^(Y|XTAL)$/, ['Crystal']],
    [/^(J|P|X|CN|CON)$/, ['Connector']],
  ];
  const isA = (type: string, name: string) => type === name || Boolean(catalog.get(type)?.ancestors.includes(name));
  const VALUE_FIELDS = new Set(['value', 'name', 'mpn', 'color']);

  /**
   * How well a stock item fits a line. The comment (schematic value) decides;
   * the package, the designator's kind and LibRef tokens only add or subtract.
   */
  function score(item: ItemWithLocation, line: BomLine, pkg: string | null): BomCandidate {
    const reasons: string[] = [];
    let s = 0;
    const type = catalog.get(item.type);
    const comment = norm(line.comment);
    const bare = line.comment.trim().split(/\s+/)[0] ?? '';
    const isNumber = parseSi(bare) !== null;
    let hit: 'si' | 'text' | 'similar' | null = null;
    for (const [key, f] of type?.fields ?? []) {
      const v = item.data[key];
      if (v === undefined || v === null || v === '' || !VALUE_FIELDS.has(key)) continue;
      if (f.type === 'si') {
        const want = parseSi(bare, f.unit);
        if (want !== null && typeof v === 'number' && Math.abs(want - v) <= Math.abs(v) * 1e-9) hit = 'si';
      } else if (typeof v === 'string') {
        const have = norm(v);
        if (have === comment || (line.mpn && have === norm(line.mpn))) hit = 'text';
        else if (!hit && !isNumber && have.length >= 4 && (comment.startsWith(have) || have.startsWith(comment))) hit = 'similar';
      }
    }
    if (hit === 'si' || hit === 'text') {
      s += 0.5;
      reasons.push('value');
      // a part number (not a bare value like "100") is a strong match by itself
      if (hit === 'text' && !isNumber && comment.length >= 4) {
        s += 0.25;
        reasons.push('partNumber');
      }
    } else if (hit === 'similar') {
      s += 0.3;
      reasons.push('similar');
    } else s += 0.1; // a full-text hit only

    const itemPkg = typeof item.data.package === 'string' ? item.data.package : null;
    if (pkg && itemPkg) {
      if (samePackage(pkg, itemPkg)) {
        s += 0.3;
        reasons.push('package');
      } else {
        s -= 0.3;
        reasons.push('otherPackage');
      }
    }

    // designator kind: R1 should be a resistor
    const prefix = /^[A-Za-z]+/.exec(line.designators[0] ?? '')?.[0]?.toUpperCase() ?? '';
    const expected = PREFIX_TYPES.find(([re]) => re.test(prefix))?.[1].filter((t) => catalog.get(t));
    if (expected?.length) {
      if (expected.some((t) => isA(item.type, t))) {
        s += 0.05;
        reasons.push('kind');
      } else {
        s -= 0.25;
        reasons.push('otherKind');
      }
    }

    // LibRef is only a hint (it may name a near-equivalent part). Tokens such as
    // 50V, X7R, 1% that agree with the item add a little; ones that contradict
    // it (630V on a 50 V capacitor) subtract and keep the line for review.
    if (line.libref) {
      const tokens = line.libref
        .toLowerCase()
        .split(/[^a-z0-9.%µ]+/)
        .filter(Boolean);
      let agree = 0;
      let differ = 0;
      for (const [key, f] of type?.fields ?? []) {
        if (VALUE_FIELDS.has(key) || key === 'package') continue;
        const v = item.data[key];
        if (v === undefined || v === null || v === '') continue;
        let said: boolean | null = null; // null: LibRef says nothing about this field
        if ((f.type === 'si' || f.type === 'number') && f.unit) {
          const unit = f.unit.toLowerCase();
          const values = tokens
            .filter((t) => t.endsWith(unit) && t.length > unit.length)
            .map((t) => (f.type === 'si' ? parseSi(t.slice(0, -unit.length)) : Number(t.slice(0, -unit.length))))
            .filter((n): n is number => n !== null && Number.isFinite(n));
          if (values.length) said = values.some((n) => typeof v === 'number' && Math.abs(n - v) <= Math.abs(v) * 1e-9);
        } else if (typeof v === 'string') {
          const known = [...(f.values ?? []), ...(f.suggestions ?? [])].map((x) => norm(String(x)));
          const named = tokens.filter((t) => known.includes(t));
          if (named.length) said = named.includes(norm(v));
        }
        if (said === true) agree++;
        if (said === false) differ++;
      }
      if (agree) {
        s += Math.min(agree * 0.05, 0.1);
        reasons.push('libref');
      }
      if (differ) {
        s -= differ * 0.1;
        reasons.push('librefDiffers');
      }
    }
    return { item, score: Math.max(0, Number(s.toFixed(2))), reasons };
  }

  /** Only an exact value or part number, with nothing against it, is taken without asking. */
  const confident = (c: BomCandidate) =>
    c.score >= AUTO_SCORE &&
    c.reasons.includes('value') &&
    !c.reasons.some((r) => r === 'otherPackage' || r === 'otherKind' || r === 'librefDiffers');

  function candidates(user: Actor, line: BomLine, pkg: string | null): BomCandidate[] {
    const seen = new Map<number, ItemWithLocation>();
    const c = line.comment.trim();
    const queries = [
      c,
      line.mpn,
      // MOC3041M -> MOC3041, SMAJ12A -> SMAJ12: suffixes for package or grade
      /^[A-Za-z].*\d[A-Za-z]{1,2}$/.test(c) ? c.replace(/[A-Za-z]{1,2}$/, '') : null,
      c.includes('-') && /\d/.test(c) ? c.split('-')[0] : null,
    ].filter((q): q is string => Boolean(q && q.trim().length >= 2));
    for (const q of queries) for (const it of items.search(user, { q, limit: 15 })) seen.set(it.id, it);
    return [...seen.values()]
      .map((it) => score(it, line, pkg))
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);
  }

  function remembered(key: string): { action: BomAction; itemId: number | null } | null {
    const r = db.prepare('SELECT action, item_id FROM bom_match WHERE key = ?').get(key) as
      { action: BomAction; item_id: number | null } | undefined;
    return r ? { action: r.action, itemId: r.item_id } : null;
  }

  /** The item if the user may see it. */
  function visibleItem(user: Actor, id: number): ItemWithLocation | null {
    try {
      return items.get(user, id);
    } catch {
      return null;
    }
  }

  /** BOM text -> lines with suggested decisions and candidates. */
  function analyze(user: Actor, text: string): BomAnalysis {
    const { profile, lines } = parseBom(text);
    const config = getConfig();
    return {
      profile,
      lines: lines.map((line): BomMatchLine => {
        const key = lineKey(line.comment, line.footprint);
        const pkg = packageOf(line.footprint, config);
        const shape = connectorShape(line.footprint, line.description);
        const base = { ...line, key, package: pkg, pins: null, pitch: null, candidates: [] as BomCandidate[] };
        if (line.dnp) return { ...base, action: 'skip', itemId: null, source: 'rule' };

        const memo = remembered(key);
        if (memo?.action === 'item' && memo.itemId) {
          const it = visibleItem(user, memo.itemId);
          if (it)
            return {
              ...base,
              action: 'item',
              itemId: it.id,
              source: 'remembered',
              candidates: [{ item: it, score: 1, reasons: ['remembered'] }],
            };
        } else if (memo) {
          return { ...base, ...(memo.action === 'manual' ? shape : {}), action: memo.action, itemId: null, source: 'remembered' };
        }
        if (isManual(line.footprint, config)) return { ...base, ...shape, action: 'manual', itemId: null, source: 'rule' };

        const cands = candidates(user, line, pkg);
        const [best, second] = cands;
        const clear = best && confident(best) && (!second || second.score <= best.score - 0.05);
        return clear
          ? { ...base, action: 'item', itemId: best.item.id, source: 'auto', candidates: cands }
          : { ...base, action: null, itemId: null, source: null, candidates: cands };
      }),
    };
  }

  /** Decided lines -> what N boards take, what is short, what to book by hand. Writes nothing. */
  function plan(user: Actor, input: { name: string; boards: number; lines: BomPlanLine[] }): BomPlan {
    const name = String(input.name ?? '').trim();
    if (!name) throw invalid('event.nameRequired', {}, []);
    if (db.prepare('SELECT 1 FROM stock_event WHERE name = ? COLLATE NOCASE').get(name))
      throw invalid('event.nameTaken', { name });
    const boards = Math.trunc(Number(input.boards));
    if (!(boards >= 1 && boards <= 10000)) throw invalid('bom.boardsInvalid');

    const takes = new Map<number, BomPlan['takes'][number]>();
    const manual: BomPlan['manual'] = [];
    const skipped: BomPlan['skipped'] = [];
    for (const l of input.lines) {
      const perBoard = Math.trunc(Number(l.quantity));
      if (!(perBoard >= 0)) throw invalid('bom.quantityInvalid', { designators: l.designators.join(', ') });
      if (l.action === 'manual') {
        manual.push({
          designators: l.designators,
          comment: l.comment,
          footprint: l.footprint,
          pins: l.pins ?? null,
          pitch: l.pitch ?? null,
          perBoard,
        });
      } else if (l.action === 'skip' || perBoard === 0) {
        skipped.push({ designators: l.designators, comment: l.comment });
      } else {
        const row = items.getRow(user, Number(l.itemId)); // visibility check, 404 otherwise
        const t = takes.get(row.id) ?? {
          itemId: row.id,
          title: row.title,
          location: '',
          need: 0,
          available: row.quantity,
          short: 0,
          designators: [],
        };
        t.need += perBoard * boards;
        t.designators.push(...l.designators);
        takes.set(row.id, t);
      }
    }
    const list = [...takes.values()].map((t) => {
      const it = items.get(user, t.itemId);
      return { ...t, location: oneLine(it.location.shortName || it.location.name), short: Math.max(0, t.need - t.available) };
    });
    // expired plans go
    const now = Date.now();
    for (const [id, p] of plans) if (Date.parse(p.expiresAt) < now) plans.delete(id);
    const stored: StoredPlan = {
      id: randomUUID(),
      name,
      boards,
      takes: list,
      manual,
      skipped,
      ok: list.every((t) => t.short === 0),
      expiresAt: new Date(now + PLAN_TTL_MS).toISOString(),
      userId: user.id,
      lines: input.lines,
    };
    plans.set(stored.id, stored);
    const { userId: _, lines: __, ...view } = stored;
    return view;
  }

  /** Books a plan: one event with every take; remembers the decisions. */
  function commit(user: Actor, planId: string, { remember = true }: { remember?: boolean } = {}): StockEventDetail {
    const p = plans.get(planId);
    if (!p || p.userId !== user.id || Date.parse(p.expiresAt) < Date.now()) throw notFound('bom.planNotFound');
    // the stock may have changed since planning
    const short = p.takes
      .map((t) => ({ t, have: items.getRow(user, t.itemId).quantity }))
      .filter(({ t, have }) => have < t.need)
      .map(({ t, have }) => `${t.title} (${have}/${t.need})`);
    if (short.length) throw invalid('bom.notEnoughStock', { items: short.join(', ') });
    let eventId = 0;
    db.transaction(() => {
      const note = p.manual.length
        ? [
            message('bom.manualTitle', {}, user.lang),
            ...p.manual.map((m) =>
              message(
                'bom.manualLine',
                {
                  designators: m.designators.join(', '),
                  comment: m.comment,
                  shape: [m.pins ? message('bom.pins', { count: m.pins }, user.lang) : '', m.pitch ? `${m.pitch} mm` : '']
                    .filter(Boolean)
                    .join(', '),
                  footprint: m.footprint,
                  count: m.perBoard * p.boards,
                },
                user.lang,
              ),
            ),
          ].join('\n')
        : null;
      eventId = stock.createEvent(user, { name: p.name, note }).id;
      for (const t of p.takes) {
        // throws (and rolls everything back) when the stock ran out since planning
        stock.change(user, t.itemId, { delta: -t.need, eventId, note: t.designators.join(', ') });
      }
      if (remember) {
        const save = db.prepare(
          `INSERT INTO bom_match (key, action, item_id, updated_by) VALUES (?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET action = excluded.action, item_id = excluded.item_id,
             updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ')`,
        );
        // a not-placed (DNP) line says nothing about the part; remember: false e.g. for parts still to buy
        for (const l of p.lines.filter((x) => !x.dnp && x.remember !== false))
          save.run(l.key, l.action, l.action === 'item' ? Number(l.itemId) : null, user.id);
      }
    })();
    plans.delete(planId);
    return stock.getEvent(user, eventId);
  }

  return { analyze, plan, commit };
}
