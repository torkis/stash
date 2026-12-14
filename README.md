# stash

A self-hosted inventory for the things a household keeps in boxes and
drawers: electronic parts, screws and drill bits, fabric and yarn, 3D
printing filament, pantry food and supplies.
Every place gets a QR label, every item has typed fields (value, package,
thread, length…), and every stock change is logged. Building a circuit board
from a BOM takes one step with an AI assistant.

📖 Project page: **https://torkis.me/projects/stash/** ([magyarul](https://torkis.me/hu/projects/stash/))

![Home page: totals, low stock, recent events](docs/screenshots/home.png)

## Features

- **Locations** as a tree (room › cabinet › drawer), each with a short name
  and the item types it may hold. Stocktake mode counts a drawer in one go;
  selected items move to another place together.
- **Item types from catalog packs**: electronics (resistors, capacitors,
  semiconductors, ICs, connectors, modules), hardware (metric and wood screws,
  drill bits), household (food, home-made preserves, supplies), sewing (fabric, thread, buttons,
  zippers), yarn (yarn, needles, hooks) and 3D printing (filament, resin,
  nozzles), or your own. Titles are built from the fields (`10kΩ 0805 ±1%`,
  `M3x8 cylinder hex socket`, `Drops Nepal dark green 8910 blend`), so items
  stay consistent without typing names. Quantities count pieces or a unit of
  the type (cm of fabric, skeins of yarn); colour fields show a sample.
- **Search** that understands values and types: `4k7` and `4.7k` find the
  same resistor, `resistor 0805` lists them all, in any of the languages.
- **QR labels** for thermal label printers (made with a Niimbot D110), and a
  built-in scanner on the phone: point it at a drawer and its contents open.
- **History and events**: a purchase or a board build groups its stock
  changes; an event can be reverted in one click.
- **Shopping list** with free-text entries and the items that are low on
  stock; checking off a stock item books the pieces bought.
- **Expiry dates** for food, supplies and other types that turn them on: the
  pieces are kept in lots by date (a month is enough, as printed on most
  packages), taking uses up the earliest first, and an "Expiring soon" list
  warns ahead (14 days for food, 30 for supplies).
