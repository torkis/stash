import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog, CatalogError } from '../src/catalog/catalog.ts';
import { catalog } from './helpers.ts';

test('inheritance: a child overrides a parent field and keeps its position', () => {
  const t = catalog.get('SMD Resistor')!;
  assert.deepEqual(t.ancestors, ['Item', 'ElectronicPart', 'Resistor']);
  assert.equal(t.fields.get('package')!.type, 'enum');
  assert.equal(catalog.fieldLabel('SMD Resistor', 'package', 'en'), 'Package');
  assert.equal(catalog.fieldLabel('SMD Resistor', 'package', 'en'), 'Package');
  const keys = [...t.fields.keys()];
  assert.ok(keys.indexOf('package') < keys.indexOf('value'));
});

test('validate: SI parsing, defaults, required fields', () => {
  const r = catalog.validate('SMD Resistor', { value: '4k7', tolerance: '' });
  assert.ok(r.ok, JSON.stringify(!r.ok && r.errors));
  assert.deepEqual(r.ok && r.data, { value: 4700, package: '0805', tolerance: 1 });

  const bad = catalog.validate('SMD Resistor', { value: 'xyz', package: '9999', foo: 1 });
  assert.equal(bad.ok, false);
  assert.deepEqual(!bad.ok && bad.errors.map((e) => e.field).sort(), ['foo', 'package', 'value']);
  assert.deepEqual(!bad.ok && bad.errors.map((e) => e.code).sort(), ['field.invalidEnum', 'field.notNumber', 'field.unknown']);

  // suggestions allow free text; the list is only for the UI
  const cap = catalog.validate('SMD Capacitor', { value: '100n', package: 'Tantalum B', dielectric: 'tantalum' });
  assert.ok(cap.ok);
  assert.ok(catalog.get('SMD Capacitor')!.fields.get('package')!.suggestions!.includes('0805'));
});

test('validate: url must be http(s)', () => {
  assert.ok(catalog.validate('Module', { name: 'x', datasheet: 'https://example.com/a.pdf' }).ok);
  assert.equal(catalog.validate('Module', { name: 'x', datasheet: 'javascript:alert(1)' }).ok, false);
});

test('validate: abstract types are not usable', () => {
  assert.equal(catalog.validate('Resistor', { value: 1 }).ok, false);
});

test('title: chunks referring to empty fields are dropped', () => {
  assert.equal(catalog.title('SMD Resistor', { value: 4700, package: '0805', tolerance: 1 }), '4.7kΩ 0805 ±1%');
  assert.equal(catalog.title('SMD Resistor', { value: 4700, package: '0805' }), '4.7kΩ 0805');
  assert.equal(catalog.title('Metric Screw', { thread: 'M3', length: 10 }), 'M3x10');
  assert.equal(catalog.title('Food', { name: 'Liszt', size: '1 kg' }), 'Liszt 1 kg');
  assert.equal(catalog.title('Food', { name: 'Liszt' }, '{brand} {name}'), 'Liszt');
  assert.equal(catalog.title('Preserve', { name: 'Meggybefőtt', made: 2025, size: '720 ml' }), 'Meggybefőtt 2025 720 ml');
});

test('descendants, isAllowed', () => {
  assert.ok(catalog.descendants('Resistor').includes('THT Resistor'));
  assert.ok(catalog.isAllowed('SMD Resistor', ['ElectronicPart']));
  assert.ok(!catalog.isAllowed('Food', ['ElectronicPart']));
});

test('searchText: SI values in several notations', () => {
  const s = catalog.searchText('SMD Resistor', { value: 4700, package: '0805' }).split(' ');
  for (const w of ['4.7k', '4k7', '4.7kΩ', '0805', 'Resistor']) assert.ok(s.includes(w), w);
  const c = catalog.searchText('THT Capacitor', { value: 4.7e-3 }).split(' ');
  for (const w of ['4700µ', '4700u', '4700uF', '4700']) assert.ok(c.includes(w), w);
  assert.ok(catalog.searchText('SMD Capacitor', { value: 470e-12 }).split(' ').includes('470'));
});

