-- M15-08: supplier dues (FR-064). The design is in docs/ledgers.md.
--
-- What the store owes a supplier is never stored. It is the sum of entries
-- that are read from their source documents:
--
--   + a posted goods receipt (the bill)          goods_receipts (0001)
--   - a payment                                  supplier_payments
--   - a credit note                              supplier_credit_notes (+ items)
--   ± opening balance, adjustment                supplier_ledger_entries
--   a reversal: the opposite of what it reverses supplier_ledger_entries
--
-- A positive balance means the store owes the supplier.
--
--  * Everything here is append-only. A mistake is undone by a 'reversal' entry
--    that names what it reverses; its amount is derived from the original, so
--    the two can never disagree. Each thing can be reversed once, and a
--    reversal cannot itself be reversed.
--  * supplier_payment_allocations say which bills a payment settles. They never
--    change a balance, only whether a bill shows as unpaid, part-paid or paid.
--    An allocation can be added or removed, not edited.
--  * A credit note line may name the goods receipt line the goods came from
--    (a purchase return). The stock movement for those goods is added with the
--    purchase return task (M15-13); nothing writes such lines before then.
--  * document_sequences is rebuilt to allow two new document types. No table
--    refers to it, so foreign keys stay on.
--  * M15-15: suppliers.payment_terms_days are the days a supplier gives to pay
--    (net 15 = 15). When a receipt is posted, its bill gets a due date from
--    the terms in force then: the supplier's bill date (or the posting day)
--    plus the terms. It is a snapshot, so changing the terms later does not
--    move the due dates of bills already received. No terms, no due date.

-- ===========================================================================
-- Payment terms and due dates (M15-15)
-- ===========================================================================

ALTER TABLE suppliers ADD COLUMN payment_terms_days INTEGER
  CHECK (payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 365);

ALTER TABLE goods_receipts ADD COLUMN payment_due_date TEXT
  CHECK (payment_due_date IS NULL OR payment_due_date IS date(payment_due_date));

-- ===========================================================================
-- Document numbers for payment vouchers and supplier credit notes
-- ===========================================================================

CREATE TABLE document_sequences_new (
  document_type TEXT PRIMARY KEY CHECK (document_type IN (
    'sale_invoice', 'sale_return', 'purchase_order', 'goods_receipt', 'stock_adjustment',
    'supplier_payment', 'supplier_credit_note'
  )),
  prefix        TEXT NOT NULL,
  next_number   INTEGER NOT NULL DEFAULT 1 CHECK (next_number >= 1),
  min_digits    INTEGER NOT NULL DEFAULT 6 CHECK (min_digits BETWEEN 1 AND 12)
) STRICT;

INSERT INTO document_sequences_new (document_type, prefix, next_number, min_digits)
SELECT document_type, prefix, next_number, min_digits FROM document_sequences;

DROP TABLE document_sequences;
ALTER TABLE document_sequences_new RENAME TO document_sequences;

INSERT INTO document_sequences (document_type, prefix) VALUES
  ('supplier_payment', 'PV'),
  ('supplier_credit_note', 'SCN');

-- ===========================================================================
-- Payments to suppliers
-- ===========================================================================

CREATE TABLE supplier_payments (
  supplier_payment_id INTEGER PRIMARY KEY,
  payment_number      TEXT NOT NULL UNIQUE,
  -- Idempotency key from the screen: a retried save cannot record the
  -- payment twice (like sales.checkout_key).
  request_key         TEXT NOT NULL UNIQUE CHECK (length(request_key) BETWEEN 1 AND 120),
  supplier_id         INTEGER NOT NULL REFERENCES suppliers (supplier_id),
  -- When the money was paid (a cheque: the day it was written). The ledger
  -- is ordered by this, not by when the payment was typed in.
  paid_at             INTEGER NOT NULL,
  -- How suppliers are paid (R11-02). Separate from payment_methods, which
  -- are the ways customers pay at the counter.
  method              TEXT NOT NULL CHECK (method IN ('cash', 'upi', 'bank_transfer', 'cheque')),
  amount_minor        INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  -- UPI or bank reference, or cheque number. Recorded, not verified.
  reference           TEXT,
  note                TEXT,
  recorded_by_user_id INTEGER NOT NULL REFERENCES users (user_id),
  recorded_at         INTEGER NOT NULL
) STRICT;

