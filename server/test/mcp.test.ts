// MCP endpoint over real HTTP with the official client: auth by API token,
// read-only tokens, and the BOM workflow end to end.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildApp, type App } from '../src/app.ts';
import { createServices, type Services } from '../src/services.ts';
import { createToken } from '../src/domain/tokens.ts';
import { admin, catalog, memoryDb } from './helpers.ts';

let app: App;
let s: Services;
let base: string;
const tokens: Record<'read' | 'write', string> = { read: '', write: '' };
let itemId = 0;

before(async () => {
  s = createServices(memoryDb(), catalog);
  app = buildApp(s, { secureCookie: false });
  base = await app.listen({ port: 0, host: '127.0.0.1' });
  tokens.read = createToken(s.db, admin.id, { name: 'r' }).token;
  tokens.write = createToken(s.db, admin.id, { name: 'w', write: true }).token;
  const box = s.locations.create(admin, { name: 'Box', allowedTypes: ['ElectronicPart'] });
  itemId = s.items.create(admin, {
    type: 'SMD Resistor',
    locationId: box.id,
    quantity: 20,
    data: { value: '10k', package: '0805' },
  }).id;
});

after(async () => {
  await app.close();
});

async function connect(token: string) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (res: any) => JSON.parse(res.content[0].text);

test('rejects requests without a valid token', async () => {
  const res = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 401);
  await assert.rejects(connect('stash_wrong'));
});

test('tools: search, read-only tokens cannot change stock', async () => {
  const client = await connect(tokens.read);
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of [
    'search_items',
    'get_item',
    'bom_analyze',
    'bom_plan',
    'bom_commit',
    'stock_change',
    'revert_event',
    'expiring_items',
  ])
    assert.ok(names.includes(n), n);

  const found = json(await client.callTool({ name: 'search_items', arguments: { query: '10k 0805' } }));
  assert.deepEqual(
    found.map((i: { id: number }) => i.id),
    [itemId],
  );
  const denied = await client.callTool({ name: 'stock_change', arguments: { item_id: itemId, delta: -1 } });
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied.content), /read only/);
  const missing = await client.callTool({ name: 'get_item', arguments: { id: 99999 } });
  assert.equal(missing.isError, true);
  await client.close();
});

test('BOM: build asks only about undecided lines, then plans; commit books one event', async () => {
  const client = await connect(tokens.write);
  const bom =
    'Comment,Designator,Footprint,LibRef,Quantity\n"10k","R1, R2","RESC2012X60N","R0805_10K","2"\n' +
    '"UART","J1","HDR1X4","Header 4","1"\n"S1M","D3","DIOM5227X270N","S1M","1"\n';

  // analyze: decided lines in brief, undecided ones in detail
  const a = json(await client.callTool({ name: 'bom_analyze', arguments: { bom_text: bom } }));
  assert.equal(a.profile, 'altium');
  const [r, j, d] = a.lines;
  assert.deepEqual([r.action, r.item.id, r.designators, 'candidates' in r], ['item', itemId, 'R1, R2', false]);
  assert.deepEqual([j.action, j.pins], ['manual', 4]);
  assert.equal(d.action, null);
  assert.ok('libref' in d && Array.isArray(d.candidates));

  // build: S1M is undecided, so no plan yet
  const args = { bom_text: bom, name: 'test board ×3', boards: 3 };
  const first = json(await client.callTool({ name: 'bom_build', arguments: args }));
  assert.equal(first.planId, undefined);
  assert.equal(first.decided, 2);
  assert.deepEqual(
    first.needsDecision.map((l: { key: string }) => l.key),
    [d.key],
  );
  const bad = json(
    await client.callTool({ name: 'bom_build', arguments: { ...args, decisions: [{ key: 'nincs|ilyen', action: 'skip' }] } }),
  );
  assert.deepEqual(bad.unknownKeys, ['nincs|ilyen']);

  const plan = json(
    await client.callTool({
      name: 'bom_build',
      arguments: { ...args, decisions: [{ key: d.key, action: 'skip', remember: false }] },
    }),
  );
  assert.equal(plan.ok, true);
  assert.deepEqual([plan.takes[0].need, plan.takes[0].designators], [6, 'R1, R2']);
  assert.match(plan.manual[0], /J1 UART: 4 pins .*×3/);
  assert.deepEqual(plan.skipped, ['D3 S1M']);
  assert.equal(s.items.get(admin, itemId).quantity, 20); // planning writes nothing

  const ev = json(await client.callTool({ name: 'bom_commit', arguments: { plan_id: plan.planId } }));
  assert.deepEqual([ev.name, ev.takes], ['test board ×3', 1]);
  assert.match(ev.note, /J1 UART/);
  assert.equal(s.items.get(admin, itemId).quantity, 14);
  // the skipped S1M was not remembered: still undecided
  const again = json(await client.callTool({ name: 'bom_analyze', arguments: { bom_text: bom } }));
  assert.deepEqual(
    again.lines.map((l: { action: string | null }) => l.action),
    ['item', 'manual', null],
  );

  // a connector booked by hand into the same event
  const after = json(
    await client.callTool({ name: 'stock_change', arguments: { item_id: itemId, delta: -1, event: 'test board ×3' } }),
  );
  assert.equal(after.quantity, 13);
  assert.equal(s.stock.getEvent(admin, ev.eventId).movements.length, 2);
  await client.close();
});

