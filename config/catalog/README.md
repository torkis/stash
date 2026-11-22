# Item type catalog

The catalog is put together from **packs**, one folder per hobby or field:

| Pack | Contents |
|---|---|
| `core` | the root type `Item` and a catch-all `Misc`; always loaded |
| `electronics` | resistors, capacitors, semiconductors, ICs, connectors, modules; `bom.yaml` for the BOM import |
| `hardware` | screws, drill bits |
| `household` | food, home-made preserves (year made) and supplies, with expiry dates |
| `sewing` | fabric (in cm), thread, buttons, zippers, trims, machine needles, patterns |
| `yarn` | yarn (in skeins), knitting needles, crochet hooks |
| `3d_printing` | filament (in spools), resin, nozzles, printer parts |

A pack folder holds:

```
types.yaml                   types: new types; extend: additions to types of earlier packs
labels.<locale>.properties   labels in one language (labels.en.properties, labels.hu.properties)
labels.properties            language-neutral labels (e.g. "BJT NPN"), optional
bom.yaml                     BOM import settings, optional (see electronics/bom.yaml)
```

## Which packs are loaded

`core` first, then the packs named in `STASH_PACKS` (comma separated; default:
every bundled pack), then `local` if it exists. Packs are looked up in the
config folder (`$STASH_CONFIG_DIR/catalog/<name>`, `/config/catalog` in the
Docker image) before the bundled ones, so a pack of your own (say `sewing`)
lives there, and a bundled pack can be replaced by one with the same name.

**`local`** is for your own changes without touching the bundled packs: new
types, `extend:` entries, label overrides and BOM patterns. It is always
loaded last and wins.

```yaml
# config/catalog/local/types.yaml
extend:
  ElectronicPart:
    fields:
      supplier:   { suggestions: [Lomex, Hestore, TME] }   # replaces the list
      lomex_code: { type: string }                          # a new field for every electronic part
```

`extend:` may add fields or change properties of existing ones (shallow
merge), and set `title`, `min_stock`, `quantity_unit` or `expiry`. A type defined in two packs is an
error.

## types.yaml

```yaml
types:
  Metric Screw:
    parent: Screw
    fields:
      thread: { type: enum, values: ["M2", "M3", "M4"], required: true }
      length: { type: integer, unit: mm, required: true, min: 1 }
    title: "{thread}x{length} {head} {drive}"
```

- **Field types:** `string`, `text`, `number`, `integer`, `boolean`, `enum`,
  `price` (to the cent), `si` (value with SI prefixes: 4k7, 100n), `url`,
  `color` (`#rrggbb`, or a name / suggestion key; a key that is a CSS colour
  name with `_` removed, like `dark_green`, gets a colour sample).
- **Field properties:** `required`, `default`, `unit`, `min`, `max`, `values`
  (enum keys), `suggestions` (strings: keys labelled like enum values, free text
  still allowed, a typed label in any language is stored as its key; numbers:
  plain suggested numbers), `renamed_from` (old keys).
- **Type keys:** `parent`, `abstract`, `fields`, `title`, `min_stock`,
  `quantity_unit` (what the quantity counts, e.g. `cm`, `skein`; default:
  pieces), `expiry` (`{ warn_days: 14 }`: expiry dates per lot, warned this
  many days ahead; `false` turns an inherited one off), `renamed_from` (old type names), `removed_fields` (dropped keys).
- **Title:** `{field}` substitution; a whitespace-separated chunk is dropped
  when it refers to an empty field ("±{tolerance}%"). SI values are shown with
  units, enum values and suggestions with their labels.
- Enum values are language-neutral keys stored in the database. A renamed
  value keeps its old name for migration:
  `values: [ { new_key: { renamed_from: [old_key] } } ]`.

**Evolving the catalog:** a new optional field can be added any time; a new
required field needs a default. Renaming or removing a field, type or enum
value must be declared (`renamed_from`, `removed_fields`) — undeclared changes
that leave stored data invalid stop the server. Check with
`stash catalog check`.

## Labels

Java-style properties, UTF-8:

```properties
# labels.hu.properties
screw=Csavar                               # type label
screw.head=Fej                             # field label, for Screw and its descendants
screw.head.values.countersunk=süllyesztett # enum value / suggestion label
description=Leírás                         # without a type: every type with this field
units.skein=gombolyag                      # quantity unit (English: skein|skeins, singular|plural)
```

`<type>` is the type name in lower case with `_` for other characters
(`SMD Resistor` → `smd_resistor`). A type's field and value labels also apply
to its descendants. In `labels.properties` a key may end in a locale
(`screw.head.hu=Fej`) or have none (the same text in every language).

Lookup for a field of `SMD Transistor` in Hungarian: `smd_transistor.kind`,
`transistor.kind`, … every ancestor …, `kind` — each in Hungarian, then
language-neutral; then the same in English (the fallback language); then the
key itself. Type labels are not inherited. Unknown types, fields or values are
errors; `stash catalog check` lists missing labels.

**Adding a language:** a `labels.<locale>.properties` per pack, plus the user
interface texts in `packages/shared/src/locales/<locale>.json`.
