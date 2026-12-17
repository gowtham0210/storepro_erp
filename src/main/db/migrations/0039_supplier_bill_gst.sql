-- Supplier bills with GST, round-off, and frozen supplier and item details (Part B, B1).
--
-- Receipts posted before this migration keep their old goods-only total (`total_includes_gst = 0`),
-- so nothing a shop already owes changes by itself. New receipts posted from now on include line
-- GST (`total_includes_gst = 1`) plus any typed round-off up to ₹10 either way.
--
-- Posted receipts and their lines also keep the supplier name, supplier tax number, item name
-- and HSN code as they were on the day of posting; already-posted receipts get today's values once,
-- and drafts stay NULL until posted.
--
-- `v_goods_receipt_item_amounts` and `v_goods_receipt_totals` are the single definitions of line
-- and receipt totals (using correlated subqueries per receipt so reading one receipt never scans
-- all lines), and `v_supplier_bills` reads from them.

ALTER TABLE goods_receipts ADD COLUMN total_includes_gst INTEGER NOT NULL DEFAULT 0
  CHECK (total_includes_gst IN (0, 1));
ALTER TABLE goods_receipts ADD COLUMN round_off_minor INTEGER NOT NULL DEFAULT 0
  CHECK (round_off_minor BETWEEN -1000 AND 1000);
ALTER TABLE goods_receipts ADD COLUMN supplier_name TEXT;
ALTER TABLE goods_receipts ADD COLUMN supplier_tax_number TEXT;

ALTER TABLE goods_receipt_items ADD COLUMN item_name TEXT;
ALTER TABLE goods_receipt_items ADD COLUMN hsn_code TEXT;

ALTER TABLE supplier_credit_note_items ADD COLUMN gst_minor INTEGER NOT NULL DEFAULT 0
  CHECK (gst_minor >= 0);

-- Fill the four snapshot columns once for receipts already posted, leaving drafts NULL and
-- keeping total_includes_gst = 0. Drop and restore the update triggers with 0001's exact text.
DROP TRIGGER goods_receipts_posted_update;
DROP TRIGGER goods_receipt_items_posted_update;

UPDATE goods_receipts
SET supplier_name = (
      SELECT s.name FROM suppliers s WHERE s.supplier_id = goods_receipts.supplier_id
    ),
    supplier_tax_number = (
      SELECT s.tax_registration_number FROM suppliers s WHERE s.supplier_id = goods_receipts.supplier_id
    )
WHERE posted_at IS NOT NULL;

UPDATE goods_receipt_items
SET item_name = (
      SELECT CASE WHEN v.variant_name IS NULL THEN p.name ELSE p.name || ' ' || v.variant_name END
      FROM product_variants v
      JOIN products p ON p.product_id = v.product_id
      WHERE v.variant_id = goods_receipt_items.variant_id
    ),
    hsn_code = (
      SELECT p.hsn_code
      FROM product_variants v
      JOIN products p ON p.product_id = v.product_id
      WHERE v.variant_id = goods_receipt_items.variant_id
    )
WHERE EXISTS (
  SELECT 1 FROM goods_receipts g
  WHERE g.goods_receipt_id = goods_receipt_items.goods_receipt_id
    AND g.posted_at IS NOT NULL
);

CREATE TRIGGER goods_receipts_posted_update BEFORE UPDATE ON goods_receipts
WHEN OLD.posted_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'posted goods receipts are immutable'); END;

CREATE TRIGGER goods_receipt_items_posted_update BEFORE UPDATE ON goods_receipt_items
WHEN (SELECT posted_at FROM goods_receipts WHERE goods_receipt_id = OLD.goods_receipt_id) IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'posted goods receipts are immutable'); END;

-- Line amounts on a goods receipt: goods = quantity x cost (rounded half-up), GST = goods x rate
-- (rounded half-up), or 0 when the rate is NULL or the receipt is posted without GST included.
-- A draft counts its GST.
CREATE VIEW v_goods_receipt_item_amounts AS
SELECT
  t.goods_receipt_item_id,
  t.goods_receipt_id,
  t.goods_minor,
  CASE
    WHEN t.gst_rate_bp IS NULL THEN 0
    WHEN g.posted_at IS NOT NULL AND g.total_includes_gst = 0 THEN 0
    ELSE (t.goods_minor * t.gst_rate_bp + 5000) / 10000
  END AS gst_minor