test('purchase: catalog, create into an event, update fields, move', async () => {
  const client = await connect(tokens.write);
  const types = json(await client.callTool({ name: 'list_types', arguments: {} }));
  assert.ok(types.some((t: { name: string }) => t.name === 'SMD Resistor'));
  assert.ok(types.every((t: { name: string }) => t.name !== 'Resistor')); // abstract types are left out
  const smd = json(await client.callTool({ name: 'list_types', arguments: { name: 'smd resistor' } }));
  const pkg = smd.fields.find((f: { key: string }) => f.key === 'package');
  assert.ok(pkg.values.includes('0805 (0805)'));
  const locs = json(await client.callTool({ name: 'list_locations', arguments: {} }));
  assert.deepEqual(locs[0].holds, ['ElectronicPart']);

  const created = json(
    await client.callTool({
      name: 'create_item',
      arguments: {
        type: 'SMD Resistor',
        location_id: locs[0].id,
        quantity: 100,
        data: { value: '82', package: '0805', manufacturer: 'Yageo' },
        event: 'Lomex test order',
      },
    }),
  );
  assert.equal(created.title, '82Ω 0805 ±1%');
  const ev = s.stock.events(admin, { q: 'Lomex test' })[0]!;
  assert.equal(ev.movementCount, 1);

  // invalid data comes back as a tool error with the field problems
  const bad = await client.callTool({
    name: 'create_item',
    arguments: { type: 'SMD Resistor', location_id: locs[0].id, quantity: 1, data: { package: '0805' } },
  });
  assert.equal(bad.isError, true);

  const updated = json(
    await client.callTool({ name: 'update_item', arguments: { id: created.id, data: { tolerance: 5, manufacturer: null } } }),
  );
  assert.equal(updated.title, '82Ω 0805 ±5%');
  assert.equal(updated.data.manufacturer, undefined);
  assert.equal(updated.data.package, '0805'); // untouched fields stay

  const other = s.locations.create(admin, { name: 'Other box', allowedTypes: ['ElectronicPart'] });
  const moved = json(await client.callTool({ name: 'move_item', arguments: { id: created.id, location_id: other.id } }));
  assert.equal(moved.location.id, other.id);
  await client.close();

  const ro = await connect(tokens.read);
  const denied = await ro.callTool({
    name: 'create_item',
    arguments: { type: 'SMD Resistor', location_id: locs[0].id, quantity: 1, data: { value: '1k', package: '0805' } },
  });
  assert.equal(denied.isError, true);
  await ro.close();
});
