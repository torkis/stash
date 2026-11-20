-- API tokens (scripts, the MCP endpoint) and remembered BOM line decisions.

CREATE TABLE api_token (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  -- first characters of the token, to recognise it in the list
  prefix       TEXT NOT NULL,
  -- 0: read only (GET), 1: may also change data
  can_write    INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
  last_used_at TEXT
);
CREATE INDEX api_token_user ON api_token(user_id);

-- A BOM line (normalized comment + footprint) and what it was matched to:
-- an item, "book by hand" (cut or stacked connectors) or "not stocked".
CREATE TABLE bom_match (
  key        TEXT PRIMARY KEY,
  action     TEXT NOT NULL CHECK (action IN ('item', 'manual', 'skip')),
  item_id    INTEGER REFERENCES item(id) ON DELETE CASCADE,
  updated_by INTEGER REFERENCES user(id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
  CHECK ((action = 'item') = (item_id IS NOT NULL))
);
