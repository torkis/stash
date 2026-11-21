// Labels of the item type catalog, from Java-style properties files
// (config/catalog/<pack>/labels[.<locale>].properties):
//
//   [<type>.]<field>[.values.<value>][.<locale>]=text
//   <type>[.<locale>]=text
//   units.<unit>[.<locale>]=singular|plural     (quantity units, see quantity_unit)
//
// <value> is an enum value or a suggestion key of the field.
//
// <type> is the type name in lower case with "_" for other characters
// (SMD Resistor -> smd_resistor). A key without a locale applies to every
// language. A field or value label is looked up on the type, then on its
// ancestors (nearest first), then without a type; each step tries the
// requested locale, then the language-neutral key. If nothing matches, the
// same is repeated in the default locale. Type labels are not inherited.

import { DEFAULT_LOCALE, LOCALES, isLocale, type Locale } from '@stash/shared/i18n';
import type { ItemType } from './catalog.ts';

export class LabelsError extends Error {}

/** Key prefix of quantity unit labels. */
const UNITS = 'units';

export interface PropertyEntry {
  key: string;
  value: string;
  line: number;
  /** File it came from, for messages. */
  source?: string;
}

/** Parses Java .properties syntax (UTF-8): comments, continuations, escapes. */
export function parseProperties(text: string): PropertyEntry[] {
  const out: PropertyEntry[] = [];
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i++) {
    const startLine = i + 1;
    let line = lines[i]!.replace(/^[ \t\f]+/, '');
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue;
    // a line ending in an odd number of backslashes continues on the next one
    while (/(^|[^\\])(\\\\)*\\$/.test(line) && i + 1 < lines.length) {
      line = line.slice(0, -1) + lines[++i]!.replace(/^[ \t\f]+/, '');
    }
    let keyEnd = 0;
    while (keyEnd < line.length && !/[=: \t\f]/.test(line[keyEnd]!)) keyEnd += line[keyEnd] === '\\' ? 2 : 1;
    const key = unescape(line.slice(0, keyEnd));
    let rest = line.slice(keyEnd).replace(/^[ \t\f]*/, '');
    if (rest.startsWith('=') || rest.startsWith(':')) rest = rest.slice(1).replace(/^[ \t\f]*/, '');
    out.push({ key, value: unescape(rest), line: startLine });
  }
  return out;
}

function unescape(s: string): string {
  return s.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, c: string) => {
    if (c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
    return ({ t: '\t', n: '\n', r: '\r', f: '\f' } as Record<string, string>)[c] ?? c;
  });
}

/** Property key prefix of a type: "SMD Resistor" -> "smd_resistor". */
export const typeKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

const lookupKey = (scope: string | null, field: string | null, value: string | null, locale: Locale | null) =>
  `${scope ?? ''}\u0000${field ?? ''}\u0000${value ?? ''}\u0000${locale ?? ''}`;

export class CatalogLabels {
  private readonly texts = new Map<string, string>();
  private readonly types: Map<string, ItemType>;

  constructor(types: Map<string, ItemType>, entries: PropertyEntry[] = [], source = 'labels') {
    this.types = types;
    const byKey = new Map<string, string>();
    for (const t of types.values()) {
      const k = typeKey(t.name);
      const other = byKey.get(k);
      if (other) throw new LabelsError(`types "${other}" and "${t.name}" have the same label key "${k}"`);
      byKey.set(k, t.name);
    }
    const fieldKeys = new Set([...types.values()].flatMap((t) => [...t.fields.keys()]));
    for (const k of byKey.keys()) {
      if (fieldKeys.has(k)) throw new LabelsError(`label key "${k}" is both a type and a field`);
    }
    if (byKey.has(UNITS) || fieldKeys.has(UNITS)) throw new LabelsError(`"${UNITS}" is reserved for quantity unit labels`);
    const units = new Set([...types.values()].map((t) => t.quantityUnit).filter((u) => u !== null));

    for (const { key, value, line, source: file } of entries) {
      const where = `${file ?? source}:${line}: ${key}`;
      const parts = key.split('.');
      const locale = isLocale(parts.at(-1)) ? (parts.pop() as Locale) : null;
      if (parts[0] === UNITS) {
        const unit = parts.slice(1).join('.');
        if (!units.has(unit)) throw new LabelsError(`${where}: no type has the quantity unit "${unit}"`);
        this.texts.set(lookupKey(UNITS, null, unit, locale), value);
        continue;
      }
      const typeName = byKey.get(parts[0] ?? '') ?? null;
      if (typeName) parts.shift();
      if (!parts.length) {
        if (!typeName) throw new LabelsError(`${where}: empty key`);
        this.texts.set(lookupKey(typeName, null, null, locale), value);
        continue;
      }
      const field = parts[0]!;
      // a type's label also covers the fields of its descendants
      const owners = typeName
        ? [...types.values()].filter((t) => t.name === typeName || t.ancestors.includes(typeName))
        : [...types.values()];
      const defs = owners.map((t) => t.fields.get(field)).filter((f) => f !== undefined);
      if (!defs.length) {
        throw new LabelsError(`${where}: unknown ${typeName ? `field "${field}" of ${typeName}` : `type or field "${field}"`}`);
      }
      if (parts.length === 1) {
        this.texts.set(lookupKey(typeName, field, null, locale), value);
      } else if (parts[1] === 'values' && parts.length > 2) {
        const enumValue = parts.slice(2).join('.'); // values may contain dots (M2.5)
        if (!defs.some((f) => f.values?.includes(enumValue) || f.suggestions?.includes(enumValue))) {
          throw new LabelsError(`${where}: "${enumValue}" is not a value or suggestion of ${field}`);
        }
        this.texts.set(lookupKey(typeName, field, enumValue, locale), value);
      } else {
        throw new LabelsError(`${where}: expected <field>, <field>.values.<value> (optionally with a type prefix and a locale)`);
      }
    }
  }

