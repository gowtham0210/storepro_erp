-- M10-08: price lists (docs/pricing-and-tax.md, "Release 1.1 decision").
--
-- A price list holds prices for particular goods, for example "Wholesale".
-- Each price can also carry a smallest quantity (a quantity price) and a
-- first and last day (a scheduled price or a short offer price).
--
-- One list, "Standard", always exists and cannot be removed. It applies to
-- every customer, so a quantity price or a scheduled price set there works
-- for everyone. A customer with their own list is priced from that list
-- first, then from Standard, then from the catalogue selling price.
-- Goods with no row anywhere keep the catalogue price, so nothing changes
-- until a store adds prices.

CREATE TABLE price_lists (
  price_list_id INTEGER PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
  is_standard   INTEGER NOT NULL DEFAULT 0 CHECK (is_standard IN (0, 1)),
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  archived_at   INTEGER,
  -- The standard list can never be archived.
  CHECK (is_standard = 0 OR archived_at IS NULL)
) STRICT;

-- Exactly one standard list.
CREATE UNIQUE INDEX price_lists_one_standard ON price_lists (is_standard) WHERE is_standard = 1;

INSERT INTO price_lists (name, is_standard, created_at, updated_at)
VALUES ('Standard', 1, CAST(strftime('%s', 'now') AS INTEGER) * 1000, CAST(strftime('%s', 'now') AS INTEGER) * 1000);

CREATE TABLE price_list_items (
  price_list_item_id INTEGER PRIMARY KEY,
  price_list_id      INTEGER NOT NULL REFERENCES price_lists (price_list_id),
  variant_id         INTEGER NOT NULL REFERENCES product_variants (variant_id),
  price_minor        INTEGER NOT NULL CHECK (price_minor BETWEEN 0 AND 1000000000),
  -- 0 means no smallest quantity. Otherwise the price applies from this
  -- quantity upward (thousandths of a unit).
  min_quantity_milli INTEGER NOT NULL DEFAULT 0 CHECK (min_quantity_milli BETWEEN 0 AND 1000000000),
  -- Store days, first and last day inclusive. NULL means no limit.
  valid_from         TEXT CHECK (valid_from IS NULL OR valid_from IS date(valid_from)),
  valid_to           TEXT CHECK (valid_to IS NULL OR valid_to IS date(valid_to)),
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  -- A price that is replaced or withdrawn is archived, not deleted, so the
  -- history of what was charged and when stays readable.
  archived_at        INTEGER,
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
) STRICT;

CREATE INDEX price_list_items_variant ON price_list_items (variant_id);
-- Looking up one list's prices for one product while billing.
CREATE INDEX price_list_items_list_variant ON price_list_items (price_list_id, variant_id) WHERE archived_at IS NULL;
-- The same price rule is not entered twice for a list.
CREATE UNIQUE INDEX price_list_items_rule ON price_list_items
  (price_list_id, variant_id, min_quantity_milli, COALESCE(valid_from, ''), COALESCE(valid_to, ''))
  WHERE archived_at IS NULL;

-- A customer's own list. NULL means Standard only.
ALTER TABLE customers ADD COLUMN price_list_id INTEGER REFERENCES price_lists (price_list_id);
CREATE INDEX customers_price_list_id ON customers (price_list_id);
