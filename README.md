# stash

A home inventory for electronic parts, screws and household consumables.
Locations are identified by QR labels, item types and their fields come from
catalog packs (`config/catalog/`: electronics, hardware, household…), and
every stock change is logged.

Design decisions: [SPEC.md](SPEC.md).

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
  test/                  node:test suites
web/                     React + Vite (TypeScript)
```

## Development

```sh
nvm use                     # Node 26 (.nvmrc)
npm install
STASH_PASSWORD=adminpassword node server/src/cli.ts user add admin --admin
npm run dev                 # API :3000, Vite :5173 (proxies /api)
npm run check               # typecheck + lint + format check + tests
```

The development database is `data/stash.db`. `npm run dev` sets
`COOKIE_SECURE=false` because it runs over plain http.

npm only runs install scripts allowed in `package.json` (`allowScripts`);
`better-sqlite3`'s build script is denied on purpose — its bundled prebuilt
binary is used.

### Changing the database schema

Add `server/migrations/NNNN_description.sql`; never edit a released
migration (checksums are verified). The test suite upgrades from every
earlier version. Details: [server/migrations/README.md](server/migrations/README.md).

### Changing item types

The catalog is made of packs in `config/catalog/` (format, labels, own packs
and the `local` pack: [config/catalog/README.md](config/catalog/README.md)).
Renames and removals must be declared (`renamed_from`, `removed_fields`; see
SPEC 4). Check against a database before deploying:

```sh
STASH_DB=data/stash.db node server/src/cli.ts catalog check
```

At startup declared changes are applied after a backup; undeclared ones stop
the server with a list of affected items.

### Localization

UI and server texts live in `packages/shared/src/locales/<locale>.json`
(namespaces `server` and `web`, i18next syntax: `{{param}}`, plurals
`key_one` / `key_other`). The API returns error codes plus a message in the
request language: the user's setting (Account page), else `Accept-Language`,
else `STASH_DEFAULT_LOCALE` (default `en`). Labels of item types, fields and
enum values are in each pack's `labels.<locale>.properties`
([config/catalog/README.md](config/catalog/README.md)). Stored titles and the
search index use the default language, and search matches labels in every
language.

To add a language: add it to `LOCALES` in `packages/shared/src/i18n.ts`, copy
a locale file and translate it (a test fails if keys differ), and add a
`labels.<locale>.properties` to every pack (`stash catalog check` lists missing
labels; they fall back to English).

## Deployment

The image runs the server and serves the web client. `docker-compose.yml` is
an example; adjust it to your environment.

```sh
mkdir -p data config/catalog   # own packs and config/catalog/local/ go here (optional)
docker compose up -d --build
docker compose exec stash stash user add <name> --admin
```

| | |
|---|---|
| Data | `/data/stash.db` (SQLite, WAL) — back this up; automatic snapshots go to `/data/backups/` |
| Item types | bundled packs; own packs and the `local` pack in `/config/catalog/` (mounted read-only) |
| `STASH_PACKS` | packs to load besides `core` and `local`, comma separated (default: every bundled pack) |
| BOM import | `bom.yaml` of the packs, `local` first (re-read for every BOM) |
| `PUBLIC_URL` | base URL encoded in label QR codes (`<PUBLIC_URL>/<location number>`); empty: the browser's address |
| `TRUST_PROXY` | IP/CIDR of a reverse proxy whose `X-Forwarded-*` headers are trusted |
| `STASH_DEFAULT_LOCALE` | `en` (default) or `hu`; stored titles (search, sorting) use it |
| `STASH_CURRENCY` | ISO 4217 code for price fields (default `EUR`) |
| `TZ` | time zone for timestamps in generated texts |
| `PORT`, `LOG_LEVEL`, `COOKIE_SECURE` | listen port (3000), log level, `false` only for plain-http development |

Run it behind a TLS-terminating reverse proxy: session cookies are `Secure`
and browsers allow the camera (QR scanner) only over https. Keep
`PUBLIC_URL` short — up to 32 characters (e.g. `https://stash.example.com/1234`)
the label QR code stays at 25×25 modules.

**CLI** (`docker compose exec stash stash …`): `user add|list|passwd`,
`catalog check`, `db migrate`, `db backup`.

## Labels

**Labels** page (or **Label** on a location): PNGs for thermal label printers
(made for the Niimbot D110). Presets 30×12, 30×15 and 40×12 mm, or a custom
size; 203 or 300 dpi. QR on the left (low error correction, whole dots per
module: 3 on 12 mm labels at 203 dpi, 4 on 15 mm ones), short name and
number on the right in Roboto Condensed (bundled), pure black and white. A
line break typed as `\n` in the short name (or name) splits the large text
into lines. **Label settings and test label** sets the size, resolution, QR
quiet zone, right margin, black threshold and the number line, with a live
sample and a test PNG; the settings are saved in the browser. One PNG,
several as a ZIP, or **Share…** on phones to send them straight to the
Niimbot app. Print at 1:1: scaled down, the modules blur.

## QR scanner

Top bar icon or **Scan** next to the search box. Watches the centre of
the rear camera image; zoom slider and torch where the phone supports them
(zoom is remembered). Uses the native `BarcodeDetector` (Android Chrome) or
jsQR (bundled, no external service). Reacts only to our own labels.

Browsers allow the camera only over **https** (or `localhost`), so on phones
use the reverse proxy's https address, not `http://<ip>:port`.

## CSV import / export

