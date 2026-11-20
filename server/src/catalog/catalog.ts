// Item type catalog: loads config/types.yaml, resolves inheritance, builds a
// JSON Schema per type, validates item data, renders titles and search text.
//
// Evolution keys (see SPEC / evolution.ts):
//   type:  renamed_from: [OldName], removed_fields: [old_key]
//   field: renamed_from: [old_key]
//   enum value: { key: { label: …, renamed_from: [old value] } }
//
// Labels may be plain text or per locale: label: { hu: Ellenállás, en: Resistor }.
// Enum values are language-neutral keys; their labels are given per value:
//   values: [ "0805", { rectifier: { hu: egyenirányító, en: rectifier } } ]

import { readFileSync } from 'node:fs';
import YAML from 'yaml';
import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import addFormatsModule from 'ajv-formats';
import { parseSi, formatSi, compactSi } from './si.ts';
import { fieldError, type FieldError } from '../errors.ts';
import type { FieldType, ItemData, TypeInfo } from '@stash/shared/model';
import { DEFAULT_LOCALE, LOCALES, isLocale, localize, type Locale, type LocalizedText } from '@stash/shared/i18n';

export type { ItemData };

// ajv-formats is CommonJS; its default export is the plugin function.
const addFormats = addFormatsModule as unknown as (ajv: Ajv, formats: string[]) => void;

export const FIELD_TYPES = [
  'string',
  'text',
  'number',
  'integer',
  'boolean',
  'enum',
  'price',
  'si',
  'url',
] as const satisfies readonly FieldType[];

const FIELD_KEYS = ['type', 'label', 'required', 'default', 'unit', 'min', 'max', 'values', 'suggestions', 'renamed_from'];
const TYPE_KEYS = ['parent', 'abstract', 'label', 'fields', 'title', 'min_stock', 'renamed_from', 'removed_fields'];

export interface FieldDef {
  type: FieldType;
  label?: LocalizedText;
  required?: boolean;
  default?: unknown;
  unit?: string;
  min?: number;
  max?: number;
  /** Enum keys, in order. */
  values?: string[];
  /** Enum key -> label (only for keys that have one). */
  valueLabels?: Record<string, LocalizedText>;
  /** Old enum value -> current key. */
  valueRenames?: Record<string, string>;
  suggestions?: string[];
  renamedFrom?: string[];
}

export interface ItemType {
  name: string;
  label: LocalizedText;
  parent: string | null;
  ancestors: string[];
  abstract: boolean;
  fields: Map<string, FieldDef>;
  title: string | null;
  minStock: number | null;
  renamedFrom: string[];
  removedFields: string[];
}

export type ValidationResult = { ok: true; data: ItemData } | { ok: false; errors: FieldError[] };

export class CatalogError extends Error {}

type RawField = Record<string, unknown>;
interface RawType {
  parent?: string;
  abstract?: boolean;
  label?: LocalizedText;
  fields?: Record<string, RawField>;
  title?: string;
  min_stock?: number;
  renamed_from?: string[];
  removed_fields?: string[];
}

export function loadCatalog(path: string): Catalog {
  return createCatalog(YAML.parse(readFileSync(path, 'utf8')));
}