CREATE INDEX supplier_payments_supplier_id ON supplier_payments (supplier_id, paid_at);
CREATE INDEX supplier_payments_paid_at ON supplier_payments (paid_at);
CREATE INDEX supplier_payments_recorded_by_user_id ON supplier_payments (recorded_by_user_id);

-- Which bills (posted goods receipts) a payment settles. What is left
-- unallocated is "on account".
CREATE TABLE supplier_payment_allocations (
  supplier_payment_allocation_id INTEGER PRIMARY KEY,
  supplier_payment_id            INTEGER NOT NULL REFERENCES supplier_payments (supplier_payment_id),
  goods_receipt_id               INTEGER NOT NULL REFERENCES goods_receipts (goods_receipt_id),
  amount_minor                   INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  allocated_by_user_id           INTEGER NOT NULL REFERENCES users (user_id),
  allocated_at                   INTEGER NOT NULL,
  UNIQUE (supplier_payment_id, goods_receipt_id)
) STRICT;

CREATE INDEX supplier_payment_allocations_goods_receipt_id
  ON supplier_payment_allocations (goods_receipt_id);
CREATE INDEX supplier_payment_allocations_allocated_by_user_id
  ON supplier_payment_allocations (allocated_by_user_id);

-- ===========================================================================
-- Supplier credit notes
-- ===========================================================================

CREATE TABLE supplier_credit_notes (
  supplier_credit_note_id INTEGER PRIMARY KEY,
  credit_note_number      TEXT NOT NULL UNIQUE,
  supplier_id             INTEGER NOT NULL REFERENCES suppliers (supplier_id),
  issued_at               INTEGER NOT NULL,
  -- The number on the supplier's own credit note, if they gave one.
  supplier_reference      TEXT,
  reason                  TEXT,
  recorded_by_user_id     INTEGER NOT NULL REFERENCES users (user_id),
  recorded_at             INTEGER NOT NULL
) STRICT;

CREATE INDEX supplier_credit_notes_supplier_id ON supplier_credit_notes (supplier_id, issued_at);
CREATE INDEX supplier_credit_notes_recorded_by_user_id ON supplier_credit_notes (recorded_by_user_id);

-- The note's value is the sum of its lines. A line is either goods sent back
-- (it names the receipt line and a quantity) or an amount with a description
-- (a note entered directly, e.g. a rate difference).
CREATE TABLE supplier_credit_note_items (
  supplier_credit_note_item_id INTEGER PRIMARY KEY,
  supplier_credit_note_id      INTEGER NOT NULL REFERENCES supplier_credit_notes (supplier_credit_note_id),
  line_number                  INTEGER NOT NULL CHECK (line_number >= 1),
  goods_receipt_item_id        INTEGER REFERENCES goods_receipt_items (goods_receipt_item_id),
  quantity_milli               INTEGER CHECK (quantity_milli IS NULL OR quantity_milli BETWEEN 1 AND 1000000000),
  description                  TEXT CHECK (description IS NULL OR length(trim(description)) > 0),
  credit_amount_minor          INTEGER NOT NULL CHECK (credit_amount_minor BETWEEN 0 AND 1000000000000),
  UNIQUE (supplier_credit_note_id, line_number),
  UNIQUE (supplier_credit_note_id, goods_receipt_item_id),
  CHECK ((goods_receipt_item_id IS NULL) = (quantity_milli IS NULL)),
  CHECK (goods_receipt_item_id IS NOT NULL OR (description IS NOT NULL AND credit_amount_minor > 0))
) STRICT;

CREATE INDEX supplier_credit_note_items_goods_receipt_item_id
  ON supplier_credit_note_items (goods_receipt_item_id);

