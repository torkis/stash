// HTTP-level tests: auth, visibility inheritance, type rules, stock log, search, events.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, type App } from '../src/app.ts';
import { createUser } from '../src/domain/users.ts';
import { ftsQuery } from '../src/domain/items.ts';
import { createServices } from '../src/services.ts';
import { catalog } from './helpers.ts';
import { openDatabase } from '../src/db/database.ts';

let app: App;
const cookies: Record<string, string> = {};

async function req(who: string | null, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: object) {
  const res = await app.inject({ method, url, payload: body, headers: who && cookies[who] ? { cookie: cookies[who]! } : {} });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.statusCode, body: (res.body ? res.json() : null) as any };
}

before(async () => {
  const { db } = openDatabase(':memory:');
  app = buildApp(createServices(db, catalog), { secureCookie: false });
  await createUser(db, { username: 'admin', password: 'adminpassword', role: 'admin' });
  await createUser(db, { username: 'alice', password: 'annapassword' });
  for (const [who, password] of [
    ['admin', 'adminpassword'],
    ['alice', 'annapassword'],
  ] as const) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: who, password } });
    assert.equal(res.statusCode, 200);
    cookies[who] = String(res.headers['set-cookie']).split(';')[0]!;
  }
});

test('401 without login and for a wrong password; errors carry a code', async () => {
  const anon = await req(null, 'GET', '/api/locations');
  assert.equal(anon.status, 401);
  assert.equal(anon.body.error.code, 'auth.notLoggedIn');
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'alice', password: 'wrong' } });
  assert.equal(res.statusCode, 401);
  assert.equal((await req('alice', 'GET', '/api/nope')).body.error.code, 'common.notFound');
});