export function createCatalog(doc: unknown): Catalog {
  const raw = (doc as { types?: Record<string, RawType> } | null)?.types;
  if (!raw || typeof raw !== 'object') throw new CatalogError('missing "types" key');

  const resolved = new Map<string, ItemType>();
  const resolving = new Set<string>();

  const resolve = (name: string): ItemType => {
    const done = resolved.get(name);
    if (done) return done;
    const def = raw[name];
    if (!def) throw new CatalogError(`unknown type: ${name}`);
    if (resolving.has(name)) throw new CatalogError(`circular inheritance: ${name}`);
    resolving.add(name);
    for (const k of Object.keys(def)) {
      if (!TYPE_KEYS.includes(k)) throw new CatalogError(`${name}: unknown key "${k}"`);
    }

    const parent = def.parent ? resolve(def.parent) : null;
    // Parent fields keep their order; the child overrides or extends them.
    const fields = new Map<string, FieldDef>(parent ? [...parent.fields].map(([k, f]) => [k, { ...f }]) : []);
    for (const [key, rawField] of Object.entries(def.fields ?? {})) {
      const base = fields.get(key);
      const next = toFieldDef(name, key, rawField);
      let merged: FieldDef;
      if (base && (rawField.type === undefined || rawField.type === base.type)) {
        merged = { ...base, ...stripUndefined(next), type: base.type };
      } else {
        // On a type change only display properties are inherited.
        merged = { ...next, label: next.label ?? base?.label, unit: next.unit ?? base?.unit };
      }
      fields.set(key, checkField(name, key, merged));
    }

    const type: ItemType = {
      name,
      label: localizedText(name, def.label) ?? name,
      parent: parent?.name ?? null,
      ancestors: parent ? [...parent.ancestors, parent.name] : [],
      abstract: Boolean(def.abstract),
      fields,
      title: def.title ?? parent?.title ?? null,
      minStock: def.min_stock ?? parent?.minStock ?? null,
      renamedFrom: stringList(name, 'renamed_from', def.renamed_from),
      removedFields: stringList(name, 'removed_fields', def.removed_fields),
    };
    if (type.title) {
      for (const [, key] of type.title.matchAll(/\{(\w+)\}/g)) {
        if (!fields.has(key!)) throw new CatalogError(`${name}: title refers to an unknown field: {${key}}`);
      }
    }
    for (const key of type.removedFields) {
      if (fields.has(key)) throw new CatalogError(`${name}: "${key}" is both a field and in removed_fields`);
    }
    resolving.delete(name);
    resolved.set(name, type);
    return type;
  };

  for (const name of Object.keys(raw)) resolve(name);
  checkRenames(resolved);
  return new Catalog(resolved);
}

function toFieldDef(typeName: string, key: string, f: RawField): FieldDef {
  for (const k of Object.keys(f)) {
    if (!FIELD_KEYS.includes(k)) throw new CatalogError(`${typeName}.${key}: unknown property "${k}"`);
  }
  const enumValues = f.values === undefined ? undefined : parseValues(`${typeName}.${key}`, f.values);
  return {
    type: f.type as FieldType,
    label: localizedText(`${typeName}.${key}`, f.label),
    required: f.required as boolean | undefined,
    default: f.default,
    unit: f.unit as string | undefined,
    min: f.min as number | undefined,
    max: f.max as number | undefined,
    values: enumValues?.keys,
    valueLabels: enumValues?.labels,
    valueRenames: enumValues?.renames,
    suggestions: f.suggestions as string[] | undefined,
    renamedFrom: f.renamed_from === undefined ? undefined : stringList(`${typeName}.${key}`, 'renamed_from', f.renamed_from),
  };
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function stringList(where: string, key: string, v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new CatalogError(`${where}: ${key} must be a list`);
  return v.map(String);
}

function localizedText(where: string, v: unknown): LocalizedText | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object' && !Array.isArray(v)) {
    const entries = Object.entries(v as Record<string, unknown>);
    for (const [loc, text] of entries) {
      if (!isLocale(loc)) throw new CatalogError(`${where}: unknown locale "${loc}" in label (supported: ${LOCALES.join(', ')})`);
      if (typeof text !== 'string') throw new CatalogError(`${where}: label for "${loc}" must be text`);
    }
    return Object.fromEntries(entries) as LocalizedText;
  }
  throw new CatalogError(`${where}: label must be text or { locale: text }`);
}

/**
 * Enum values: a list whose entries are a key ("0805") or a single-key map
 * { key: label } / { key: { label, renamed_from } }.
 */
