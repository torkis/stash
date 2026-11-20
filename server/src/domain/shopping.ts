// The shopping list: stored entries (a stock item or free text) plus the
// items below their minimum stock, computed on the fly.

import { nowIso, type Db } from '../db/database.ts';
import { invalid, notFound } from '../errors.ts';
import { oneLine } from './locations.ts';
import { visibleLocationIds, canSee } from './access.ts';
import type { Items } from './items.ts';
import type { Actor, ShoppingEntry, ShoppingList } from '@stash/shared/model';
import { toCsv } from '../transfer/csv.ts';

export interface ShoppingInput {
  itemId?: number | null;
  text?: string | null;
  quantity?: number | string | null;
  supplier?: string | null;
  note?: string | null;
  source?: string | null;
  done?: boolean;
}

interface Row {
  id: number;
  item_id: number | null;
  text: string;
  quantity: number;
  supplier: string | null;
  note: string | null;
  source: string | null;
  created_at: string;
  done_at: string | null;
  createdBy: string | null;
  title: string | null;
  item_quantity: number | null;
  location_id: number | null;
  location_name: string | null;
  location_short: string | null;
  item_supplier: string | null;
}

export type Shopping = ReturnType<typeof createShopping>;

export function createShopping(db: Db, items: Items) {
  const clean = (v: unknown) => (v === undefined ? undefined : String(v ?? '').trim() || null);

  function rows(where: string, params: unknown[]): Row[] {
    return db
      .prepare(
        `SELECT s.*, u.username AS createdBy, i.title, i.quantity AS item_quantity, i.location_id,
                l.name AS location_name, l.short_name AS location_short, json_extract(i.data, '$.supplier') AS item_supplier
         FROM shopping_item s LEFT JOIN user u ON u.id = s.created_by
         LEFT JOIN item i ON i.id = s.item_id LEFT JOIN location l ON l.id = i.location_id
         WHERE ${where} ORDER BY s.done_at IS NOT NULL, s.done_at DESC, COALESCE(s.supplier, item_supplier, '') COLLATE NOCASE, s.id`,
      )
      .all(...params) as Row[];
  }

  /** Entries linked to an item the user can't see are left out. */
  function toEntries(user: Actor, list: Row[]): ShoppingEntry[] {
    const visible = visibleLocationIds(db, user);
    return list
      .filter((r) => r.location_id === null || canSee(visible, r.location_id))
      .map((r) => ({
        id: r.id,
        item:
          r.item_id !== null && r.title !== null
            ? {
                id: r.item_id,
                title: r.title,
                quantity: r.item_quantity ?? 0,
                location: oneLine(r.location_short || r.location_name || ''),
              }
            : null,
        text: r.text,
        quantity: r.quantity,
        supplier: r.supplier ?? r.item_supplier,
        note: r.note,
        source: r.source,
        createdBy: r.createdBy,
        createdAt: r.created_at,
        doneAt: r.done_at,
      }));
  }

  function list(user: Actor): ShoppingList {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    return {
      entries: toEntries(user, rows('s.done_at IS NULL OR s.done_at >= ?', [since])),
      low: items.search(user, { low: true, limit: 100000 }),
    };
  }

  function get(user: Actor, id: number): ShoppingEntry {
    const e = toEntries(user, rows('s.id = ?', [id]))[0];
    if (!e) throw notFound('shopping.notFound');
    return e;
  }

  function parseQuantity(v: unknown): number {
    const n = v === undefined || v === null || v === '' ? 1 : Number(v);
    if (!Number.isInteger(n) || n < 1) throw invalid('shopping.quantityInvalid');
    return n;
  }

  function add(user: Actor, input: ShoppingInput): ShoppingEntry {
    let text = clean(input.text) ?? null;
    let itemId: number | null = null;
    if (input.itemId) {
      const r = items.getRow(user, Number(input.itemId)); // visibility
      itemId = r.id;
      text ??= r.title;
    }
    if (!text) throw invalid('shopping.textRequired');
    const id = Number(
      db
        .prepare(
          'INSERT INTO shopping_item (item_id, text, quantity, supplier, note, source, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(
          itemId,
          text,
          parseQuantity(input.quantity),
          clean(input.supplier) ?? null,
          clean(input.note) ?? null,
          clean(input.source) ?? null,
          user.id,
        ).lastInsertRowid,
    );
    return get(user, id);
  }

  function update(user: Actor, id: number, input: ShoppingInput): ShoppingEntry {
    const e = get(user, id);
    const set: Record<string, unknown> = {};
    if (input.text !== undefined) {
      const t = clean(input.text);
      if (!t) throw invalid('shopping.textRequired');
      set.text = t;
    }
    if (input.quantity !== undefined) set.quantity = parseQuantity(input.quantity);
    for (const k of ['supplier', 'note', 'source'] as const) if (input[k] !== undefined) set[k] = clean(input[k]);
    if (input.done !== undefined) set.done_at = input.done ? (e.doneAt ?? nowIso()) : null;
    const keys = Object.keys(set);
    if (keys.length)
      db.prepare(`UPDATE shopping_item SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(
        ...Object.values(set),
        id,
      );
    return get(user, id);
  }

  function remove(user: Actor, id: number): void {
    get(user, id);
    db.prepare('DELETE FROM shopping_item WHERE id = ?').run(id);
  }

  /** Removes the entries checked off. */
  function clearDone(user: Actor): number {
    const ids = toEntries(user, rows('s.done_at IS NOT NULL', [])).map((e) => e.id);
    const del = db.prepare('DELETE FROM shopping_item WHERE id = ?');
    db.transaction(() => ids.forEach((id) => del.run(id)))();
    return ids.length;
  }

  /** Open entries and low-stock items (to reach the minimum), grouped by supplier. */
  function exportCsv(user: Actor): string {
    const { entries, low } = list(user);
    const listed = new Set(entries.filter((e) => !e.doneAt && e.item).map((e) => e.item!.id));
    const out = [
      ...entries
        .filter((e) => !e.doneAt)
        .map((e) => ({
          supplier: e.supplier ?? '',
          name: e.text,
          quantity: e.quantity,
          mpn: '',
          note: e.note ?? '',
          source: e.source ?? '',
        })),
      ...low
        .filter((i) => !listed.has(i.id))
        .map((i) => ({
          supplier: String(i.data.supplier ?? ''),
          name: i.title,
          quantity: Math.max(1, (i.minStock ?? 0) - i.quantity),
          mpn: String(i.data.mpn ?? ''),
          note: '',
          source: 'min',
        })),
    ].sort((a, b) => a.supplier.localeCompare(b.supplier) || a.name.localeCompare(b.name));
    return toCsv(['supplier', 'name', 'quantity', 'mpn', 'note', 'source'], out);
  }

  return { list, get, add, update, remove, clearDone, exportCsv };
}
