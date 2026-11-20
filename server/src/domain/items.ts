import { nowIso, type Db } from '../db/database.ts';
import type { Catalog, ItemData } from '../catalog/catalog.ts';
import { DEFAULT_LOCALE, type Locale } from '@stash/shared/i18n';
import { invalid, notFound, fieldError } from '../errors.ts';
import { canSee, visibleFilter, visibleLocationIds } from './access.ts';
import type { Locations } from './locations.ts';
import type { Item, ItemDetail, ItemWithLocation, Actor } from '@stash/shared/model';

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
}

export interface SearchQuery {
  q?: string;
  type?: string;
  low?: boolean;
  limit?: number;
}

export type Items = ReturnType<typeof createItems>;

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
      title: lang === DEFAULT_LOCALE ? r.title : catalog.title(r.type, data, titleFormat, lang),
      data,
      quantity: r.quantity,
      minStock,
      ownMinStock: r.min_stock,
      low: minStock !== null && r.quantity < minStock,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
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
