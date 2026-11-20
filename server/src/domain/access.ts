// Location visibility: admins see everything; users see the locations granted
// to them in location_access together with each granted location's subtree.

import type { Db } from '../db/database.ts';
import { isAdmin, type Actor } from '@stash/shared/model';

/** Visible location ids, or null meaning "all" (admin). */
export type Visibility = Set<number> | null;

export function visibleLocationIds(db: Db, user: Actor): Visibility {
  if (isAdmin(user)) return null;
  const rows = db
    .prepare(
      `WITH RECURSIVE v(id) AS (
         SELECT location_id FROM location_access WHERE user_id = ?
         UNION SELECT l.id FROM location l JOIN v ON l.parent_id = v.id
       ) SELECT id FROM v`,
    )
    .all(user.id) as Array<{ id: number }>;
  return new Set(rows.map((r) => r.id));
}

export const canSee = (visible: Visibility, locationId: number): boolean => visible === null || visible.has(locationId);

/** SQL condition (and its parameter) restricting `column` to visible locations. */
export function visibleFilter(visible: Visibility, column: string): { sql: string; params: unknown[] } {
  if (visible === null) return { sql: '1', params: [] };
  return { sql: `${column} IN (SELECT value FROM json_each(?))`, params: [JSON.stringify([...visible])] };
}