function parseValues(where: string, raw: unknown) {
  if (!Array.isArray(raw)) throw new CatalogError(`${where}: values must be a list`);
  const keys: string[] = [];
  const labels: Record<string, LocalizedText> = {};
  const renames: Record<string, string> = {};
  for (const entry of raw) {
    if (typeof entry === 'string' || typeof entry === 'number') {
      keys.push(String(entry));
      continue;
    }
    const pairs = entry && typeof entry === 'object' ? Object.entries(entry as Record<string, unknown>) : [];
    if (pairs.length !== 1) throw new CatalogError(`${where}: each value is a key or { key: label }`);
    const [key, spec] = pairs[0]!;
    keys.push(key);
    const isSpec = spec && typeof spec === 'object' && ('label' in spec || 'renamed_from' in spec);
    const label = localizedText(`${where}.${key}`, isSpec ? (spec as { label?: unknown }).label : spec);
    if (label !== undefined) labels[key] = label;
    if (isSpec) {
      for (const old of stringList(`${where}.${key}`, 'renamed_from', (spec as { renamed_from?: unknown }).renamed_from)) {
        renames[old] = key;
      }
    }
  }
  if (new Set(keys).size !== keys.length) throw new CatalogError(`${where}: duplicate enum value`);
  for (const old of Object.keys(renames)) {
    if (keys.includes(old)) throw new CatalogError(`${where}: renamed_from "${old}" is still a value`);
  }
  return { keys, labels, renames };
}

function checkField(typeName: string, key: string, f: FieldDef): FieldDef {
  const where = `${typeName}.${key}`;
  if (!/^[a-z][a-z0-9_]*$/.test(key)) throw new CatalogError(`${where}: field keys are lowercase letters, digits, underscore`);
  if (!FIELD_TYPES.includes(f.type)) throw new CatalogError(`${where}: unknown field type "${String(f.type)}"`);
  if (f.type === 'enum') {
    if (!Array.isArray(f.values) || f.values.length === 0) throw new CatalogError(`${where}: enum needs "values"`);
    f.values = f.values.map(String);
    if (f.default !== undefined && !f.values.includes(String(f.default))) {
      throw new CatalogError(`${where}: default is not among the values`);
    }
  } else {
    delete f.values;
    delete f.valueLabels;
    delete f.valueRenames;
  }
  if (f.suggestions !== undefined) {
    if (f.type !== 'string' && f.type !== 'text') {
      // after an inherited type change (e.g. to enum) suggestions no longer apply
      delete f.suggestions;
    } else if (!Array.isArray(f.suggestions)) {
      throw new CatalogError(`${where}: suggestions must be a list`);
    } else {
      f.suggestions = f.suggestions.map(String);
    }
  }
  for (const k of Object.keys(f) as Array<keyof FieldDef>) if (f[k] === undefined) delete f[k];
  return f;
}

/** Renames must not collide with existing names or with each other. */
function checkRenames(types: Map<string, ItemType>): void {
  const owner = new Map<string, string>();
  for (const t of types.values()) {
    for (const old of t.renamedFrom) {
      if (types.has(old)) throw new CatalogError(`${t.name}: renamed_from "${old}" is still a type`);
      const prev = owner.get(old);
      if (prev) throw new CatalogError(`"${old}" is renamed to both ${prev} and ${t.name}`);
      owner.set(old, t.name);
    }
    for (const [key, f] of t.fields) {
      for (const old of f.renamedFrom ?? []) {
        if (t.fields.has(old)) throw new CatalogError(`${t.name}.${key}: renamed_from "${old}" is still a field`);
      }
    }
  }
}

export class Catalog {
  readonly types: Map<string, ItemType>;
  private readonly validators = new Map<string, ValidateFunction>();

  constructor(types: Map<string, ItemType>) {
    this.types = types;
    const ajv = new Ajv({ allErrors: true, useDefaults: true, strict: true });
    addFormats(ajv, ['uri']);
    for (const t of types.values()) {
      if (!t.abstract) this.validators.set(t.name, ajv.compile(jsonSchema(t)));
    }
  }

  get(name: string): ItemType | null {
    return this.types.get(name) ?? null;
  }

  isConcrete(name: string): boolean {
    return this.validators.has(name);
  }

  /** The type and all its descendants. */
  descendants(name: string): string[] {
    return [...this.types.values()].filter((t) => t.name === name || t.ancestors.includes(name)).map((t) => t.name);
  }

  /** True if `name` is in `allowed` directly or through an ancestor. */
  isAllowed(name: string, allowed: string[]): boolean {
    const t = this.get(name);
    return Boolean(t) && allowed.some((a) => a === name || t!.ancestors.includes(a));
  }

