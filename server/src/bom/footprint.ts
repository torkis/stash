// Footprint names -> the package names used in the stock (0805, SOT-23, SO-8…).
// Built-in rules read IPC-7351 names (Altium, many libraries) and the common
// KiCad/Eagle names; config/bom.yaml adds exact names and the connectors that
// are booked by hand (pin headers cut from strips, stacked terminal blocks).

import { existsSync, readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';

export interface BomConfig {
  /** Footprint glob -> package. */
  packages: Array<{ pattern: RegExp; package: string }>;
  /** Footprint globs of connectors booked by hand. */
  manual: RegExp[];
}

const glob = (p: string) =>
  new RegExp(
    `^${p
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
    'i',
  );

/** Merges bom.yaml files; earlier files win for packages (pass the local pack first). */
export function loadBomConfig(paths: string[]): BomConfig {
  const config: BomConfig = { packages: [], manual: [] };
  for (const path of paths) {
    if (!existsSync(path)) continue;
    const raw = (parseYaml(readFileSync(path, 'utf8')) ?? {}) as { packages?: Record<string, unknown>; manual?: unknown[] };
    config.packages.push(...Object.entries(raw.packages ?? {}).map(([p, pkg]) => ({ pattern: glob(p), package: String(pkg) })));
    config.manual.push(...(raw.manual ?? []).map((p) => glob(String(p))));
  }
  return config;
}

/** Metric chip size code (IPC, KiCad "…Metric") -> imperial. */
const CHIP: Record<string, string> = {
  '0603': '0201',
  '1005': '0402',
  '1608': '0603',
  '2012': '0805',
  '3216': '1206',
  '3225': '1210',
  '4532': '1812',
  '5025': '2010',
  '5750': '2220',
  '6332': '2512',
};
/** Molded tantalum case (EIA metric) -> stock package key. */
const TANTALUM: Record<string, string> = {
  '3216': 'tantalum_a',
  '3528': 'tantalum_b',
  '6032': 'tantalum_c',
  '7343': 'tantalum_d',
};
const IMPERIAL = new Set(Object.values(CHIP));

/** Package from built-in rules, or null. */
export function packageFromRules(footprint: string): string | null {
  const f = footprint.trim().toUpperCase();
  let m: RegExpExecArray | null;

  // IPC-7351 chips: RESC2012X60N, CAPC1608X90N, INDC3216…, LEDC1608…
  if ((m = /^(?:RES|CAP|IND|LED|DIO|FUS|BEAD)C(\d{4})X/.exec(f))) return CHIP[m[1]!] ?? null;
  // LED with a chip size in a vendor name: LED_KINGBRIGHT_KPH-1608SURCK
  if ((m = /^LED.*?(?:^|\D)(1005|1608|2012|3216)(?:\D|$)/.exec(f))) return CHIP[m[1]!]!;
  // radial / axial capacitors: CAPPR350-850X1650 (polarized radial), CAPR500-…, CAPAX…
  if (/^CAPP?R\d/.test(f)) return 'radial';
  if (/^CAPP?AX/.test(f)) return 'axial';
  // molded tantalum: CAPT3528X210N
  if ((m = /^CAPT(\d{4})X/.exec(f))) return TANTALUM[m[1]!] ?? null;
  // KiCad R_0805_2012Metric, C_0603_1608Metric, LED_0603_1608Metric
  if ((m = /_(\d{4})_(\d{4})METRIC/.exec(f))) return CHIP[m[2]!] ?? m[1]!;
  // Eagle / generic R0805, C0603, 0805
  if ((m = /^(?:[RCL]|LED)?[-_]?(\d{4})$/.exec(f)) && IMPERIAL.has(m[1]!)) return m[1]!;

  // SOT: SOT95P230X110-3N (pitch 0.95: SOT-23 family), SOT65P210… (SOT-323/363), SOT230P700… (SOT-223)
  if ((m = /^SOT(\d+)P(\d+)X\d+-(\d+)N?/.exec(f))) {
    const [pitch, pins] = [Number(m[1]), Number(m[3])];
    if (pitch === 95) return pins === 3 ? 'SOT-23' : `SOT-23-${pins}`;
    if (pitch === 65) return pins === 3 ? 'SOT-323' : pins === 6 ? 'SOT-363' : `SC-70-${pins}`;
    if (pitch === 50) return pins === 3 ? 'SOT-523' : 'SOT-563';
    if (pitch === 230) return 'SOT-223';
    if (pitch === 150) return 'SOT-89';
  }
  if ((m = /^SOT-?(23|223|89|323|363|523|563|723)(?:-(\d))?\b/.exec(f))) return `SOT-${m[1]}${m[2] ? `-${m[2]}` : ''}`;
  // SOIC127P600X175-8N -> SO-8; 1030/1060 body -> SO-n WIDE
  if ((m = /^SOIC127P(\d+)X\d+-(\d+)N?/.exec(f))) return `SO-${m[2]}${Number(m[1]) >= 1000 ? ' WIDE' : ''}`;
  if ((m = /^SOIC-?(\d+)/.exec(f))) return `SO-${m[1]}`;
  // TSSOP / MSOP / SSOP from pitch and body
  if ((m = /^(?:T?SOP)(\d+)P(\d+)X\d+-(\d+)N?/.exec(f))) {
    const [pitch, span, pins] = [Number(m[1]), Number(m[2]), m[3]];
    if (pitch === 65 && span >= 600) return `TSSOP-${pins}`;
    if ((pitch === 65 || pitch === 50) && span < 600) return `MSOP-${pins}`;
    if (pitch === 65) return `SSOP-${pins}`;
  }
  if ((m = /^(TSSOP|MSOP|SSOP)-?(\d+)/.exec(f))) return `${m[1]}-${m[2]}`;
  // DIP762W51P254L851H508Q6N -> DIP-6; DIP-8, DIL8
  if ((m = /^DIP\d+.*Q(\d+)/.exec(f)) || (m = /^DI[PL]-?(\d+)$/.exec(f))) return `DIP-${m[1]}`;
  // QFN / LQFP
  if (/^(?:V)?QFN\d+P.*-(\d+)N?/.test(f)) return 'QFN';
  if ((m = /^QFP(?:50|65|80)P.*-(\d+)N?/.exec(f)) || (m = /^LQFP-?(\d+)/.exec(f))) return `LQFP-${m[1]}`;
  // molded diodes: DIOM5127X229N / 5226 (SMA), 5436 (SMB), 7959 (SMC); SOD
  if ((m = /^DIOM(\d{2})(\d{2})X/.exec(f))) {
    const len = Number(m[1]);
    return len <= 53 ? 'SMA' : len <= 56 ? 'SMB' : 'SMC';
  }
  if (/^(?:D_)?SMA\b|DO-?214AC/.test(f)) return 'SMA';
  if (/^(?:D_)?SMB\b|DO-?214AA/.test(f)) return 'SMB';
  if (/^(?:D_)?SMC\b|DO-?214AB/.test(f)) return 'SMC';
  if (/^SODFL1608|SOD-?523/.test(f)) return 'SOD-523';
  if (/^SOD3716|SOD-?123/.test(f)) return 'SOD-123';
  if (/^SOD2513|SOD-?323/.test(f)) return 'SOD-323';
  if (/MINIMELF|SOD-?80|DIOMELF3515/.test(f)) return 'MiniMELF';
  // TO packages
  if (/TO-?252|DPAK/.test(f) && !/D2PAK/.test(f)) return 'DPAK';
  if (/TO-?263|D2PAK/.test(f)) return 'D2PAK';
  if ((m = /^TO-?(92|126|220|247|3P|264)\b/.exec(f))) return `TO-${m[1]}`;
  if (/^DO-?41\b/.test(f)) return 'DO-41';
  if (/^DO-?35\b/.test(f)) return 'DO-35';
  return null;
}

export function packageOf(footprint: string, config: BomConfig): string | null {
  const name = footprint.trim();
  if (!name) return null;
  return config.packages.find((p) => p.pattern.test(name))?.package ?? packageFromRules(name);
}

export const isManual = (footprint: string, config: BomConfig) => config.manual.some((p) => p.test(footprint.trim()));

/** Pins and pitch of a connector, for the "book by hand" reminder. */
export function connectorShape(footprint: string, description: string | null): { pins: number | null; pitch: number | null } {
  const text = `${footprint} ${description ?? ''}`;
  let pins: number | null = null;
  let m = /HDR(\d+)X(\d+)/i.exec(footprint);
  if (m) pins = Number(m[1]) * Number(m[2]);
  else if ((m = /(\d+)\s*-?\s*P(?:in|os)?\b/i.exec(text))) pins = Number(m[1]);
  m = /(?:-|_P|\bP)(\d+(?:\.\d+)?)(?:mm)?[-_]/i.exec(footprint) ?? /(\d+\.\d+)\s*mm/i.exec(text);
  const pitch = m ? Number(m[1]) : null;
  return { pins, pitch: pitch && pitch > 0.4 && pitch < 15 ? pitch : null };
}

/** Same package spelled differently: "SOT23", "sot-23", "SOIC-8" ~ "SO-8". */
export const samePackage = (a: string, b: string) => {
  const n = (s: string) =>
    s
      .toLowerCase()
      .replace(/^soic/, 'so')
      .replace(/[\s_-]+/g, '');
  return n(a) === n(b);
};
