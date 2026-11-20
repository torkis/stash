// BOM files from PCB tools -> uniform lines. Tools name the same things
// differently; a profile maps their column names. The comment/value column is
// the part as drawn on the schematic and is trusted; LibRef is only a hint.

import type { BomLine } from '@stash/shared/model';
import { parseCsv } from '../transfer/csv.ts';
import { invalid } from '../errors.ts';

type Field = 'designators' | 'comment' | 'footprint' | 'quantity' | 'description' | 'libref' | 'mpn' | 'manufacturer' | 'dnp';

interface Profile {
  name: 'altium' | 'kicad' | 'eagle' | 'generic';
  /** Column names (lowercase, spaces collapsed) per field, first match wins. */
  columns: Partial<Record<Field, string[]>>;
  /** Recognised when the header has all of these. */
  requires: string[];
}

const COMMON: Partial<Record<Field, string[]>> = {
  quantity: ['quantity', 'qty', 'quantity per pcb', 'count'],
  description: ['description', 'desc'],
  mpn: ['mpn', 'manufacturer part number', 'manufacturer part number 1', 'mfr part number', 'mfr. part number', 'part number'],
  manufacturer: ['manufacturer', 'manufacturer 1', 'mfr', 'mfr.'],
  dnp: ['dnp', 'do not populate', 'fitted', 'populate'],
};

const PROFILES: Profile[] = [
  {
    name: 'altium',
    requires: ['designator', 'comment'],
    columns: {
      ...COMMON,
      designators: ['designator'],
      comment: ['comment'],
      footprint: ['footprint'],
      libref: ['libref', 'lib ref'],
    },
  },
  {
    name: 'kicad',
    requires: ['reference', 'value'],
    columns: { ...COMMON, designators: ['reference', 'references', 'refs'], comment: ['value'], footprint: ['footprint'] },
  },
  {
    name: 'kicad',
    requires: ['references', 'value'],
    columns: { ...COMMON, designators: ['references', 'reference', 'refs'], comment: ['value'], footprint: ['footprint'] },
  },
  {
    name: 'eagle',
    requires: ['part', 'value'],
    columns: { ...COMMON, designators: ['part', 'parts'], comment: ['value'], footprint: ['package'], libref: ['device'] },
  },
  {
    name: 'generic',
    requires: ['designator', 'value'],
    columns: { ...COMMON, designators: ['designator'], comment: ['value'], footprint: ['footprint', 'package'] },
  },
];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** "R1, R2-R4 R7" -> R1 R2 R3 R4 R7 */
export function splitDesignators(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,;\s]+/).filter(Boolean)) {
    const range = /^([A-Za-z_]+)(\d+)-(?:\1)?(\d+)$/.exec(part);
    if (range && Number(range[3]) >= Number(range[2]) && Number(range[3]) - Number(range[2]) < 500) {
      for (let n = Number(range[2]); n <= Number(range[3]); n++) out.push(`${range[1]}${n}`);
    } else out.push(part);
  }
  return out;
}

const DNP_VALUE = /^(dnp|dnf|nf|n\/?c|nm|not fitted|do not (fit|place|populate))$/i;

function isDnp(dnpCell: string | undefined, column: string | undefined, comment: string): boolean {
  if (DNP_VALUE.test(comment.trim())) return true;
  if (dnpCell === undefined || column === undefined) return false;
  const v = dnpCell.trim().toLowerCase();
  // "Fitted" / "Populate" columns say the opposite of "DNP"
  if (column === 'fitted' || column === 'populate') return /^(not fitted|no|0|false|dnp)$/.test(v);
  return /^(1|x|yes|true|dnp|dnf)$/.test(v);
}

/** BOM text (CSV or tab separated) -> tool profile and lines; identical parts are merged. */
export function parseBom(text: string): { profile: Profile['name']; lines: BomLine[] } {
  const rows = parseCsv(text);
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const header = rows[h]!.map(norm);
    const profile = PROFILES.find((p) => p.requires.every((c) => header.includes(c)));
    if (!profile) continue;
    const col = (f: Field) => {
      for (const name of profile.columns[f] ?? []) {
        const i = header.indexOf(name);
        if (i >= 0) return { i, name };
      }
      return undefined;
    };
    const c = Object.fromEntries(
      (['designators', 'comment', 'footprint', 'quantity', 'description', 'libref', 'mpn', 'manufacturer', 'dnp'] as Field[]).map(
        (f) => [f, col(f)],
      ),
    ) as Record<Field, { i: number; name: string } | undefined>;
    const cell = (row: string[], f: Field) => (c[f] ? (row[c[f]!.i] ?? '').trim() : '');

    const lines: BomLine[] = [];
    const byPart = new Map<string, BomLine>(); // Eagle lists every part on its own row
    for (let r = h + 1; r < rows.length; r++) {
      const row = rows[r]!;
      const designators = splitDesignators(cell(row, 'designators'));
      const comment = cell(row, 'comment');
      if (!designators.length && !comment) continue;
      const qty = Number.parseInt(cell(row, 'quantity'), 10);
      const line: BomLine = {
        row: r + 1,
        designators,
        quantity: Number.isFinite(qty) && qty > 0 ? qty : Math.max(designators.length, 1),
        comment,
        footprint: cell(row, 'footprint').replace(/^[^:]*:/, ''), // KiCad "Library:Footprint"
        description: cell(row, 'description') || null,
        libref: cell(row, 'libref') || null,
        mpn: cell(row, 'mpn') || null,
        manufacturer: cell(row, 'manufacturer') || null,
        dnp: isDnp(c.dnp ? cell(row, 'dnp') : undefined, c.dnp?.name, comment),
      };
      const key = `${norm(line.comment)}|${norm(line.footprint)}|${line.mpn ?? ''}|${line.dnp}`;
      const same = byPart.get(key);
      if (same && !c.quantity) {
        same.designators.push(...line.designators);
        same.quantity += line.quantity;
        continue;
      }
      byPart.set(key, line);
      lines.push(line);
    }
    return { profile: profile.name, lines };
  }
  throw invalid('bom.unknownFormat');
}