test('request schemas reject malformed input', async () => {
  const bad = await req('admin', 'POST', '/api/items', { type: 'SMD Resistor', locationId: 'abc' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'common.badRequest');
  assert.equal((await req('admin', 'GET', '/api/items/0')).status, 400);
});

test('null in a request body stays null (top-level location, cleared minimum stock)', async () => {
  const top = await req('admin', 'POST', '/api/locations', {
    name: 'Pantry',
    shortName: '',
    parentId: null,
    allowedTypes: ['Food'],
    titleFormat: '',
    note: '',
  });
  assert.equal(top.status, 200, JSON.stringify(top.body));
  assert.equal(top.body.parentId, null);
  assert.equal(top.body.shortName, null);
  const it = await req('admin', 'POST', '/api/items', {
    type: 'Food',
    locationId: top.body.id,
    data: { name: 'Flour' },
    minStock: 3,
  });
  const cleared = await req('admin', 'PATCH', `/api/items/${it.body.id}`, { minStock: null });
  assert.equal(cleared.body.ownMinStock, null);
  assert.equal((await req('admin', 'PATCH', `/api/items/${it.body.id}`, { minStock: '' })).body.ownMinStock, null);
  assert.equal((await req('admin', 'PATCH', `/api/items/${it.body.id}`, { minStock: '2' })).body.ownMinStock, 2);
  await req('admin', 'DELETE', `/api/items/${it.body.id}`);
  await req('admin', 'DELETE', `/api/locations/${top.body.id}`);
});

test('locations, access, items, stock, search, events', async () => {
  // tree: Workshop > Parts box > SMD bag ; Pantry
  const workshop = (await req('admin', 'POST', '/api/locations', { name: 'Workshop' })).body;
  const box = (
    await req('admin', 'POST', '/api/locations', {
      name: 'Parts box',
      shortName: 'ALK1',
      parentId: workshop.id,
      allowedTypes: ['ElectronicPart'],
    })
  ).body;
  const bag = (
    await req('admin', 'POST', '/api/locations', { name: 'SMD resistors', parentId: box.id, allowedTypes: ['SMD Resistor'] })
  ).body;
  const pantry = (await req('admin', 'POST', '/api/locations', { name: 'Pantry', allowedTypes: ['Household'] })).body;

  // users only see granted locations
  assert.equal((await req('alice', 'POST', '/api/locations', { name: 'x' })).body.error.code, 'auth.adminOnly');
  assert.equal((await req('alice', 'GET', `/api/locations/${box.id}`)).status, 404);
  await req('admin', 'PUT', `/api/locations/${box.id}/access`, { userIds: [2] });

  // access is inherited downwards; ancestors appear as name-only stubs
  const tree = (await req('alice', 'GET', '/api/locations')).body as Array<{ name: string; stub?: boolean }>;
  assert.deepEqual(tree.map((l) => [l.name, Boolean(l.stub)]).sort(), [
    ['Parts box', false],
    ['SMD resistors', false],
    ['Workshop', true],
  ]);
  assert.equal((await req('alice', 'GET', `/api/locations/${bag.id}`)).status, 200);
  assert.equal((await req('alice', 'GET', `/api/locations/${workshop.id}`)).status, 404);

  // type restrictions
  const wrong = await req('alice', 'POST', '/api/items', { type: 'Food', locationId: bag.id, data: { name: 'liszt' } });
  assert.equal(wrong.body.error.code, 'item.typeNotAllowed');
  assert.equal(
    (await req('alice', 'POST', '/api/items', { type: 'Food', locationId: pantry.id, data: { name: 'liszt' } })).status,
    400,
  );
  const detail = (await req('alice', 'GET', `/api/locations/${box.id}`)).body;
  assert.ok(detail.creatableTypes.includes('SMD Capacitor') && !detail.creatableTypes.includes('Resistor'));

  const invalidData = await req('alice', 'POST', '/api/items', {
    type: 'SMD Resistor',
    locationId: bag.id,
    data: { value: 'x' },
  });
  assert.equal(invalidData.body.error.code, 'item.invalidData');
  assert.equal(invalidData.body.fieldErrors[0].field, 'value');

  const r = await req('alice', 'POST', '/api/items', {
    type: 'SMD Resistor',
    locationId: bag.id,
    quantity: 50,
    data: { value: '4k7', package: '0603' },
  });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.title, '4.7kΩ 0603 ±1%');

  // stock
  assert.equal((await req('alice', 'POST', `/api/items/${r.body.id}/stock`, { delta: -5 })).body.quantity, 45);
  const tooMany = await req('alice', 'POST', `/api/items/${r.body.id}/stock`, { delta: -100 });
  assert.equal(tooMany.body.error.code, 'item.notEnoughStock');
  assert.equal((await req('alice', 'POST', `/api/items/${r.body.id}/stock`, { set: 40, note: 'stocktake' })).body.quantity, 40);
  const log = (await req('alice', 'GET', `/api/items/${r.body.id}/movements`)).body as Array<{
    reason: string;
    delta: number;
    user: string;
  }>;
  assert.deepEqual(
    log.map((m) => [m.reason, m.delta, m.user]),
    [
      ['correction', -5, 'alice'],
      ['take', -5, 'alice'],
      ['create', 50, 'alice'],
    ],
  );

  // events group movements by name (case-insensitive)
  await req('alice', 'POST', `/api/items/${r.body.id}/stock`, { delta: -10, event: 'Power supply v1', note: 'R3-R12' });
  await req('alice', 'POST', `/api/items/${r.body.id}/stock`, { delta: -2, event: 'power supply V1' });
  const events = (await req('alice', 'GET', '/api/events')).body;
  assert.equal(events.length, 1);
  assert.equal(events[0].movementCount, 2);
  const ev = (await req('alice', 'GET', `/api/events/${events[0].id}`)).body;
  assert.deepEqual(ev.movements.map((m: { delta: number }) => m.delta).sort(), [-10, -2]);
  assert.equal(ev.createdBy, 'alice');
  assert.equal(ev.canEdit, true);

  // events can be created up front, renamed by their creator or an admin, and deleted
  const planned = await req('admin', 'POST', '/api/events', { name: '  Amplifier  ', note: 'v2 panel' });
  assert.equal(planned.body.name, 'Amplifier');
  assert.equal(planned.body.canEdit, true);
  assert.equal((await req('admin', 'POST', '/api/events', { name: 'amplifier' })).body.error.code, 'event.nameTaken');
  assert.equal((await req('admin', 'POST', '/api/events', { name: ' ' })).body.error.code, 'event.nameRequired');
  assert.equal((await req('alice', 'GET', `/api/events/${planned.body.id}`)).body.canEdit, false);
  assert.equal((await req('alice', 'PATCH', `/api/events/${planned.body.id}`, { name: 'x' })).status, 403);
  assert.equal(
    (await req('alice', 'PATCH', `/api/events/${ev.id}`, { name: 'POWER SUPPLY v1' })).body.name,
    'POWER SUPPLY v1', // the same name in other case is not a clash with itself
  );
  assert.equal((await req('admin', 'PATCH', `/api/events/${ev.id}`, { name: 'Amplifier' })).body.error.code, 'event.nameTaken');
  const renamed = await req('admin', 'PATCH', `/api/events/${ev.id}`, { name: 'Power supply v1.1', note: null });
  assert.equal(renamed.body.name, 'Power supply v1.1');
  assert.equal((await req('alice', 'GET', '/api/events?q=ampl')).body.length, 1);
  assert.equal((await req('alice', 'DELETE', `/api/events/${planned.body.id}`)).status, 403);
  assert.equal((await req('admin', 'DELETE', `/api/events/${ev.id}`)).status, 200);
  assert.equal((await req('alice', 'GET', `/api/events/${ev.id}`)).status, 404);
  const afterDelete = (await req('alice', 'GET', `/api/items/${r.body.id}/movements`)).body as Array<{ eventId: number | null }>;
  assert.ok(afterDelete.length >= 2 && afterDelete.every((m) => m.eventId === null)); // movements stay, without the event
  assert.equal((await req('admin', 'DELETE', `/api/events/${planned.body.id}`)).status, 200);
  await req('alice', 'POST', `/api/items/${r.body.id}/stock`, { set: 40 });

  // search in several notations, respecting visibility
  const food = await req('admin', 'POST', '/api/items', {
    type: 'Food',
    locationId: pantry.id,
    quantity: 0,
    minStock: 1,
    data: { name: 'Liszt', size: '1 kg' },
  });
  assert.equal(food.status, 200);
  for (const q of ['4k7', '4.7k', 'resistor 0603', '4K7', '4.7']) {
    const hits = (await req('alice', 'GET', `/api/items?q=${encodeURIComponent(q)}`)).body as Array<{ id: number }>;
    assert.deepEqual(
      hits.map((h) => h.id),
      [r.body.id],
      q,
    );
  }
  assert.deepEqual((await req('alice', 'GET', '/api/items?q=liszt')).body, []);
  assert.equal((await req('admin', 'GET', '/api/items?q=liszt')).body.length, 1);
  assert.equal((await req('alice', 'GET', `/api/items/${food.body.id}`)).status, 404);

  // low stock: below the item's own minimum
  assert.deepEqual(
    (await req('admin', 'GET', '/api/items?low=1')).body.map((i: { title: string }) => i.title),
    ['Liszt 1 kg'],
  );

  // location history: a movement belongs to where it happened, not where the item is now
  const moved = await req('alice', 'POST', '/api/items', {
    type: 'SMD Resistor',
    locationId: bag.id,
    quantity: 10,
    data: { value: '1k', package: '0603' },
  });
  await req('alice', 'POST', `/api/items/${moved.body.id}/move`, { locationId: box.id });
  await req('alice', 'POST', `/api/items/${moved.body.id}/stock`, { delta: -3 });
  type Row = { itemId: number; reason: string; delta: number };
  const history = async (id: number, qs = '') =>
    ((await req('alice', 'GET', `/api/locations/${id}/movements${qs}`)).body as Row[])
      .filter((m) => m.itemId === moved.body.id)
      .map((m) => [m.reason, m.delta]);
  assert.deepEqual(await history(bag.id), [
    ['move', 0],
    ['create', 10],
  ]);
  assert.deepEqual(await history(box.id), [
    ['take', -3],
    ['move', 0],
  ]);
  assert.deepEqual(await history(box.id, '?subtree=true'), [
    ['take', -3],
    ['move', 0],
    ['create', 10],
  ]);
  assert.deepEqual(await history(box.id, '?subtree=true&reason=create'), [['create', 10]]);
  assert.deepEqual(await history(box.id, `?subtree=true&since=${encodeURIComponent('2999-01-01T00:00:00Z')}`), []);
  const page = (await req('alice', 'GET', `/api/locations/${box.id}/movements?subtree=true&limit=1&offset=1`)).body as Row[];
  assert.equal(page.length, 1);
  assert.equal((await req('alice', 'GET', `/api/locations/${pantry.id}/movements`)).status, 404);
  await req('alice', 'DELETE', `/api/items/${moved.body.id}`);

  // home page overview counts only what the user can see
  const annaView = (await req('alice', 'GET', '/api/overview')).body;
  const adminView = (await req('admin', 'GET', '/api/overview')).body;
  assert.equal(annaView.locations, 2); // the box and the bag, not the workshop or the pantry
  assert.equal(adminView.locations, 4);
  assert.equal(adminView.items, annaView.items + 1); // + the flour in the pantry
  assert.equal(adminView.low, 1);
  assert.equal(annaView.low, 0);
  assert.ok(annaView.recentMovements.length > 0 && annaView.recentMovements.length <= 8);
  assert.equal(typeof annaView.pieces, 'number');

  // only empty locations can be deleted
  assert.equal((await req('admin', 'DELETE', `/api/locations/${box.id}`)).body.error.code, 'location.hasChildren');
});

