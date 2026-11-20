import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../src/catalog/catalog.ts';
import { applyEvolution, planEvolution } from '../src/catalog/evolution.ts';
import { createServices } from '../src/services.ts';
import { admin, memoryDb } from './helpers.ts';

const v1 = {
  types: {
    Part: {
      fields: {
        name: { type: 'string', required: true },
        maker: { type: 'string' },
        color: { type: 'string' },
        size: { type: 'enum', values: ['S', 'M', 'L'] },
      },
      title: '{name}',
    },
  },
};

function setup() {
  const db = memoryDb();
  const s = createServices(db, createCatalog(v1));
  const loc = s.locations.create(admin, { name: 'Box', allowedTypes: ['Part'] });
  const item = s.items.create(admin, {
    type: 'Part',
    locationId: loc.id,
    data: { name: 'A', maker: 'Acme', color: 'red', size: 'M' },
  });
  return { db, loc, item };
}

test('renames and removals declared in the catalog are applied', () => {
  const { db, item, loc } = setup();
  const v2 = createCatalog({
    types: {
      Component: {
        renamed_from: ['Part'],
        removed_fields: ['color'],
        fields: {
          name: { type: 'string', required: true },
          manufacturer: { type: 'string', renamed_from: ['maker'] },
          size: { type: 'enum', values: ['S', 'M', 'L'] },
          qty_per_pack: { type: 'integer', required: true, default: 1 },
        },
        title: '{name}',
      },
    },
  });
  const plan = planEvolution(db, v2);
  assert.deepEqual(plan.problems, []);
  assert.equal(plan.items.length, 1);
  assert.deepEqual(plan.items[0]!.notes, [
    'type Part -> Component',
    'field maker -> manufacturer',
    'field color removed',
    'field qty_per_pack set to its default',
  ]);
  assert.deepEqual(
    plan.locations.map((l) => l.allowedTypes),
    [['Component']],
  );

  applyEvolution(db, plan);
  const s2 = createServices(db, v2);
  const after = s2.items.get(admin, item.id);
  assert.equal(after.type, 'Component');
  assert.deepEqual(after.data, { name: 'A', manufacturer: 'Acme', size: 'M', qty_per_pack: 1 });
  assert.deepEqual(s2.locations.get(admin, loc.id).allowedTypes, ['Component']);
  // and the item is editable again
  s2.items.update(admin, item.id, { data: { ...after.data, name: 'B' } });
  assert.deepEqual(planEvolution(db, v2), { items: [], locations: [], problems: [] });
});

test('undeclared changes are reported as problems instead of losing data', () => {
  const { db } = setup();
  const v2 = createCatalog({
    types: {
      Part: {
        fields: {
          name: { type: 'string', required: true },
          maker: { type: 'string' },
          size: { type: 'enum', values: ['small', 'large'] },
        },
      },
    },
  });
  const plan = planEvolution(db, v2);
  assert.equal(plan.items.length, 0);
  assert.deepEqual(
    plan.problems.map((p) => p.message.split(' (')[0]),
    ['unknown field "color"'],
  );

  const gone = planEvolution(db, createCatalog({ types: { Other: {} } }));
  assert.ok(gone.problems.some((p) => /type "Part" no longer exists/.test(p.message)));
  assert.ok(gone.problems.some((p) => p.kind === 'location'));
  assert.throws(() => applyEvolution(db, gone));
});

test('an enum value outside the new list is a problem', () => {
  const { db } = setup();
  const v2 = createCatalog({
    types: {
      Part: {
        removed_fields: ['color'],
        fields: {
          name: { type: 'string', required: true },
          maker: { type: 'string' },
          size: { type: 'enum', values: ['S', 'L'] },
        },
      },
    },
  });
  const plan = planEvolution(db, v2);
  assert.equal(plan.problems.length, 1);
  assert.match(plan.problems[0]!.message, /^size: nem választható érték/);
});

test('enum values declared with renamed_from are migrated to keys', () => {
  const db = memoryDb();
  const s1 = createServices(
    db,
    createCatalog({ types: { P: { fields: { size: { type: 'enum', values: ['kicsi', 'nagy'] } } } } }),
  );
  const loc = s1.locations.create(admin, { name: 'Box', allowedTypes: ['P'] });
  const item = s1.items.create(admin, { type: 'P', locationId: loc.id, data: { size: 'kicsi' } });
  const v2 = createCatalog({
    types: {
      P: {
        fields: {
          size: {
            type: 'enum',
            values: [
              { small: { label: { hu: 'kicsi', en: 'small' }, renamed_from: ['kicsi'] } },
              { large: { hu: 'nagy', en: 'large' } },
            ],
          },
        },
      },
    },
  });
  const plan = planEvolution(db, v2);
  assert.deepEqual(plan.problems, []);
  assert.deepEqual(plan.items[0]!.notes, ['size value kicsi -> small']);
  applyEvolution(db, plan);
  assert.equal(createServices(db, v2).items.get(admin, item.id).data.size, 'small');
});
