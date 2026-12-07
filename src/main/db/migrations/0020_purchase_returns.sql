-- M15-13 and M15-14: goods sent back to a supplier, and supplier credit notes.
-- The tables for credit notes and their lines came with migration 0009; this adds
-- what was left for these tasks:
--
--  * Goods on a credit note now take stock out (a purchase return), and
--    reversing the note puts them back. The stock movement is read from the note's
--    lines through v_inventory_movements, like every other movement.
--  * A credit note can be set against bills, like a payment. Allocations never change
--    the balance (the note already did); they only decide whether a bill shows as
--    unpaid, part-paid or paid. v_supplier_bills counts them.
--  * A purchase return has its own document number (PRT000001). A credit note that
--    has no goods keeps SCN.
--  * request_key makes a double click or a retry record one note, not two.
--
-- No tax is worked out here. GST on supplier returns is handled outside StorePro
-- until a GST practitioner has confirmed the treatment (docs/purchasing.md §9).

-- ===========================================================================
-- Document number for a purchase return
-- ===========================================================================

CREATE TABLE document_sequences_new (
  document_type TEXT PRIMARY KEY CHECK (document_type IN (
    'sale_invoice', 'sale_return', 'purchase_order', 'goods_receipt', 'stock_adjustment',
    'supplier_payment', 'supplier_credit_note', 'customer_receipt', 'purchase_return'
  )),
  prefix        TEXT NOT NULL,
  next_number   INTEGER NOT NULL DEFAULT 1 CHECK (next_number >= 1),
  min_digits    INTEGER NOT NULL DEFAULT 6 CHECK (min_digits BETWEEN 1 AND 12)
) STRICT;

INSERT INTO document_sequences_new (document_type, prefix, next_number, min_digits)
SELECT document_type, prefix, next_number, min_digits FROM document_sequences;

DROP TABLE document_sequences;
ALTER TABLE document_sequences_new RENAME TO document_sequences;

INSERT INTO document_sequences (document_type, prefix) VALUES ('purchase_return', 'PRT');

-- ===========================================================================
-- One note per form: a repeated request key returns the note already saved
-- ===========================================================================

ALTER TABLE supplier_credit_notes ADD COLUMN request_key TEXT;
CREATE UNIQUE INDEX supplier_credit_notes_request_key
  ON supplier_credit_notes (request_key) WHERE request_key IS NOT NULL;

-- ===========================================================================
-- Setting a credit note against bills
-- ===========================================================================

CREATE TABLE supplier_credit_note_allocations (
  supplier_credit_note_allocation_id INTEGER PRIMARY KEY,
  supplier_credit_note_id            INTEGER NOT NULL REFERENCES supplier_credit_notes (supplier_credit_note_id),
  goods_receipt_id                   INTEGER NOT NULL REFERENCES goods_receipts (goods_receipt_id),
  amount_minor                       INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  allocated_by_user_id               INTEGER NOT NULL REFERENCES users (user_id),
  allocated_at                       INTEGER NOT NULL,
  UNIQUE (supplier_credit_note_id, goods_receipt_id)
) STRICT;

CREATE INDEX supplier_credit_note_allocations_goods_receipt_id
  ON supplier_credit_note_allocations (goods_receipt_id);
CREATE INDEX supplier_credit_note_allocations_allocated_by_user_id
  ON supplier_credit_note_allocations (allocated_by_user_id);

CREATE TRIGGER supplier_credit_note_allocations_immutable_update
BEFORE UPDATE ON supplier_credit_note_allocations
BEGIN SELECT RAISE(ABORT, 'supplier_credit_note_allocations cannot be edited; remove and add again'); END;

-- Each bill with how much of it payments and credit notes have settled. Allocations
-- of a reversed payment or a reversed credit note do not count.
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
  END AS payment_status
FROM (
  SELECT
    g.goods_receipt_id,
    g.receipt_number,
    g.supplier_id,
    g.supplier_invoice_number,
    g.supplier_invoice_date,
    g.posted_at,
    g.payment_due_date,
    (SELECT coalesce(sum((gi.quantity_milli * gi.unit_cost_minor + 500) / 1000), 0)
     FROM goods_receipt_items gi WHERE gi.goods_receipt_id = g.goods_receipt_id) AS total_minor,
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
  WHERE g.posted_at IS NOT NULL
) t;

-- Each credit note with its value and how much of it is set against bills. A return
-- is a note that has goods on it.
CREATE VIEW v_supplier_credit_notes AS
SELECT
  n.supplier_credit_note_id,
  n.credit_note_number,
  n.supplier_id,
  n.issued_at,
  t.total_minor,
  CASE WHEN t.reversed THEN 0 ELSE t.allocated_minor END AS allocated_minor,
  CASE WHEN t.reversed THEN 0 ELSE t.total_minor - t.allocated_minor END AS available_minor,
  t.reversed,
  t.is_return
FROM supplier_credit_notes n
JOIN (
  SELECT
    n2.supplier_credit_note_id,
    (SELECT coalesce(sum(i.credit_amount_minor), 0) FROM supplier_credit_note_items i
     WHERE i.supplier_credit_note_id = n2.supplier_credit_note_id) AS total_minor,
    (SELECT coalesce(sum(a.amount_minor), 0) FROM supplier_credit_note_allocations a
     WHERE a.supplier_credit_note_id = n2.supplier_credit_note_id) AS allocated_minor,
    EXISTS (SELECT 1 FROM supplier_ledger_entries r
            WHERE r.reverses_supplier_credit_note_id = n2.supplier_credit_note_id) AS reversed,
    EXISTS (SELECT 1 FROM supplier_credit_note_items i
            WHERE i.supplier_credit_note_id = n2.supplier_credit_note_id
              AND i.goods_receipt_item_id IS NOT NULL) AS is_return
  FROM supplier_credit_notes n2
) t ON t.supplier_credit_note_id = n.supplier_credit_note_id;

