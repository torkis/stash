-- Preferred UI language per user; NULL means "follow the browser".

ALTER TABLE user ADD COLUMN locale TEXT;
