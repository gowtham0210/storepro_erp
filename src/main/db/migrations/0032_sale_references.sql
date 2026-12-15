-- The buyer's order number and date, and up to four details the shop adds to a bill (Phase E, M11-18, M11-19).
--
-- A sale keeps what was typed on that bill, with the label it had then, so a later change in wording does not change
-- an old bill. Nothing here changes any figure. A sale with none of these has no row.
CREATE TABLE sale_references (
  sale_id       INTEGER PRIMARY KEY REFERENCES sales (sale_id),
  po_number     TEXT,
  po_date       TEXT CHECK (po_date IS NULL OR po_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  -- A list of {label, value}, at most four.
  custom_fields TEXT NOT NULL DEFAULT '[]'
) STRICT;

CREATE TRIGGER sale_references_immutable_update BEFORE UPDATE ON sale_references
BEGIN SELECT RAISE(ABORT, 'sale_references are immutable'); END;
CREATE TRIGGER sale_references_immutable_delete BEFORE DELETE ON sale_references
BEGIN SELECT RAISE(ABORT, 'sale_references are immutable'); END;
