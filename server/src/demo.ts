// Demo data for trying stash out (and for screenshots): a small workshop with
// electronic parts, screws and drill bits, a pantry, a few events and a
// shopping list. Only into an empty database: `stash db demo`.

import type { Actor } from '@stash/shared/model';
import type { Services } from './services.ts';
import { invalid } from './errors.ts';
import { today } from './domain/items.ts';

type Data = Record<string, unknown>;
interface DemoItem {
  type: string;
  data: Data;
  quantity: number;
  minStock?: number;
  /** Expiry date of the quantity: days from today (types with expiry). */
  expiresIn?: number;
}
interface DemoLocation {
  name: string;
  shortName?: string;
  allowedTypes?: string[];
  note?: string;
  items?: DemoItem[];
  children?: DemoLocation[];
}

const r = (value: string, pkg: string, quantity: number, extra: Data = {}): DemoItem => ({
  type: 'SMD Resistor',
  data: { value, package: pkg, ...extra },
  quantity,
});
const c = (value: string, voltage: string, dielectric: string, pkg: string, quantity: number, minStock?: number): DemoItem => ({
  type: 'SMD Capacitor',
  data: { value, voltage, dielectric, package: pkg },
  quantity,
  minStock,
});

const TREE: DemoLocation[] = [
  {
    name: 'Workshop',
    shortName: 'WS',
    children: [
      {
        name: 'Parts cabinet',
        shortName: 'PC',
        allowedTypes: ['ElectronicPart'],
        note: 'The grey drawer cabinet left of the bench',
        children: [
          {
            name: 'SMD resistors',
            shortName: 'R\\nSMD',
            allowedTypes: ['SMD Resistor'],
            items: [
              r('10k', '0805', 180, { manufacturer: 'Yageo', supplier: 'LCSC' }),
              r('4k7', '0805', 95),
              r('1k', '0805', 140),
              r('100', '0805', 60),
              r('0', '0805', 40, { tolerance: 5 }),
              r('10k', '0603', 220),
              r('330', '0603', 75),
              r('0.1', '1206', 8, { power: '0.5', manufacturer: 'Vishay' }),
            ],
          },
          {
            name: 'SMD capacitors',
            shortName: 'C\\nSMD',
            allowedTypes: ['SMD Capacitor'],
            items: [
              c('100n', '50', 'X7R', '0805', 250, 50),
              c('1u', '25', 'X7R', '0805', 70),
              c('10u', '25', 'X5R', '1206', 12, 20),
              c('22p', '50', 'C0G', '0603', 45),
              c('47u', '16', 'tantalum', 'tantalum_b', 6),
            ],
          },
          {
            name: 'Semiconductors',
            shortName: 'SEMI',
            allowedTypes: ['Diode', 'Transistor', 'IC', 'Optocoupler', 'LED'],
            items: [
              { type: 'Diode', data: { value: '1N4007', kind: 'rectifier', package: 'DO-41' }, quantity: 48 },
              { type: 'Diode', data: { value: 'SS34', kind: 'schottky', package: 'SMA' }, quantity: 15 },
              { type: 'SMD Transistor', data: { value: 'BC817', kind: 'npn', package: 'SOT-23' }, quantity: 30 },
              { type: 'SMD Transistor', data: { value: 'AO3400', kind: 'nmos', package: 'SOT-23' }, quantity: 4, minStock: 10 },
              {
                type: 'IC',
                data: { value: 'AMS1117-3.3', function: 'LDO', package: 'SOT-223', supplier: 'LCSC' },
                quantity: 9,
              },
              { type: 'IC', data: { value: 'NE555', function: 'logic', package: 'DIP-8' }, quantity: 6 },
              { type: 'IC', data: { value: 'LM358', function: 'OPAMP', package: 'SO-8' }, quantity: 11 },
              { type: 'Optocoupler', data: { value: 'PC817', package: 'DIP-4' }, quantity: 10 },
              { type: 'LED', data: { color: 'red', package: '0805' }, quantity: 60 },
              { type: 'LED', data: { color: 'green', package: '5mm' }, quantity: 25 },
            ],
          },
          {
            name: 'Connectors',
            shortName: 'CONN',
            allowedTypes: ['Connector'],
            items: [
              {
                type: 'Connector',
                data: { name: 'Pin header 1x40', series: 'pin_header', pins: 40, pitch: 2.54, gender: 'male', angle: 'straight' },
                quantity: 12,
              },
              {
                type: 'Connector',
                data: { name: 'JST XH 2P', series: 'jst_xh', pins: 2, pitch: 2.5, gender: 'male', angle: 'straight' },
                quantity: 20,
              },
              {
                type: 'Connector',
                data: { name: 'Terminal block 2P', series: 'terminal_block', pins: 2, pitch: 5.08, gender: 'female' },
                quantity: 3,
                minStock: 5,
              },
            ],
          },
          {
            name: 'Modules',
            shortName: 'MOD',
            allowedTypes: ['Module', 'Crystal', 'Other Part'],
            items: [
              { type: 'Module', data: { name: 'ESP32-C3 SuperMini', price: 3.2, supplier: 'AliExpress' }, quantity: 4 },
              { type: 'Module', data: { name: 'MP1584EN buck converter', price: 0.9 }, quantity: 6 },
              { type: 'Module', data: { name: 'BME280 sensor board' }, quantity: 2 },
              { type: 'Crystal', data: { frequency: '16M', package: 'HC49/S' }, quantity: 8 },
            ],
          },
        ],
      },
      {
        name: 'Screw organizer',
        shortName: 'SCREWS',
        allowedTypes: ['Screw'],
        items: [
          {
            type: 'Metric Screw',
            data: { thread: 'M3', length: 8, head: 'cylinder', drive: 'hex_socket', material: 'stainless' },
            quantity: 120,
          },
          {
            type: 'Metric Screw',
            data: { thread: 'M3', length: 12, head: 'countersunk', drive: 'hex_socket', material: 'black' },
            quantity: 45,
          },
          { type: 'Metric Screw', data: { thread: 'M4', length: 20, head: 'pan', drive: 'ph', material: 'zinc' }, quantity: 30 },
          { type: 'Wood Screw', data: { diameter: 4, length: 30, head: 'countersunk', drive: 'tx' }, quantity: 85 },
          { type: 'Wood Screw', data: { diameter: 3.5, length: 16, head: 'pan', drive: 'pz' }, quantity: 60 },
        ],
      },
      {
        name: '3D printer shelf',
        shortName: '3DP',
        allowedTypes: ['3D Printing Supply'],
        items: [
          {
            type: 'Filament',
            data: { material: 'PLA', color: 'black', finish: 'matte', brand: 'Prusament', net_weight: 1000 },
            quantity: 2,
          },
          {
            type: 'Filament',
            data: { material: 'PETG', color: 'orange', brand: 'Prusament', net_weight: 1000 },
            quantity: 1,
            minStock: 1,
          },
          { type: 'Filament', data: { material: 'TPU', color: 'transparent', net_weight: 500, dried: true }, quantity: 1 },
          { type: 'Nozzle', data: { system: 'V6', diameter: 0.4, material: 'hardened_steel' }, quantity: 3 },
        ],
      },
      {
        name: 'Drill bits',
        shortName: 'DRILL',
        allowedTypes: ['Drill Bit'],
        items: [
          { type: 'Drill Bit', data: { kind: 'metal', diameter: 3 }, quantity: 2 },
          { type: 'Drill Bit', data: { kind: 'metal', diameter: 3.3 }, quantity: 1 },
          { type: 'Drill Bit', data: { kind: 'wood', diameter: 6 }, quantity: 1 },
          { type: 'Drill Bit', data: { kind: 'masonry', diameter: 8 }, quantity: 1 },
        ],
      },
    ],
  },
  {
    name: 'Craft room',
    shortName: 'CRAFT',
    children: [
      {
        name: 'Yarn basket',
        shortName: 'YARN',
        allowedTypes: ['Yarn Craft'],
        items: [
          {
            type: 'Yarn',
            data: {
              brand: 'Drops',
              name: 'Nepal',
              fiber: 'blend',
              weight: 'aran',
              color: 'dark_green',
              color_code: '8910',
              ball_weight: 50,
              length: 75,
            },
            quantity: 6,
          },
          {
            type: 'Yarn',
            data: {
              brand: 'Drops',
              name: 'Baby Merino',
              fiber: 'merino',
              weight: 'fingering',
              color: 'light_blue',
              color_code: '11',
            },
            quantity: 3,
          },
          {
            type: 'Yarn',
            data: { name: 'Cotton 8', fiber: 'cotton', weight: 'sport', color: 'yellow' },
            quantity: 1,
            minStock: 2,
          },
          { type: 'Knitting Needle', data: { kind: 'circular', size: 4.5, length: 80, material: 'bamboo' }, quantity: 1 },
          { type: 'Crochet Hook', data: { size: 3.5, material: 'metal' }, quantity: 2 },
        ],
      },
      {
        name: 'Fabric shelf',
        shortName: 'SEW',
        allowedTypes: ['Sewing Supply'],
        items: [
          { type: 'Fabric', data: { material: 'cotton', color: 'navy', pattern: 'dotted', width: 145 }, quantity: 180 },
          { type: 'Fabric', data: { material: 'jersey', color: 'gray', width: 160 }, quantity: 90 },
          {
            type: 'Sewing Thread',
            data: { brand: 'Gütermann', material: 'polyester', color: 'navy', color_code: '310', length: 100 },
            quantity: 2,
          },
          { type: 'Button', data: { diameter: 15, holes: 4, color: 'brown', material: 'wood' }, quantity: 24 },
          { type: 'Zipper', data: { kind: 'invisible', length: 20, color: 'black' }, quantity: 3 },
          { type: 'Trim', data: { kind: 'elastic', width: 20, color: 'white' }, quantity: 250 },
        ],
      },
    ],
  },
  {
    name: 'Pantry',
    shortName: 'PANTRY',
    allowedTypes: ['Food'],
    items: [
      { type: 'Food', data: { name: 'Pasta', size: '500 g', brand: 'Barilla' }, quantity: 4, minStock: 2, expiresIn: 40 },
      { type: 'Food', data: { name: 'Canned tomatoes', size: '400 g' }, quantity: 3, minStock: 3, expiresIn: 9 },
      { type: 'Food', data: { name: 'Olive oil', size: '1 l' }, quantity: 2, expiresIn: 300 },
      { type: 'Food', data: { name: 'Rice', size: '1 kg' }, quantity: 0, minStock: 1 },
      { type: 'Preserve', data: { name: 'Cherry compote', made: 2025, size: '720 ml' }, quantity: 5 },
      { type: 'Food', data: { name: 'Coconut milk', size: '400 ml' }, quantity: 1, expiresIn: -3 },
    ],
  },
  {
    name: 'Bathroom cabinet',
    shortName: 'BATH',
    allowedTypes: ['Supply'],
    items: [
      { type: 'Supply', data: { name: 'Toothpaste', brand: 'Colgate' }, quantity: 3 },
      { type: 'Supply', data: { name: 'Dishwasher tablets', size: '40 pcs' }, quantity: 1, minStock: 1 },
      { type: 'Supply', data: { name: 'AA batteries', size: '4 pcs' }, quantity: 0, minStock: 1 },
    ],
  },
];