-- ===========================================================================
-- Ledger entries that have no document of their own
-- ===========================================================================

CREATE TABLE supplier_ledger_entries (
  supplier_ledger_entry_id          INTEGER PRIMARY KEY,
  supplier_id                       INTEGER NOT NULL REFERENCES suppliers (supplier_id),
  kind                              TEXT NOT NULL CHECK (kind IN ('opening', 'adjustment', 'reversal')),
  occurred_at                       INTEGER NOT NULL,
  -- Positive: the store owes the supplier more. NULL for a reversal, whose
  -- amount is the opposite of what it reverses (see v_supplier_ledger_entries).
  amount_minor                      INTEGER CHECK (amount_minor IS NULL OR (
                                      amount_minor <> 0 AND
                                      amount_minor BETWEEN -1000000000000 AND 1000000000000)),
  reason                            TEXT CHECK (reason IS NULL OR length(trim(reason)) > 0),
  reverses_supplier_payment_id      INTEGER REFERENCES supplier_payments (supplier_payment_id),
  reverses_supplier_credit_note_id  INTEGER REFERENCES supplier_credit_notes (supplier_credit_note_id),
  reverses_supplier_ledger_entry_id INTEGER REFERENCES supplier_ledger_entries (supplier_ledger_entry_id),
  recorded_by_user_id               INTEGER NOT NULL REFERENCES users (user_id),
  approved_by_user_id               INTEGER REFERENCES users (user_id)
                                      CHECK (approved_by_user_id IS NULL OR
                                             approved_by_user_id IS NOT recorded_by_user_id),
  recorded_at                       INTEGER NOT NULL,
  CHECK ((kind = 'reversal') = (amount_minor IS NULL)),
  CHECK (kind = 'opening' OR reason IS NOT NULL),
  -- A reversal names exactly one thing; other entries name none.
  CHECK ((reverses_supplier_payment_id IS NOT NULL) +
         (reverses_supplier_credit_note_id IS NOT NULL) +
         (reverses_supplier_ledger_entry_id IS NOT NULL) = (kind = 'reversal'))
) STRICT;

CREATE INDEX supplier_ledger_entries_supplier_id ON supplier_ledger_entries (supplier_id, occurred_at);
CREATE INDEX supplier_ledger_entries_recorded_by_user_id ON supplier_ledger_entries (recorded_by_user_id);
CREATE INDEX supplier_ledger_entries_approved_by_user_id ON supplier_ledger_entries (approved_by_user_id)
  WHERE approved_by_user_id IS NOT NULL;
-- Each payment, credit note and entry can be reversed once.
CREATE UNIQUE INDEX supplier_ledger_entries_reverses_payment
  ON supplier_ledger_entries (reverses_supplier_payment_id)
  WHERE reverses_supplier_payment_id IS NOT NULL;
CREATE UNIQUE INDEX supplier_ledger_entries_reverses_credit_note
  ON supplier_ledger_entries (reverses_supplier_credit_note_id)
  WHERE reverses_supplier_credit_note_id IS NOT NULL;
CREATE UNIQUE INDEX supplier_ledger_entries_reverses_entry
  ON supplier_ledger_entries (reverses_supplier_ledger_entry_id)
  WHERE reverses_supplier_ledger_entry_id IS NOT NULL;

-- ===========================================================================
-- Integrity triggers: append-only records
-- ===========================================================================

CREATE TRIGGER supplier_payments_immutable_update BEFORE UPDATE ON supplier_payments
BEGIN SELECT RAISE(ABORT, 'supplier_payments are immutable; reverse the payment instead'); END;
CREATE TRIGGER supplier_payments_immutable_delete BEFORE DELETE ON supplier_payments
BEGIN SELECT RAISE(ABORT, 'supplier_payments are immutable; reverse the payment instead'); END;

CREATE TRIGGER supplier_payment_allocations_immutable_update BEFORE UPDATE ON supplier_payment_allocations
BEGIN SELECT RAISE(ABORT, 'supplier_payment_allocations cannot be edited; remove and add again'); END;

