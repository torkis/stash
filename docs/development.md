# Development

Design decisions: [SPEC.md](../SPEC.md). HTTP API: [api.md](api.md).

## Layout

```
config/catalog/          item type packs (core, electronics, hardware, household): types.yaml,
                         labels.<locale>.properties, bom.yaml — see config/catalog/README.md
packages/shared/         API types and i18n catalogs shared by server and web
server/                  Node.js 26, Fastify, better-sqlite3 — TypeScript run directly
  migrations/            numbered SQL schema migrations (see its README)
  src/main.ts            server entry; src/cli.ts: maintenance commands
  src/startup.ts         migrations -> catalog evolution -> title/search refresh
  src/catalog/           packs, validation, titles, search text, labels, evolution
  src/domain/            locations, items, stock & events, users, visibility
  src/transfer/          CSV import/export
  src/bom/               BOM import: parsing (Altium, KiCad, Eagle), footprints, matching, plans
  src/mcp/               MCP endpoint (tools for an AI assistant)
  src/routes/            HTTP routes with TypeBox request schemas
  src/messages.ts        server texts by code, rendered in the request's language
  src/demo.ts            demo data (stash db demo)
  test/                  node:test suites
web/                     React + Vite (TypeScript)
```

## Running it

```sh
nvm use                     # Node 26 (.nvmrc)
npm install
STASH_PASSWORD=adminpassword node server/src/cli.ts user add admin --admin
node server/src/cli.ts db demo   # optional: sample data
npm run dev                 # API :3000, Vite :5173 (proxies /api)
npm run check               # typecheck + lint + format check + tests
```

The development database is `data/stash.db`. `npm run dev` sets
`COOKIE_SECURE=false` because it runs over plain http.

npm only runs install scripts allowed in `package.json` (`allowScripts`);
`better-sqlite3`'s build script is denied on purpose — its bundled prebuilt
binary is used.

## Changing the database schema

Add `server/migrations/NNNN_description.sql`; never edit a released
migration (checksums are verified). The test suite upgrades from every
earlier version. Details: [server/migrations/README.md](../server/migrations/README.md).

## Changing item types

The catalog is made of packs in `config/catalog/` (format, labels, own packs
and the `local` pack: [config/catalog/README.md](../config/catalog/README.md)).
Renames and removals must be declared (`renamed_from`, `removed_fields`; see
SPEC 4). Check against a database before deploying:

```sh
STASH_DB=data/stash.db node server/src/cli.ts catalog check
```

At startup declared changes are applied after a backup; undeclared ones stop
the server with a list of affected items.

## Localization

UI and server texts live in `packages/shared/src/locales/<locale>.json`
(namespaces `server` and `web`, i18next syntax: `{{param}}`, plurals
`key_one` / `key_other`). The API returns error codes plus a message in the
request language: the user's setting (Account page), else `Accept-Language`,
else `STASH_DEFAULT_LOCALE` (default `en`). Labels of item types, fields and
enum values are in each pack's `labels.<locale>.properties`. Stored titles
and the search index use the default language, and search matches labels in
every language.

To add a language: add it to `LOCALES` in `packages/shared/src/i18n.ts`, copy
a locale file and translate it (a test fails if keys differ), and add a
`labels.<locale>.properties` to every pack (`stash catalog check` lists missing
labels; they fall back to English).

## Screenshots

The README screenshots (`docs/screenshots/`) are taken from the demo data
(`stash db demo`) in English, at 1280 px width (phone: 390 px).
