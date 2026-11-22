// Demo data: loads into an empty database, with low stock, events and a shopping list.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemo } from '../src/demo.ts';
import { admin, memoryServices } from './helpers.ts';

test('demo data fills an empty database only', () => {
  const s = memoryServices();
  const done = seedDemo(s, admin);
  assert.ok(done.items > 30 && done.locations > 8);
  const o = s.overview(admin);
  assert.ok(o.low >= 3);
  assert.deepEqual(
    s.stock
      .events(admin, {})
      .map((e) => e.name)
      .sort(),
    ['Greenhouse controller ×2', 'Initial stock', 'LCSC order #4711', 'Summer dress', 'Weekly shopping'],
  );
  assert.equal(s.items.search(admin, { q: 'ams1117' }).length, 1);
  assert.throws(() => seedDemo(s, admin), { code: 'demo.notEmpty' });
});