CREATE TRIGGER supplier_credit_notes_immutable_update BEFORE UPDATE ON supplier_credit_notes
BEGIN SELECT RAISE(ABORT, 'supplier_credit_notes are immutable; reverse the credit note instead'); END;
CREATE TRIGGER supplier_credit_notes_immutable_delete BEFORE DELETE ON supplier_credit_notes
BEGIN SELECT RAISE(ABORT, 'supplier_credit_notes are immutable; reverse the credit note instead'); END;

CREATE TRIGGER supplier_credit_note_items_immutable_update BEFORE UPDATE ON supplier_credit_note_items
BEGIN SELECT RAISE(ABORT, 'supplier_credit_note_items are immutable'); END;
CREATE TRIGGER supplier_credit_note_items_immutable_delete BEFORE DELETE ON supplier_credit_note_items
BEGIN SELECT RAISE(ABORT, 'supplier_credit_note_items are immutable'); END;

CREATE TRIGGER supplier_ledger_entries_immutable_update BEFORE UPDATE ON supplier_ledger_entries
BEGIN SELECT RAISE(ABORT, 'supplier_ledger_entries are immutable; add a reversal instead'); END;
CREATE TRIGGER supplier_ledger_entries_immutable_delete BEFORE DELETE ON supplier_ledger_entries
BEGIN SELECT RAISE(ABORT, 'supplier_ledger_entries are immutable; add a reversal instead'); END;

-- ===========================================================================
-- Derived data (views)
-- ===========================================================================

-- Each bill with how much of it payments have settled. A reversed payment's
-- allocations do not count. Line totals round like multiplyByQuantity.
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
                       WHERE r.reverses_supplier_payment_id = a.supplier_payment_id)) AS allocated_minor
  FROM goods_receipts g
  WHERE g.posted_at IS NOT NULL
) t;

-- Every entry on every supplier's account, signed: positive raises what the
-- store owes. `component` says which total the entry belongs to, so a reversal
-- of a payment counts under 'payment'. This is the single definition that the
-- two views below, the statement and the reports all read.
CREATE VIEW v_supplier_ledger_entries AS
SELECT b.supplier_id, 'bill' AS entry_type, 'bill' AS component, b.posted_at AS occurred_at,
       b.total_minor AS amount_minor,
       'goods_receipts' AS source_table, b.goods_receipt_id AS source_id,
       b.receipt_number AS document_number
FROM v_supplier_bills b
UNION ALL
SELECT p.supplier_id, 'payment', 'payment', p.paid_at, -p.amount_minor,
       'supplier_payments', p.supplier_payment_id, p.payment_number
FROM supplier_payments p
UNION ALL
SELECT n.supplier_id, 'credit_note', 'credit_note', n.issued_at,
       -(SELECT coalesce(sum(i.credit_amount_minor), 0) FROM supplier_credit_note_items i
         WHERE i.supplier_credit_note_id = n.supplier_credit_note_id),
       'supplier_credit_notes', n.supplier_credit_note_id, n.credit_note_number
FROM supplier_credit_notes n
UNION ALL
SELECT e.supplier_id, e.kind, e.kind, e.occurred_at, e.amount_minor,
       'supplier_ledger_entries', e.supplier_ledger_entry_id, NULL
