// Catalog packs: lookup order, choosing packs, the local pack (own types,
// extensions, labels, BOM settings), and errors.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPacks, resolvePacks } from '../src/catalog/packs.ts';
import { loadBomConfig, packageOf } from '../src/bom/footprint.ts';
import { CATALOG_DIR } from './helpers.ts';

/** A config folder with the given files under catalog/. */
function configDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'stash-packs-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, 'catalog', path, '..'), { recursive: true });
    writeFileSync(join(dir, 'catalog', path), text);
  }
  return dir;
}

test('core first, then the bundled packs; a subset can be chosen', () => {
  assert.deepEqual(
    resolvePacks({ bundledDir: CATALOG_DIR }).map((p) => p.name),
    ['core', '3d_printing', 'electronics', 'hardware', 'household', 'sewing', 'yarn'],
  );
  const c = loadPacks(resolvePacks({ bundledDir: CATALOG_DIR, packs: ['household'] }));
  assert.ok(c.get('Food') && c.get('Misc'));
  assert.equal(c.get('SMD Resistor'), null);
  assert.equal(c.label('Food', 'hu'), 'Élelmiszer');
  assert.throws(() => resolvePacks({ bundledDir: CATALOG_DIR, packs: ['knitting'] }), /unknown catalog pack "knitting"/);
});

test('own packs and the local pack: new types, extensions, labels, BOM settings', () => {
  const dir = configDir({
    'sewing/types.yaml':
      'types:\n  Thread:\n    parent: Item\n    fields:\n      color: { type: string, required: true }\n    title: "{color}"\n',
    'sewing/labels.hu.properties': 'thread=Cérna\nthread.color=Szín\n',
    'sewing/labels.en.properties': 'thread=Thread\nthread.color=Colour\n',
    'local/types.yaml':
      'extend:\n  ElectronicPart:\n    fields:\n      supplier: { suggestions: [Lomex, Hestore] }\n      lomex_code: { type: string }\n',
    'local/labels.hu.properties': 'electronicpart.lomex_code=Lomex cikkszám\nelectronicpart.supplier.values.Hestore=HESTORE\n',
    'local/bom.yaml': 'packages:\n  "RESC2012*": "0805 local"\nmanual:\n  - "DG*"\n',
  });
  const packs = resolvePacks({ bundledDir: CATALOG_DIR, configDir: dir, packs: ['electronics', 'sewing'] });
  assert.deepEqual(
    packs.map((p) => p.name),
    ['core', 'electronics', 'sewing', 'local'],
  );
  const c = loadPacks(packs);
  assert.equal(c.label('Thread', 'hu'), 'Cérna');
  assert.equal(c.fieldLabel('Thread', 'color', 'en'), 'Colour');
  // extended: the new field reaches every electronics type; the suggestion list was replaced
  assert.ok(c.get('SMD Resistor')!.fields.has('lomex_code'));
  assert.deepEqual(c.get('Diode')!.fields.get('supplier')!.suggestions, ['Lomex', 'Hestore']);
  assert.equal(c.fieldLabel('Diode', 'lomex_code', 'hu'), 'Lomex cikkszám');
  assert.equal(c.valueLabel('Diode', 'supplier', 'Hestore', 'hu'), 'HESTORE');

  // BOM settings: local first, so its patterns win over the bundled rules and files
  const bom = loadBomConfig([...packs].reverse().map((p) => join(p.dir, 'bom.yaml')));
  assert.equal(packageOf('RESC2012X60N', bom), '0805 local');
  assert.ok(bom.manual.some((re) => re.test('DG250-3.5-4P')));
  assert.ok(bom.manual.some((re) => re.test('HDR1X4'))); // from the electronics pack
});

test('errors: a type defined twice, extending an unknown type, a locale suffix in a language file', () => {
  const twice = configDir({ 'local/types.yaml': 'types:\n  Food:\n    parent: Item\n' });
  assert.throws(
    () => loadPacks(resolvePacks({ bundledDir: CATALOG_DIR, configDir: twice })),
    /"Food" is defined in both the household and the local pack/,
  );
  const unknown = configDir({ 'local/types.yaml': 'extend:\n  Knitting:\n    fields: {}\n' });
  assert.throws(() => loadPacks(resolvePacks({ bundledDir: CATALOG_DIR, configDir: unknown })), /unknown type "Knitting"/);
  const suffix = configDir({ 'local/labels.hu.properties': 'food.hu=Kaja\n' });
  assert.throws(() => loadPacks(resolvePacks({ bundledDir: CATALOG_DIR, configDir: suffix })), /no locale suffix in a hu file/);
  const label = configDir({ 'local/labels.en.properties': 'food.colour=Colour\n' });
  assert.throws(() => loadPacks(resolvePacks({ bundledDir: CATALOG_DIR, configDir: label })), /local\/labels.en.properties:1/);
});
