-- M16-14: reason codes for returns, chosen for each returned line
-- (docs/returns.md §15). The list is the store's own to change; these five
-- are only where it starts. A reason that has been used is archived, never
-- deleted, so old returns still show it.

CREATE TABLE return_reasons (
  return_reason_code TEXT PRIMARY KEY CHECK (return_reason_code GLOB '[a-z]*' AND length(return_reason_code) <= 40),
  name               TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
  sort_order         INTEGER NOT NULL DEFAULT 0,
  active             INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
) STRICT;

INSERT INTO return_reasons (return_reason_code, name, sort_order) VALUES
  ('damaged', 'Damaged', 1),
  ('wrong_item', 'Wrong item', 2),
  ('expired', 'Expired', 3),
  ('changed_mind', 'Changed mind', 4),
  ('other', 'Other', 5);

-- Returns taken before this have no reason on their lines (NULL).
ALTER TABLE sale_return_items
  ADD COLUMN return_reason_code TEXT REFERENCES return_reasons (return_reason_code);
ALTER TABLE no_invoice_return_items
  ADD COLUMN return_reason_code TEXT REFERENCES return_reasons (return_reason_code);

CREATE INDEX sale_return_items_return_reason_code ON sale_return_items (return_reason_code);
CREATE INDEX no_invoice_return_items_return_reason_code ON no_invoice_return_items (return_reason_code);
