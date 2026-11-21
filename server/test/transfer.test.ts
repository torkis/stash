import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, parseCsvRecords, toCsv } from '../src/transfer/csv.ts';
import type { Services } from '../src/services.ts';
import { admin, anna, memoryServices } from './helpers.ts';

let s: Services;
before(() => {
  s = memoryServices();
});

const count = (sql: string) => (s.db.prepare(sql).get() as { n: number }).n;

test('csv: quotes, newlines, semicolons, BOM', () => {
  assert.deepEqual(parseCsv('a,b\n"x, ""y""","1\n2"\n'), [
    ['a', 'b'],
    ['x, "y"', '1\n2'],
  ]);
  assert.deepEqual(parseCsv('\uFEFFa;b\r\n1;"2;3"\r\n'), [
    ['a', 'b'],
    ['1', '2;3'],
  ]);
  const text = toCsv(['a', 'b'], [{ a: 'x,y', b: 'he said "hi"' }]);
  assert.deepEqual(parseCsvRecords(text).records[0]!.values, { a: 'x,y', b: 'he said "hi"' });
});

test('items: preview, creating locations, export round trip, updates', () => {
  const csv = [
    'type,location,quantity,value,package,voltage,dielectric,name',
    'SMD Resistor,Alkatrészek / SMD ellenállás,50,4k7,0805,,,',
    'SMD Resistor,Alkatrészek / SMD ellenállás,30,10K,0603,,,',
    'SMD Capacitor,Alkatrészek / SMD kondenzátor,100,100nF,0805,50V,X7R,',
    'SMD Resistor,Alkatrészek / SMD ellenállás,1,xyz,0805,,,',
  ].join('\n');

  // without creating locations every row fails
  assert.equal(s.transfer.importItems(admin, csv, { dryRun: true }).summary.error, 4);

  const preview = s.transfer.importItems(admin, csv, { dryRun: true, createLocations: true });
  assert.deepEqual(preview.summary, { create: 3, update: 0, unchanged: 0, error: 1 });
  assert.deepEqual(
    preview.createdLocations!.map((l) => l.path),
    ['Alkatrészek', 'Alkatrészek / SMD ellenállás', 'Alkatrészek / SMD kondenzátor'],
  );
  assert.match(preview.rows[3]!.errors[0]!, /Érték/);
  // the preview changes nothing
  assert.equal(count('SELECT COUNT(*) AS n FROM location'), 0);
  assert.equal(count('SELECT COUNT(*) AS n FROM stock_event'), 0);

  const done = s.transfer.importItems(admin, csv, { dryRun: false, createLocations: true, event: 'Első import' });
  assert.equal(done.summary.create, 3);
  assert.equal(done.event, 'Első import');
  const smdR = s.db.prepare("SELECT * FROM location WHERE name = 'SMD ellenállás'").get() as { allowed_types: string };
  assert.deepEqual(JSON.parse(smdR.allowed_types), ['SMD Resistor']);
  // type restrictions apply to existing locations
  const food = s.transfer.importItems(admin, 'type,location,name\nFood,Alkatrészek / SMD ellenállás,Liszt\n', { dryRun: true });
  assert.match(food.rows[0]!.errors[0]!, /nem tehető ide/);
  assert.deepEqual(
    (s.db.prepare('SELECT title FROM item ORDER BY id').all() as Array<{ title: string }>).map((r) => r.title),
    ['4.7kΩ 0805 ±1%', '10kΩ 0603 ±1%', '100nF 50V X7R 0805'],
  );

  // export -> import changes nothing
  const exported = s.transfer.exportItems(admin);
  const { header, records } = parseCsvRecords(exported);
  assert.deepEqual(header.slice(0, 7), ['id', 'type', 'location', 'location_id', 'quantity', 'min_stock', 'title']);
  assert.equal(records.find((r) => r.values.title!.startsWith('4.7k'))!.values.value, '4.7k');
  assert.deepEqual(s.transfer.importItems(admin, exported, { dryRun: false }).summary, {
    create: 0,
    update: 0,
    unchanged: 3,
    error: 0,
  });

  // update by id: only given columns; quantity becomes a correction
  const id = records.find((r) => r.values.title!.startsWith('10k'))!.values.id!;
  const upd = s.transfer.importItems(admin, `id,quantity,tolerance\n${id},25,5\n`, { dryRun: false, event: 'Leltár' });
  assert.equal(upd.summary.update, 1);
  assert.deepEqual(upd.rows[0]!.changes, ['Tűrés: 1 → 5', 'mennyiség: 30 → 25']);
  const item = s.items.get(admin, Number(id));
  assert.equal(item.quantity, 25);
  assert.equal(item.title, '10kΩ 0603 ±5%');
  const mv = s.stock.movements(admin, { itemId: Number(id) });
  assert.deepEqual([mv[0]!.reason, mv[0]!.delta, mv[0]!.eventName], ['correction', -5, 'Leltár']);

  // a user can't create locations or touch invisible items
  assert.throws(() => s.transfer.importItems(anna, csv, { createLocations: true }), /admin/);
  assert.match(s.transfer.importItems(anna, `id,quantity\n${id},1\n`).rows[0]!.errors[0]!, /nincs ilyen elem/);
});

