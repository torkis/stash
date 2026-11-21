#!/usr/bin/env node
// Maintenance commands:
//   stash user add <name> [--admin]   (asks for the password)
//   stash user list
//   stash user passwd <name>
//   stash catalog check                validate the catalog packs (+ labels) and the stored data against them
//   stash db migrate                   apply pending schema migrations (the server does this too)
//   stash db backup                    consistent copy into data/backups/
//   stash db demo                      sample data (English) in an empty database, for trying stash out

import { createInterface } from 'node:readline';
import { loadConfig } from './config.ts';
import { loadPacks, resolvePacks } from './catalog/packs.ts';
import { describePlan, planEvolution } from './catalog/evolution.ts';
import { openDatabase } from './db/database.ts';
import { backupDatabase } from './db/migrations.ts';
import { createUser, findUserByName, listUsers, setPassword } from './domain/users.ts';
import { createServices } from './services.ts';
import { seedDemo } from './demo.ts';
import { AppError, invalid } from './errors.ts';

const [cmd, sub, ...rest] = process.argv.slice(2);
const config = loadConfig();

function usage(): never {
  console.error(`usage:
  stash user add <name> [--admin]
  stash user list
  stash user passwd <name>
  stash catalog check
  stash db migrate
  stash db backup
  stash db demo`);
  process.exit(2);
}

async function askPassword(prompt: string): Promise<string> {
  if (process.env.STASH_PASSWORD) return process.env.STASH_PASSWORD;
  if (!process.stdin.isTTY) {
    // e.g. echo secret | stash user add ...
    let s = '';
    for await (const chunk of process.stdin) s += String(chunk);
    return s.replace(/\r?\n$/, '');
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  // hide the typed characters
  (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
    if (s.includes(prompt) || s.includes('Again: ')) process.stdout.write(s);
  };
  const ask = (p: string) => new Promise<string>((resolve) => rl.question(p, resolve));
  const a = await ask(prompt);
  process.stdout.write('\n');
  const b = await ask('Again: ');
  process.stdout.write('\n');
  rl.close();
  if (a !== b) throw invalid('auth.passwordsDiffer');
  return a;
}

function openDb() {
  const { db, migration } = openDatabase(config.dbPath);
  if (migration.applied.length) console.log(`migrated v${migration.from} -> v${migration.to}: ${migration.applied.join(', ')}`);
  return db;
}

try {
  if (cmd === 'catalog' && sub === 'check') {
    const catalog = loadPacks(resolvePacks(config.catalog));
    catalog.locale = config.defaultLocale;
    const concrete = [...catalog.types.values()].filter((t) => !t.abstract).length;
    for (const p of catalog.packs) console.log(`pack ${p.name}: ${p.dir}`);
    console.log(`${catalog.types.size} types, ${concrete} usable`);
    const db = openDb();
    const missing = catalog.labels.missing();
    if (missing.length) {
      console.log(`labels missing (the UI shows the key or the default language):`);
      for (const m of missing) console.log(`  ${m.locale}: ${m.what}`);
    }
    const plan = planEvolution(db, catalog);
    db.close();
    if (!plan.problems.length && !plan.items.length && !plan.locations.length) {
      console.log('stored data matches the catalog');
    } else {
      console.log(describePlan(plan, 1000));
      if (plan.problems.length) {
        console.log(`\n${plan.problems.length} problem(s): the server will not start until they are resolved`);
        process.exit(1);
      }
      console.log(
        `\n${plan.items.length + plan.locations.length} change(s) will be applied on the next server start (with a backup)`,
      );
    }
  } else if (cmd === 'db' && sub === 'migrate') {
    openDb().close();
    console.log('schema is up to date');
  } else if (cmd === 'db' && sub === 'backup') {
    const db = openDb();
    console.log(backupDatabase(db, config.dbPath, 'manual'));
    db.close();
  } else if (cmd === 'db' && sub === 'demo') {
    const catalog = loadPacks(resolvePacks(config.catalog));
    catalog.locale = config.defaultLocale;
    const db = openDb();
    const admin = listUsers(db).find((u) => u.role === 'admin');
    if (!admin) throw invalid('demo.noAdmin');
    const done = seedDemo(createServices(db, catalog), { ...admin, lang: config.defaultLocale });
    db.close();
    console.log(`demo data: ${done.locations} locations, ${done.items} items (as ${admin.username})`);
  } else if (cmd === 'user') {
    const db = openDb();
    if (sub === 'list') {
      for (const u of listUsers(db)) console.log(`${u.id}\t${u.username}\t${u.role}`);
    } else if (sub === 'add') {
      const name = rest.find((a) => !a.startsWith('--'));
      if (!name) usage();
      const password = await askPassword('Password: ');
      const u = await createUser(db, { username: name, password, role: rest.includes('--admin') ? 'admin' : 'user' });
      console.log(`created: ${u.username} (${u.role})`);
    } else if (sub === 'passwd') {
      const u = rest[0] ? findUserByName(db, rest[0]) : null;
      if (!u) throw invalid('user.notFound');
      await setPassword(db, u.id, await askPassword('New password: '));
      console.log('password changed, sessions cleared');
    } else {
      usage();
    }
    db.close();
  } else {
    usage();
  }
} catch (e) {
  console.error(`error: ${e instanceof AppError || e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