/** YYYY-MM-DD, `days` from today. */
function inDays(days: number): string {
  const d = new Date(`${today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Fills an empty database with the demo data, as the given admin. */
export function seedDemo(s: Services, admin: Actor): { locations: number; items: number } {
  const n = (s.db.prepare('SELECT (SELECT COUNT(*) FROM item) + (SELECT COUNT(*) FROM location) AS n').get() as { n: number }).n;
  if (n) throw invalid('demo.notEmpty');

  const ids = new Map<string, number>(); // item key -> id
  let locations = 0;
  let items = 0;
  const initial = s.stock.createEvent(admin, { name: 'Initial stock', note: 'Counted when moving into the new workshop' });

  const add = (loc: DemoLocation, parentId: number | null) => {
    const { items: list, children, ...input } = loc;
    const created = s.locations.create(admin, { ...input, parentId });
    locations++;
    for (const it of list ?? []) {
      const { expiresIn, ...input } = it;
      const expires = expiresIn === undefined ? undefined : inDays(expiresIn);
      const item = s.items.create(admin, { ...input, locationId: created.id, expires }, initial.id);
      ids.set(`${it.type} ${Object.values(it.data).join(' ')}`, item.id);
      items++;
    }
    for (const ch of children ?? []) add(ch, created.id);
  };
  s.db.transaction(() => {
    for (const loc of TREE) add(loc, null);

    const id = (key: string) => {
      const v = [...ids].find(([k]) => k.startsWith(key));
      if (!v) throw new Error(`demo item not found: ${key}`);
      return v[1];
    };
    // a purchase, a board build, a few everyday takes
    for (const [key, delta] of [
      ['SMD Capacitor 100n', 200],
      ['SMD Resistor 10k 0805', 100],
      ['IC AMS1117-3.3', 10],
    ] as const)
      s.stock.change(admin, id(key), { delta, event: 'LCSC order #4711' });
    for (const [key, delta] of [
      ['Module ESP32-C3', -2],
      ['Module MP1584EN', -2],
      ['Module BME280', -2],
      ['SMD Capacitor 100n', -16],
      ['SMD Capacitor 10u', -4],
      ['SMD Resistor 10k 0805', -12],
      ['SMD Resistor 4k7', -4],
      ['SMD Transistor AO3400', -4],
      ['Connector Terminal block', -2],
      ['LED red', -2],
    ] as const)
      s.stock.change(admin, id(key), { delta, event: 'Greenhouse controller ×2', note: 'v1.1 boards' });
    s.stock.change(admin, id('Metric Screw M3 8'), { delta: -8, note: 'Printer enclosure' });
    s.stock.change(admin, id('Food Pasta'), { delta: -1 });
    s.stock.change(admin, id('Food Pasta'), { delta: 2, expires: inDays(220), event: 'Weekly shopping' });
    s.stock.change(admin, id('Supply Toothpaste'), { delta: 1, expires: inDays(20), event: 'Weekly shopping' });
    s.stock.change(admin, id('Fabric cotton'), { delta: -60, event: 'Summer dress' });
    s.stock.change(admin, id('Sewing Thread'), { delta: -1, event: 'Summer dress' });
    s.stock.change(admin, id('Zipper'), { delta: -1, event: 'Summer dress' });
    s.stock.change(admin, id('Filament PETG'), { delta: -1, note: 'Printer enclosure' });
    s.stock.change(admin, id('Food Canned tomatoes'), { delta: -2 });

    s.shopping.add(admin, { itemId: id('SMD Transistor AO3400'), quantity: 20, supplier: 'LCSC' });
    s.shopping.add(admin, { text: 'Heat shrink tubing assortment', quantity: 1, supplier: 'AliExpress' });
    s.shopping.add(admin, { text: 'USB-C receptacles, 16 pin', quantity: 10, source: 'Greenhouse controller ×2' });
  })();
  return { locations, items };
}
