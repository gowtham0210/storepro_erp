-- M10-15: the smallest margin a price may leave over the cost (docs/pricing-and-tax.md).
--
-- businesses.min_margin_bp is a share of the price before tax, in basis points
-- (1000 = 10%). A price list price or an offer that leaves less than this over
-- the cost of the goods, or sells under the cost, gets a warning when it is set;
-- someone with price.manage can still save it. 0 (the start) warns only for a
-- price under the cost.

ALTER TABLE businesses ADD COLUMN min_margin_bp INTEGER NOT NULL DEFAULT 0
  CHECK (min_margin_bp BETWEEN 0 AND 9900);
