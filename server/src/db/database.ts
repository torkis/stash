import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { migrate, type MigrateResult } from './migrations.ts';

export type Db = Database.Database;

export interface OpenResult {
  db: Db;
  migration: MigrateResult;
}

/** Opens (creating if needed) the database and applies pending migrations. */
export function openDatabase(path: string): OpenResult {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const migration = migrate(db, { dbPath: path });
  return { db, migration };
}

/** Small helper for "now" timestamps, matching the SQL default format. */
export const nowIso = (): string => new Date().toISOString();