test('locations: export and short name import', () => {
  const recs = parseCsvRecords(s.transfer.exportLocations(admin)).records;
  const smd = recs.find((r) => r.values.name === 'SMD ellenállás')!;
  const csv = `id;short_name;name\n${smd.values.id};R-SMD;SMD ellenállás 0805\n`;
  assert.deepEqual(s.transfer.importLocations(admin, csv, { dryRun: true }).summary, {
    create: 0,
    update: 1,
    unchanged: 0,
    error: 0,
  });
  assert.equal(
    (s.db.prepare('SELECT short_name FROM location WHERE id = ?').get(smd.values.id) as { short_name: string | null }).short_name,
    null,
  );
  s.transfer.importLocations(admin, csv, { dryRun: false });
  const row = s.db.prepare('SELECT name, short_name FROM location WHERE id = ?').get(smd.values.id) as {
    name: string;
    short_name: string;
  };
  assert.deepEqual([row.name, row.short_name], ['SMD ellenállás 0805', 'R-SMD']);
  assert.throws(() => s.transfer.importLocations(anna, csv), { code: 'auth.adminOnly' });
});

test('locations: line breaks in names (for labels) round-trip as \\n', () => {
  const loc = s.locations.create(admin, { name: 'Doboz \\n  SMD ', shortName: 'R\\n0603', allowedTypes: ['ElectronicPart'] });
  const row = s.db.prepare('SELECT name, short_name FROM location WHERE id = ?').get(loc.id) as {
    name: string;
    short_name: string;
  };
  assert.deepEqual([row.name, row.short_name], ['Doboz\nSMD', 'R\n0603']);
  assert.equal(s.locations.path(loc.id), 'Doboz SMD'); // paths stay on one line

  const csv = s.transfer.exportLocations(admin);
  const rec = parseCsvRecords(csv).records.find((r) => r.values.id === String(loc.id))!;
  assert.deepEqual([rec.values.path, rec.values.name, rec.values.short_name], ['Doboz SMD', 'Doboz\\nSMD', 'R\\n0603']);
  assert.equal(s.transfer.importLocations(admin, csv, { dryRun: true }).summary.update, 0);
  // an item CSV path finds the location by its one-line name
  const items = `type;location;quantity;value;package\nSMD Resistor;Doboz SMD;1;10k;0603\n`;
  const res = s.transfer.importItems(admin, items, { dryRun: true });
  assert.equal(res.summary.error, 0, JSON.stringify(res.rows[0]?.errors));
});
