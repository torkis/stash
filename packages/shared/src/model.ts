// Domain and API types shared by the server and the web client.

import type { Locale } from './i18n.ts';

/** Item field values keyed by field key, validated against the item type. */
export type ItemData = Record<string, unknown>;

export type FieldType = 'string' | 'text' | 'number' | 'integer' | 'boolean' | 'enum' | 'price' | 'si' | 'url';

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
  createdAt: string;
  updatedAt: string;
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

export interface StockEventDetail {
  id: number;
  name: string;
  note: string | null;
  createdAt: string;
  createdBy: string | null;
  /** The viewer may rename or delete it (admin or creator). */
  canEdit: boolean;
  movements: Movement[];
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
