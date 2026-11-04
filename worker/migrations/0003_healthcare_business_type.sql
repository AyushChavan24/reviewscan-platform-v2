-- Healthcare category metadata. Existing businesses remain unchanged.
ALTER TABLE businesses ADD COLUMN business_type TEXT NOT NULL DEFAULT '';