test('invalid definitions are rejected', () => {
  const bad = [
    { types: { A: { parent: 'B' } } },
    { types: { A: { parent: 'B' }, B: { parent: 'A' } } },
    { types: { A: { fields: { x: { type: 'colour' } } } } },
    { types: { A: { fields: { x: { type: 'enum' } } } } },
    { types: { A: { fields: { x: { type: 'enum', values: ['a'], default: 'b' } } } } },
    { types: { A: { title: '{nope}' } } },
    // evolution keys
    { types: { A: { renamed_from: ['B'] }, B: {} } },
    { types: { A: { renamed_from: ['X'] }, B: { renamed_from: ['X'] } } },
    { types: { A: { fields: { x: { type: 'string', renamed_from: ['y'] }, y: { type: 'string' } } } } },
    { types: { A: { fields: { x: { type: 'string' } }, removed_fields: ['x'] } } },
  ];
  for (const doc of bad) assert.throws(() => createCatalog(doc), CatalogError, JSON.stringify(doc));
});

test('numeric suggestions: plain numbers, any number allowed', () => {
  const f = catalog.get('Connector')!.fields.get('pitch')!;
  assert.ok(f.suggestions!.includes('2.54') && f.suggestions!.includes('5.08'));
  const r = catalog.validate('Connector', { name: 'x', pitch: '2,54' });
  assert.ok(r.ok && r.data.pitch === 2.54);
  assert.ok(catalog.validate('Connector', { name: 'x', pitch: '6.35' }).ok);
  assert.throws(
    () => createCatalog({ types: { A: { fields: { p: { type: 'number', suggestions: ['abc'] } } } } }),
    /must be numbers/,
  );
});

test('prices: decimals to the cent, comma or point', () => {
  const price = (p: unknown) => {
    const r = catalog.validate('Module', { name: 'x', price: p });
    return r.ok ? r.data.price : r.errors[0]!.code;
  };
  assert.equal(price('3,20'), 3.2);
  assert.equal(price(0.125), 0.13);
  assert.equal(price(12), 12);
  assert.equal(price(-1), 'field.min');
});

test('quantity units: inherited, labelled with singular and plural, in the type list', () => {
  assert.equal(catalog.get('Yarn')!.quantityUnit, 'skein');
  assert.equal(catalog.get('Button')!.quantityUnit, null);
  assert.deepEqual(catalog.unitLabel('skein', 'en'), { one: 'skein', other: 'skeins' });
  assert.deepEqual(catalog.unitLabel('skein', 'hu'), { one: 'gombolyag', other: 'gombolyag' });
  assert.deepEqual(catalog.unitLabel('cm', 'hu'), { one: 'cm', other: 'cm' }); // codes need no label
  const fabric = catalog.toJSON('en').find((t) => t.name === 'Fabric')!;
  assert.deepEqual(fabric.quantityUnit, { key: 'cm', one: 'cm', other: 'cm' });
  const doc = { types: { P: { quantity_unit: 'box' }, Q: { parent: 'P' } } };
  assert.equal(createCatalog(doc).get('Q')!.quantityUnit, 'box');
  assert.throws(() => createCatalog(doc, 'units.bag=bag'), /no type has the quantity unit "bag"/);
  assert.throws(() => createCatalog({ types: { P: { quantity_unit: 'Box' } } }), /quantity_unit is a key/);
});

test('colour fields: hex in lower case, names and labels as keys, searchable', () => {
  const v = catalog.validate('Yarn', { color: '#FFAA00' });
  assert.ok(v.ok && v.data.color === '#ffaa00');
  const named = catalog.validate('Yarn', { color: 'sötétzöld', brand: 'Drops', name: 'Nepal' });
  assert.ok(named.ok && named.data.color === 'dark_green');
  assert.equal(catalog.title('Yarn', named.data, null, 'en'), 'Drops Nepal dark green');
  assert.ok(catalog.searchText('Yarn', named.data).includes('sötétzöld'));
});

test('titles starting with a catalog label get a capital letter, typed text does not', () => {
  const ok = (type: string, data: Record<string, unknown>) => {
    const v = catalog.validate(type, data);
    assert.ok(v.ok);
    return v.data;
  };
  assert.equal(
    catalog.title('Fabric', ok('Fabric', { material: 'cotton', color: 'navy', width: 145 }), null, 'en'),
    'Cotton navy 145cm',
  );
  assert.equal(catalog.title('Fabric', ok('Fabric', { material: 'pamut' }), null, 'hu'), 'Pamut');
  assert.equal(catalog.title('Fabric', ok('Fabric', { material: 'bamboo silk' }), null, 'en'), 'bamboo silk');
  assert.equal(catalog.title('Misc', ok('Misc', { name: 'eBay cable' }), null, 'en'), 'eBay cable');
});
