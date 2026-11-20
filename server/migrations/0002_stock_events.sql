-- Named events (e.g. building a board) that group stock movements.

CREATE TABLE stock_event (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  note       TEXT,
  created_by INTEGER REFERENCES user(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ'))
);
CREATE UNIQUE INDEX stock_event_name ON stock_event(name COLLATE NOCASE);
ALTER TABLE stock_movement ADD COLUMN event_id INTEGER REFERENCES stock_event(id) ON DELETE SET NULL;
CREATE INDEX stock_movement_event ON stock_movement(event_id);