**CSV** page. Export all items or locations (the search page exports the
filtered list). Import: **Preview** (new / changed / unchanged / invalid per
row, with reasons), then **Import**; invalid rows are skipped.

- **Items:** `id, type, location, location_id, quantity, min_stock, title`,
  then the item types' field keys (`value, package, voltage, …`). With `id`:
  update, only the columns present change (an empty cell clears the field);
  without: new item. `location` is a path (`Parts / SMD resistors`);
  `location_id` wins. Quantity changes are logged as stocktake corrections
  tied to one event. Admins may let the import create missing locations,
  whose allowed types become the types imported into them.
- **Locations** (admin): `id, path, name, short_name, allowed_types,
  title_format, note` — handy for editing names and short names in bulk.

Re-importing an export changes nothing, so editing an export is the easiest
way (LibreOffice/Excel; `;` separators work too).

## BOM import and the MCP endpoint

A board's BOM becomes one stock event. The server parses the export (Altium,
KiCad, Eagle; CSV or tab separated), reads packages from footprint names
(IPC-7351 names such as `RESC2012X60N` → 0805, `SOT95P230X110-3N` → SOT-23,
KiCad and Eagle names, plus `config/bom.yaml`) and matches every line:

- the **comment/value** column is the exact part and decides; package,
  designator kind (R, C, Q…) and LibRef tokens (50V, X7R, 1%) only add or
  subtract — LibRef may name a near-equivalent part;
- only an exact value or part number with nothing against it is taken
  automatically; near misses (MOC3041 for MOC3041M) are offered;
- connectors made from stock pieces (pin header strips, stackable terminal
  blocks — `manual` in `bom.yaml`) are not booked but listed with their pin
  count and pitch, to be booked by hand into the same event;
- decisions are remembered per comment + footprint for the next BOM.

A plan for N boards shows what is taken and what is short and writes nothing;
booking needs the plan id and fails without changes if the stock no longer
covers it. A booked event can be reverted from its page (or with the
`revert_event` tool): a new event gives every stock change back.

The steps are made for an AI assistant: `/api/mcp` is an MCP server
(Streamable HTTP) with tools to search the stock, analyze a BOM, plan and book
it (`bom_build`: one step from BOM text to a plan, asking only about
undecided lines), create, update and move items (e.g. recording a
purchase from an invoice), keep the shopping list, and change stock. Create an API token under ⚙ → **API tokens** (allow
changes for booking), then in Claude Code:

```sh
claude mcp add --transport http stash https://stash.example.com/api/mcp --header "Authorization: Bearer <token>"
```

## API overview

Every endpoint except login requires a session cookie or an API token
(`Authorization: Bearer <token>`; read-only tokens may only GET); results are
filtered by the user's visibility. Errors are `{ error: { code, message, params }, fieldErrors? }`.

| | |
|---|---|
| `POST /api/auth/login` · `logout` · `password` · `GET /api/auth/me` | session |
| `GET /api/types` · `GET /api/config` | item types (labels in the request language); public URL and currency |
| `PATCH /api/auth/me` `{locale}` | preferred language (`hu`, `en`, or `null` = browser) |
| `GET /api/locations` · `GET/PATCH/DELETE /api/locations/:id` · `POST /api/locations` | locations (writes: admin) |
| `PUT /api/locations/:id/access` `{userIds}` | who can see it (admin) |
| `GET /api/items?q=&type=&low=1` | search, filter, low stock |
| `POST /api/items` · `GET/PATCH/DELETE /api/items/:id` | items |
| `POST /api/items/:id/stock` `{delta}` or `{set}`, optional `note`, `event` | stock change / stocktake |
| `POST /api/items/:id/move` `{locationId}` | move |
| `GET /api/items/:id/movements` · `/api/locations/:id/movements` (`subtree`, `reason`, `since`, `limit`, `offset`) | history |
| `GET /api/overview` | home page: counts, low stock, recent movements and events |
| `GET/POST /api/shopping` · `PATCH/DELETE /api/shopping/:id` · `POST /api/shopping/clear-done` · `GET /api/export/shopping.csv` | shopping list (entries + low-stock items) |
| `POST /api/locations/:id/stocktake` `{counts: [{itemId, quantity}]}` | stocktake of a location: differences as one event |
| `GET/POST /api/events` · `GET/PATCH/DELETE /api/events/:id` | events (rename/delete: creator or admin) |
| `POST /api/events/:id/revert` | gives back all stock changes of an event in a new event (once; creator or admin) |
| `GET /api/export/items.csv?q=&type=&low=` · `GET /api/export/locations.csv` | CSV export |
| `POST /api/import/items` · `/api/import/locations` `{csv, dryRun, createLocations, event}` | CSV import (`dryRun: true` = preview) |
| `GET/POST /api/users` · `PATCH/DELETE /api/users/:id` | accounts (admin) |
| `GET/POST /api/tokens` · `DELETE /api/tokens/:id` | the user's API tokens (browser session only) |
| `POST /api/bom/analyze` `{text}` · `/api/bom/plan` `{name, boards, lines}` · `/api/bom/commit` `{planId}` | BOM import |
| `POST /api/mcp` | MCP endpoint (Streamable HTTP, stateless) |

## Roadmap

- a BOM import page in the web UI (the API and the MCP tools exist)
- XLSX BOMs

## License

[GNU Affero General Public License v3.0 or later](LICENSE). If you run a
modified version for others over a network, offer them its source.
