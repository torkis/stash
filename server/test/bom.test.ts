// BOM import: parsing exports of several tools, footprint names, matching,
// planning N boards and booking them as one event.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseBom, splitDesignators } from '../src/bom/parse.ts';
import { connectorShape, loadBomConfig, packageOf, packageFromRules } from '../src/bom/footprint.ts';
import { createServices, type Services } from '../src/services.ts';
import type { BomPlanLine } from '@stash/shared/model';
import { admin, anna, catalog, memoryDb } from './helpers.ts';

const ALTIUM = `Comment,Description,Designator,Footprint,LibRef,Quantity

"100nF","Non-polarised capacitor","C3, C4, C7","CAPC2012X135N","CC0805_100NF_50V_10%_X7R","3"
"10k","Resistor - 1%","R1, R2","RESC2012X60N","R0805_10K_1%_0.125W_100PPM","2"
"BC817-40","NPN Transistor","Q1","SOT95P230X110-3N","BC817-40","1"
"MOC3041M","Integrated Circuit","U3","DIP762W51P254L851H508Q6N","MOC3041M","1"
"UART","Header, 4-Pin","J3","HDR1X4","Header 4","1"
"DNP","Resistor","R9","RESC2012X60N","R0805","1"
"2k","Resistor - 1%","R3","RESC2012X60N","R0805_10K_1%_0.125W_100PPM","1"
`;

test('parses Altium, KiCad and Eagle exports', () => {
  const a = parseBom(ALTIUM);
  assert.equal(a.profile, 'altium');
  assert.equal(a.lines.length, 7);
  assert.deepEqual(a.lines[0]!.designators, ['C3', 'C4', 'C7']);
  assert.equal(a.lines[0]!.libref, 'CC0805_100NF_50V_10%_X7R');
  assert.equal(a.lines.find((l) => l.designators[0] === 'R9')!.dnp, true);

  const kicad = parseBom(
    '"Reference","Value","Footprint","Qty","DNP"\n"R1,R2","10k","Resistor_SMD:R_0805_2012Metric","2",""\n"C1","100n","Capacitor_SMD:C_0603_1608Metric","1","DNP"\n',
  );
  assert.equal(kicad.profile, 'kicad');
  assert.equal(kicad.lines[0]!.footprint, 'R_0805_2012Metric');
  assert.equal(kicad.lines[1]!.dnp, true);

  // Eagle: one row per part, merged by value and package
  const eagle = parseBom(
    'Part;Value;Device;Package;Description\nR1;10k;R-EU_R0805;R0805;Resistor\nR2;10k;R-EU_R0805;R0805;Resistor\nC1;100n;C-EUC0603;C0603;\n',
  );
  assert.equal(eagle.profile, 'eagle');
  assert.deepEqual(
    eagle.lines.map((l) => [l.designators.join(' '), l.quantity]),
    [
      ['R1 R2', 2],
      ['C1', 1],
    ],
  );
  assert.throws(() => parseBom('a,b\n1,2\n'), /BOM/);
  assert.deepEqual(splitDesignators('R1, R3-R5 C2-4'), ['R1', 'R3', 'R4', 'R5', 'C2', 'C3', 'C4']);
});

