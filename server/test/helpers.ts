import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { loadCatalog, type Catalog } from '../src/catalog/catalog.ts';
import { migrate } from '../src/db/migrations.ts';
import { createServices } from '../src/services.ts';
import type { Actor } from '@stash/shared/model';

export const TYPES_PATH = fileURLToPath(new URL('../../config/types.yaml', import.meta.url));

export const catalog: Catalog = loadCatalog(TYPES_PATH);

export const admin: Actor = { id: 1, username: 'admin', role: 'admin', locale: null, lang: 'hu' };
export const anna: Actor = { id: 2, username: 'anna', role: 'user', locale: null, lang: 'hu' };

/** Fresh in-memory database with the full schema and two users (no passwords). */
export function memoryDb(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  migrate(db);
  db.prepare(
    "INSERT INTO user (id, username, password_hash, role) VALUES (1, 'admin', 'x', 'admin'), (2, 'anna', 'x', 'user')",
  ).run();
  return db;
}

export function memoryServices(cat: Catalog = catalog) {
  return createServices(memoryDb(), cat);
}
