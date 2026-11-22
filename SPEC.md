# stash — specification

A home inventory for electronic parts, screws and household consumables.
This document records the design decisions.

## 1. Principles

- A **location** defines which **item types** it may hold. An item type's
  schema defines the data an item has.
- Item types live in version-controlled YAML **packs** (`config/catalog/<pack>/`:
  core, electronics, hardware, household, sewing, yarn, 3d_printing; own packs and a `local` pack for
  one's changes in the config folder).
  They change rarely and mostly grow; every change to stored data is
  explicit (see 4. Catalog evolution).
- Every stock change is a logged movement; the current quantity is their sum.
- Photos and invoices are out of scope (a document management system is a better home for them).
- Built for long-term maintenance: TypeScript, versioned migrations, tests
  for every migration, request schemas, typecheck/lint in `npm run check`.
- Localized (Hungarian, English): user-facing strings come from shared
  message catalogs, errors carry stable codes, enum values are
  language-neutral keys.

## 2. Infrastructure

| | |
|---|---|
| Runtime | Node.js 26 LTS; the server runs TypeScript directly (type stripping), no build step |
| Deployment | Docker image `node:26-trixie-slim` (glibc for the prebuilt `better-sqlite3`); example `docker-compose.yml` |
| Backend | Fastify + TypeBox request schemas, `better-sqlite3`, ajv (item validation) |
| Frontend | React + Vite (TypeScript), served by the backend |
| Shared | `packages/shared`: API/domain types and i18n catalogs (i18next) |
| Database | `./data/stash.db` (WAL); own catalog packs mounted from `./config` |
| Access | behind a TLS-terminating reverse proxy with a short host name (see 7.) |
| Backups | SQLite file (`VACUUM INTO` snapshots: before migrations, before catalog changes, `stash db backup`), plus the existing offsite backup |

## 3. Users, login, permissions

**Login and language**
- The UI language is the user's choice (Account page), else the browser's
  (`Accept-Language`), else the configured default (`hu`).
- No self-registration. The first admin is created from the CLI
  (`docker compose exec stash stash user add <name> --admin`); admins add
  further accounts in the UI.
- argon2id password hashes; session cookie (`HttpOnly`, `Secure`,
  `SameSite=Lax`) with a long lifetime, so phones stay logged in.
- The backend trusts the reverse proxy's `X-Forwarded-*` headers (only from `TRUST_PROXY`).
- Every stock movement and change records who made it.

**Roles**

| | admin | user |
|---|---|---|
| Sees | every location | locations granted to them, with their whole subtrees |
| Items | everything | create, edit, stock changes, moves within visible locations |
| Locations | create, edit, move, delete, labels | labels for visible locations |
| Accounts, access | manages | own password only |

**Visibility by location**
- Admins grant users access on the location page (`location_access`).
- Access is inherited downwards: seeing a location means seeing everything
  below it, including locations created later.
- Grant only: no deny lower in the tree, no read-only access. To hide
  something, put it in another branch.
- Invisible ancestors of visible locations appear as names only
  (breadcrumbs), never with their contents.
- Applied everywhere: lists, search, low stock, history, QR links (404 for
  invisible locations), and the API.
- Moving a location to another branch changes its subtree's visibility
  accordingly; grants made inside the subtree stay.
- Computed with a recursive CTE.

## 4. Item types (`config/catalog/`, format: config/catalog/README.md)

```yaml
types:
  Item:                       # root of all types, abstract
    abstract: true
    fields:
      description: { type: text }

  ElectronicPart:
    parent: Item
    abstract: true
    fields:
      manufacturer: { type: string }
      mpn:          { type: string }
      datasheet:    { type: url }
      package:      { type: string, suggestions: [SOT-23, TO-92] }

  SMD Resistor:
    parent: ElectronicPart
    fields:
      value:     { type: si, unit: Ω, required: true }
      package:   { type: enum, values: ["0402","0603","0805","1206","2512"], default: "0805", required: true }
      tolerance: { type: number, unit: "%", default: 1 }
    title: "{value} {package} ±{tolerance}%"
```

**Field types:** `string`, `text` (multi-line), `number`, `integer`,
`boolean`, `enum`, `price` (units of `STASH_CURRENCY`, to two decimals), `si` (`4k7`, `100n`, `2.2M` →
stored as a number, shown with an SI prefix; farads never use milli), `url`
(http/https only, opens in a new tab), `color` (a `#rrggbb` value or a name /
suggestion key such as `dark_green`, shown with a colour sample).

**Field properties:** `required`, `default`, `unit`, `min`/`max`,
`values` (enum keys), `suggestions` (free text with suggested keys: a key or a
label in any language is stored as the key, other text as typed; codes like
`X7R` need no label).

**Quantity unit:** `quantity_unit: cm` (inherited) makes the whole-number
quantity count that unit instead of pieces (cm of fabric, skeins of yarn,
spools of filament). Its labels are `units.<key>=singular|plural`; codes like
`cm` need none.

**Expiry:** `expiry: { warn_days: 14 }` (inherited, `false` switches it off)
keeps the pieces of an item in lots by expiry date (`item_lot`); the lots add
up to at most the quantity, the rest is undated. Adding stock may give a date
(a month alone, YYYY-MM, is stored as its last day and shown as the month);
taking (also stocktake corrections and CSV imports that lower the quantity)
uses up the earliest lots first. Lot dates can be corrected without changing
the quantity. Expired lots and those within the warning days are listed on the
home page, on `/expiring` and by the MCP tool `expiring_items`; the date
follows the server's time zone (`TZ`).

**Inheritance:** a child gets its parent's fields and may override them by
key (e.g. `package` becomes an enum). The server resolves the chain at
startup and compiles one JSON Schema per type; the UI builds forms from the
same definitions.

**Title:** `{field}` substitution. Whitespace-separated chunks referring to an
empty field are dropped (`±{tolerance}%` disappears). Without a title the
item's `name` field is used. A location may override the template.

**Catalog evolution** — changing the catalog never silently loses data or
leaves items uneditable. At startup (and with `stash catalog check`) the
server compares stored items with the catalog:

| Change | How to declare it | Effect |
|---|---|---|
| New optional field | just add it | none |
| New required field | give it a `default` | existing items get the default |
| Rename a field | `renamed_from: [old_key]` on the field | data moves to the new key |
| Remove a field | `removed_fields: [old_key]` on the type | data is dropped |
| Rename a type | `renamed_from: [OldName]` on the type | items and `allowed_types` follow |
| Anything else that no longer validates | — | reported; the server refuses to start |

Declared changes are applied automatically after a backup. Keep the
`renamed_from` / `removed_fields` entries until every deployment has started
once with them.

**System fields** (not in the schema): `id`, `type`, `location_id`,
`quantity`, `min_stock` (per-item override), timestamps.

**Localization of the catalog:** the types are language-neutral; labels
live in each pack's `labels.<locale>.properties` (Java properties, one file
per language) and `labels.properties` (language-neutral):

