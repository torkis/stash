-- The shopping list: parts to buy, linked to a stock item or as free text
-- (e.g. what a board build is missing). Low-stock items are listed next to
-- it without being stored.

CREATE TABLE shopping_item (
  id         INTEGER PRIMARY KEY,
  item_id    INTEGER REFERENCES item(id) ON DELETE SET NULL,
  text       TEXT NOT NULL,
  quantity   INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  supplier   TEXT,
  note       TEXT,
  -- where it comes from, e.g. "espgreenhouse ×1"
  source     TEXT,
  created_by INTEGER REFERENCES user(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ')),
  done_at    TEXT
);
CREATE INDEX shopping_item_open ON shopping_item(done_at);
