import { nowIso, type Db } from '../db/database.ts';
import type { Catalog } from '../catalog/catalog.ts';
import type { Locale } from '@stash/shared/i18n';
import { forbidden, invalid, notFound, fieldError } from '../errors.ts';
import { canSee, visibleLocationIds } from './access.ts';
import {
  isAdmin,
  type Item,
  type Location,
  type LocationDetail,
  type LocationRef,
  type StubLocation,
  type TreeLocation,
  type Actor,
} from '@stash/shared/model';

export const PATH_SEPARATOR = ' / ';

export interface LocationRow {
  id: number;
  parent_id: number | null;
  name: string;
  short_name: string | null;
  allowed_types: string;
  title_format: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocationInput {
  name?: string;
  shortName?: string | null;
  parentId?: number | null;
  allowedTypes?: string[];
  titleFormat?: string | null;
  note?: string | null;
}

export function toLocation(r: LocationRow): Location {
  return {
    id: r.id,
    parentId: r.parent_id,
    name: r.name,
    shortName: r.short_name,
    allowedTypes: JSON.parse(r.allowed_types) as string[],
    titleFormat: r.title_format,
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export type Locations = ReturnType<typeof createLocations>;

export function createLocations(db: Db, catalog: Catalog, deps: { itemsOf: (locationId: number, lang: Locale) => Item[] }) {
  const getRow = (id: number) => db.prepare('SELECT * FROM location WHERE id = ?').get(id) as LocationRow | undefined;

  /** Ancestors from the root down (excluding the location itself). */
  function ancestors(id: number): LocationRef[] {
    return db
      .prepare(
        `WITH RECURSIVE a(id, parent_id, name, short_name, depth) AS (
           SELECT id, parent_id, name, short_name, 0 FROM location WHERE id = (SELECT parent_id FROM location WHERE id = ?)
           UNION ALL SELECT l.id, l.parent_id, l.name, l.short_name, a.depth + 1 FROM location l JOIN a ON l.id = a.parent_id
         ) SELECT id, name, short_name AS shortName FROM a ORDER BY depth DESC`,
      )
      .all(id) as LocationRef[];
  }

  /** "Parts / SMD resistors" */
  function path(id: number): string {
    const row = getRow(id);
    if (!row) return `#${id}`;
    return [...ancestors(id).map((a) => a.name), row.name].map(oneLine).join(PATH_SEPARATOR);
  }

  /** The first non-empty allowed_types walking up the tree. */
  function effectiveAllowedTypes(id: number): string[] {
    let row = getRow(id);
    while (row) {
      const allowed = JSON.parse(row.allowed_types) as string[];
      if (allowed.length) return allowed;
      row = row.parent_id ? getRow(row.parent_id) : undefined;
    }
    return [];
  }

  /**
   * The tree as the user sees it: visible locations in full, their invisible
   * ancestors as name-only stubs so navigation still works.
   */
  function tree(user: Actor): Array<TreeLocation | StubLocation> {
    const all = db.prepare('SELECT * FROM location ORDER BY name COLLATE NOCASE').all() as LocationRow[];
    const counts = new Map(
      (
        db.prepare('SELECT location_id, COUNT(*) AS n FROM item GROUP BY location_id').all() as Array<{
          location_id: number;
          n: number;
        }>
      ).map((r) => [r.location_id, r.n]),
    );
    const visible = visibleLocationIds(db, user);
    const byId = new Map(all.map((r) => [r.id, r]));
    const stubs = new Set<number>();
    if (visible !== null) {
      for (const id of visible) {
        let p = byId.get(id)?.parent_id;
        while (p && !visible.has(p)) {
          stubs.add(p);
          p = byId.get(p)?.parent_id;
        }
      }
    }
    return all
      .filter((r) => visible === null || visible.has(r.id) || stubs.has(r.id))
      .map((r): TreeLocation | StubLocation =>
        stubs.has(r.id)
          ? { id: r.id, parentId: r.parent_id, name: r.name, stub: true }
          : { ...toLocation(r), itemCount: counts.get(r.id) ?? 0 },
      );
  }

  function access(id: number): Array<{ id: number; username: string }> {
    return db
      .prepare(
        `SELECT u.id, u.username FROM location_access a JOIN user u ON u.id = a.user_id
         WHERE a.location_id = ? ORDER BY u.username`,
      )
      .all(id) as Array<{ id: number; username: string }>;
  }

  function get(user: Actor, id: number): LocationDetail {
    const row = getRow(id);
    const visible = visibleLocationIds(db, user);
    if (!row || !canSee(visible, id)) throw notFound('location.notFound');
    const children = (
      db.prepare('SELECT * FROM location WHERE parent_id = ? ORDER BY name COLLATE NOCASE').all(id) as LocationRow[]
    ).map(toLocation);
    const allowed = effectiveAllowedTypes(id);
    return {
      ...toLocation(row),
      path: ancestors(id).map((a) => (canSee(visible, a.id) ? a : { ...a, stub: true })),
      children,
      items: deps.itemsOf(id, user.lang),
      effectiveAllowedTypes: allowed,
      // for the type picker of "new item"
      creatableTypes: [...new Set(allowed.flatMap((t) => catalog.descendants(t)))].filter((t) => catalog.isConcrete(t)),
      access: isAdmin(user) ? access(id) : undefined,
    };
  }

  function clean(input: LocationInput, existing: LocationRow | null): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (input.name !== undefined || !existing) {
      out.name = labelText(input.name);
      if (!out.name) throw invalid('location.nameRequired', {}, [fieldError('name', 'field.required')]);
    }
    if (input.shortName !== undefined) out.short_name = labelText(input.shortName) || null;
    if (input.titleFormat !== undefined) out.title_format = String(input.titleFormat ?? '').trim() || null;
    if (input.note !== undefined) out.note = String(input.note ?? '').trim() || null;
    if (input.allowedTypes !== undefined) {
      const list = (Array.isArray(input.allowedTypes) ? input.allowedTypes : []).map(String);
      const unknown = list.filter((t) => !catalog.get(t));
      if (unknown.length) {
        throw invalid('location.unknownTypes', { types: unknown.join(', ') }, [
          fieldError('allowedTypes', 'location.unknownTypes', { types: unknown.join(', ') }),
        ]);
      }
      out.allowed_types = JSON.stringify([...new Set(list)]);
    }
    if (input.parentId !== undefined) {
      const parentId = input.parentId === null ? null : Number(input.parentId);
      if (parentId !== null && !getRow(parentId)) {
        throw invalid('location.parentNotFound', {}, [fieldError('parentId', 'location.parentNotFound')]);
      }
      if (existing && parentId !== null && (parentId === existing.id || ancestors(parentId).some((a) => a.id === existing.id))) {
        throw invalid('location.cycle', {}, [fieldError('parentId', 'location.cycle')]);
      }
      out.parent_id = parentId;
    }
    return out;
  }

  function create(user: Actor, input: LocationInput): LocationDetail {
    if (!isAdmin(user)) throw forbidden('auth.adminOnly');
    const v = clean(input, null);
    const cols = Object.keys(v);
    const { lastInsertRowid } = db
      .prepare(`INSERT INTO location (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
      .run(...cols.map((c) => v[c]));
    return get(user, Number(lastInsertRowid));
  }

  /** Returns true if the title format changed (item titles must be re-rendered). */
  function update(user: Actor, id: number, input: LocationInput): { detail: () => LocationDetail; titleFormatChanged: boolean } {
    if (!isAdmin(user)) throw forbidden('auth.adminOnly');
    const existing = getRow(id);
    if (!existing) throw notFound('location.notFound');
    const v = clean(input, existing);
    const cols = Object.keys(v);
    if (cols.length) {
      db.prepare(`UPDATE location SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(
        ...cols.map((c) => v[c]),
        nowIso(),
        id,
      );
    }
    return { detail: () => get(user, id), titleFormatChanged: 'title_format' in v };
  }

  function remove(user: Actor, id: number): void {
    if (!isAdmin(user)) throw forbidden('auth.adminOnly');
    if (!getRow(id)) throw notFound('location.notFound');
    if (db.prepare('SELECT 1 FROM location WHERE parent_id = ?').get(id)) throw invalid('location.hasChildren');
    if (db.prepare('SELECT 1 FROM item WHERE location_id = ?').get(id)) throw invalid('location.hasItems');
    db.prepare('DELETE FROM location WHERE id = ?').run(id);
  }

  /** Replaces the users directly granted access to a location (admin). */
  function setAccess(user: Actor, id: number, userIds: number[]): Array<{ id: number; username: string }> {
    if (!isAdmin(user)) throw forbidden('auth.adminOnly');
    if (!getRow(id)) throw notFound('location.notFound');
    const ids = [...new Set(userIds.map(Number))];
    db.transaction(() => {
      db.prepare('DELETE FROM location_access WHERE location_id = ?').run(id);
      const insert = db.prepare('INSERT INTO location_access (location_id, user_id, granted_by) VALUES (?, ?, ?)');
      for (const uid of ids) {
        if (!db.prepare('SELECT 1 FROM user WHERE id = ?').get(uid)) throw invalid('user.notFound');
        insert.run(id, uid, user.id);
      }
    })();
    return access(id);
  }

  return { getRow, ancestors, path, effectiveAllowedTypes, tree, get, create, update, remove, setAccess };
}

/**
 * Name or short name as stored: a line break (typed as `\n`) splits the text
 * on labels; each line is trimmed and empty lines are dropped.
 */
export function labelText(value: unknown): string {
  return String(value ?? '')
    .replace(/\\n/g, '\n')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

/** The text on one line (paths, CSV): line breaks become spaces. */
export const oneLine = (s: string): string => s.replace(/\n/g, ' ');
