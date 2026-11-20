import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSi, formatSi, compactSi } from '../src/catalog/si.ts';

test('parseSi', () => {
  const cases: Record<string, number> = {
    '4k7': 4700,
    '4.7k': 4700,
    '4,7k': 4700,
    '10k': 10000,
    '10K': 10000,
    '1R5': 1.5,
    '100n': 1e-7,
    '100nF': 1e-7,
    '2.2M': 2.2e6,
    '0.1u': 1e-7,
    '0.1µ': 1e-7,
    '470': 470,
    '1e3': 1000,
    '10 kΩ': 10000,
    '330ohm': 330,
    '.5': 0.5,
  };
  for (const [s, v] of Object.entries(cases)) assert.equal(parseSi(s, s.endsWith('F') ? 'F' : 'Ω'), v, s);
  for (const s of ['', 'abc', '4k7k', '1..2', 'M3']) assert.equal(parseSi(s), null, s);
  assert.equal(parseSi(12), 12);
});

test('formatSi', () => {
  assert.equal(formatSi(4700, 'Ω'), '4.7kΩ');
  assert.equal(formatSi(1e-7, 'F'), '100nF');
  assert.equal(formatSi(2.2e6), '2.2M');
  assert.equal(formatSi(0.25, 'W'), '250mW');
  assert.equal(formatSi(470), '470');
  assert.equal(formatSi(0), '0');
  // farads skip milli
  assert.equal(formatSi(4.7e-3, 'F'), '4700µF');
  assert.equal(formatSi(4.7e-3, '', 'F'), '4700µ');
  assert.equal(formatSi(4.7e-3, 'H'), '4.7mH');
});

test('compactSi', () => {
  assert.equal(compactSi(4700), '4k7');
  assert.equal(compactSi(10000), '10k');
  assert.equal(compactSi(1.5), '1R5');
  assert.equal(compactSi(1e-7), '100n');
  assert.equal(compactSi(2.2e-6), '2µ2');
});
