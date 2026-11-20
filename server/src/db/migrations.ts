// Versioned SQL migrations (see migrations/README.md).

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database } from 'better-sqlite3';

export const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));

export interface Migration {
  version: number;
  name: string;
  sql: string;
  checksum: string;
}

export class MigrationError extends Error {}

export function loadMigrations(dir = MIGRATIONS_DIR): Migration[] {
  const migrations = readdirSync(dir)
    .filter((f) => /^\d{4}_[\w-]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n');
      return {
        version: Number(file.slice(0, 4)),
        name: file.replace(/\.sql$/, ''),
        sql,
        checksum: createHash('sha256').update(sql.trim()).digest('hex'),
      };
    });
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new MigrationError(`migration numbering has a gap or duplicate at ${m.name}`);
  });
  return migrations;
}

interface AppliedRow {
  version: number;
  name: string;
  checksum: string;
}

export interface MigrateResult {
  from: number;
  to: number;
  applied: string[];
  backup: string | null;
}

/**
 * Applies pending migrations. Verifies that already applied migrations have
 * not been modified, and writes a backup first if the database has data.
 */
export function migrate(db: Database, { dir = MIGRATIONS_DIR, dbPath }: { dir?: string; dbPath?: string } = {}): MigrateResult {
  const migrations = loadMigrations(dir);
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migration (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
  )`);
  adoptLegacyVersion(db, migrations);

  const applied = db.prepare('SELECT version, name, checksum FROM schema_migration ORDER BY version').all() as AppliedRow[];
  for (const row of applied) {
    const m = migrations[row.version - 1];
    if (!m) {
      throw new MigrationError(
        `the database is at schema version ${row.version} (${row.name}), newer than this application; upgrade the application`,
      );
    }
    if (m.checksum !== row.checksum) {
      throw new MigrationError(`migration ${m.name} was modified after it had been applied; add a new migration instead`);
    }
  }

  const from = applied.length;
  const pending = migrations.slice(from);
  const result: MigrateResult = { from, to: from, applied: [], backup: null };
  if (!pending.length) return result;

  if (dbPath && dbPath !== ':memory:' && hasUserData(db)) {
    result.backup = backupDatabase(db, dbPath, `before-v${pending[0]!.version}`);
  }

  for (const m of pending) {
    // Foreign keys can only be toggled outside a transaction; table rebuilds need them off.
    db.pragma('foreign_keys = OFF');
    try {
      db.transaction(() => {
        db.exec(m.sql);
        const violations = db.pragma('foreign_key_check') as unknown[];
        if (violations.length) throw new MigrationError(`${m.name} left ${violations.length} foreign key violation(s)`);
        db.prepare('INSERT INTO schema_migration (version, name, checksum) VALUES (?, ?, ?)').run(m.version, m.name, m.checksum);
      })();
    } finally {
      db.pragma('foreign_keys = ON');
    }
    result.applied.push(m.name);
    result.to = m.version;
  }
  return result;
}

/** Databases created before schema_migration existed tracked their version in PRAGMA user_version. */
function adoptLegacyVersion(db: Database, migrations: Migration[]): void {
  const count = (db.prepare('SELECT COUNT(*) AS n FROM schema_migration').get() as { n: number }).n;
  const legacy = db.pragma('user_version', { simple: true }) as number;
  if (count > 0 || legacy === 0) return;
  const insert = db.prepare('INSERT INTO schema_migration (version, name, checksum) VALUES (?, ?, ?)');
  db.transaction(() => {
    for (const m of migrations.slice(0, legacy)) insert.run(m.version, m.name, m.checksum);
  })();
}

function hasUserData(db: Database): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'item'").get());
}

/** Consistent copy of the live database (works with WAL). Returns the backup path. */
export function backupDatabase(db: Database, dbPath: string, label: string): string {
  const dir = join(dirname(dbPath), 'backups');
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('Z', '');
  const target = join(dir, `${basename(dbPath, '.db')}-${stamp}-${label}.db`);
  db.prepare('VACUUM INTO ?').run(target);
  return target;
}