```properties
# electronics/labels.hu.properties
electronicpart.kind=Fajta             # for ElectronicPart and every descendant with "kind"
transistor.value=Típus                # override for Transistor and its subtypes
transistor.kind.values.thyristor=tirisztor
smd_transistor=SMD tranzisztor        # type label (not inherited)
# electronics/labels.properties
transistor.kind.values.npn=BJT NPN    # the same in every language
```

Lookup: the type, its ancestors (nearest first), then no type; each with the
locale, then without; then the same in English (the fallback language);
finally the raw key. Suggestion keys are labelled the same way (`.values.<key>`). Unknown
types, fields or values in the file are errors; `stash catalog
check` lists missing labels. Enum values are stored as keys; `renamed_from` on
a value migrates old stored values (and old CSV files still import). Item
titles are rendered in the viewer's language; the stored title (sorting,
full-text index) uses the default language, and the index contains every
language's labels.

## 5. Locations

- A tree of any depth: room → cabinet → box → bag.
- Fields: `id` (sequence), `name`, `short_name` (for labels, up to 40 chars; ~10–12 per line stay large),
  `parent_id`, `allowed_types`, optional title template, note.
- `allowed_types`: type names; a type allows its descendants too
  (`ElectronicPart` → every part). Empty: the parent's list applies.
  Organizational locations whose chain has no list hold no items.
- Only locations have labels and codes; items don't.

## 6. Items and stock

- Items have sequential ids and are always at exactly one location. The same
  thing in two places (e.g. drill bits) is two items.
- Quantities are whole numbers. Pack sizes ("1 kg flour") are a field, not a
  unit.
- **Stock movement** (`stock_movement`): `item_id`, `delta`, `reason`
  (`create` / `add` / `take` / `correction` / `move`), `note`, `user_id`,
  `event_id`, timestamp. A stocktake (`correction`) records the difference;
  moves are logged with delta 0. `item.quantity` is a cached sum, updated in
  the same transaction.
- **Location history:** a movement belongs to the location where it
  happened (`from_location_id` for stock changes and moves, `to_location_id`
  for creation and moves), not to where the item is now. The location page
  shows it on demand, optionally with sub-locations, filtered by kind and
  period, 50 at a time.
- **Event** (`stock_event`): movements may belong to a named event (e.g.
  "Power supply board v1"), so everything used for one build shows together.
  Names are reused case-insensitively.
  - UI: tapping the quantity opens a dialog for take / add / stocktake with
    any amount, event and note.
  - **Event page:** events by last use, searchable; an event can be created
    up front. One event shows the net change per item and its movements.
    Its creator or an admin may rename or delete it; deleting keeps the
    movements, without the event.
  - **Revert:** an event's stock changes can be given back once, in a new
    event pointing to it (`reverts_event_id`); moves are not undone. All or
    nothing; neither side can be deleted afterwards.
  - **BOM import.** A PCB BOM (Altium; KiCad and Eagle profiles too) becomes
    one event. The comment/value column is the exact part and decides;
    package (read from the footprint name), designator kind and LibRef tokens
    only adjust the score — LibRef may name a near-equivalent part. Only an
    exact value or part number with nothing against it is matched
    automatically. Connectors cut or stacked from stock pieces are listed for
    booking by hand. Decisions are remembered (`bom_match`: comment + footprint
    -> item / manual / skip). A plan for N boards writes nothing; booking needs
    its id. Made for an AI assistant through the MCP endpoint (`/api/mcp`,
    API tokens); see the README and docs/api.md.