FROM (
  SELECT
    gi.goods_receipt_item_id,
    gi.goods_receipt_id,
    gi.gst_rate_bp,
    (gi.quantity_milli * gi.unit_cost_minor + 500) / 1000 AS goods_minor
  FROM goods_receipt_items gi
) t
JOIN goods_receipts g ON g.goods_receipt_id = t.goods_receipt_id;

-- Totals per goods receipt using correlated subqueries so reading one receipt by id never scans
-- goods_receipt_items.
CREATE VIEW v_goods_receipt_totals AS
SELECT
  t.goods_receipt_id,
  t.goods_minor,
  t.gst_minor,
  t.round_off_minor,
  t.goods_minor + t.gst_minor + t.round_off_minor AS total_minor,
  t.gst_missing_lines,
  t.gst_not_included
FROM (
  SELECT
    g.goods_receipt_id,
    (SELECT coalesce(sum(a.goods_minor), 0)
     FROM v_goods_receipt_item_amounts a
     WHERE a.goods_receipt_id = g.goods_receipt_id) AS goods_minor,
    (SELECT coalesce(sum(a.gst_minor), 0)
     FROM v_goods_receipt_item_amounts a
     WHERE a.goods_receipt_id = g.goods_receipt_id) AS gst_minor,
    g.round_off_minor,
    (SELECT count(*)
     FROM goods_receipt_items gi
     WHERE gi.goods_receipt_id = g.goods_receipt_id
       AND gi.gst_rate_bp IS NULL) AS gst_missing_lines,
    CASE
      WHEN g.posted_at IS NOT NULL
       AND g.total_includes_gst = 0
       AND EXISTS (SELECT 1 FROM goods_receipt_items gi
                   WHERE gi.goods_receipt_id = g.goods_receipt_id AND gi.gst_rate_bp > 0)
      THEN 1
      ELSE 0
    END AS gst_not_included
  FROM goods_receipts g
) t;

-- Each bill with how much of it payments and credit notes have settled, plus its GST breakdown.
DROP VIEW v_supplier_bills;
CREATE VIEW v_supplier_bills AS
SELECT
  t.goods_receipt_id,
  t.receipt_number,
  t.supplier_id,
  t.supplier_invoice_number,
  t.supplier_invoice_date,
  t.posted_at,
  t.payment_due_date,
  t.total_minor,
  t.allocated_minor,
  t.total_minor - t.allocated_minor AS outstanding_minor,
  CASE
    WHEN t.allocated_minor >= t.total_minor THEN 'paid'
    WHEN t.allocated_minor > 0 THEN 'part_paid'
    ELSE 'unpaid'
  END AS payment_status,
  t.goods_minor,
  t.gst_minor,
  t.round_off_minor,
  t.gst_not_included
FROM (
  SELECT
    g.goods_receipt_id,
    g.receipt_number,
    g.supplier_id,
    g.supplier_invoice_number,
    g.supplier_invoice_date,
    g.posted_at,
    g.payment_due_date,
    gt.goods_minor,
    gt.gst_minor,
    gt.round_off_minor,
    gt.total_minor,
    gt.gst_not_included,
    (SELECT coalesce(sum(a.amount_minor), 0)
     FROM supplier_payment_allocations a
     WHERE a.goods_receipt_id = g.goods_receipt_id
       AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries r
                       WHERE r.reverses_supplier_payment_id = a.supplier_payment_id))
    + (SELECT coalesce(sum(c.amount_minor), 0)
       FROM supplier_credit_note_allocations c
       WHERE c.goods_receipt_id = g.goods_receipt_id
         AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries r
                         WHERE r.reverses_supplier_credit_note_id = c.supplier_credit_note_id))
      AS allocated_minor
  FROM goods_receipts g
  JOIN v_goods_receipt_totals gt ON gt.goods_receipt_id = g.goods_receipt_id
  WHERE g.posted_at IS NOT NULL
) t;
