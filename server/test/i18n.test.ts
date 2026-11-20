import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCALES, negotiateLocale, resources } from '@stash/shared/i18n';
import { createCatalog } from '../src/catalog/catalog.ts';
import { hasMessage, message } from '../src/messages.ts';
import { buildApp } from '../src/app.ts';
import { createServices } from '../src/services.ts';
import { openDatabase } from '../src/db/database.ts';
import { createUser } from '../src/domain/users.ts';
import { catalog } from './helpers.ts';

type Tree = { [k: string]: string | Tree };
const keys = (t: Tree, prefix = ''): string[] =>
  Object.entries(t).flatMap(([k, v]) => (typeof v === 'string' ? [prefix + k] : keys(v, `${prefix}${k}.`)));

test('every locale has exactly the same keys', () => {
  const [first, ...rest] = LOCALES;
  const reference = keys(resources[first] as unknown as Tree).sort();
  for (const l of rest) assert.deepEqual(keys(resources[l] as unknown as Tree).sort(), reference, l);
});

test('every message code used by the server exists', () => {
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
  const codes = new Set<string>();
  const pattern =
    /(?:invalid|notFound|forbidden|fieldError|say|message|errorBody|fail)\(\s*(?:[\w.]+,\s*)?'([a-z]+\.[A-Za-z.]+)'/g;
  for (const f of files(root).filter((f) => f.endsWith('.ts'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(pattern)) codes.add(m[1]!);
  }
  assert.ok(codes.size > 40, `found ${codes.size} codes`);
  const missing = [...codes].filter((c) => !hasMessage(c));
  assert.deepEqual(missing, []);
});

test('negotiateLocale', () => {
  assert.equal(negotiateLocale('en-US,en;q=0.9,hu;q=0.8'), 'en');
  assert.equal(negotiateLocale('de-DE,hu;q=0.5,en;q=0.7'), 'en');
  assert.equal(negotiateLocale('de-DE'), 'hu');
  assert.equal(negotiateLocale(undefined, 'en'), 'en');
  assert.equal(negotiateLocale(['hu-HU', 'en']), 'hu');
});

test('messages render per locale, empty params as —', () => {
  assert.equal(message('item.notEnoughStock', { quantity: 3 }, 'en'), 'only 3 in stock');
  assert.equal(message('item.notEnoughStock', { quantity: 3 }, 'hu'), 'csak 3 db van');
  assert.equal(message('change.minStock', { from: null, to: 2 }, 'en'), 'minimum: — → 2');
});

test('catalog labels, enum keys and titles are localized', () => {
  const t = catalog.toJSON('en').find((x) => x.name === 'Diode')!;
  assert.equal(t.label, 'Diode');
  const kind = t.fields.find((f) => f.key === 'kind')!;
  assert.equal(kind.label, 'Kind');
  assert.equal(kind.valueLabels!.rectifier, 'rectifier');
  assert.equal(
    catalog
      .toJSON('hu')
      .find((x) => x.name === 'Diode')!
      .fields.find((f) => f.key === 'kind')!.valueLabels!.rectifier,
    'egyenirányító',
  );
  const data = { value: '1N4007', kind: 'rectifier', package: 'DO-41' };
  assert.equal(catalog.title('Diode', data, null, 'hu'), '1N4007 egyenirányító DO-41');
  assert.equal(catalog.title('Diode', data, null, 'en'), '1N4007 rectifier DO-41');
  // search finds both languages and the key
  const words = catalog.searchText('Diode', data).split(' ');
  for (const w of ['rectifier', 'egyenirányító', 'Dióda', 'Diode']) assert.ok(words.includes(w), w);
  // old values are accepted and mapped to keys
  const v = catalog.validate('Diode', { value: 'x', kind: 'egyenirányító' });
  assert.ok(v.ok && v.data.kind === 'rectifier');
});

test('catalog rejects unknown locales and duplicate enum keys', () => {
  assert.throws(() => createCatalog({ types: { A: { label: { de: 'X' } } } }), /unknown locale/);
  assert.throws(() => createCatalog({ types: { A: { fields: { k: { type: 'enum', values: ['a', 'a'] } } } } }), /duplicate/);
});

test('API: language from the browser, then from the user setting', async () => {
  const { db } = openDatabase(':memory:');
  const app = buildApp(createServices(db, catalog), { secureCookie: false });
  await createUser(db, { username: 'eve', password: 'evepassword' });

  const anon = await app.inject({ method: 'GET', url: '/api/items', headers: { 'accept-language': 'en-GB,en' } });
  assert.equal(anon.json().error.message, 'not logged in');

  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'eve', password: 'evepassword' },
  });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const get = (url: string, lang?: string) =>
    app.inject({ method: 'GET', url, headers: { cookie, ...(lang ? { 'accept-language': lang } : {}) } });

  assert.equal((await get('/api/items/999', 'en')).json().error.message, 'no such item');
  assert.equal((await get('/api/items/999', 'hu')).json().error.message, 'nincs ilyen elem');
  assert.equal((await get('/api/types', 'en')).json().find((t: { name: string }) => t.name === 'Diode').label, 'Diode');

  // the user's choice wins over the browser
  const set = await app.inject({ method: 'PATCH', url: '/api/auth/me', headers: { cookie }, payload: { locale: 'hu' } });
  assert.equal(set.json().locale, 'hu');
  assert.equal((await get('/api/items/999', 'en')).json().error.message, 'nincs ilyen elem');
  assert.equal((await get('/api/auth/me', 'en')).json().lang, 'hu');
  const bad = await app.inject({ method: 'PATCH', url: '/api/auth/me', headers: { cookie }, payload: { locale: 'de' } });
  assert.equal(bad.statusCode, 400);
});

test('config: public URL and currency come from the server configuration', async () => {
  const { db } = openDatabase(':memory:');
  const app = buildApp(createServices(db, catalog), {
    secureCookie: false,
    currency: 'EUR',
    publicUrl: 'https://stash.example.com',
  });
  await createUser(db, { username: 'cfg', password: 'cfgpassword' });
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'cfg', password: 'cfgpassword' },
  });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const res = await app.inject({ method: 'GET', url: '/api/config', headers: { cookie } });
  assert.deepEqual(res.json(), { publicUrl: 'https://stash.example.com', currency: 'EUR' });
});
