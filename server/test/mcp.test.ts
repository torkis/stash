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
  const box = s.locations.create(admin, { name: 'Doboz', allowedTypes: ['ElectronicPart'] });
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
  for (const n of ['search_items', 'get_item', 'bom_analyze', 'bom_plan', 'bom_commit', 'stock_change', 'revert_event'])
    assert.ok(names.includes(n), n);

  const found = json(await client.callTool({ name: 'search_items', arguments: { query: '10k 0805' } }));
  assert.deepEqual(
    found.map((i: { id: number }) => i.id),
    [itemId],
  );
  const denied = await client.callTool({ name: 'stock_change', arguments: { item_id: itemId, delta: -1 } });
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied.content), /olvas/);
  const missing = await client.callTool({ name: 'get_item', arguments: { id: 99999 } });
  assert.equal(missing.isError, true);
  await client.close();
});

test('BOM: analyze, plan, commit as one event', async () => {
  const client = await connect(tokens.write);
  const bom =
    'Comment,Designator,Footprint,LibRef,Quantity\n"10k","R1, R2","RESC2012X60N","R0805_10K","2"\n"UART","J1","HDR1X4","Header 4","1"\n';
  const a = json(await client.callTool({ name: 'bom_analyze', arguments: { bom_text: bom } }));
  assert.equal(a.profile, 'altium');
  const [r, j] = a.lines;
  assert.deepEqual([r.action, r.itemId, j.action, j.pins], ['item', itemId, 'manual', 4]);

  const lines = a.lines.map((l: Record<string, unknown>) => ({
    key: l.key,
    designators: l.designators,
    comment: l.comment,
    footprint: l.footprint,
    quantity: l.quantity,
    action: l.action,
    itemId: l.itemId,
    pins: l.pins,
    pitch: l.pitch,
  }));
  const plan = json(await client.callTool({ name: 'bom_plan', arguments: { name: 'teszt panel ×3', boards: 3, lines } }));
  assert.equal(plan.ok, true);
  assert.equal(plan.takes[0].need, 6);
  assert.equal(s.items.get(admin, itemId).quantity, 20); // planning writes nothing

  const ev = json(await client.callTool({ name: 'bom_commit', arguments: { plan_id: plan.id } }));
  assert.equal(ev.name, 'teszt panel ×3');
  assert.match(ev.note, /J1 UART/);
  assert.equal(s.items.get(admin, itemId).quantity, 14);

  // a connector booked by hand into the same event
  const after = json(
    await client.callTool({ name: 'stock_change', arguments: { item_id: itemId, delta: -1, event: 'teszt panel ×3' } }),
  );
  assert.equal(after.quantity, 13);
  assert.equal(s.stock.getEvent(admin, ev.id).movements.length, 2);
  await client.close();
});