test('footprint names -> stock packages', () => {
  const cases: Array<[string, string | null]> = [
    ['RESC2012X60N', '0805'],
    ['CAPC1608X90N', '0603'],
    ['RESC3216X65N', '1206'],
    ['CAPT3528X210N', 'tantalum_b'],
    ['R_0805_2012Metric', '0805'],
    ['C0603', '0603'],
    ['SOT95P230X110-3N', 'SOT-23'],
    ['SOT95P280X145-5N', 'SOT-23-5'],
    ['SOIC127P600X175-8N', 'SO-8'],
    ['SOIC127P1030X265-20N', 'SO-20 WIDE'],
    ['DIP762W51P254L851H508Q6N', 'DIP-6'],
    ['DIOM5226X230N', 'SMA'],
    ['DIOM5436X244N', 'SMB'],
    ['SODFL1608X65N', 'SOD-523'],
    ['CAPPR350-850X1650', 'radial'],
    ['LED_KINGBRIGHT_KPH-1608SURCK', '0603'],
    ['TO-220-3_Vertical', 'TO-220'],
    ['HDR1X4', null],
  ];
  for (const [fp, pkg] of cases) assert.equal(packageFromRules(fp), pkg, fp);

  const dir = mkdtempSync(join(tmpdir(), 'stash-bom-'));
  writeFileSync(join(dir, 'bom.yaml'), 'packages:\n  "BT136S*": DPAK\nmanual:\n  - "DG*"\n');
  const config = loadBomConfig([join(dir, 'bom.yaml')]);
  assert.equal(packageOf('BT136S600E118', config), 'DPAK');
  assert.ok(config.manual[0]!.test('DG250-3.5-4P'));

  assert.deepEqual(connectorShape('DG250-3.5-4P', 'Header, 4-Pin'), { pins: 4, pitch: 3.5 });
  assert.deepEqual(connectorShape('CONN-TH_2P-P5.08_KF142R-5.08-2P', null), { pins: 2, pitch: 5.08 });
  assert.deepEqual(connectorShape('HDR1X4', 'Header, 4-Pin'), { pins: 4, pitch: null });
});

let s: Services;
const ids: Record<string, number> = {};

before(() => {
  s = createServices(memoryDb(), catalog);
  const box = s.locations.create(admin, { name: 'Alkatrészek', allowedTypes: ['ElectronicPart'] });
  const add = (key: string, type: string, quantity: number, data: Record<string, unknown>) => {
    ids[key] = s.items.create(admin, { type, locationId: box.id, quantity, data }).id;
  };
  add('c100x7r', 'SMD Capacitor', 50, { value: '100n', voltage: '50', dielectric: 'X7R', package: '0805' });
  add('c100film', 'SMD Capacitor', 10, { value: '100n', voltage: '50', dielectric: 'film', package: '0805' });
  add('r10k', 'SMD Resistor', 3, { value: '10k', package: '0805' });
  add('bc817', 'SMD Transistor', 20, { value: 'BC817-40', package: 'SOT-23', kind: 'npn' });
  add('moc', 'Optocoupler', 5, { value: 'MOC3041', package: 'DIP-6' });
});

test('matches lines: exact values and packages automatically, near misses for review', () => {
  const { lines } = s.bom.analyze(admin, ALTIUM);
  const by = (d: string) => lines.find((l) => l.designators.includes(d))!;

  // LibRef X7R picks the ceramic over the film capacitor of the same value
  assert.equal(by('C3').action, 'item');
  assert.equal(by('C3').itemId, ids.c100x7r!);
  assert.equal(by('C3').source, 'auto');
  assert.equal(by('R1').itemId, ids.r10k!);
  assert.equal(by('Q1').itemId, ids.bc817!);
  // MOC3041M is not MOC3041: offered, not taken
  assert.equal(by('U3').action, null);
  assert.equal(by('U3').candidates[0]!.item.id, ids.moc!);
  // headers are booked by hand (bundled rule), with their pin count
  assert.equal(by('J3').action, 'manual');
  assert.equal(by('J3').pins, 4);
  assert.equal(by('R9').action, 'skip');
  // nothing with 2k: undecided, no confident candidate
  assert.equal(by('R3').action, null);
  // others don't see items in locations they can't see
  assert.ok(s.bom.analyze(anna, ALTIUM).lines.every((l) => l.candidates.length === 0));
});

