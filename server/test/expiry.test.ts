// Expiry dates: lots per date for types with `expiry`, earliest used first,
// the expiring list, and types without expiry left alone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog } from '../src/catalog/catalog.ts';
import { today } from '../src/domain/items.ts';
import { admin, catalog, memoryServices } from './helpers.ts';

const day = (offset: number) => {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

test('catalog: expiry is inherited, can be switched off, and is validated', () => {
  assert.deepEqual(catalog.get('Food')!.expiry, { warnDays: 14 });
  assert.equal(catalog.get('SMD Resistor')!.expiry, null);
  const c = createCatalog({ types: { P: { expiry: {} }, Q: { parent: 'P' }, R: { parent: 'P', expiry: false } } });
  assert.deepEqual(c.get('Q')!.expiry, { warnDays: 14 });
  assert.equal(c.get('R')!.expiry, null);
  assert.throws(() => createCatalog({ types: { P: { expiry: { days: 3 } } } }), /expiry is/);
  assert.throws(() => createCatalog({ types: { P: { expiry: { warn_days: -1 } } } }), /whole number/);
});

test('lots: added with a date, taken earliest first, undated rest', () => {
  const s = memoryServices();
  const pantry = s.locations.create(admin, { name: 'Pantry', allowedTypes: ['Food'] });
  const pasta = s.items.create(admin, {
    type: 'Food',
    locationId: pantry.id,
    data: { name: 'Pasta' },
    quantity: 2,
    expires: day(100),
  });
  assert.deepEqual(pasta.expiry, { lots: [{ expires: day(100), quantity: 2 }], undated: 0, next: day(100), status: 'ok' });

  s.stock.change(admin, pasta.id, { delta: 3, expires: day(5) });
  s.stock.change(admin, pasta.id, { delta: 1 }); // no date
  let e = s.items.get(admin, pasta.id).expiry!;
  assert.deepEqual(e.lots, [
    { expires: day(5), quantity: 3 },
    { expires: day(100), quantity: 2 },
  ]);
  assert.equal(e.undated, 1);
  assert.equal(e.status, 'soon');

  s.stock.change(admin, pasta.id, { delta: -4 }); // 3 from day 5, 1 from day 100
  e = s.items.get(admin, pasta.id).expiry!;
  assert.deepEqual([e.lots, e.undated, e.status], [[{ expires: day(100), quantity: 1 }], 1, 'ok']);

  s.stock.change(admin, pasta.id, { set: 0 }); // a stocktake that finds nothing clears the lots
  assert.deepEqual(s.items.get(admin, pasta.id).expiry!.lots, []);

  // dates can be corrected, but not exceed the quantity; 2026.1.5 style is accepted
  s.stock.change(admin, pasta.id, { delta: 4 });
  const fixed = s.items.setLots(admin, pasta.id, [
    { expires: '2031.1.5', quantity: 1 },
    { expires: '2031-01-05', quantity: 2 },
  ]);
  assert.deepEqual(fixed.expiry!.lots, [{ expires: '2031-01-05', quantity: 3 }]);
  assert.throws(() => s.items.setLots(admin, pasta.id, [{ expires: day(1), quantity: 5 }]), {
    code: 'item.lotsExceedQuantity',
  });
  assert.throws(() => s.items.setLots(admin, pasta.id, [{ expires: '2031-02-30', quantity: 1 }]), {
    code: 'item.dateInvalid',
  });
  // a month alone means its last day
  const months = s.items.setLots(admin, pasta.id, [
    { expires: '2028-02', quantity: 1 },
    { expires: '2031.7.', quantity: 1 },
  ]);
  assert.deepEqual(
    months.expiry!.lots.map((l) => l.expires),
    ['2028-02-29', '2031-07-31'],
  );
  assert.throws(() => s.items.setLots(admin, pasta.id, [{ expires: '2031-13', quantity: 1 }]), {
    code: 'item.dateInvalid',
  });
});

test('the expiring list: expired and soon by the type warning days; types without expiry refuse dates', () => {
  const s = memoryServices();
  const pantry = s.locations.create(admin, { name: 'Pantry', allowedTypes: ['Household'] });
  const milk = s.items.create(admin, {
    type: 'Food',
    locationId: pantry.id,
    data: { name: 'Milk' },
    quantity: 1,
    expires: day(-2),
  });
  const rice = s.items.create(admin, {
    type: 'Food',
    locationId: pantry.id,
    data: { name: 'Rice' },
    quantity: 1,
    expires: day(20),
  });
  s.items.create(admin, { type: 'Supply', locationId: pantry.id, data: { name: 'Glue' }, quantity: 1, expires: day(20) });
  const list = s.items.expiring(admin);
  assert.deepEqual(
    list.map((l) => [l.item.title, l.status]),
    [
      ['Milk', 'expired'],
      ['Glue', 'soon'], // supplies warn 30 days ahead, food 14
    ],
  );
  assert.equal(s.items.expiring(admin, { all: true }).length, 3);
  assert.equal(s.overview(admin).expiring, 2);
  assert.equal(s.items.get(admin, milk.id).expiry!.status, 'expired');
  assert.equal(s.items.get(admin, rice.id).expiry!.status, 'ok');

  const box = s.locations.create(admin, { name: 'Box', allowedTypes: ['ElectronicPart'] });
  const r = s.items.create(admin, { type: 'SMD Resistor', locationId: box.id, data: { value: '10k' }, quantity: 5 });
  assert.equal(r.expiry, undefined);
  assert.throws(() => s.stock.change(admin, r.id, { delta: 1, expires: day(10) }), { code: 'item.noExpiry' });

  // a CSV import that lowers the quantity uses up the earliest lots too
  s.transfer.importItems(admin, `id,quantity\n${milk.id},0\n`, { dryRun: false });
  assert.deepEqual(s.items.get(admin, milk.id).expiry!.lots, []);
});
