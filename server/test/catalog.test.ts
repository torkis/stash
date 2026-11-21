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
    { types: { A: { fields: { x: { type: 'color' } } } } },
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