  private find(scopes: Array<string | null>, field: string | null, value: string | null, locale: Locale): string | undefined {
    for (const loc of locale === DEFAULT_LOCALE ? [locale] : [locale, DEFAULT_LOCALE]) {
      for (const scope of scopes) {
        const text = this.texts.get(lookupKey(scope, field, value, loc)) ?? this.texts.get(lookupKey(scope, field, value, null));
        if (text !== undefined) return text;
      }
    }
    return undefined;
  }

  /** The type and its ancestors (nearest first), then the type-independent scope. */
  private scopes(typeName: string): Array<string | null> {
    const t = this.types.get(typeName);
    return [typeName, ...[...(t?.ancestors ?? [])].reverse(), null];
  }

  typeLabel(typeName: string, locale: Locale): string | undefined {
    return this.find([typeName], null, null, locale);
  }

  fieldLabel(typeName: string, field: string, locale: Locale): string | undefined {
    return this.find(this.scopes(typeName), field, null, locale);
  }

  valueLabel(typeName: string, field: string, value: string, locale: Locale): string | undefined {
    return this.find(this.scopes(typeName), field, value, locale);
  }

  /** "singular|plural" (or one form) of a quantity unit. */
  unitLabel(unit: string, locale: Locale): string | undefined {
    return this.find([UNITS], null, unit, locale);
  }

  /**
   * Labels missing in a locale (the UI would show the raw key or the
   * default-language text): types, fields, the values of enums that have at
   * least one value label, and suggestions labelled in another language.
   * Codes like "0805" or "X7R" need no label. A field is reported once, on
   * the topmost type that has it.
   */
  missing(): Array<{ locale: Locale; what: string }> {
    const out: Array<{ locale: Locale; what: string }> = [];
    const reported = new Set<string>();
    for (const locale of LOCALES) {
      // units labelled in some language (codes like "cm" need none)
      for (const unit of new Set([...this.types.values()].map((t) => t.quantityUnit))) {
        if (unit === null) continue;
        const labelled = LOCALES.some((l) => this.findExact([UNITS], null, unit, l));
        if (labelled && !this.findExact([UNITS], null, unit, locale)) out.push({ locale, what: `units.${unit}` });
      }
      for (const t of this.types.values()) {
        if (!this.findExact([t.name], null, null, locale)) out.push({ locale, what: `type ${t.name}` });
        for (const [key, f] of t.fields) {
          const owner = [...t.ancestors, t.name].find((a) => this.types.get(a)?.fields.has(key))!;
          const report = (what: string) => {
            if (reported.has(`${locale}:${what}`)) return;
            reported.add(`${locale}:${what}`);
            out.push({ locale, what });
          };
          if (!this.findExact(this.scopes(t.name), key, null, locale)) report(`${owner}.${key}`);
          if (f.values?.some((v) => this.valueLabel(t.name, key, v, locale) !== undefined)) {
            for (const v of f.values) {
              if (!this.findExact(this.scopes(t.name), key, v, locale)) report(`${t.name}.${key}.values.${v}`);
            }
          }
          for (const v of f.suggestions ?? []) {
            const labelled = LOCALES.some((l) => this.findExact(this.scopes(t.name), key, v, l));
            if (labelled && !this.findExact(this.scopes(t.name), key, v, locale)) report(`${t.name}.${key}.values.${v}`);
          }
        }
      }
    }
    return out;
  }

  /** Lookup in one locale only (plus language-neutral keys), no default-locale fallback. */
  private findExact(scopes: Array<string | null>, field: string | null, value: string | null, locale: Locale): boolean {
    return scopes.some(
      (scope) => this.texts.has(lookupKey(scope, field, value, locale)) || this.texts.has(lookupKey(scope, field, value, null)),
    );
  }
}