test('plans N boards, books one event, remembers the decisions', () => {
  const { lines } = s.bom.analyze(admin, ALTIUM);
  const decided: BomPlanLine[] = lines.map((l) => ({
    key: l.key,
    designators: l.designators,
    comment: l.comment,
    footprint: l.footprint,
    quantity: l.quantity,
    action: l.designators.includes('U3') ? 'item' : l.designators.includes('R3') ? 'skip' : l.action!,
    itemId: l.designators.includes('U3') ? ids.moc : l.itemId,
    pins: l.pins,
    pitch: l.pitch,
    dnp: l.dnp,
  }));

  // 2 boards: 10k needs 4, only 3 in stock
  const short = s.bom.plan(admin, { name: 'espgreenhouse ×2', boards: 2, lines: decided });
  assert.equal(short.ok, false);
  const r10k = short.takes.find((t) => t.itemId === ids.r10k!)!;
  assert.deepEqual([r10k.need, r10k.available, r10k.short], [4, 3, 1]);
  assert.equal(short.manual[0]!.pins, 4);
  assert.throws(() => s.bom.commit(admin, short.id), { code: 'bom.notEnoughStock' });
  // nothing was taken by the failed booking
  assert.equal(s.items.get(admin, ids.c100x7r!).quantity, 50);
  assert.equal(s.stock.events(admin).length, 0);

  const plan = s.bom.plan(admin, { name: 'espgreenhouse', boards: 1, lines: decided });
  assert.equal(plan.ok, true);
  assert.throws(() => s.bom.commit(anna, plan.id), { code: 'bom.planNotFound' }); // someone else's plan
  const ev = s.bom.commit(admin, plan.id);
  assert.equal(ev.name, 'espgreenhouse');
  assert.match(ev.note ?? '', /J3 UART/);
  assert.equal(s.items.get(admin, ids.c100x7r!).quantity, 47);
  assert.equal(s.items.get(admin, ids.moc!).quantity, 4);
  assert.equal(ev.movements.length, 4);
  assert.throws(() => s.bom.commit(admin, plan.id), { code: 'bom.planNotFound' }); // used up
  assert.throws(() => s.bom.plan(admin, { name: 'ESPGREENHOUSE', boards: 1, lines: decided }), { code: 'event.nameTaken' });

  // the booking can be reverted once: everything comes back in a new event
  const rev = s.stock.revertEvent(admin, ev.id);
  assert.equal(rev.reverts?.id, ev.id);
  assert.equal(s.stock.getEvent(admin, ev.id).revertedBy?.id, rev.id);
  assert.equal(s.items.get(admin, ids.c100x7r!).quantity, 50);
  assert.equal(s.items.get(admin, ids.moc!).quantity, 5);
  assert.throws(() => s.stock.revertEvent(admin, ev.id), { code: 'event.alreadyReverted' });
  assert.throws(() => s.stock.revertEvent(admin, rev.id), { code: 'event.isReversal' });
  assert.throws(() => s.stock.deleteEvent(admin, ev.id), { code: 'event.reversalLinked' });
  assert.throws(() => s.stock.revertEvent(anna, ev.id)); // not hers

  // next time the decisions come back, including the substitute and "not stocked"
  const again = s.bom.analyze(admin, ALTIUM).lines;
  const by = (d: string) => again.find((l) => l.designators.includes(d))!;
  assert.deepEqual([by('U3').action, by('U3').itemId, by('U3').source], ['item', ids.moc, 'remembered']);
  assert.deepEqual([by('R3').action, by('R3').source], ['skip', 'remembered']);
  assert.equal(by('R9').source, 'rule'); // DNP is not remembered
});

test('reverting fails without changes when added stock has been used up; remember: false is not remembered', () => {
  // an event that added 5 pieces, 4 of which are gone again
  s.stock.change(admin, ids.bc817!, { delta: 5, event: 'Beszerzés' });
  const bought = s.stock.events(admin, { q: 'Beszerzés' })[0]!;
  s.stock.change(admin, ids.bc817!, { set: 1 });
  assert.throws(() => s.stock.revertEvent(admin, bought.id), { code: 'event.revertShort' });
  assert.equal(s.items.get(admin, ids.bc817!).quantity, 1);
  assert.equal(s.stock.getEvent(admin, bought.id).revertedBy, null);

  const csv = 'Comment,Designator,Footprint,Quantity\n"S1M","D3","DIOM5227X270N","1"\n';
  const [line] = s.bom.analyze(admin, csv).lines;
  const plan = s.bom.plan(admin, {
    name: 'csak hiányzó',
    boards: 1,
    lines: [{ ...line!, action: 'skip', remember: false }],
  });
  s.bom.commit(admin, plan.id);
  assert.equal(s.bom.analyze(admin, csv).lines[0]!.source, null); // still undecided next time
});
