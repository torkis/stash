// CSV export and import of items and locations.
//
// Items CSV: id, type, location, location_id, quantity, min_stock, title,
// followed by the item types' field keys (value, package, ...).
//   - with id: update; only columns present in the CSV change (empty cell
//     clears the field). Without id: new item.
//   - location: path "Parts / SMD resistors"; location_id takes precedence.
//   - quantity changes are logged as corrections tied to one import event.
//   - title: informational, ignored on import.
//
// Locations CSV: id, path, name, short_name, allowed_types ("A; B"), title_format, note.
//
// An import always runs in one transaction; a preview (dryRun) rolls it back
// at the end, so the preview shows exactly what a real import would do.

import { nowIso, type Db } from '../db/database.ts';
import type { Catalog, FieldDef, ItemData } from '../catalog/catalog.ts';
import { formatSi } from '../catalog/si.ts';
import { AppError, forbidden, invalid } from '../errors.ts';
import { message, type Params } from '../messages.ts';

/** A message in the acting user's language. */
const say = (user: Actor, code: string, params: Params = {}): string => message(code, params, user.lang);
import { canSee, visibleLocationIds } from '../domain/access.ts';
import type { Items, ItemRow } from '../domain/items.ts';
import { labelText, type Locations, type LocationInput } from '../domain/locations.ts';
import type { Stock } from '../domain/stock.ts';
import {
  isAdmin,
  type ImportAction,
  type ImportReport,
  type ImportRow,
  type StubLocation,
  type TreeLocation,
  type Actor,
} from '@stash/shared/model';
import { parseCsvRecords, toCsv } from './csv.ts';

const ITEM_BASE = ['id', 'type', 'location', 'location_id', 'quantity', 'min_stock', 'title'];
const LOCATION_COLUMNS = ['id', 'path', 'name', 'short_name', 'allowed_types', 'title_format', 'note'];

class Rollback extends Error {}

export interface ItemImportOptions {
  dryRun?: boolean;
  createLocations?: boolean;
  event?: string | null;
}

export type Transfer = ReturnType<typeof createTransfer>;

