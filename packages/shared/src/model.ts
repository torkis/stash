// Domain and API types shared by the server and the web client.

import type { Locale } from './i18n.ts';

/** Item field values keyed by field key, validated against the item type. */
export type ItemData = Record<string, unknown>;

export type FieldType = 'string' | 'text' | 'number' | 'integer' | 'boolean' | 'enum' | 'price' | 'si' | 'url' | 'color';

/** Field definition as sent to the UI (GET /api/types). */
export interface FieldInfo {
  key: string;
  type: FieldType;
  label?: string;
  required?: boolean;
  default?: unknown;
  unit?: string;
  min?: number;
  max?: number;
  /** Enum keys (stored values). */
  values?: string[];
  /** Enum value / suggestion key -> label in the request's language. */
  valueLabels?: Record<string, string>;
  /** Suggestion keys; the server stores a typed label in any language as its key. */
  suggestions?: string[];
}

/** Resolved item type as sent to the UI (GET /api/types). */
export interface TypeInfo {
  name: string;
  label: string;
  parent: string | null;
  ancestors: string[];
  abstract: boolean;
  title: string | null;
  minStock: number | null;
  /** Unit of the quantity with its labels; null: pieces. */
  quantityUnit: { key: string; one: string; other: string } | null;
  /** Expiry dates are tracked per lot (warn this many days before); null: not tracked. */
  expiry: { warnDays: number } | null;
  fields: FieldInfo[];
}

export type Role = 'admin' | 'user';

export interface User {
  id: number;
  username: string;
  role: Role;
  /** Preferred UI language; null: from the browser (Accept-Language). */
  locale: Locale | null;
}

/** The user acting in a request, with the language resolved for it. */
export interface Actor extends User {
  lang: Locale;
}

export interface UserInfo extends User {
  created_at: string;
}

export interface LocationRef {
  id: number;
  name: string;
  shortName: string | null;
  /** Ancestor the user can't see: only its name is exposed, for navigation. */
  stub?: boolean;
}

