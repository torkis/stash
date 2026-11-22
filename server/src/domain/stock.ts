// Stock changes, moves, the movement log and named events.

import { nowIso, type Db } from '../db/database.ts';
import { invalid, notFound, forbidden, fieldError } from '../errors.ts';
import { message } from '../messages.ts';
import { visibleFilter, visibleLocationIds } from './access.ts';
import { parseDate, type Items } from './items.ts';
import {
  isAdmin,
  type EventRef,
  type ItemDetail,
  type Movement,
  type MovementReason,
  type StockEvent,
  type StockEventDetail,
  type Actor,
} from '@stash/shared/model';

export interface StockInput {
  /** Add (positive) or take (negative). */
  delta?: number | string;
  /** Actual count from a stocktake (recorded as a correction). */
  set?: number | string | null;
  note?: string | null;
  /** Event name; reused if it exists (case-insensitive), created otherwise. */
  event?: string | null;
  eventId?: number | null;
  /** Expiry date (YYYY-MM-DD) of the pieces added, for types that track expiry. */
  expires?: string | null;
}

export interface EventInput {
  name?: string;
  note?: string | null;
}

export interface MovementQuery {
  itemId?: number;
  /** Movements that happened at this location (where the item was then). */
  locationId?: number;
  /** With locationId: also at the locations below it. */
  subtree?: boolean;
  eventId?: number;
  reason?: MovementReason;
  /** Only movements at or after this time (ISO). */
  since?: string;
  limit?: number;
  offset?: number;
}

export type Stock = ReturnType<typeof createStock>;