FROM supplier_ledger_entries e
WHERE e.kind <> 'reversal'
UNION ALL
SELECT e.supplier_id, 'reversal',
       CASE
         WHEN e.reverses_supplier_payment_id IS NOT NULL THEN 'payment'
         WHEN e.reverses_supplier_credit_note_id IS NOT NULL THEN 'credit_note'
         ELSE (SELECT o.kind FROM supplier_ledger_entries o
               WHERE o.supplier_ledger_entry_id = e.reverses_supplier_ledger_entry_id)
       END,
       e.occurred_at,
       CASE
         WHEN e.reverses_supplier_payment_id IS NOT NULL THEN
           (SELECT p.amount_minor FROM supplier_payments p
            WHERE p.supplier_payment_id = e.reverses_supplier_payment_id)
         WHEN e.reverses_supplier_credit_note_id IS NOT NULL THEN
           (SELECT coalesce(sum(i.credit_amount_minor), 0) FROM supplier_credit_note_items i
            WHERE i.supplier_credit_note_id = e.reverses_supplier_credit_note_id)
         ELSE
           -(SELECT o.amount_minor FROM supplier_ledger_entries o
             WHERE o.supplier_ledger_entry_id = e.reverses_supplier_ledger_entry_id)
       END,
       'supplier_ledger_entries', e.supplier_ledger_entry_id,
       coalesce(
         (SELECT p.payment_number FROM supplier_payments p
          WHERE p.supplier_payment_id = e.reverses_supplier_payment_id),
         (SELECT n.credit_note_number FROM supplier_credit_notes n
          WHERE n.supplier_credit_note_id = e.reverses_supplier_credit_note_id))
FROM supplier_ledger_entries e
WHERE e.kind = 'reversal';

-- The statement: every entry with the balance after it. Entries are ordered
-- by occurred_at, then reversals after other entries of the same moment (so a
-- reversal never comes before what it reverses), then source_table, then
-- source_id; read them in that order.
CREATE VIEW v_supplier_ledger AS
SELECT
  l.supplier_id,
  l.entry_type,
  l.component,
  l.occurred_at,
  l.amount_minor,
  l.source_table,
  l.source_id,
  l.document_number,
  sum(l.amount_minor) OVER (
    PARTITION BY l.supplier_id
    ORDER BY l.occurred_at, l.entry_type = 'reversal', l.source_table, l.source_id
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
  ) AS balance_minor
FROM v_supplier_ledger_entries l;

-- One row per supplier, including those with no entries. Each total is net of
-- its reversals. balance = opening + adjustments + billed - paid - credited.
CREATE VIEW v_supplier_balances AS
SELECT
  s.supplier_id,
  coalesce(sum(CASE WHEN l.component = 'opening' THEN l.amount_minor END), 0) AS opening_minor,
  coalesce(sum(CASE WHEN l.component = 'adjustment' THEN l.amount_minor END), 0) AS adjustments_minor,
  coalesce(sum(CASE WHEN l.component = 'bill' THEN l.amount_minor END), 0) AS billed_minor,
  -coalesce(sum(CASE WHEN l.component = 'payment' THEN l.amount_minor END), 0) AS paid_minor,
  -coalesce(sum(CASE WHEN l.component = 'credit_note' THEN l.amount_minor END), 0) AS credited_minor,
  coalesce(sum(l.amount_minor), 0) AS balance_minor
FROM suppliers s
LEFT JOIN v_supplier_ledger_entries l ON l.supplier_id = s.supplier_id
GROUP BY s.supplier_id;

-- ===========================================================================
-- Integrity triggers: cross-row business rules
-- ===========================================================================

-- A payment is set against a posted bill of the same supplier, for no more
-- than the payment has left and no more than the bill still needs.
CREATE TRIGGER supplier_payment_allocations_rules BEFORE INSERT ON supplier_payment_allocations
BEGIN
  SELECT RAISE(ABORT, 'a payment can only be set against a posted goods receipt')
  WHERE (SELECT posted_at FROM goods_receipts WHERE goods_receipt_id = NEW.goods_receipt_id) IS NULL;
  SELECT RAISE(ABORT, 'payment and goods receipt have different suppliers')
  WHERE (SELECT supplier_id FROM supplier_payments WHERE supplier_payment_id = NEW.supplier_payment_id)
    IS NOT (SELECT supplier_id FROM goods_receipts WHERE goods_receipt_id = NEW.goods_receipt_id);
  SELECT RAISE(ABORT, 'a reversed payment cannot be set against a bill')
  WHERE EXISTS (SELECT 1 FROM supplier_ledger_entries
                WHERE reverses_supplier_payment_id = NEW.supplier_payment_id);
  SELECT RAISE(ABORT, 'allocations exceed the payment amount')
  WHERE NEW.amount_minor + (
      SELECT coalesce(sum(amount_minor), 0) FROM supplier_payment_allocations
      WHERE supplier_payment_id = NEW.supplier_payment_id)
    > (SELECT amount_minor FROM supplier_payments WHERE supplier_payment_id = NEW.supplier_payment_id);
  SELECT RAISE(ABORT, 'allocations exceed what is still owed on the bill')
  WHERE NEW.amount_minor >
    (SELECT outstanding_minor FROM v_supplier_bills WHERE goods_receipt_id = NEW.goods_receipt_id);
