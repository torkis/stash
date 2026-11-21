// Shopping list: stored entries next to the low-stock items, visibility, export.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvRecords } from '../src/transfer/csv.ts';
import { createServices, type Services } from '../src/services.ts';
import { admin, alice, catalog, memoryDb } from './helpers.ts';

let s: Services;
let resistor = 0;
let flour = 0;

before(() => {
  s = createServices(memoryDb(), catalog);
  const box = s.locations.create(admin, { name: 'Box', allowedTypes: ['ElectronicPart'] });
  const pantry = s.locations.create(admin, { name: 'Pantry', allowedTypes: ['Household'] });
  s.locations.setAccess(admin, box.id, [alice.id]);
  resistor = s.items.create(admin, {
    type: 'SMD Resistor',
    locationId: box.id,
    quantity: 2,
    minStock: 10,
    data: { value: '10k', package: '0805', supplier: 'Lomex' },
  }).id;
  flour = s.items.create(admin, { type: 'Food', locationId: pantry.id, quantity: 0, data: { name: 'Liszt', size: '1 kg' } }).id;
});

test('entries: free text or a stock item, checked off, cleared', () => {
  const free = s.shopping.add(alice, { text: ' S1M diode SMA ', quantity: 5, supplier: 'TME', source: 'espgreenhouse ×1' });
  assert.deepEqual([free.text, free.quantity, free.item, free.createdBy], ['S1M diode SMA', 5, null, 'alice']);
  const linked = s.shopping.add(admin, { itemId: resistor, quantity: '20' });
  assert.equal(linked.text, '10kΩ 0805 ±1%');
  assert.equal(linked.supplier, 'Lomex'); // from the item
  assert.equal(linked.item?.location, 'Box');
  s.shopping.add(admin, { itemId: flour });

  assert.throws(() => s.shopping.add(alice, { text: ' ' }), { code: 'shopping.textRequired' });
  assert.throws(() => s.shopping.add(alice, { text: 'x', quantity: 0 }), { code: 'shopping.quantityInvalid' });
  assert.throws(() => s.shopping.add(alice, { itemId: flour })); // can't see the pantry

  // alice doesn't see the entry of an item she can't see
  const annas = s.shopping.list(alice);
  // grouped by supplier: Lomex (from the item) before TME
  assert.deepEqual(
    annas.entries.map((e) => e.id),
    [linked.id, free.id],
  );
  assert.deepEqual(
    annas.low.map((i) => i.id),
    [resistor],
  );

  const done = s.shopping.update(alice, free.id, { done: true });
  assert.ok(done.doneAt);
  assert.equal(s.shopping.list(admin).entries.at(-1)!.id, free.id); // checked off go last
  assert.equal(s.shopping.update(alice, free.id, { done: false }).doneAt, null);
  s.shopping.update(alice, free.id, { done: true });
  assert.equal(s.shopping.clearDone(alice), 1);
  assert.throws(() => s.shopping.get(alice, free.id), { code: 'shopping.notFound' });
});

test('CSV: open entries and low-stock items, by supplier', () => {
  const { records } = parseCsvRecords(s.shopping.exportCsv(admin));
  const rows = records.map((r) => [r.values.supplier, r.values.name, r.values.quantity, r.values.source]);
  // the 10k resistor is on the list already, so it is not repeated as a low-stock line
  assert.deepEqual(rows, [
    ['', 'Liszt 1 kg', '1', ''],
    ['Lomex', '10kΩ 0805 ±1%', '20', ''],
  ]);
});

test('stocktake: only differences are booked, as one event', () => {
  const box = s.locations.create(admin, { name: 'Stocktake box', shortName: 'SB\n1', allowedTypes: ['ElectronicPart'] });
  const a = s.items.create(admin, {
    type: 'SMD Resistor',
    locationId: box.id,
    quantity: 10,
    data: { value: '1k', package: '0805' },
  });
  const b = s.items.create(admin, {
    type: 'SMD Resistor',
    locationId: box.id,
    quantity: 5,
    data: { value: '2k2', package: '0805' },
  });

  assert.equal(s.stock.stocktake(admin, box.id, { counts: [{ itemId: a.id, quantity: 10 }] }), null);
  assert.throws(() => s.stock.stocktake(admin, box.id, { counts: [{ itemId: resistor, quantity: 1 }] }), {
    code: 'stocktake.notHere',
  });

  const ev = s.stock.stocktake(admin, box.id, {
    counts: [
      { itemId: a.id, quantity: 7 },
      { itemId: b.id, quantity: 5 },
    ],
  })!;
  assert.match(ev.name, /^Stocktake: SB 1, \d{4}-\d\d-\d\d$/);
  assert.deepEqual(
    ev.movements.map((m) => [m.itemId, m.reason, m.delta]),
    [[a.id, 'correction', -3]],
  );
  assert.equal(s.items.get(admin, a.id).quantity, 7);
  // a second one on the same day gets its own name
  const again = s.stock.stocktake(admin, box.id, { counts: [{ itemId: b.id, quantity: 6 }] })!;
  assert.equal(again.name, `${ev.name} (2)`);
});