  /** Current name of a type, following `renamed_from`. */
  currentTypeName(name: string): string | null {
    if (this.types.has(name)) return name;
    for (const t of this.types.values()) if (t.renamedFrom.includes(name)) return t.name;
    return null;
  }

  /** Normalizes (e.g. "4k7" -> 4700) and validates item data. */
  validate(typeName: string, input: ItemData | null | undefined): ValidationResult {
    const t = this.get(typeName);
    if (!t || t.abstract) return { ok: false, errors: [fieldError(null, 'type.notUsable', { type: typeName })] };
    const data: ItemData = {};
    const errors: FieldError[] = [];
    for (const [key, value] of Object.entries(input ?? {})) {
      const f = t.fields.get(key);
      if (!f) {
        errors.push(fieldError(key, 'field.unknown'));
        continue;
      }
      const v = normalize(f, value);
      if (v !== undefined) data[key] = v;
    }
    const validate = this.validators.get(typeName)!;
    if (!validate(data)) {
      for (const e of validate.errors ?? []) errors.push(toFieldError(e));
    }
    return errors.length ? { ok: false, errors } : { ok: true, data };
  }

  /**
   * Renders the title template. Whitespace-separated chunks that reference an
   * empty field are dropped, so "±{tolerance}%" disappears without a trace.
   */
  title(typeName: string, data: ItemData, override?: string | null, locale: Locale = DEFAULT_LOCALE): string {
    const t = this.get(typeName);
    const typeLabel = this.label(typeName, locale);
    const template = override || t?.title;
    if (!template) return String(data?.name ?? typeLabel);
    const parts = template.split(/\s+/).map((chunk) => {
      let empty = false;
      const out = chunk.replace(/\{(\w+)\}/g, (_, key: string) => {
        const s = displayValue(t?.fields.get(key), data?.[key], locale);
        if (s === '') empty = true;
        return s;
      });
      return empty ? '' : out;
    });
    return parts.filter(Boolean).join(' ') || typeLabel;
  }

  /** Type label in a language (falls back to the type name). */
  label(typeName: string, locale: Locale = DEFAULT_LOCALE): string {
    return localize(this.get(typeName)?.label, locale) ?? typeName;
  }

  /** Field label in a language (falls back to the key). */
  fieldLabel(typeName: string, key: string, locale: Locale = DEFAULT_LOCALE): string {
    return localize(this.get(typeName)?.fields.get(key)?.label, locale) ?? key;
  }

  /** Text for the full-text index: type names and all field values. */
  searchText(typeName: string, data: ItemData): string {
    const t = this.get(typeName);
    if (!t) return '';
    // every language's labels, so searching works whatever the UI language
    const labels = (name: string) => LOCALES.map((l) => this.label(name, l));
    const words: Array<string | undefined> = [typeName, ...labels(typeName), ...t.ancestors.flatMap((a) => [a, ...labels(a)])];
    for (const [key, f] of t.fields) {
      const v = data?.[key];
      if (v === undefined || v === null || v === '') continue;
      if (f.type === 'si') {
        const bare = formatSi(v, '', f.unit);
        const forms = [bare, formatSi(v, f.unit ?? ''), compactSi(v, f.unit)];
        // "u" typed instead of "µ" should match too (4700u, 4u7)
        words.push(...forms, ...forms.filter((w) => w.includes('µ')).map((w) => w.replaceAll('µ', 'u')));
        // a bare number matches any magnitude: 470 -> 470Ω, 470pF, 470nH
        words.push(bare.replace(/[^\d.]+$/, ''));
      } else if (f.type === 'boolean') {
        if (v) words.push(...LOCALES.map((l) => localize(f.label, l) ?? key));
      } else if (f.type === 'enum') {
        words.push(String(v), ...LOCALES.map((l) => localize(f.valueLabels?.[String(v)], l)));
      } else if (f.type !== 'url') {
        words.push(String(v));
      }
    }
    return [...new Set(words.filter((w): w is string => Boolean(w)))].join(' ');
  }