export function createStock(db: Db, items: Items) {
  /** Event by id or name; a new name creates the event. */
  function resolveEvent(user: Actor, { eventId, event }: { eventId?: number | null; event?: string | null }): number | null {
    if (eventId) {
      const e = db.prepare('SELECT id FROM stock_event WHERE id = ?').get(Number(eventId)) as { id: number } | undefined;
      if (!e) throw invalid('event.notFound', {}, [fieldError('event', 'event.notFound')]);
      return e.id;
    }
    const name = String(event ?? '').trim();
    if (!name) return null;
    const e = db.prepare('SELECT id FROM stock_event WHERE name = ? COLLATE NOCASE').get(name) as { id: number } | undefined;
    if (e) return e.id;
    return Number(db.prepare('INSERT INTO stock_event (name, created_by) VALUES (?, ?)').run(name, user.id).lastInsertRowid);
  }

  /** Events, most recently used first (event page, suggestions in the stock dialog). */
  function events(_user: Actor, { q, limit = 30 }: { q?: string; limit?: number } = {}): StockEvent[] {
    const where = q ? 'WHERE e.name LIKE ? OR e.note LIKE ?' : '';
    const params = q ? [`%${q}%`, `%${q}%`] : [];
    return db
      .prepare(
        `SELECT e.id, e.name, e.note, e.created_at AS createdAt, u.username AS createdBy,
                COUNT(m.id) AS movementCount, COALESCE(MAX(m.created_at), e.created_at) AS lastUsedAt
         FROM stock_event e LEFT JOIN stock_movement m ON m.event_id = e.id LEFT JOIN user u ON u.id = e.created_by
         ${where} GROUP BY e.id ORDER BY lastUsedAt DESC, e.id DESC LIMIT ?`,
      )
      .all(...params, Math.min(Number(limit) || 30, 500)) as StockEvent[];
  }

  interface EventRow {
    id: number;
    name: string;
    note: string | null;
    createdAt: string;
    createdById: number | null;
    createdBy: string | null;
  }

  function eventRow(id: number): EventRow {
    const e = db
      .prepare(
        `SELECT e.id, e.name, e.note, e.created_at AS createdAt, e.created_by AS createdById, u.username AS createdBy
         FROM stock_event e LEFT JOIN user u ON u.id = e.created_by WHERE e.id = ?`,
      )
      .get(id) as EventRow | undefined;
    if (!e) throw notFound('event.notFound');
    return e;
  }

  /** Admins and the creator may rename or delete an event. */
  const canEdit = (user: Actor, e: EventRow) => isAdmin(user) || e.createdById === user.id;

  const eventRef = (sql: string, id: number) => (db.prepare(sql).get(id) as EventRef | undefined) ?? null;

  function getEvent(user: Actor, id: number): StockEventDetail {
    const row = eventRow(id);
    const { createdById: _, ...e } = row;
    return {
      ...e,
      canEdit: canEdit(user, row),
      reverts: eventRef(
        'SELECT o.id, o.name FROM stock_event e JOIN stock_event o ON o.id = e.reverts_event_id WHERE e.id = ?',
        id,
      ),
      revertedBy: eventRef('SELECT id, name FROM stock_event WHERE reverts_event_id = ?', id),
      movements: movements(user, { eventId: id, limit: 1000 }),
    };
  }

  /**
   * Gives back every stock change of an event in a new event that points to it
   * ("<name> – visszavonás"). Moves are not undone. All or nothing: fails if
   * something added by the event has been used up since.
   */
  function revertEvent(user: Actor, id: number): StockEventDetail {
    const e = eventRow(id);
    if (!canEdit(user, e)) throw forbidden('event.forbidden');
    if (db.prepare('SELECT 1 FROM stock_event WHERE id = ? AND reverts_event_id IS NOT NULL').get(id))
      throw invalid('event.isReversal');
    if (db.prepare('SELECT 1 FROM stock_event WHERE reverts_event_id = ?').get(id)) throw invalid('event.alreadyReverted');
    // net change per item, over every movement (not only the visible ones)
    const nets = db
      .prepare(
        `SELECT item_id AS itemId, SUM(delta) AS net FROM stock_movement
         WHERE event_id = ? AND reason != 'move' GROUP BY item_id HAVING SUM(delta) != 0 ORDER BY MIN(id)`,
      )
      .all(id) as Array<{ itemId: number; net: number }>;
    if (!nets.length) throw invalid('event.nothingToRevert');

    let revId = 0;
    db.transaction(() => {
      const base = message('event.revertName', { name: e.name }, user.lang);
      let name = base;
      for (let n = 2; db.prepare('SELECT 1 FROM stock_event WHERE name = ? COLLATE NOCASE').get(name); n++)
        name = `${base} (${n})`;
      revId = Number(
        db.prepare('INSERT INTO stock_event (name, created_by, reverts_event_id) VALUES (?, ?, ?)').run(name, user.id, id)
          .lastInsertRowid,
      );
      for (const { itemId, net } of nets) {
        const r = items.getRow(user, itemId); // 404 for an item the user can't see: nothing is reverted
        if (r.quantity - net < 0) throw invalid('event.revertShort', { title: r.title, quantity: r.quantity, need: net });
        change(user, itemId, { delta: -net, eventId: revId });
      }
    })();
    return getEvent(user, revId);
  }

  /** Validated, trimmed name; must be unique (case-insensitive). */
  function eventName(name: unknown, exceptId?: number): string {
    const n = String(name ?? '').trim();
    if (!n) throw invalid('event.nameRequired', {}, [fieldError('name', 'event.nameRequired')]);
    const dup = db.prepare('SELECT id FROM stock_event WHERE name = ? COLLATE NOCASE AND id != ?').get(n, exceptId ?? 0);
    if (dup) throw invalid('event.nameTaken', { name: n }, [fieldError('name', 'event.nameTaken', { name: n })]);
    return n;
  }

  function createEvent(user: Actor, { name, note }: EventInput): StockEventDetail {
    const n = eventName(name);
    const id = Number(
      db.prepare('INSERT INTO stock_event (name, note, created_by) VALUES (?, ?, ?)').run(n, note?.trim() || null, user.id)
        .lastInsertRowid,
    );
    return getEvent(user, id);
  }

  function updateEvent(user: Actor, id: number, { name, note }: EventInput): StockEventDetail {
    const e = eventRow(id);
    if (!canEdit(user, e)) throw forbidden('event.forbidden');
    const n = name === undefined ? e.name : eventName(name, id);
    const nt = note === undefined ? e.note : note?.trim() || null;
    db.prepare('UPDATE stock_event SET name = ?, note = ? WHERE id = ?').run(n, nt, id);
    return getEvent(user, id);
  }

  /** Deletes the event; its movements stay in the log without it. */
  function deleteEvent(user: Actor, id: number): void {
    const e = eventRow(id);
    if (!canEdit(user, e)) throw forbidden('event.forbidden');
    // a reverted event and its reversal belong together; losing the link could revert twice
    if (
      db.prepare('SELECT 1 FROM stock_event WHERE (id = ? AND reverts_event_id IS NOT NULL) OR reverts_event_id = ?').get(id, id)
    )
      throw invalid('event.reversalLinked');
    db.transaction(() => {
      db.prepare('UPDATE stock_movement SET event_id = NULL WHERE event_id = ?').run(id);
      db.prepare('DELETE FROM stock_event WHERE id = ?').run(id);
    })();
  }

  function change(user: Actor, id: number, { delta, set, note, event, eventId, expires }: StockInput = {}): ItemDetail {
    const r = items.getRow(user, id);
    const date = expires ? parseDate(expires) : null;
    if (date && !items.tracksExpiry(r.type)) throw invalid('item.noExpiry', {}, [fieldError('expires', 'item.noExpiry')]);
    let d: number;
    let reason: 'add' | 'take' | 'correction';
    if (set !== undefined && set !== null && set !== '') {
      const target = Number(set);
      if (!Number.isInteger(target) || target < 0)
        throw invalid('item.quantityInvalid', {}, [fieldError('set', 'item.quantityInvalid')]);
      d = target - r.quantity;
      reason = 'correction';
    } else {
      d = Number(delta);
      if (!Number.isInteger(d) || d === 0) throw invalid('item.deltaInvalid', {}, [fieldError('delta', 'item.deltaInvalid')]);
      reason = d > 0 ? 'add' : 'take';
    }
    if (r.quantity + d < 0)
      throw invalid('item.notEnoughStock', { quantity: r.quantity }, [
        fieldError('delta', 'item.notEnoughStock', { quantity: r.quantity }),
      ]);
    if (d !== 0) {
      db.transaction(() => {
        const ev = resolveEvent(user, { event, eventId });
        db.prepare('UPDATE item SET quantity = quantity + ?, updated_at = ? WHERE id = ?').run(d, nowIso(), id);
        db.prepare(
          `INSERT INTO stock_movement (item_id, delta, reason, from_location_id, note, user_id, event_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, d, reason, r.location_id, note?.trim() || null, user.id, ev);
        if (d < 0) items.consumeLots(id, -d);
        else if (date) items.addLot(id, date, d);
      })();
    }
    return items.get(user, id);
  }

  function move(user: Actor, id: number, { locationId, note }: { locationId?: number; note?: string | null } = {}): ItemDetail {
    const r = items.getRow(user, id);
    const to = Number(locationId);
    if (to === r.location_id) return items.get(user, id);
    items.checkPlacement(user, r.type, to);
    db.transaction(() => {
      db.prepare('UPDATE item SET location_id = ?, title = ?, updated_at = ? WHERE id = ?').run(
        to,
        items.titleFor(r.type, JSON.parse(r.data), to),
        nowIso(),
        id,
      );
      db.prepare(
        `INSERT INTO stock_movement (item_id, delta, reason, from_location_id, to_location_id, note, user_id) VALUES (?, 0, 'move', ?, ?, ?, ?)`,
      ).run(id, r.location_id, to, note?.trim() || null, user.id);
      items.index(id);
    })();
    return items.get(user, id);
  }

  /**
   * Moves several items to one location, all or none: an item whose type the
   * target does not take stops the whole move, naming the item.
   */
  function moveMany(user: Actor, ids: number[], { locationId, note }: { locationId: number; note?: string | null }): number {
    const rows = [...new Set(ids)].map((id) => items.getRow(user, id));
    for (const r of rows) {
      try {
        items.checkPlacement(user, r.type, locationId);
      } catch (e) {
        if ((e as { code?: string }).code !== 'item.typeNotAllowed') throw e;
        throw invalid('item.typeNotAllowedFor', { title: r.title, ...(e as { params: object }).params });
      }
    }
    const moving = rows.filter((r) => r.location_id !== locationId);
    db.transaction(() => {
      for (const r of moving) move(user, r.id, { locationId, note });
    })();
    return moving.length;
  }

  /**
   * Movement log for an item, a location (optionally with its subtree) or an
   * event, newest first. A movement belongs to the location where it happened:
   * `from_location_id` for stock changes and moves, `to_location_id` for
   * creation and moves; not to where the item is now.
   */
  function movements(
    user: Actor,
    { itemId, locationId, subtree = false, eventId, reason, since, limit = 100, offset = 0 }: MovementQuery = {},
  ): Movement[] {
    const f = visibleFilter(visibleLocationIds(db, user), 'i.location_id');
    const where = [f.sql];
    const params: unknown[] = [...f.params];
    let cte = '';
    if (itemId) {
      where.push('m.item_id = ?');
      params.push(itemId);
    }
    if (locationId) {
      if (subtree) {
        cte = `WITH RECURSIVE sub(id) AS (SELECT ? UNION ALL SELECT l.id FROM location l JOIN sub ON l.parent_id = sub.id) `;
        where.push('(m.from_location_id IN (SELECT id FROM sub) OR m.to_location_id IN (SELECT id FROM sub))');
      } else {
        where.push('(m.from_location_id = ? OR m.to_location_id = ?)');
        params.push(locationId, locationId);
      }
    }
    if (eventId) {
      where.push('m.event_id = ?');
      params.push(eventId);
    }
    if (reason) {
      where.push('m.reason = ?');
      params.push(reason);
    }
    if (since) {
      where.push('m.created_at >= ?');
      params.push(since);
    }
    return db
      .prepare(
        `${cte}SELECT m.id, m.item_id AS itemId, i.title AS itemTitle, i.type AS itemType, m.delta, m.reason,
                m.from_location_id AS fromLocationId, m.to_location_id AS toLocationId,
                m.note, u.username AS user, m.created_at AS createdAt,
                m.event_id AS eventId, e.name AS eventName
         FROM stock_movement m JOIN item i ON i.id = m.item_id LEFT JOIN user u ON u.id = m.user_id
         LEFT JOIN stock_event e ON e.id = m.event_id
         WHERE ${where.join(' AND ')} ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`,
      )
      .all(
        ...(cte ? [locationId] : []),
        ...params,
        Math.min(Number(limit) || 100, 1000),
        Math.max(Number(offset) || 0, 0),
      ) as Movement[];
  }

  /**
   * Stocktake of one location: the counted quantities of its items; the ones
   * that differ are recorded as corrections in one event ("Leltár: <location>, <date>").
   * Returns the event, or null if every count matched.
   */
  function stocktake(
    user: Actor,
    locationId: number,
    { counts, event }: { counts: Array<{ itemId: number; quantity: number }>; event?: string | null },
  ): StockEventDetail | null {
    const rows = counts.map((c) => {
      const r = items.getRow(user, Number(c.itemId));
      if (r.location_id !== locationId) throw invalid('stocktake.notHere', { title: r.title });
      const q = Number(c.quantity);
      if (!Number.isInteger(q) || q < 0)
        throw invalid('item.quantityInvalid', {}, [fieldError(String(r.id), 'item.quantityInvalid')]);
      return { r, q };
    });
    const changed = rows.filter(({ r, q }) => r.quantity !== q);
    if (!changed.length) return null;
    let id = 0;
    db.transaction(() => {
      const loc = db.prepare('SELECT name, short_name FROM location WHERE id = ?').get(locationId) as {
        name: string;
        short_name: string | null;
      };
      const base =
        String(event ?? '').trim() ||
        message(
          'stocktake.eventName',
          { location: (loc.short_name || loc.name).replace(/\n/g, ' '), date: new Date().toLocaleDateString('sv-SE') }, // local YYYY-MM-DD (TZ)
          user.lang,
        );
      let name = base;
      for (let n = 2; db.prepare('SELECT 1 FROM stock_event WHERE name = ? COLLATE NOCASE').get(name); n++)
        name = `${base} (${n})`;
      id = Number(db.prepare('INSERT INTO stock_event (name, created_by) VALUES (?, ?)').run(name, user.id).lastInsertRowid);
      for (const { r, q } of changed) change(user, r.id, { set: q, eventId: id });
    })();
    return getEvent(user, id);
  }

  return {
    resolveEvent,
    events,
    getEvent,
    createEvent,
    updateEvent,
    deleteEvent,
    revertEvent,
    stocktake,
    change,
    move,
    moveMany,
    movements,
  };
}