test('several items move at once, all or none', async () => {
  const shelf = (await req('admin', 'POST', '/api/locations', { name: 'Shelf A', allowedTypes: ['Household'] })).body;
  const other = (await req('admin', 'POST', '/api/locations', { name: 'Shelf B', allowedTypes: ['Household'] })).body;
  const parts = (await req('admin', 'POST', '/api/locations', { name: 'Parts', allowedTypes: ['ElectronicPart'] })).body;
  const ids: number[] = [];
  for (const name of ['Salt', 'Sugar', 'Soap']) {
    const r = await req('admin', 'POST', '/api/items', {
      type: name === 'Soap' ? 'Supply' : 'Food',
      locationId: shelf.id,
      quantity: 1,
      data: { name },
    });
    ids.push(r.body.id);
  }
  // a target that does not take the type stops the whole move, naming the item
  const refused = await req('admin', 'POST', '/api/items/move', { itemIds: ids, locationId: parts.id });
  assert.equal(refused.body.error.code, 'item.typeNotAllowedFor');
  assert.match(refused.body.error.message, /^Salt/);
  assert.equal((await req('admin', 'GET', `/api/locations/${shelf.id}`)).body.items.length, 3);

  const moved = await req('admin', 'POST', '/api/items/move', { itemIds: ids.slice(0, 2), locationId: other.id });
  assert.deepEqual(moved.body, { moved: 2 });
  assert.deepEqual(
    (await req('admin', 'GET', `/api/locations/${other.id}`)).body.items.map((i: { title: string }) => i.title).sort(),
    ['Salt', 'Sugar'],
  );
  const log = (await req('admin', 'GET', `/api/items/${ids[0]}/movements`)).body as Array<{ reason: string }>;
  assert.equal(log[0]!.reason, 'move');
  // items already there are not moved again
  assert.deepEqual((await req('admin', 'POST', '/api/items/move', { itemIds: ids, locationId: other.id })).body, { moved: 1 });
  assert.equal((await req('admin', 'POST', '/api/items/move', { itemIds: [], locationId: other.id })).status, 400);
});

