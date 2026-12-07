-- M10-14: date-limited offers (docs/pricing-and-tax.md).
--
-- An offer takes a percentage, or an amount for each unit, off the price a
-- product or a whole category is sold at, between two store days. Offers do
-- not stack, except those marked "can combine", which add up with each other.
-- An offer works on the price the price lists give, so it also applies to a
-- customer's own list price.
--
-- sale_items keeps which offers a line was sold with, so a reprint and the
-- reports can say why the price was lower: the first offer's id, the names
-- of all the offers (so a later rename does not change the invoice) and
-- what they took off each unit. Lines sold before this have no offer.

CREATE TABLE offers (
  offer_id    INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
  -- percent: value is basis points (1000 = 10%). amount: value is minor units off each unit.
  kind        TEXT NOT NULL CHECK (kind IN ('percent', 'amount')),
  value       INTEGER NOT NULL CHECK (value > 0 AND value <= 1000000000),
  -- Exactly one of a product or a category.
  product_id  INTEGER REFERENCES products (product_id),
  category_id INTEGER REFERENCES categories (category_id),
  -- Store days, both included.
  valid_from  TEXT NOT NULL CHECK (valid_from IS date(valid_from)),
  valid_to    TEXT NOT NULL CHECK (valid_to IS date(valid_to)),
  can_combine INTEGER NOT NULL DEFAULT 0 CHECK (can_combine IN (0, 1)),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  archived_at INTEGER,
  CHECK (kind <> 'percent' OR value <= 10000),
  CHECK ((product_id IS NULL) <> (category_id IS NULL)),
  CHECK (valid_from <= valid_to)
) STRICT;

CREATE INDEX offers_product_id ON offers (product_id);
CREATE INDEX offers_category_id ON offers (category_id);

ALTER TABLE sale_items ADD COLUMN offer_id INTEGER REFERENCES offers (offer_id);
CREATE INDEX sale_items_offer_id ON sale_items (offer_id);
ALTER TABLE sale_items ADD COLUMN offer_name TEXT;
ALTER TABLE sale_items ADD COLUMN offer_saving_minor INTEGER NOT NULL DEFAULT 0
  CHECK (offer_saving_minor >= 0);
