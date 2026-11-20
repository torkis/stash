// Server entry point.

import { loadConfig } from './config.ts';
import { start, StartupError } from './startup.ts';
import { buildApp } from './app.ts';
import { hasAdmin } from './domain/users.ts';
import { CatalogError } from './catalog/catalog.ts';
import { MigrationError } from './db/migrations.ts';

const config = loadConfig();
const log = {
  info: (m: string) => console.log(m),
  warn: (m: string) => console.warn(m),
};

let services;
try {
  services = start(config, log);
} catch (e) {
  if (e instanceof StartupError || e instanceof CatalogError || e instanceof MigrationError) {
    console.error(`stash cannot start: ${e.message}`);
    process.exit(1);
  }
  throw e;
}

const app = buildApp(services, { ...config, logger: { level: config.logLevel } });
if (!hasAdmin(services.db)) app.log.warn('no admin user yet: stash user add <name> --admin');

const shutdown = async () => {
  await app.close();
  services.db.close();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ port: config.port, host: config.host });
