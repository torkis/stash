// Keeps stored item data consistent with config/types.yaml when the catalog
// changes. Runs at startup (and via `stash catalog check`):
//
//   - type renamed      -> `renamed_from` on the type: items are re-typed
//   - field renamed     -> `renamed_from` on the field: data key is moved
//   - field removed     -> `removed_fields` on the type: data key is dropped
//   - enum value renamed -> `renamed_from` on the value: stored value changes
//   - new required field with a default -> the default is filled in
//
// Anything else that no longer validates (an unknown field that was not
// declared removed, a value outside a changed enum, a deleted type that still
// has items) is reported as a problem and the server refuses to start, so
// data is never silently lost or left uneditable.

import type { Db } from '../db/database.ts';
import type { Catalog, ItemData } from './catalog.ts';

export interface ItemChange {
  id: number;
  title: string;
  fromType: string;
  toType: string;
  data: ItemData;
  notes: string[];
}

export interface LocationChange {
  id: number;
  name: string;
  allowedTypes: string[];
  notes: string[];
}

export interface Problem {
  kind: 'item' | 'location';
  id: number;
  title: string;
  message: string;
}

export interface EvolutionPlan {
  items: ItemChange[];
  locations: LocationChange[];
  problems: Problem[];
}

interface ItemRow {
  id: number;
  type: string;
  title: string;
  data: string;
}

interface LocationRow {
  id: number;
  name: string;
  allowed_types: string;
}

export function planEvolution(db: Db, catalog: Catalog): EvolutionPlan {
  const plan: EvolutionPlan = { items: [], locations: [], problems: [] };

  for (const row of db.prepare('SELECT id, type, title, data FROM item ORDER BY id').all() as ItemRow[]) {
    const problem = (message: string) => plan.problems.push({ kind: 'item', id: row.id, title: row.title, message });
    const notes: string[] = [];

    const typeName = catalog.currentTypeName(row.type);
    if (!typeName) {
      problem(`type "${row.type}" no longer exists (add it to renamed_from of its new type)`);
      continue;
    }
    if (typeName !== row.type) notes.push(`type ${row.type} -> ${typeName}`);
    const type = catalog.get(typeName)!;
    if (type.abstract) {
      problem(`type "${typeName}" is abstract`);
      continue;
    }

    const original = JSON.parse(row.data) as ItemData;
    const data: ItemData = {};
    let unresolved = false;
    for (const [key, value] of Object.entries(original)) {
      if (type.fields.has(key)) {
        data[key] = value;
        continue;
      }
      const target = [...type.fields].find(([, f]) => f.renamedFrom?.includes(key))?.[0];
      if (target) {
        if (target in original) {
          problem(`both "${key}" and its new name "${target}" have values`);
          unresolved = true;
          continue;
        }
        data[target] = value;
        notes.push(`field ${key} -> ${target}`);
      } else if (type.removedFields.includes(key)) {
        notes.push(`field ${key} removed`);
      } else {
        problem(`unknown field "${key}" (value: ${JSON.stringify(value)}); rename it or list it in removed_fields`);
        unresolved = true;
      }
    }
    if (unresolved) continue;

    for (const [key, f] of type.fields) {
      const v = data[key];
      const renamed = f.valueRenames && typeof v === 'string' ? f.valueRenames[v] : undefined;
      if (renamed) {
        data[key] = renamed;
        notes.push(`${key} value ${v} -> ${renamed}`);
      }
    }

    const result = catalog.validate(typeName, data);
    if (!result.ok) {
      for (const e of result.errors) problem(`${e.field ?? ''}: ${e.message} (value: ${JSON.stringify(data[e.field ?? ''])})`);
      continue;
    }
    for (const key of Object.keys(result.data)) {
      if (!(key in data)) notes.push(`field ${key} set to its default`);
      else if (JSON.stringify(data[key]) !== JSON.stringify(result.data[key])) {
        notes.push(`${key}: ${JSON.stringify(data[key])} -> ${JSON.stringify(result.data[key])}`);
      }
    }

    if (typeName !== row.type || canonical(result.data) !== canonical(original)) {
      plan.items.push({ id: row.id, title: row.title, fromType: row.type, toType: typeName, data: result.data, notes });
    }
  }

  for (const row of db.prepare('SELECT id, name, allowed_types FROM location ORDER BY id').all() as LocationRow[]) {
    const allowed = JSON.parse(row.allowed_types) as string[];
    const notes: string[] = [];
    const next: string[] = [];
    for (const name of allowed) {
      const current = catalog.currentTypeName(name);
      if (!current) {
        plan.problems.push({ kind: 'location', id: row.id, title: row.name, message: `allowed type "${name}" no longer exists` });
        continue;
      }
      if (current !== name) notes.push(`allowed type ${name} -> ${current}`);
      if (!next.includes(current)) next.push(current);
    }
    if (notes.length) plan.locations.push({ id: row.id, name: row.name, allowedTypes: next, notes });
  }

  return plan;
}

/** Applies a plan without problems in one transaction. Titles/search are refreshed by the caller. */
export function applyEvolution(db: Db, plan: EvolutionPlan): void {
  if (plan.problems.length) throw new Error('cannot apply a catalog evolution plan that has problems');
  const updItem = db.prepare('UPDATE item SET type = ?, data = ? WHERE id = ?');
  const updLocation = db.prepare('UPDATE location SET allowed_types = ? WHERE id = ?');
  db.transaction(() => {
    for (const c of plan.items) updItem.run(c.toType, JSON.stringify(c.data), c.id);
    for (const c of plan.locations) updLocation.run(JSON.stringify(c.allowedTypes), c.id);
  })();
}

export function describePlan(plan: EvolutionPlan, limit = 50): string {
  const lines: string[] = [];
  for (const p of plan.problems.slice(0, limit)) lines.push(`  ! ${p.kind} #${p.id} ${p.title}: ${p.message}`);
  if (plan.problems.length > limit) lines.push(`  ... and ${plan.problems.length - limit} more problem(s)`);
  for (const c of plan.items.slice(0, limit)) lines.push(`  ~ item #${c.id} ${c.title}: ${c.notes.join(', ') || 'normalized'}`);
  if (plan.items.length > limit) lines.push(`  ... and ${plan.items.length - limit} more item change(s)`);
  for (const c of plan.locations) lines.push(`  ~ location #${c.id} ${c.name}: ${c.notes.join(', ')}`);
  return lines.join('\n');
}

function canonical(data: ItemData): string {
  return JSON.stringify(
    Object.keys(data)
      .sort()
      .map((k) => [k, data[k]]),
  );
}
