// Values with SI prefixes: "4k7", "100n", "2.2M", "1R5", "0.1u", "10 kΩ" <-> number.

const PREFIX: Record<string, number> = {
  p: -12,
  n: -9,
  u: -6,
  µ: -6,
  μ: -6,
  m: -3,
  R: 0,
  r: 0,
  '': 0,
  k: 3,
  K: 3,
  M: 6,
  G: 9,
};

const DISPLAY: Array<[number, string]> = [
  [9, 'G'],
  [6, 'M'],
  [3, 'k'],
  [0, ''],
  [-3, 'm'],
  [-6, 'µ'],
  [-9, 'n'],
  [-12, 'p'],
];

/**
 * Text -> number. Numbers pass through. Returns null for invalid input.
 * The unit (e.g. "Ω", "F") may be appended.
 */
export function parseSi(input: unknown, unit?: string): number | null {
  if (typeof input === 'number') return Number.isFinite(input) ? input : null;
  if (typeof input !== 'string') return null;
  let s = input.trim().replace(/\s+/g, '').replace(',', '.');
  if (unit && s.endsWith(unit)) s = s.slice(0, -unit.length);
  if (/ohm$/i.test(s)) s = s.slice(0, -3);
  if (s === '') return null;

  // 4k7, 1R5: the prefix takes the place of the decimal point
  let m = /^(\d+)([pnuµμmRrkKMG])(\d+)$/.exec(s);
  if (m) return round(Number(`${m[1]}.${m[3]}`) * 10 ** PREFIX[m[2]!]!);

  m = /^(\d+(?:\.\d+)?|\.\d+)(?:e([+-]?\d+))?([pnuµμmRrkKMG]?)$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]) * 10 ** Number(m[2] ?? 0);
  return round(n * 10 ** PREFIX[m[3]!]!);
}

/**
 * Number -> "4.7k", "100n", with the unit if given. `kind` is the field's unit
 * even when it isn't printed: farads skip milli (4700µF, not 4.7mF).
 */
export function formatSi(value: unknown, unit = '', kind: string | undefined = unit): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  if (value === 0) return `0${unit}`;
  const abs = Math.abs(value);
  for (const [exp, p] of DISPLAY) {
    if (exp === -3 && kind === 'F') continue;
    if (abs >= 10 ** exp * (1 - 1e-9)) return `${trim(round(value / 10 ** exp))}${p}${unit}`;
  }
  const [exp, p] = DISPLAY.at(-1)!;
  return `${trim(round(value / 10 ** exp))}${p}${unit}`;
}

/** Number -> compact form with the prefix as decimal point: 4700 -> "4k7", 1.5 -> "1R5". */
export function compactSi(value: unknown, kind = ''): string {
  const s = formatSi(value, '', kind);
  const m = /^(-?\d+)(?:\.(\d+))?([a-zA-Zµ]?)$/.exec(s);
  if (!m) return s;
  const [, int, frac, prefix] = m;
  if (!frac) return `${int}${prefix}`;
  return `${int}${prefix || 'R'}${frac}`;
}

// Removes floating point noise (4.7 * 1e3 = 4700.000000000001).
function round(n: number): number {
  return Number(n.toPrecision(12));
}

function trim(n: number): string {
  return String(Number(n.toPrecision(6)));
}
