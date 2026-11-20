# Database migrations

Plain SQL files, applied in order by `src/db/migrations.ts`.

- Name: `NNNN_short_description.sql`; the number is the schema version.
- **Never edit a migration that has been released.** The runner stores a
  checksum of every applied file and refuses to start if one changed. Fix
  mistakes with a new migration.
- Each file runs in its own transaction with foreign keys disabled, followed
  by `PRAGMA foreign_key_check`, so table rebuilds
  (create new → copy → drop old → rename) are safe.
- Before applying pending migrations to a non-empty database, the runner
  writes a backup next to it: `backups/<db>-<timestamp>-before-v<N>.db`.
- Every migration is covered by `test/migrations.test.ts`, which upgrades
  from each earlier version.

Changes to item data caused by editing `config/types.yaml` (renamed or
removed fields and types) are *not* SQL migrations: they are declared in the
catalog and applied by `src/catalog/evolution.ts` at startup.