export interface Location {
  id: number;
  parentId: number | null;
  name: string;
  shortName: string | null;
  allowedTypes: string[];
  titleFormat: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TreeLocation extends Location {
  itemCount: number;
}

export interface StubLocation {
  id: number;
  parentId: number | null;
  name: string;
  stub: true;
}

export interface LocationDetail extends Location {
  path: LocationRef[];
  children: Location[];
  items: Item[];
  effectiveAllowedTypes: string[];
  creatableTypes: string[];
  access?: Array<{ id: number; username: string }>;
}

export interface Item {
  id: number;
  type: string;
  typeLabel: string;
  locationId: number;
  title: string;
  data: ItemData;
  quantity: number;
  minStock: number | null;
  ownMinStock: number | null;
  low: boolean;
  /** Only for types that track expiry. */
  expiry?: ItemExpiry;
  createdAt: string;
  updatedAt: string;
}

/** expired: a lot is past its date; soon: within the type's warning days. */
export type ExpiryStatus = 'expired' | 'soon' | 'ok';

export interface Lot {
  /** YYYY-MM-DD */
  expires: string;
  quantity: number;
}

export interface ItemExpiry {
  /** Pieces with a known date, earliest first. */
  lots: Lot[];
  /** Pieces without a date (quantity minus the lots). */
  undated: number;
  /** The earliest date, if any. */
  next: string | null;
  status: ExpiryStatus | null;
}

/** A lot on the expiry list. */
export interface ExpiringLot extends Lot {
  status: ExpiryStatus;
  item: ItemWithLocation;
}

export interface ItemWithLocation extends Item {
  location: LocationRef;
}

export interface ItemDetail extends ItemWithLocation {
  path: LocationRef[];
}

export type MovementReason = 'add' | 'take' | 'correction' | 'move' | 'create';

export interface Movement {
  id: number;
  itemId: number;
  itemTitle: string;
  itemType: string;
  delta: number;
  reason: MovementReason;
  fromLocationId: number | null;
  toLocationId: number | null;
  note: string | null;
  user: string | null;
  createdAt: string;
  eventId: number | null;
  eventName: string | null;
}

export interface StockEvent {
  id: number;
  name: string;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  movementCount: number;
  lastUsedAt: string;
}

/** The other side of a reversal. */
export interface EventRef {
  id: number;
  name: string;
}

export interface StockEventDetail {
  id: number;
  name: string;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  /** This event gives back the stock changes of that one. */
  reverts: EventRef | null;
  /** This event was reverted by that one. */
  revertedBy: EventRef | null;
  /** The viewer may rename or delete it (admin or creator). */
  canEdit: boolean;
  movements: Movement[];
}

/** A line on the shopping list. */
export interface ShoppingEntry {
  id: number;
  /** Linked stock item, if any (its title, location and quantity). */
  item: { id: number; title: string; quantity: number; location: string } | null;
  text: string;
  quantity: number;
  supplier: string | null;
  note: string | null;
  /** Where it comes from, e.g. a board build. */
  source: string | null;
  createdBy: string | null;
  createdAt: string;
  /** Bought (checked off). */
  doneAt: string | null;
}

export interface ShoppingList {
  /** Open entries first, then the ones checked off in the last 30 days. */
  entries: ShoppingEntry[];
  /** Items below their minimum stock (not stored, always current). */
  low: ItemWithLocation[];
}

/** One line of a BOM, whatever tool exported it. */
export interface BomLine {
  /** Row in the file (1-based), for messages. */
  row: number;
  designators: string[];
  /** Per board. */
  quantity: number;
  /** The part as on the schematic (Altium Comment, KiCad/Eagle Value): trusted. */
  comment: string;
  footprint: string;
  description: string | null;
  /** Library reference: only a hint, may be a near-equivalent part. */
  libref: string | null;
  mpn: string | null;
  manufacturer: string | null;
  /** Not placed. */
  dnp: boolean;
}

/** What a BOM line consumes: a stock item, nothing tracked ("skip"), or booked by hand. */
export type BomAction = 'item' | 'manual' | 'skip';

export interface BomCandidate {
  item: ItemWithLocation;
  /** Higher is better; about 0.8 and above with an exact value is a confident match. */
  score: number;
  /** Why it matched: "value", "package", "remembered"… */
  reasons: string[];
}

export interface BomMatchLine extends BomLine {
  /** Stable identity of the line (comment + footprint) for remembered decisions. */
  key: string;
  /** Package read from the footprint, if known. */
  package: string | null;
  /** Suggested decision; null: undecided, pick from the candidates. */
  action: BomAction | null;
  itemId: number | null;
  /** remembered: decided earlier; auto: one clear match; rule: manual connector or DNP. */
  source: 'remembered' | 'auto' | 'rule' | null;
  candidates: BomCandidate[];
  /** For connectors booked by hand. */
  pins: number | null;
  pitch: number | null;
}

export interface BomAnalysis {
  profile: string;
  lines: BomMatchLine[];
}

/** A decided line sent for planning. */
export interface BomPlanLine {
  key: string;
  designators: string[];
  comment: string;
  footprint: string;
  quantity: number;
  action: BomAction;
  itemId?: number | null;
  pins?: number | null;
  pitch?: number | null;
  /** Not placed: skipped, and not remembered. */
  dnp?: boolean;
  /** Remember this decision for later BOMs (default true); false e.g. for a part still to be bought. */
  remember?: boolean;
}

export interface BomPlan {
  id: string;
  name: string;
  boards: number;
  takes: Array<{
    itemId: number;
    title: string;
    location: string;
    need: number;
    available: number;
    short: number;
    designators: string[];
  }>;
  manual: Array<{
    designators: string[];
    comment: string;
    footprint: string;
    pins: number | null;
    pitch: number | null;
    perBoard: number;
  }>;
  skipped: Array<{ designators: string[]; comment: string }>;
  /** Every take is covered by the stock. */
  ok: boolean;
  expiresAt: string;
}

/** An API token as listed; the secret itself is shown only once, at creation. */
export interface ApiToken {
  id: number;
  name: string;
  /** The token's first characters, to recognise it. */
  prefix: string;
  /** May change data (else read only). */
  write: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Home page summary of what the user can see. */
export interface Overview {
  items: number;
  /** Sum of all quantities. */
  pieces: number;
  locations: number;
  low: number;
  events: number;
  lowItems: ItemWithLocation[];
  /** Lots that are expired or expire soon (count, and the first few). */
  expiring: number;
  expiringLots: ExpiringLot[];
  recentMovements: Movement[];
  recentEvents: StockEvent[];
}

export type ImportAction = 'create' | 'update' | 'unchanged' | 'error';

export interface ImportRow {
  line: number;
  action: ImportAction;
  id: number | null;
  title: string | null;
  errors: string[];
  changes: string[];
}

export interface ImportReport {
  dryRun: boolean;
  summary: Record<ImportAction, number>;
  rows: ImportRow[];
  createdLocations?: Array<{ id: number; path: string }>;
  event?: string | null;
  unknownColumns?: string[];
}

export interface ApiErrorBody {
  error: { code: string; message: string; params?: Record<string, unknown> };
  fieldErrors?: Array<{ field: string | null; code: string; message: string }>;
}

export const isAdmin = (user: User | null | undefined): boolean => user?.role === 'admin';