- **Low stock:** items with `quantity < min_stock`.
- **Shopping list** (`shopping_item`): entries linked to an item or free text
  (parts not in the stock yet, e.g. from a board build), with quantity,
  supplier, source; checked off when bought. Checking off an entry linked to
  an item opens the stock dialog in add mode (quantity from the entry, event
  "<supplier> <date>", expiry date where the type has one); "Check off only"
  skips the booking. Unchecking does not take pieces back. The page shows
  them grouped by supplier next to the low-stock items; CSV export of both.
- **Stocktake:** on a location, every item's counted quantity (prefilled);
  only the differences are booked as corrections in one event.
- Items are not deleted when they run out; deleting one by hand also deletes
  its history.

## 7. QR codes and labels

**Short URL.** A label QR code encodes `<PUBLIC_URL>/<location number>`. Long
URLs (e.g. `.../location/<uuid>`, 33×33 modules) are hard to read on a 12 mm
label. Measured with `qrencode -l L`:

| URL | Modules |
|---|---|
| `https://stash.example.com/location/<uuid>` | 33×33 |
| `https://stash.example.com/location/123` | 29×29 |
| `https://stash.example.com/99999` (≤ 32 characters) | **25×25** |

So the app itself answers on short paths: an all-digit path is a location
page, and `PUBLIC_URL` should be a short host name.

**Scanning.** Phone cameras struggle with tiny codes, so the app has its own
scanner (top bar and next to search): rear camera, target frame, zoom and
torch where supported; native `BarcodeDetector` or jsQR. It reacts only to
our own labels. Needs https (or localhost).

**Labels.** PNGs for thermal label printers (made for the Niimbot D110,
203 dpi): size presets grouped by printer family (Niimbot D11/D110/D101
and Phomemo D30, Niimbot B1/B21/B3S, Brother QL, Dymo LabelWriter, Zebra),
each setting size and dpi, or a custom size at 203 or 300 dpi. QR at whole dots per module (3 on 12 mm labels at 203 dpi, 4 on 15 mm),
short name large (a `\n` in it, or in the name, breaks it into lines; paths
and CSV show it as a space / `\n`), the number below (optional), Roboto
Condensed bundled with the app, pure black and white (adjustable
threshold). A settings panel with a live sample and a test PNG; the
settings (size, dpi, QR quiet zone, right margin, threshold, number line)
are kept per browser. Rendered in the browser (canvas, `qrcode-generator`);
single PNG, ZIP, or the share sheet (straight into the Niimbot app). Print
at 1:1 — scaled down, the modules blur.

## 8. User interface

**Phone (primary):** search (FTS5, any word order, `10k 0805`), scanner,
location page with large `−` / `+` per item and the quantity dialog, low
stock list.

**Desktop (additionally):** item forms generated from the type ("save and
next" for series such as E12 resistors), location tree and editing, labels,
CSV import/export, accounts, stock history.

## 9. Data model (SQLite)

```
schema_migration(version, name, checksum, applied_at)
user(id, username, password_hash, role, locale, created_at)   -- role: admin | user; locale: null = browser
session(token_hash, user_id, expires_at)
location(id, parent_id, name, short_name, allowed_types JSON, title_format, note, created_at, updated_at)
location_access(location_id, user_id, granted_by, created_at)   -- PK (location_id, user_id)
item(id, type, location_id, title, data JSON, quantity, min_stock, created_by, created_at, updated_at)
stock_event(id, name UNIQUE NOCASE, note, created_by, created_at, reverts_event_id UNIQUE)
stock_movement(id, item_id, delta, reason, from_location_id, to_location_id, note, user_id, event_id, created_at)
api_token(id, user_id, name, token_hash UNIQUE, prefix, can_write, created_at, last_used_at)
bom_match(key PK = comment|footprint, action item|manual|skip, item_id, updated_by, updated_at)
shopping_item(id, item_id, text, quantity, supplier, note, source, created_by, created_at, done_at)
item_fts (FTS5: title, body = type names + field values; SI values in several forms: 470, 4.7k, 4k7, 4.7kΩ, 4700u)
```

Schema changes are numbered SQL files in `server/migrations/` (see its README).

## 10. CSV import / export

Items and locations, round-trippable (re-importing an export changes
nothing). An import runs in one transaction; the preview is the same run
rolled back. Details in the README.

## 11. Out of scope (for now)

Photos and attachments, purchasing, offline mode.
