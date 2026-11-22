import { nowIso, type Db } from '../db/database.ts';
import type { Catalog, ItemData } from '../catalog/catalog.ts';
import type { Locale } from '@stash/shared/i18n';
import { invalid, notFound, fieldError } from '../errors.ts';
import { canSee, visibleFilter, visibleLocationIds } from './access.ts';
import type { Locations } from './locations.ts';
import type { Item, ItemDetail, ItemWithLocation, Actor, ExpiryStatus, ExpiringLot, ItemExpiry, Lot } from '@stash/shared/model';

export interface ItemRow {
  id: number;
  type: string;
  location_id: number;
  title: string;
  data: string;
  quantity: number;
  min_stock: number | null;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

export interface ItemInput {
  type?: string;
  locationId?: number;
  data?: ItemData;
  quantity?: number | string | null;
  minStock?: number | string | null;
  note?: string | null;
  /** Expiry date (YYYY-MM-DD) of the initial quantity, for types that track expiry. */
  expires?: string | null;
}

export interface SearchQuery {
  q?: string;
  type?: string;
  low?: boolean;
  limit?: number;
}

export type Items = ReturnType<typeof createItems>;

/** Today as YYYY-MM-DD in the server's time zone (TZ). */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** YYYY-MM-DD plus `days`. */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function expiryStatus(expires: string, warnDays: number, now = today()): ExpiryStatus {
  return expires < now ? 'expired' : expires <= addDays(now, warnDays) ? 'soon' : 'ok';
}

/** A valid calendar date as YYYY-MM-DD (also accepts YYYY.MM.DD and YYYY/MM/DD). */
export function parseDate(v: unknown, field = 'expires'): string {
  const text = String(v ?? '').trim();
  // a month alone (YYYY-MM) means its last day: "best before 2028-07"
  const month = /^(\d{4})[-./](\d{1,2})\.?$/.exec(text);
  if (month && Number(month[2]) >= 1 && Number(month[2]) <= 12) {
    const last = new Date(Date.UTC(Number(month[1]), Number(month[2]), 0)).getUTCDate();
    return `${month[1]}-${month[2]!.padStart(2, '0')}-${last}`;
  }
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?$/.exec(text);
  const iso = m ? `${m[1]}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}` : '';
  if (!m || new Date(`${iso}T12:00:00Z`).toISOString().slice(0, 10) !== iso)
    throw invalid('item.dateInvalid', {}, [fieldError(field, 'item.dateInvalid')]);
  return iso;
}

export function createItems(db: Db, catalog: Catalog, getLocations: () => Locations) {
  const locations = () => getLocations();

  /**
   * API shape of an item in the actor's language. The stored title is in the
   * default language (search, sorting); the returned one is rendered for `lang`.
   */
  function toItem(r: ItemRow, lang: Locale, titleFormat?: string | null): Item {
    const minStock = r.min_stock ?? catalog.get(r.type)?.minStock ?? null;
    const data = JSON.parse(r.data) as ItemData;
    return {
      id: r.id,
      type: r.type,
      typeLabel: catalog.label(r.type, lang),
      locationId: r.location_id,
      title: lang === catalog.locale ? r.title : catalog.title(r.type, data, titleFormat, lang),
      data,
      quantity: r.quantity,
      minStock,
      ownMinStock: r.min_stock,
      low: minStock !== null && r.quantity < minStock,
      expiry: expiryOf(r),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  // ---- lots (expiry dates), for types with `expiry`

  const tracksExpiry = (type: string) => Boolean(catalog.get(type)?.expiry);

  function lotsOf(itemId: number): Lot[] {
    return db.prepare('SELECT expires, quantity FROM item_lot WHERE item_id = ? ORDER BY expires').all(itemId) as Lot[];
  }

  function expiryOf(r: ItemRow): ItemExpiry | undefined {
    const exp = catalog.get(r.type)?.expiry;
    if (!exp) return undefined;
    const lots = lotsOf(r.id);
    const next = lots[0]?.expires ?? null;
    return {
      lots,
      undated: r.quantity - lots.reduce((n, l) => n + l.quantity, 0),
      next,
      status: next ? expiryStatus(next, exp.warnDays) : null,
    };
  }

  /** Adds `n` pieces with an expiry date (merged with a lot of the same date). */
  function addLot(itemId: number, expires: string, n: number): void {
    if (n <= 0) return;
    db.prepare(
      'INSERT INTO item_lot (item_id, expires, quantity) VALUES (?, ?, ?) ON CONFLICT (item_id, expires) DO UPDATE SET quantity = quantity + excluded.quantity',
    ).run(itemId, expires, n);
  }

  /** Takes `n` pieces: from the earliest lots first, then from the undated rest. */
  function consumeLots(itemId: number, n: number): void {
    let left = n;
    for (const lot of db.prepare('SELECT id, quantity FROM item_lot WHERE item_id = ? ORDER BY expires').all(itemId) as Array<{
      id: number;
      quantity: number;
    }>) {
      if (left <= 0) break;
      const used = Math.min(left, lot.quantity);
      if (used === lot.quantity) db.prepare('DELETE FROM item_lot WHERE id = ?').run(lot.id);
      else db.prepare('UPDATE item_lot SET quantity = quantity - ? WHERE id = ?').run(used, lot.id);
      left -= used;
    }
  }

  /** Replaces the dated lots of an item (dates are corrected, the quantity does not change). */
  function setLots(user: Actor, id: number, lots: Array<{ expires?: unknown; quantity?: unknown }>): ItemDetail {
    const r = getRow(user, id);
    if (!tracksExpiry(r.type)) throw invalid('item.noExpiry');
    const merged = new Map<string, number>();
    lots.forEach((l, i) => {
      const date = parseDate(l.expires, `lots.${i}.expires`);
      const q = Number(l.quantity);
      if (!Number.isInteger(q) || q < 1)
        throw invalid('item.quantityInvalid', {}, [fieldError(`lots.${i}.quantity`, 'item.quantityInvalid')]);
      merged.set(date, (merged.get(date) ?? 0) + q);
    });
    const total = [...merged.values()].reduce((a, b) => a + b, 0);
    if (total > r.quantity) throw invalid('item.lotsExceedQuantity', { quantity: r.quantity });
    db.transaction(() => {
      db.prepare('DELETE FROM item_lot WHERE item_id = ?').run(id);
      for (const [date, q] of merged) addLot(id, date, q);
    })();
    return get(user, id);
  }

  /** Lots that are expired or expire within their type's warning days, earliest first. */
  function expiring(user: Actor, { all = false, locationId }: { all?: boolean; locationId?: number } = {}): ExpiringLot[] {
    const warn = Object.fromEntries([...catalog.types.values()].filter((t) => t.expiry).map((t) => [t.name, t.expiry!.warnDays]));
    const f = visibleFilter(visibleLocationIds(db, user), 'i.location_id');
    const where = [f.sql, 'i.type IN (SELECT key FROM json_each(?))'];
    const params: unknown[] = [...f.params, JSON.stringify(warn)];
    if (locationId) {
      where.push('i.location_id = ?');
      params.push(locationId);
    }
    const rows = db
      .prepare(
        `SELECT lot.expires, lot.quantity AS lot_quantity, i.*, l.name AS location_name, l.short_name AS location_short_name,
                l.title_format AS location_title_format
         FROM item_lot lot JOIN item i ON i.id = lot.item_id JOIN location l ON l.id = i.location_id
         WHERE ${where.join(' AND ')} ORDER BY lot.expires, i.title COLLATE NOCASE`,
      )
      .all(...params) as Array<
      ItemRow & {
        expires: string;
        lot_quantity: number;
        location_name: string;
        location_short_name: string | null;
        location_title_format: string | null;
      }
    >;
    const now = today();
    return rows
      .map((r) => ({
        expires: r.expires,
        quantity: r.lot_quantity,
        status: expiryStatus(r.expires, warn[r.type]!, now),
        item: {
          ...toItem(r, user.lang, r.location_title_format),
          location: { id: r.location_id, name: r.location_name, shortName: r.location_short_name },
        },
      }))
      .filter((x) => all || x.status !== 'ok');
  }

  function itemsOf(locationId: number, lang: Locale): Item[] {
    const titleFormat = locations().getRow(locationId)?.title_format;
    return (
      db.prepare('SELECT * FROM item WHERE location_id = ? ORDER BY type, title COLLATE NOCASE').all(locationId) as ItemRow[]
    ).map((r) => toItem(r, lang, titleFormat));
  }

  function titleFor(type: string, data: ItemData, locationId: number): string {
    return catalog.title(type, data, locations().getRow(locationId)?.title_format);
  }

  function index(id: number): void {
    const r = db.prepare('SELECT id, type, title, data FROM item WHERE id = ?').get(id) as ItemRow | undefined;
    db.prepare('DELETE FROM item_fts WHERE rowid = ?').run(id);
    if (r) {
      db.prepare('INSERT INTO item_fts (rowid, title, body) VALUES (?, ?, ?)').run(
        r.id,
        r.title,
        catalog.searchText(r.type, JSON.parse(r.data) as ItemData),
      );
    }
  }

  /** Re-renders titles and the search index (after catalog or title format changes). */
  function refreshTitles(where = '1', params: unknown[] = []): number {
    const rows = db.prepare(`SELECT id, type, location_id, data FROM item WHERE ${where}`).all(...params) as ItemRow[];
    const update = db.prepare('UPDATE item SET title = ? WHERE id = ?');
    db.transaction(() => {
      for (const r of rows) {
        if (!catalog.get(r.type)) continue;
        update.run(titleFor(r.type, JSON.parse(r.data) as ItemData, r.location_id), r.id);
        index(r.id);
      }
    })();
    return rows.length;
  }

  function getRow(user: Actor, id: number): ItemRow {
    const r = db.prepare('SELECT * FROM item WHERE id = ?').get(id) as ItemRow | undefined;
    if (!r || !canSee(visibleLocationIds(db, user), r.location_id)) throw notFound('item.notFound');
    return r;
  }

  function get(user: Actor, id: number): ItemDetail {
    const r = getRow(user, id);
    const loc = locations().getRow(r.location_id)!;
    return {
      ...toItem(r, user.lang, loc.title_format),
      location: { id: loc.id, name: loc.name, shortName: loc.short_name },
      path: locations().ancestors(loc.id),
    };
  }

  /** Throws unless `type` may be stored at `locationId` and the user can see the location. */
  function checkPlacement(user: Actor, type: string, locationId: number): void {
    if (!locations().getRow(locationId) || !canSee(visibleLocationIds(db, user), locationId)) {
      throw invalid('location.notFound', {}, [fieldError('locationId', 'location.notFound')]);
    }
    const allowed = locations().effectiveAllowedTypes(locationId);
    if (!catalog.isAllowed(type, allowed)) {
      throw allowed.length
        ? invalid('item.typeNotAllowed', { allowed: allowed.join(', ') }, [
            fieldError('type', 'item.typeNotAllowed', { allowed: allowed.join(', ') }),
          ])
        : invalid('item.noItemsHere', {}, [fieldError('type', 'item.noItemsHere')]);
    }
  }

  function validateData(type: string, data: ItemData | undefined): ItemData {
    const r = catalog.validate(type, data);
    if (!r.ok) throw invalid('item.invalidData', {}, r.errors);
    return r.data;
  }

  function parseCount(v: unknown, field: string): number {
    const n = v === undefined || v === null || v === '' ? 0 : Number(v);
    if (!Number.isInteger(n) || n < 0) throw invalid('item.quantityInvalid', {}, [fieldError(field, 'item.quantityInvalid')]);
    return n;
  }

  const parseMinStock = (v: unknown): number | null =>
    v === undefined || v === null || v === '' ? null : parseCount(v, 'minStock');

  function create(user: Actor, input: ItemInput, eventId: number | null = null): ItemDetail {
    const type = String(input.type ?? '');
    const locationId = Number(input.locationId);
    checkPlacement(user, type, locationId);
    const data = validateData(type, input.data);
    const quantity = parseCount(input.quantity, 'quantity');
    const minStock = parseMinStock(input.minStock);
    const expires = input.expires ? parseDate(input.expires) : null;
    if (expires && !tracksExpiry(type)) throw invalid('item.noExpiry', {}, [fieldError('expires', 'item.noExpiry')]);
    const id = db.transaction(() => {
      const id = Number(
        db
          .prepare(
            `INSERT INTO item (type, location_id, title, data, quantity, min_stock, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(type, locationId, titleFor(type, data, locationId), JSON.stringify(data), quantity, minStock, user.id)
          .lastInsertRowid,
      );
      db.prepare(
        `INSERT INTO stock_movement (item_id, delta, reason, to_location_id, note, user_id, event_id) VALUES (?, ?, 'create', ?, ?, ?, ?)`,
      ).run(id, quantity, locationId, input.note ?? null, user.id, eventId);
      if (expires) addLot(id, expires, quantity);
      index(id);
      return id;
    })();
    return get(user, id);
  }

  /** Changes data, type or minimum stock. Quantity only changes through stock movements. */
  function update(user: Actor, id: number, input: ItemInput): ItemDetail {
    const r = getRow(user, id);
    const type = input.type !== undefined ? String(input.type) : r.type;
    if (type !== r.type) checkPlacement(user, type, r.location_id);
    const data = validateData(type, input.data !== undefined ? input.data : (JSON.parse(r.data) as ItemData));
    const minStock = input.minStock !== undefined ? parseMinStock(input.minStock) : r.min_stock;
    db.transaction(() => {
      db.prepare('UPDATE item SET type = ?, data = ?, title = ?, min_stock = ?, updated_at = ? WHERE id = ?').run(
        type,
        JSON.stringify(data),
        titleFor(type, data, r.location_id),
        minStock,
        nowIso(),
        id,
      );
      if (!tracksExpiry(type)) db.prepare('DELETE FROM item_lot WHERE item_id = ?').run(id);
      index(id);
    })();
    return get(user, id);
  }

  function remove(user: Actor, id: number): void {
    getRow(user, id);
    db.transaction(() => {
      db.prepare('DELETE FROM item WHERE id = ?').run(id);
      db.prepare('DELETE FROM item_fts WHERE rowid = ?').run(id);
    })();
  }

  /** Free-text search and filtering, restricted to visible locations. */
  function search(user: Actor, { q, type, low, limit = 200 }: SearchQuery = {}): ItemWithLocation[] {
    const f = visibleFilter(visibleLocationIds(db, user), 'i.location_id');
    const where = [f.sql];
    const params = [...f.params];
    let from = 'item i';
    let order = 'i.title COLLATE NOCASE';

    const match = ftsQuery(q);
    if (match) {
      from = 'item_fts JOIN item i ON i.id = item_fts.rowid';
      where.push('item_fts MATCH ?');
      params.push(match);
      order = 'bm25(item_fts, 5, 1), i.title COLLATE NOCASE';
    }
    if (type) {
      where.push('i.type IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(catalog.descendants(type)));
    }
    if (low) {
      const minByType = Object.fromEntries([...catalog.types.values()].map((t) => [t.name, t.minStock]));
      where.push('i.quantity < COALESCE(i.min_stock, (SELECT value FROM json_each(?) WHERE key = i.type))');
      params.push(JSON.stringify(minByType));
    }
    const rows = db
      .prepare(
        `SELECT i.*, l.name AS location_name, l.short_name AS location_short_name, l.title_format AS location_title_format
         FROM ${from} JOIN location l ON l.id = i.location_id
         WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ?`,
      )
      .all(...params, Math.min(Number(limit) || 200, 100000)) as Array<
      ItemRow & { location_name: string; location_short_name: string | null; location_title_format: string | null }
    >;
    return rows.map((r) => ({
      ...toItem(r, user.lang, r.location_title_format),
      location: { id: r.location_id, name: r.location_name, shortName: r.location_short_name },
    }));
  }

  return {
    toItem,
    itemsOf,
    titleFor,
    index,
    refreshTitles,
    getRow,
    get,
    checkPlacement,
    validateData,
    create,
    update,
    remove,
    search,
    tracksExpiry,
    addLot,
    consumeLots,
    setLots,
    expiring,
  };
}

/**
 * Free text -> FTS5 query. Every word must match. Words starting with a digit
 * (4k7, 0805, 10) match exactly, others as a prefix.
 */
export function ftsQuery(q: string | undefined): string | null {
  const tokens = String(q ?? '')
    .split(/[\s"*()^:+-]+/)
    .map((t) => t.replace(/[^\p{L}\p{N}.µΩ]/gu, '').replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);
  if (!tokens.length) return null;
  return tokens.map((t) => (/^\d/.test(t) ? `"${t}"` : `"${t}"*`)).join(' ');
}