END;

-- Goods on a credit note come from a posted receipt of the same supplier, and
-- the total sent back can never exceed the quantity received.
CREATE TRIGGER supplier_credit_note_items_rules BEFORE INSERT ON supplier_credit_note_items
BEGIN
  SELECT RAISE(ABORT, 'a reversed credit note cannot be changed')
  WHERE EXISTS (SELECT 1 FROM supplier_ledger_entries
                WHERE reverses_supplier_credit_note_id = NEW.supplier_credit_note_id);
  SELECT RAISE(ABORT, 'returned item is not on a posted goods receipt from this supplier')
  WHERE NEW.goods_receipt_item_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM goods_receipt_items gi
    JOIN goods_receipts g ON g.goods_receipt_id = gi.goods_receipt_id
    WHERE gi.goods_receipt_item_id = NEW.goods_receipt_item_id
      AND g.posted_at IS NOT NULL
      AND g.supplier_id = (SELECT supplier_id FROM supplier_credit_notes
                           WHERE supplier_credit_note_id = NEW.supplier_credit_note_id));
  SELECT RAISE(ABORT, 'return quantity exceeds the quantity received')
  WHERE NEW.goods_receipt_item_id IS NOT NULL AND NEW.quantity_milli + (
      SELECT coalesce(sum(i.quantity_milli), 0) FROM supplier_credit_note_items i
      WHERE i.goods_receipt_item_id = NEW.goods_receipt_item_id
        AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries r
                        WHERE r.reverses_supplier_credit_note_id = i.supplier_credit_note_id))
    > (SELECT quantity_milli FROM goods_receipt_items
       WHERE goods_receipt_item_id = NEW.goods_receipt_item_id);
END;

CREATE TRIGGER supplier_ledger_entries_rules BEFORE INSERT ON supplier_ledger_entries
BEGIN
  -- One opening balance per supplier. To correct it, reverse it and enter it again.
  SELECT RAISE(ABORT, 'the supplier already has an opening balance; reverse it first')
  WHERE NEW.kind = 'opening' AND EXISTS (
    SELECT 1 FROM supplier_ledger_entries o
    WHERE o.supplier_id = NEW.supplier_id AND o.kind = 'opening'
      AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries r
                      WHERE r.reverses_supplier_ledger_entry_id = o.supplier_ledger_entry_id));
  SELECT RAISE(ABORT, 'a reversal cannot be reversed; enter the correct entry again')
  WHERE (SELECT kind FROM supplier_ledger_entries
         WHERE supplier_ledger_entry_id = NEW.reverses_supplier_ledger_entry_id) = 'reversal';
  SELECT RAISE(ABORT, 'a reversal must be for the supplier of what it reverses')
  WHERE NEW.kind = 'reversal' AND NEW.supplier_id IS NOT coalesce(
    (SELECT supplier_id FROM supplier_payments
     WHERE supplier_payment_id = NEW.reverses_supplier_payment_id),
    (SELECT supplier_id FROM supplier_credit_notes
     WHERE supplier_credit_note_id = NEW.reverses_supplier_credit_note_id),
    (SELECT supplier_id FROM supplier_ledger_entries
     WHERE supplier_ledger_entry_id = NEW.reverses_supplier_ledger_entry_id));
END;
