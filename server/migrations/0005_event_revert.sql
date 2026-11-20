-- An event can be reverted once: the reversal is a new event that gives back
-- every stock change of the original and points to it.

ALTER TABLE stock_event ADD COLUMN reverts_event_id INTEGER REFERENCES stock_event(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX stock_event_reverts ON stock_event(reverts_event_id) WHERE reverts_event_id IS NOT NULL;