-- A credit note is set against a posted bill of the same supplier, for no more than
-- the note has left and no more than the bill still needs.
CREATE TRIGGER supplier_credit_note_allocations_rules
BEFORE INSERT ON supplier_credit_note_allocations
BEGIN
  SELECT RAISE(ABORT, 'a credit note can only be set against a posted goods receipt')
  WHERE (SELECT posted_at FROM goods_receipts WHERE goods_receipt_id = NEW.goods_receipt_id) IS NULL;
  SELECT RAISE(ABORT, 'credit note and goods receipt have different suppliers')
  WHERE (SELECT supplier_id FROM supplier_credit_notes
         WHERE supplier_credit_note_id = NEW.supplier_credit_note_id)
    IS NOT (SELECT supplier_id FROM goods_receipts WHERE goods_receipt_id = NEW.goods_receipt_id);
  SELECT RAISE(ABORT, 'a reversed credit note cannot be set against a bill')
  WHERE EXISTS (SELECT 1 FROM supplier_ledger_entries
                WHERE reverses_supplier_credit_note_id = NEW.supplier_credit_note_id);
  SELECT RAISE(ABORT, 'allocations exceed the credit note amount')
  WHERE NEW.amount_minor + (
      SELECT coalesce(sum(amount_minor), 0) FROM supplier_credit_note_allocations
      WHERE supplier_credit_note_id = NEW.supplier_credit_note_id)
    > (SELECT total_minor FROM v_supplier_credit_notes
       WHERE supplier_credit_note_id = NEW.supplier_credit_note_id);
  SELECT RAISE(ABORT, 'allocations exceed what is still owed on the bill')
  WHERE NEW.amount_minor >
    (SELECT outstanding_minor FROM v_supplier_bills WHERE goods_receipt_id = NEW.goods_receipt_id);
END;

-- ===========================================================================
-- Stock: goods sent back leave stock; reversing the note brings them back
-- ===========================================================================

DROP VIEW v_inventory_movements;
CREATE VIEW v_inventory_movements AS
SELECT 'sale' AS movement_type, s.completed_at AS occurred_at, si.variant_id,
       -si.quantity_milli AS quantity_delta_milli,
       'sale_item' AS source_table, si.sale_item_id AS source_id, s.invoice_number AS document_number
FROM sale_items si JOIN sales s ON s.sale_id = si.sale_id
UNION ALL
SELECT 'sale_void', v.voided_at, si.variant_id, si.quantity_milli,
       'sale_item', si.sale_item_id, s.invoice_number
FROM sale_voids v JOIN sales s ON s.sale_id = v.sale_id JOIN sale_items si ON si.sale_id = v.sale_id
UNION ALL
SELECT 'sale_return', r.returned_at, si.variant_id, ri.quantity_milli,
       'sale_return_item', ri.sale_return_item_id, r.return_number
FROM sale_return_items ri
JOIN sale_returns r ON r.sale_return_id = ri.sale_return_id
JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
WHERE ri.disposition = 'restock'
UNION ALL
SELECT 'sale_return', r.returned_at, ri.variant_id, ri.quantity_milli,
       'no_invoice_return_item', ri.no_invoice_return_item_id, r.return_number
FROM no_invoice_return_items ri
JOIN no_invoice_returns r ON r.no_invoice_return_id = ri.no_invoice_return_id
WHERE ri.disposition = 'restock'
UNION ALL
SELECT 'goods_receipt', g.posted_at, gi.variant_id, gi.quantity_milli,
       'goods_receipt_item', gi.goods_receipt_item_id, g.receipt_number
FROM goods_receipt_items gi JOIN goods_receipts g ON g.goods_receipt_id = gi.goods_receipt_id
WHERE g.posted_at IS NOT NULL
UNION ALL
SELECT 'purchase_return', n.issued_at, gi.variant_id, -i.quantity_milli,
       'supplier_credit_note_item', i.supplier_credit_note_item_id, n.credit_note_number
FROM supplier_credit_note_items i
JOIN supplier_credit_notes n ON n.supplier_credit_note_id = i.supplier_credit_note_id
JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
UNION ALL
SELECT 'purchase_return_void', r.occurred_at, gi.variant_id, i.quantity_milli,
       'supplier_credit_note_item', i.supplier_credit_note_item_id, n.credit_note_number
FROM supplier_ledger_entries r
JOIN supplier_credit_notes n ON n.supplier_credit_note_id = r.reverses_supplier_credit_note_id
JOIN supplier_credit_note_items i ON i.supplier_credit_note_id = n.supplier_credit_note_id
JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
WHERE r.reverses_supplier_credit_note_id IS NOT NULL
UNION ALL
SELECT 'adjustment', a.adjusted_at, ai.variant_id, ai.quantity_delta_milli,
       'stock_adjustment_item', ai.stock_adjustment_item_id, a.adjustment_number
FROM stock_adjustment_items ai JOIN stock_adjustments a ON a.stock_adjustment_id = ai.stock_adjustment_id;
