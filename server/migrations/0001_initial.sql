-- Initial schema: users, sessions, locations, items, stock movements, search index.

CREATE TABLE user (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
);

CREATE TABLE session (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

CREATE TABLE location (
  id            INTEGER PRIMARY KEY,
  parent_id     INTEGER REFERENCES location(id) ON DELETE RESTRICT,
  name          TEXT NOT NULL,
  short_name    TEXT,
  allowed_types TEXT NOT NULL DEFAULT '[]',   -- JSON array of item type names
  title_format  TEXT,
  note          TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
);
CREATE INDEX location_parent ON location(parent_id);

CREATE TABLE location_access (
  location_id INTEGER NOT NULL REFERENCES location(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  granted_by  INTEGER REFERENCES user(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
  PRIMARY KEY (location_id, user_id)
);

CREATE TABLE item (
  id          INTEGER PRIMARY KEY,
  type        TEXT NOT NULL,
  location_id INTEGER NOT NULL REFERENCES location(id) ON DELETE RESTRICT,
  title       TEXT NOT NULL,                  -- rendered from the title template on save
  data        TEXT NOT NULL DEFAULT '{}',     -- JSON, validated against the item type
  quantity    INTEGER NOT NULL DEFAULT 0,     -- cached sum of stock_movement.delta
  min_stock   INTEGER,                        -- null: the item type's default
  created_by  INTEGER REFERENCES user(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
);
CREATE INDEX item_location ON item(location_id);
CREATE INDEX item_type ON item(type);

CREATE TABLE stock_movement (
  id               INTEGER PRIMARY KEY,
  item_id          INTEGER NOT NULL REFERENCES item(id) ON DELETE CASCADE,
  delta            INTEGER NOT NULL,
  reason           TEXT NOT NULL CHECK (reason IN ('add', 'take', 'correction', 'move', 'create')),
  from_location_id INTEGER REFERENCES location(id) ON DELETE SET NULL,
  to_location_id   INTEGER REFERENCES location(id) ON DELETE SET NULL,
  note             TEXT,
  user_id          INTEGER REFERENCES user(id) ON DELETE SET NULL,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
);
CREATE INDEX stock_movement_item ON stock_movement(item_id, created_at);

-- rowid = item.id; maintained by the application
CREATE VIRTUAL TABLE item_fts USING fts5(
  title, body,
  tokenize = "unicode61 remove_diacritics 2 tokenchars '.'"
);