  /** Resolved type descriptions for the UI. */
  toJSON(locale: Locale = DEFAULT_LOCALE): TypeInfo[] {
    return [...this.types.values()].map((t) => ({
      name: t.name,
      label: this.label(t.name, locale),
      parent: t.parent,
      ancestors: t.ancestors,
      abstract: t.abstract,
      title: t.title,
      minStock: t.minStock,
      fields: [...t.fields].map(([key, f]) => {
        const { renamedFrom: _renamed, valueRenames: _valueRenames, valueLabels, label, ...rest } = f;
        return {
          key,
          ...rest,
          label: localize(label, locale),
          valueLabels: f.values
            ? Object.fromEntries(f.values.map((v) => [v, localize(valueLabels?.[v], locale) ?? v]))
            : undefined,
        };
      }),
    }));
  }
}

function jsonSchema(t: ItemType): object {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const [key, f] of t.fields) {
    const p: Record<string, unknown> = {};
    switch (f.type) {
      case 'string':
      case 'text':
        p.type = 'string';
        p.minLength = 1;
        break;
      case 'url':
        p.type = 'string';
        p.format = 'uri';
        p.pattern = '^https?://';
        break;
      case 'number':
      case 'si':
        p.type = 'number';
        break;
      case 'integer':
        p.type = 'integer';
        break;
      case 'price':
        p.type = 'integer';
        p.minimum = 0;
        break;
      case 'boolean':
        p.type = 'boolean';
        break;
      case 'enum':
        p.enum = f.values;
        break;
    }
    if (f.min !== undefined) p.minimum = f.min;
    if (f.max !== undefined) p.maximum = f.max;
    if (f.default !== undefined) p.default = f.type === 'enum' ? String(f.default) : f.default;
    properties[key] = p;
    if (f.required) required.push(key);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}

function normalize(f: FieldDef, value: unknown): unknown {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    value = f.type === 'text' ? value.replace(/\s+$/, '') : value.trim();
    if (value === '') return undefined;
  }
  switch (f.type) {
    case 'number':
    case 'integer':
    case 'price':
      if (typeof value === 'string') {
        const n = Number(value.replace(',', '.').replace(/\s/g, ''));
        return Number.isNaN(n) ? value : n;
      }
      return value;
    case 'si':
      return parseSi(value, f.unit) ?? value;
    case 'boolean':
      if (value === 'true') return true;
      if (value === 'false') return false;
      return value;
    case 'enum': {
      const v = typeof value === 'number' ? String(value) : value;
      // old values (renamed_from) are still accepted, e.g. from older CSV files
      return typeof v === 'string' ? (f.valueRenames?.[v] ?? v) : v;
    }
    default:
      return value;
  }
}

function toFieldError(e: ErrorObject): FieldError {
  const field = (e.params as { missingProperty?: string }).missingProperty ?? (e.instancePath.slice(1) || null);
  switch (e.keyword) {
    case 'required':
      return fieldError(field, 'field.required');
    case 'enum':
      return fieldError(field, 'field.invalidEnum');
    case 'type': {
      const t = (e.params as { type?: string }).type;
      return fieldError(field, t === 'number' || t === 'integer' ? 'field.notNumber' : 'field.invalid');
    }
    case 'minimum':
      return fieldError(field, 'field.min', { limit: (e.params as { limit: number }).limit });
    case 'maximum':
      return fieldError(field, 'field.max', { limit: (e.params as { limit: number }).limit });
    case 'format':
    case 'pattern':
      return fieldError(field, 'field.invalidUrl');
    default:
      return fieldError(field, 'field.invalid');
  }
}

/** A value as shown in titles: SI with unit, enum key as its label, true booleans as the field label. */
export function displayValue(f: FieldDef | undefined, v: unknown, locale: Locale = DEFAULT_LOCALE): string {
  if (v === undefined || v === null || v === '') return '';
  if (!f) return String(v);
  if (f.type === 'si') return formatSi(v, f.unit ?? '');
  if (f.type === 'enum') return localize(f.valueLabels?.[String(v)], locale) ?? String(v);
  if (f.type === 'boolean') return v ? (localize(f.label, locale) ?? '✓') : '';
  return String(v);
}
