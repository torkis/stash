import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { loadMigrations, migrate, MigrationError, MIGRATIONS_DIR } from '../src/db/migrations.ts';

const migrations = loadMigrations();
const tmp = () => mkdtempSync(join(tmpdir(), 'stash-migrations-'));

test('migration files are numbered without gaps', () => {
  assert.ok(migrations.length >= 2);
  migrations.forEach((m, i) => assert.equal(m.version, i + 1));
});

test('upgrades from every earlier version to the latest', () => {
  const latest = new Database(':memory:');
  migrate(latest);
  const schema = (db: Database.Database) =>
    db.prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();

  for (let version = 0; version < migrations.length; version++) {
    const dir = tmp();
    for (const m of migrations.slice(0, version)) writeFileSync(join(dir, `${m.name}.sql`), m.sql);
    const db = new Database(':memory:');
    if (version > 0) migrate(db, { dir });
    const res = migrate(db);
    assert.equal(res.from, version);
    assert.equal(res.to, migrations.length);
    assert.deepEqual(schema(db), schema(latest), `from v${version}`);
  }
});

test('adopts databases versioned with PRAGMA user_version', () => {
  const db = new Database(':memory:');
  for (const m of migrations.slice(0, 2)) db.exec(m.sql);
  db.pragma('user_version = 2');
  const res = migrate(db);
  assert.equal(res.from, 2);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM schema_migration').get() as { n: number }).n, migrations.length);
});

test('refuses modified or unknown migrations', () => {
  const dir = tmp();
  cpSync(MIGRATIONS_DIR, dir, { recursive: true });
  const db = new Database(':memory:');
  migrate(db, { dir });
  const first = readdirSync(dir).find((f) => f.startsWith('0001'))!;
  appendFileSync(join(dir, first), '\n-- edited later\nSELECT 1;\n');
  assert.throws(() => migrate(db, { dir }), MigrationError);

  const newer = new Database(':memory:');
  migrate(newer);
  newer.prepare("INSERT INTO schema_migration (version, name, checksum) VALUES (999, '0999_future', 'x')").run();
  assert.throws(() => migrate(newer), /newer than this application/);
});

test('backs up a database with data before migrating', () => {
  const dir = tmp();
  const dbPath = join(dir, 'stash.db');
  const partial = tmp();
  writeFileSync(join(partial, `${migrations[0]!.name}.sql`), migrations[0]!.sql);
  const db = new Database(dbPath);
  migrate(db, { dir: partial, dbPath });
  const res = migrate(db, { dbPath });
  assert.ok(res.backup && existsSync(res.backup), 'backup written');
  assert.match(res.backup!, /backups\/stash-.*-before-v2\.db$/);
  db.close();
});
