// Minimal RFC 4180 CSV reader/writer: quotes, newlines inside fields, BOM,
// delimiter detection (, ; tab) — Hungarian LibreOffice/Excel default to ";".

export function detectDelimiter(text: string): string {
  const end = text.search(/\r?\n/);
  const firstLine = end === -1 ? text : text.slice(0, end);
  const counts = [',', ';', '\t'].map((d) => [d, countOutsideQuotes(firstLine, d)] as const);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] > 0 ? counts[0]![0] : ',';
}

function countOutsideQuotes(line: string, d: string): number {
  let n = 0;
  let quoted = false;
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (ch === d && !quoted) n++;
  }
  return n;
}

/** Text -> rows of fields. Blank rows are dropped. */
export function parseCsv(input: string, delimiter?: string): string[][] {
  const text = String(input ?? '').replace(/^\uFEFF/, '');
  const d = delimiter ?? detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === d) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export interface CsvRecord {
  /** 1-based line number in the file (header is line 1). */
  line: number;
  values: Record<string, string>;
}

/** CSV with a header row -> records keyed by column name (values trimmed). */
export function parseCsvRecords(text: string): { header: string[]; records: CsvRecord[] } {
  const rows = parseCsv(text);
  if (!rows.length) return { header: [], records: [] };
  const header = rows[0]!.map((h) => h.trim());
  const records = rows.slice(1).map((r, i) => ({
    line: i + 2,
    values: Object.fromEntries(header.map((h, j) => [h, (r[j] ?? '').trim()])),
  }));
  return { header, records };
}

function escape(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows -> CSV text with a BOM (so Excel recognizes UTF-8). */
export function toCsv(header: string[], rows: Array<Record<string, unknown>>): string {
  const lines = [header.map(escape).join(',')];
  for (const r of rows) lines.push(header.map((h) => escape(r[h])).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
