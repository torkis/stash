// Catalog packs: the item type catalog is put together from folders, one per
// hobby or field (core, electronics, hardware, household…):
//
//   <pack>/types.yaml              types:  new types
//                                  extend: fields (and title, min_stock, quantity_unit, expiry) added to types of earlier packs
//   <pack>/labels.<locale>.properties   labels in one language (keys without a locale suffix)
//   <pack>/labels.properties       language-neutral labels (or keys with a locale suffix)
//   <pack>/bom.yaml                BOM import settings (electronics)
//
// Packs are looked up in the user's config folder first (<config>/catalog),
// then among the bundled ones. "core" is always first; "local" (in the user's
// config folder, if present) always last, for one's own types, extensions and
// label overrides.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { isLocale } from '@stash/shared/i18n';
import { CatalogError, createCatalog, type Catalog } from './catalog.ts';
import { parseProperties, type PropertyEntry } from './labels.ts';

export interface Pack {
  name: string;
  dir: string;
}

export interface PackOptions {
  /** The bundled packs (config/catalog of the app). */
  bundledDir: string;
  /** The user's config folder; its catalog/ subfolder may hold own packs and "local". */
  configDir?: string | null;
  /** Packs to load besides core and local; default: every bundled pack. */
  packs?: string[] | null;
}

const isDir = (p: string) => existsSync(p) && statSync(p).isDirectory();
const EXTEND_KEYS = ['fields', 'title', 'min_stock', 'quantity_unit', 'expiry'];

/** The packs to load, in order: core, the chosen ones, local. */
export function resolvePacks({ bundledDir, configDir, packs }: PackOptions): Pack[] {
  const userDir = configDir ? join(configDir, 'catalog') : null;
  const bundled = readdirSync(bundledDir)
    .filter((n) => isDir(join(bundledDir, n)))
    .sort();
  const chosen = (packs?.length ? packs : bundled).map((n) => n.trim()).filter((n) => n && n !== 'core' && n !== 'local');
  const names = ['core', ...new Set(chosen)];
  if (userDir && isDir(join(userDir, 'local'))) names.push('local');
  return names.map((name) => {
    const dir = [userDir && join(userDir, name), join(bundledDir, name)].find((d) => d && isDir(d));
    if (!dir)
      throw new CatalogError(`unknown catalog pack "${name}" (not in ${[userDir, bundledDir].filter(Boolean).join(' or ')})`);
    return { name, dir };
  });
}

type RawTypes = Record<string, Record<string, unknown>>;

/** Reads and merges the packs into one catalog. */
export function loadPacks(packs: Pack[]): Catalog {
  const types: RawTypes = {};
  const definedIn = new Map<string, string>();
  const extensions: Array<{ pack: string; type: string; ext: Record<string, unknown> }> = [];
  const labels: PropertyEntry[] = [];

  for (const { name, dir } of packs) {
    const typesFile = join(dir, 'types.yaml');
    if (existsSync(typesFile)) {
      const doc = (YAML.parse(readFileSync(typesFile, 'utf8')) ?? {}) as { types?: RawTypes; extend?: RawTypes };
      for (const k of Object.keys(doc)) {
        if (k !== 'types' && k !== 'extend') throw new CatalogError(`${typesFile}: unknown key "${k}" (types, extend)`);
      }
      for (const [t, def] of Object.entries(doc.types ?? {})) {
        const other = definedIn.get(t);
        if (other) throw new CatalogError(`type "${t}" is defined in both the ${other} and the ${name} pack`);
        definedIn.set(t, name);
        types[t] = def;
      }
      for (const [t, ext] of Object.entries(doc.extend ?? {})) extensions.push({ pack: name, type: t, ext });
    }

    for (const file of readdirSync(dir).sort()) {
      const m = /^labels(?:\.([a-z]{2}))?\.properties$/.exec(file);
      if (!m) continue;
      const locale = m[1];
      if (locale && !isLocale(locale)) continue; // a translation the app does not offer yet
      const source = `${name}/${file}`;
      for (const e of parseProperties(readFileSync(join(dir, file), 'utf8'))) {
        if (locale && isLocale(e.key.split('.').at(-1)))
          throw new CatalogError(`${source}:${e.line}: ${e.key}: no locale suffix in a ${locale} file`);
        labels.push({ ...e, key: locale ? `${e.key}.${locale}` : e.key, source });
      }
    }
  }

  // extensions: fields added to (or adjusting) types from earlier packs
  for (const { pack, type, ext } of extensions) {
    const def = types[type];
    if (!def) throw new CatalogError(`${pack} pack: extend: unknown type "${type}"`);
    for (const k of Object.keys(ext)) {
      if (!EXTEND_KEYS.includes(k))
        throw new CatalogError(`${pack} pack: extend ${type}: unknown key "${k}" (${EXTEND_KEYS.join(', ')})`);
    }
    const fields = { ...((def.fields as Record<string, Record<string, unknown>>) ?? {}) };
    for (const [key, f] of Object.entries((ext.fields as Record<string, Record<string, unknown>>) ?? {})) {
      fields[key] = { ...(fields[key] ?? {}), ...f };
    }
    types[type] = { ...def, ...ext, fields };
  }

  const catalog = createCatalog({ types }, labels);
  catalog.packs = packs;
  return catalog;
}
