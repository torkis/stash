-- Lots with an expiry date, for item types that track expiry (food,
-- supplies, resin…). An item's lots never add up to more than its quantity;
-- the rest has no known date. Taking stock uses up the earliest lots first.

CREATE TABLE item_lot (
  id       INTEGER PRIMARY KEY,
  item_id  INTEGER NOT NULL REFERENCES item(id) ON DELETE CASCADE,
  expires  TEXT NOT NULL CHECK (expires GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  UNIQUE (item_id, expires)
);
CREATE INDEX item_lot_expires ON item_lot(expires);