export function createTransfer(
  db: Db,
  catalog: Catalog,
  {
    items,
    locations,
    stock,
    updateLocation,
  }: {
    items: Items;
    locations: Locations;
    stock: Stock;
    updateLocation: (user: Actor, id: number, input: LocationInput) => void;
  },
) {
  /** All field keys of the given types, in catalog order. */
  function fieldColumns(typeNames: string[]): string[] {
    const cols: string[] = [];
    for (const name of typeNames) {
      for (const key of catalog.get(name)?.fields.keys() ?? []) if (!cols.includes(key)) cols.push(key);
    }
    return cols;
  }

  function cell(field: FieldDef | undefined, v: unknown): string {
    if (v === undefined || v === null) return '';
    if (field?.type === 'si') return formatSi(v, '', field.unit);
    return String(v);
  }

  // --- export ---------------------------------------------------------------

  function exportItems(user: Actor, filter: { q?: string; type?: string; low?: boolean } = {}): string {
    const list = items.search(user, { ...filter, limit: 100000 });
    const used = new Set(list.map((i) => i.type));
    const header = [...ITEM_BASE, ...fieldColumns([...catalog.types.keys()].filter((t) => used.has(t)))];
    const paths = new Map<number, string>();
    const rows = list.map((it) => {
      if (!paths.has(it.locationId)) paths.set(it.locationId, locations.path(it.locationId));
      const t = catalog.get(it.type);
      const row: Record<string, unknown> = {
        id: it.id,
        type: it.type,
        location: paths.get(it.locationId),
        location_id: it.locationId,
        quantity: it.quantity,
        min_stock: it.ownMinStock ?? '',
        title: it.title,
      };
      for (const [k, v] of Object.entries(it.data)) row[k] = cell(t?.fields.get(k), v);
      return row;
    });
    return toCsv(header, rows);
  }

  function exportLocations(user: Actor): string {
    const rows = locations
      .tree(user)
      .filter((l): l is TreeLocation => !(l as StubLocation).stub)
      .map((l) => ({
        id: l.id,
        path: locations.path(l.id),
        // line breaks as \n, so every location stays on one spreadsheet row
        name: l.name.replace(/\n/g, '\\n'),
        short_name: (l.shortName ?? '').replace(/\n/g, '\\n'),
        allowed_types: l.allowedTypes.join('; '),
        title_format: l.titleFormat ?? '',
        note: l.note ?? '',
      }))
      .sort((a, b) => a.path.localeCompare(b.path, user.lang));
    return toCsv(LOCATION_COLUMNS, rows);
  }

  // --- locations by path ----------------------------------------------------

  /** Path -> location id; with `create`, missing locations (and parents) are created. */
  function resolvePath(path: string, create: boolean, created: Set<number>): { id: number } | { error: string; params: Params } {
    const parts = String(path)
      .split('/')
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) return { error: 'import.emptyPath', params: {} };
    let parentId: number | null = null;
    for (const name of parts) {
      const matches = db
        .prepare("SELECT id FROM location WHERE parent_id IS ? AND replace(name, char(10), ' ') = ? COLLATE NOCASE")
        .all(parentId, name) as Array<{
        id: number;
      }>;
      if (matches.length > 1) return { error: 'import.locationAmbiguous', params: { name } };
      if (matches.length === 1) {
        parentId = matches[0]!.id;
        continue;
      }
      if (!create) return { error: 'import.locationNotFound', params: { path: parts.join(' / ') } };
      parentId = Number(db.prepare('INSERT INTO location (parent_id, name) VALUES (?, ?)').run(parentId, name).lastInsertRowid);
      created.add(parentId);
    }
    return { id: parentId! };
  }

  function addAllowedType(locationId: number, type: string): void {
    const row = locations.getRow(locationId)!;
    const allowed = JSON.parse(row.allowed_types) as string[];
    if (!allowed.includes(type)) {
      allowed.push(type);
      db.prepare('UPDATE location SET allowed_types = ? WHERE id = ?').run(JSON.stringify(allowed), locationId);
    }
  }

  // --- item import ----------------------------------------------------------

  function importItems(
    user: Actor,
    csvText: string,
    { dryRun = true, createLocations = false, event }: ItemImportOptions = {},
  ): ImportReport {
    if (createLocations && !isAdmin(user)) throw forbidden('import.createLocationsAdminOnly');
    const { header, records } = parseCsvRecords(csvText);
    if (!header.includes('type') && !header.includes('id')) throw invalid('import.missingColumns');
    const allFieldKeys = new Set([...catalog.types.values()].flatMap((t) => [...t.fields.keys()]));
    const unknownColumns = header.filter((h) => !ITEM_BASE.includes(h) && !allFieldKeys.has(h));
    const eventName =
      String(event ?? '').trim() || say(user, 'import.defaultEvent', { date: new Date().toLocaleString(user.lang) });

    const rows: ImportRow[] = [];
    const created = new Set<number>();
    let eventId: number | null = null;
    // the name is never empty, so an event id is always returned
    const ev = () => (eventId ??= stock.resolveEvent(user, { event: eventName })!);
    let createdLocations: Array<{ id: number; path: string }> = [];

    runInTransaction(dryRun, () => {
      for (const rec of records) rows.push(importItemRow(user, header, rec, { createLocations, created, ev }));
      createdLocations = [...created].map((id) => ({ id, path: locations.path(id) }));
    });
    return { dryRun, summary: summarize(rows), rows, createdLocations, event: eventId ? eventName : null, unknownColumns };
  }

  function importItemRow(
    user: Actor,
    header: string[],
    { line, values }: { line: number; values: Record<string, string> },
    ctx: { createLocations: boolean; created: Set<number>; ev: () => number },
  ): ImportRow {
    const out: ImportRow = { line, action: 'error', id: null, title: null, errors: [], changes: [] };
    const fail = (code: string, params: Params = {}) => {
      out.errors.push(say(user, code, params));
      return out;
    };
    const visible = visibleLocationIds(db, user);

    let existing: ItemRow | null = null;
    if (values.id) {
      const id = Number(values.id);
      existing = Number.isInteger(id)
        ? ((db.prepare('SELECT * FROM item WHERE id = ?').get(id) as ItemRow | undefined) ?? null)
        : null;
      if (!existing || !canSee(visible, existing.location_id)) return fail('import.itemNotFound', { id: values.id });
      out.id = existing.id;
    }

    const type = values.type || existing?.type;
    if (!type) return fail('import.typeMissing');
    if (!catalog.get(type)) return fail('import.typeUnknown', { type });
    if (!catalog.isConcrete(type)) return fail('import.typeAbstract', { type });
    const t = catalog.get(type)!;

    let locationId = existing?.location_id ?? null;
    if (values.location_id) {
      locationId = Number(values.location_id);
      if (!locations.getRow(locationId)) return fail('import.locationIdNotFound', { id: values.location_id });
    } else if (values.location) {
      const res = resolvePath(values.location, ctx.createLocations, ctx.created);
      if ('error' in res) {
        return res.error === 'import.locationNotFound' && !ctx.createLocations
          ? fail('import.locationNotFoundCreatable', res.params)
          : fail(res.error, res.params);
      }
      locationId = res.id;
    }
    if (!locationId) return fail('import.locationMissing');
    if (!canSee(visibleLocationIds(db, user), locationId)) return fail('import.locationForbidden');
    if (ctx.created.has(locationId)) addAllowedType(locationId, type);
    const allowed = locations.effectiveAllowedTypes(locationId);
    if (!catalog.isAllowed(type, allowed)) {
      return fail('import.typeNotAllowedHere', {
        type: catalog.label(type, user.lang),
        path: locations.path(locationId),
        allowed: allowed.join(', '),
      });
    }

    // data: start from the stored values, CSV columns override
    const stored = existing ? (JSON.parse(existing.data) as ItemData) : {};
    const data: ItemData = {};
    if (existing) for (const [k, v] of Object.entries(stored)) if (t.fields.has(k)) data[k] = v;
    for (const col of header) {
      if (ITEM_BASE.includes(col)) continue;
      const v = values[col] ?? '';
      if (t.fields.has(col)) {
        if (v === '') delete data[col];
        else data[col] = v;
      } else if (v !== '') {
        out.errors.push(say(user, 'import.columnNotInType', { column: col, type: catalog.label(type, user.lang), value: v }));
      }
    }
    const valid = catalog.validate(type, data);
    if (!valid.ok) {
      for (const e of valid.errors) {
        out.errors.push(
          e.field
            ? say(user, 'import.fieldError', {
                field: catalog.fieldLabel(type, e.field, user.lang),
                message: message(e.code, e.params, user.lang),
              })
            : say(user, e.code, e.params),
        );
      }
    }

    let quantity = existing ? existing.quantity : 0;
    if (header.includes('quantity') && values.quantity) {
      const q = Number(values.quantity);
      if (!Number.isInteger(q) || q < 0) out.errors.push(say(user, 'import.badQuantity', { value: values.quantity }));
      else quantity = q;
    }
    let minStock = existing ? existing.min_stock : null;
    if (header.includes('min_stock')) {
      if (!values.min_stock) minStock = null;
      else {
        const m = Number(values.min_stock);
        if (!Number.isInteger(m) || m < 0) out.errors.push(say(user, 'import.badMinStock', { value: values.min_stock }));
        else minStock = m;
      }
    }
    if (out.errors.length || !valid.ok) return out;

    const title = catalog.title(type, valid.data, locations.getRow(locationId)?.title_format);
    out.title = title;

    if (!existing) {
      const id = Number(
        db
          .prepare(
            `INSERT INTO item (type, location_id, title, data, quantity, min_stock, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(type, locationId, title, JSON.stringify(valid.data), quantity, minStock, user.id).lastInsertRowid,
      );
      db.prepare(
        `INSERT INTO stock_movement (item_id, delta, reason, to_location_id, user_id, event_id) VALUES (?, ?, 'create', ?, ?, ?)`,
      ).run(id, quantity, locationId, user.id, ctx.ev());
      items.index(id);
      out.id = id;
      out.action = 'create';
      return out;
    }

    for (const key of new Set([...Object.keys(stored), ...Object.keys(valid.data)])) {
      if (JSON.stringify(stored[key]) !== JSON.stringify(valid.data[key])) {
        const f = t.fields.get(key) ?? catalog.get(existing.type)?.fields.get(key);
        out.changes.push(
          say(user, 'change.field', {
            field: catalog.fieldLabel(t.fields.has(key) ? type : existing.type, key, user.lang),
            from: cell(f, stored[key]),
            to: cell(f, valid.data[key]),
          }),
        );
      }
    }
    if (type !== existing.type) out.changes.push(say(user, 'change.type', { from: existing.type, to: type }));
    if (minStock !== existing.min_stock)
      out.changes.push(say(user, 'change.minStock', { from: existing.min_stock, to: minStock }));
    if (locationId !== existing.location_id) {
      out.changes.push(
        say(user, 'change.location', { from: locations.path(existing.location_id), to: locations.path(locationId) }),
      );
    }
    if (quantity !== existing.quantity) out.changes.push(say(user, 'change.quantity', { from: existing.quantity, to: quantity }));

    if (!out.changes.length) {
      out.action = 'unchanged';
      return out;
    }
    db.prepare(
      'UPDATE item SET type = ?, location_id = ?, title = ?, data = ?, min_stock = ?, quantity = ?, updated_at = ? WHERE id = ?',
    ).run(type, locationId, title, JSON.stringify(valid.data), minStock, quantity, nowIso(), existing.id);
    if (locationId !== existing.location_id) {
      db.prepare(
        `INSERT INTO stock_movement (item_id, delta, reason, from_location_id, to_location_id, user_id, event_id) VALUES (?, 0, 'move', ?, ?, ?, ?)`,
      ).run(existing.id, existing.location_id, locationId, user.id, ctx.ev());
    }
    if (quantity !== existing.quantity) {
      db.prepare(
        `INSERT INTO stock_movement (item_id, delta, reason, from_location_id, note, user_id, event_id) VALUES (?, ?, 'correction', ?, ?, ?, ?)`,
      ).run(existing.id, quantity - existing.quantity, locationId, say(user, 'import.movementNote'), user.id, ctx.ev());
      if (quantity < existing.quantity) items.consumeLots(existing.id, existing.quantity - quantity);
    }
    items.index(existing.id);
    out.action = 'update';
    return out;
  }

  // --- location import (admin) ----------------------------------------------

  function importLocations(user: Actor, csvText: string, { dryRun = true }: { dryRun?: boolean } = {}): ImportReport {
    if (!isAdmin(user)) throw forbidden('auth.adminOnly');
    const { header, records } = parseCsvRecords(csvText);
    if (!header.includes('id') && !header.includes('path')) throw invalid('import.missingLocationColumns');
    const rows: ImportRow[] = [];
    const created = new Set<number>();

    runInTransaction(dryRun, () => {
      for (const { line, values } of records) {
        const out: ImportRow = { line, action: 'error', id: null, title: null, errors: [], changes: [] };
        rows.push(out);
        let id = values.id ? Number(values.id) : null;
        let row = id ? locations.getRow(id) : undefined;
        let action: ImportAction | null = null;
        if (values.id && !row) {
          out.errors.push(say(user, 'import.locationIdNotFound', { id: values.id }));
          continue;
        }
        if (!row) {
          const res = resolvePath(values.path ?? '', true, created);
          if ('error' in res) {
            out.errors.push(say(user, res.error, res.params));
            continue;
          }
          id = res.id;
          row = locations.getRow(id)!;
          if (created.has(id)) action = 'create';
        }
        out.id = id;
        const update: LocationInput = {};
        if (header.includes('name') && labelText(values.name) && labelText(values.name) !== row.name) update.name = values.name;
        if (header.includes('short_name') && (labelText(values.short_name) || null) !== row.short_name)
          update.shortName = values.short_name ?? null;
        if (header.includes('title_format') && (values.title_format || null) !== row.title_format)
          update.titleFormat = values.title_format ?? null;
        if (header.includes('note') && (values.note || null) !== row.note) update.note = values.note ?? null;
        if (header.includes('allowed_types')) {
          const list = (values.allowed_types ?? '')
            .split(/[;,]/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (JSON.stringify(list) !== row.allowed_types) update.allowedTypes = list;
        }
        try {
          if (Object.keys(update).length) {
            for (const [k, v] of Object.entries(update))
              out.changes.push(`${k}: ${v === '' || v === null ? '—' : Array.isArray(v) ? v.join(', ') : v}`);
            updateLocation(user, id!, update);
          }
        } catch (e) {
          if (!(e instanceof AppError)) throw e;
          const body = e.toBody(user.lang);
          out.errors.push(body.fieldErrors?.map((x) => x.message).join('; ') || body.error.message);
        }
        out.title = locations.path(id!);
        out.action = out.errors.length ? 'error' : (action ?? (out.changes.length ? 'update' : 'unchanged'));
      }
    });
    return { dryRun, summary: summarize(rows), rows };
  }

  function runInTransaction(dryRun: boolean, fn: () => void): void {
    try {
      db.transaction(() => {
        fn();
        if (dryRun) throw new Rollback();
      })();
    } catch (e) {
      if (!(e instanceof Rollback)) throw e;
    }
  }

  return { exportItems, exportLocations, importItems, importLocations };
}

function summarize(rows: ImportRow[]): Record<ImportAction, number> {
  const s: Record<ImportAction, number> = { create: 0, update: 0, unchanged: 0, error: 0 };
  for (const r of rows) s[r.action]++;
  return s;
}