test('API tokens: bearer auth, read-only tokens, managed only from the browser', async () => {
  const bearer = async (token: string, method: 'GET' | 'POST', url: string, body?: object) => {
    const res = await app.inject({ method, url, payload: body, headers: { authorization: `Bearer ${token}` } });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.statusCode, body: (res.body ? res.json() : null) as any };
  };
  const read = await req('alice', 'POST', '/api/tokens', { name: 'reader' });
  const write = await req('alice', 'POST', '/api/tokens', { name: 'MCP', write: true });
  assert.match(read.body.token, /^stash_/);
  assert.equal(read.body.write, false);
  assert.equal(write.body.write, true);
  assert.equal((await req('alice', 'POST', '/api/tokens', { name: ' ' })).body.error.code, 'token.nameRequired');

  // listed without the secret, only to its owner
  const list = (await req('alice', 'GET', '/api/tokens')).body as Array<Record<string, unknown>>;
  assert.equal(list.length, 2);
  assert.ok(list.every((t) => !('token' in t) && String(t.prefix).startsWith('stash_')));
  assert.equal((await req('admin', 'GET', '/api/tokens')).body.length, 0);
  assert.equal((await req('admin', 'DELETE', `/api/tokens/${read.body.id}`)).status, 404);

  // the token acts as its user
  const me = await bearer(read.body.token, 'GET', '/api/auth/me');
  assert.equal(me.body.username, 'alice');
  assert.equal((await bearer(read.body.token, 'GET', '/api/overview')).status, 200);
  assert.equal((await bearer(read.body.token, 'POST', '/api/events', { name: 'x' })).body.error.code, 'auth.readOnlyToken');
  const ev = await bearer(write.body.token, 'POST', '/api/events', { name: 'Tokennel' });
  assert.equal(ev.status, 200);
  assert.equal((await bearer(write.body.token, 'GET', '/api/tokens')).body.error.code, 'auth.sessionOnly');
  assert.equal((await bearer('stash_nope', 'GET', '/api/auth/me')).body.error.code, 'auth.badToken');
  assert.ok((await req('alice', 'GET', '/api/tokens')).body.some((t: { lastUsedAt: string | null }) => t.lastUsedAt));

  // revoked tokens stop working
  assert.equal((await req('alice', 'DELETE', `/api/tokens/${read.body.id}`)).status, 200);
  assert.equal((await bearer(read.body.token, 'GET', '/api/auth/me')).status, 401);
  await req('alice', 'DELETE', `/api/events/${ev.body.id}`);
});

test('ftsQuery', () => {
  assert.equal(ftsQuery('  '), null);
  assert.equal(ftsQuery('4k7 ellen'), '"4k7" "ellen"*');
  assert.equal(ftsQuery('a"b OR (c)'), '"a"* "b"* "OR"* "c"*');
});