- **BOM import** (Altium, KiCad, Eagle) through an
  [MCP](https://modelcontextprotocol.io) endpoint: the assistant matches the
  lines to your stock, asks about the uncertain ones, plans N boards and books
  them. It also records purchases from an invoice.
- **CSV import and export** for bulk edits in a spreadsheet.
- **Users** with per-location access, API tokens (read-only or read-write).
- English and Hungarian; mobile-friendly, with a bottom bar on phones.

| | |
|---|---|
| ![Location tree](docs/screenshots/locations.png) | ![Item page: a yarn with colour sample, counted in skeins](docs/screenshots/item.png) |
| ![An event: a board build](docs/screenshots/event.png) | ![A fabric shelf on a phone, fabric counted in cm](docs/screenshots/mobile-location.png) |

![QR labels](docs/screenshots/labels.png)

## Quick start

With Docker:

```sh
git clone https://github.com/torkis/stash.git && cd stash
mkdir -p data config/catalog
docker compose up -d --build
docker compose exec stash stash user add admin --admin   # asks for a password
docker compose exec stash stash db demo                  # optional: sample data to look around
```

Then open http://localhost:3000. Data is a single SQLite file in `./data`.

For everyday use run it behind a reverse proxy with https: session cookies
are `Secure` (set `COOKIE_SECURE=false` only for a plain-http trial), and
phones allow the camera for the QR scanner only over https.

Without Docker: Node.js 26, then `npm install`, `npm run build` and
`npm start` (see [docs/development.md](docs/development.md)).

## Configuration

Environment variables (see [docker-compose.yml](docker-compose.yml)):

| | |
|---|---|
| `PUBLIC_URL` | base URL in label QR codes (`<PUBLIC_URL>/<location number>`); keep it short, up to 32 characters keeps the QR code small |
| `TRUST_PROXY` | IP/CIDR of the reverse proxy whose `X-Forwarded-*` headers are trusted |
| `STASH_DEFAULT_LOCALE` | `en` (default) or `hu`: when neither the user nor the browser chooses; stored titles use it |
| `STASH_CURRENCY` | ISO 4217 code for price fields (default `EUR`) |
| `STASH_PACKS` | catalog packs to load besides `core` and `local`, comma separated (default: all) |
| `TZ` | time zone for timestamps in generated texts |
| `PORT`, `LOG_LEVEL`, `COOKIE_SECURE` | listen port (3000), log level, `false` only for plain http |

| Path in the container | |
|---|---|
| `/data/stash.db` | the database (SQLite, WAL). Back it up; automatic snapshots before migrations go to `/data/backups/` |
| `/config/catalog/` | your own catalog packs and the `local` pack (mounted read-only) |

**CLI** (`docker compose exec stash stash …`): `user add|list|passwd`,
`catalog check`, `db migrate`, `db backup`, `db demo`.

## Item types

The catalog is assembled from packs in [config/catalog/](config/catalog/):
`core`, `electronics`, `hardware`, `household`, `sewing`, `yarn`,
`3d_printing` (choose with `STASH_PACKS`). Each pack has a `types.yaml`
(types, fields, title format) and label files per language. Add your own
types, fields, supplier lists or label overrides in
`config/catalog/local/` without touching the bundled packs, or write a whole
pack for another hobby (`config/catalog/painting/`). Details and examples:
[config/catalog/README.md](config/catalog/README.md).

Catalog changes are checked against the stored data at startup; renames are
declared and applied automatically after a backup.

## Labels and the QR scanner

The **Labels** page makes PNGs for thermal label printers: QR code on the
left, the location's short name and number on the right, pure black and
white. Size presets for common rolls (Niimbot D and B series, Brother QL,
Dymo LabelWriter, Zebra), or a custom size at 203 or 300 dpi; a settings
panel with a test label. A `\n` in the short name breaks the line.
Download one PNG, a ZIP, or use **Share…** on a phone to send them to the
printer's app. Print at 1:1.

The scanner (top bar or **Scan**) uses the phone's rear camera with zoom and
torch where supported, and opens the location of a scanned stash label. No
external service is involved.

## CSV import and export

Export items or locations, edit them in a spreadsheet, and import them back:
a preview shows new, changed, unchanged and invalid rows first. Items are
updated by `id` (only the columns present change) or created without one;
quantity changes become stocktake corrections in one event. Admins may let
the import create missing locations. Re-importing an unchanged export
changes nothing.

## BOM import and the AI assistant

`/api/mcp` is an MCP server (Streamable HTTP). Create an API token in the
account menu → **API tokens** (allow changes to book), then, for example in
Claude Code:

```sh
claude mcp add --transport http stash https://stash.example.com/api/mcp --header "Authorization: Bearer <token>"
```

and ask it to build a board from a BOM export. The server parses Altium,
KiCad and Eagle BOMs (CSV or tab separated), reads packages from footprint
names (`RESC2012X60N` → 0805, `SOT95P230X110-3N` → SOT-23) and matches each
line:

- the comment/value column is the exact part; package, designator and
  library name only add or subtract confidence;
- only exact matches are taken automatically; near misses are offered;
- connectors cut from stock pieces (pin header strips, terminal blocks) are
  listed to be booked by hand;
- decisions are remembered for the next BOM.

The plan for N boards shows what is taken and what is missing; nothing is
written until you approve it, and the booked event can be reverted. The same
tools record purchases from an invoice and fill the shopping list. Tool list
and HTTP API: [docs/api.md](docs/api.md).

## Development

[docs/development.md](docs/development.md): layout, running from source,
tests, schema migrations, catalog changes, adding a language. Design
decisions: [SPEC.md](SPEC.md).

## License

[GNU Affero General Public License v3.0 or later](LICENSE). If you run a
modified version for others over a network, offer them its source.
