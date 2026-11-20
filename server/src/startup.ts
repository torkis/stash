// Opening the database for the server and the CLI: schema migrations, then
// catalog evolution (types.yaml changes), then title/search refresh.

import { openDatabase, type Db } from './db/database.ts';
import { backupDatabase } from './db/migrations.ts';
import { loadCatalog, type Catalog } from './catalog/catalog.ts';
import { applyEvolution, describePlan, planEvolution } from './catalog/evolution.ts';
import { createServices, type Services } from './services.ts';
import type { Config } from './config.ts';

export class StartupError extends Error {}

export interface StartupLog {
  info: (msg: string) => void;
  warn: (msg: string) => void;
}

export function start(config: Pick<Config, 'dbPath' | 'typesPath'>, log: StartupLog): Services {
  const catalog: Catalog = loadCatalog(config.typesPath);
  const { db, migration } = openDatabase(config.dbPath);
  if (migration.applied.length) {
    log.info(`database migrated v${migration.from} -> v${migration.to}: ${migration.applied.join(', ')}`);
    if (migration.backup) log.info(`backup before migration: ${migration.backup}`);
  }
  evolveCatalog(db, catalog, config.dbPath, log);
  const services = createServices(db, catalog);
  services.items.refreshTitles();
  return services;
}

/** Applies declared catalog changes to stored items; refuses to continue on unresolved problems. */
export function evolveCatalog(db: Db, catalog: Catalog, dbPath: string, log: StartupLog): void {
  const plan = planEvolution(db, catalog);
  if (plan.problems.length) {
    db.close();
    throw new StartupError(
      `stored data does not match ${'types.yaml'} (${plan.problems.length} problem(s)); fix the catalog and restart:\n${describePlan(plan)}`,
    );
  }
  if (!plan.items.length && !plan.locations.length) return;
  const backup = dbPath !== ':memory:' ? backupDatabase(db, dbPath, 'before-catalog-change') : null;
  applyEvolution(db, plan);
  log.info(
    `catalog changes applied to ${plan.items.length} item(s), ${plan.locations.length} location(s)${backup ? `; backup: ${backup}` : ''}`,
  );
  log.info(describePlan(plan));
}
