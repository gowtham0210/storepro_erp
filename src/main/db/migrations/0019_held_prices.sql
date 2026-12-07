-- M10-17: a held bill keeps the price it was held at (docs/pricing-and-tax.md).
--
-- price_checked is 1 when the price held with a line was the price the price
-- lists and offers gave at the time it was held. Checkout then accepts that
-- held price without a price override, even if the lists have changed since.
-- A price typed in by hand is not checked, so it still needs the override when
-- the bill is paid. Lines held before this have 0.

ALTER TABLE held_bill_items ADD COLUMN price_checked INTEGER NOT NULL DEFAULT 0
  CHECK (price_checked IN (0, 1));
