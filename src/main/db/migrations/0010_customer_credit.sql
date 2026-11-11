-- M17-04: customer credit (Release 1.1). The design is in docs/ledgers.md and
-- the decision in docs/customers.md §6.
--
-- What a customer owes the store is never stored. It is the sum of entries
-- that are read from their source documents:
--
--   + a sale paid (partly) on the 'credit' method  sale_payments (0001)
--   - that sale voided                             sale_voids (0001)
--   - a return refunded to the account             return_refunds (0001)
--   - a repayment                                  customer_receipts
--   ± opening balance, adjustment                  customer_credit_entries
--   a reversal: the opposite of what it reverses   customer_credit_entries
--
-- A positive balance means the customer owes the store; a negative one is
-- credit in the customer's favour.
--
--  * payment_methods gains the kind 'credit' ("on account"), with exactly one
--    such method, added here. It is not money received: reports must never
--    count it as collected. The app keeps it off the counter, the payment
--    settings and expenses until "pay on credit" is built (M17-07).
--    payment_methods is rebuilt to change its CHECK; sale_payments,
--    return_refunds and expenses refer to it, so this migration runs with
--    foreign keys off and they are re-checked before commit.
--  * A sale on credit needs a customer who is allowed credit. A refund to the
--    account needs the sale to have a customer. Expenses and repayments are
--    real money and can't use the credit method.
--  * Everything here is append-only, like the supplier account (0009). A
--    mistake is undone by a 'reversal' entry that names what it reverses; its
--    amount is derived from the original. Each thing can be reversed once,
--    and a reversal cannot itself be reversed. A voided sale is already its
--    own reversal (sale_voids).
--  * customer_receipt_allocations say which invoices a repayment settles.
--    They never change a balance, only whether an invoice shows as unpaid,
--    part-paid or paid.
--  * customers gain allow_credit and credit_limit_minor (null: the store-wide
--    default, M17-05). The limit is checked by the checkout service (M17-08),
--    not here: a manager may approve a sale over it.
--  * document_sequences is rebuilt to allow repayment receipts (RCP).

-- ===========================================================================
-- The 'credit' payment method
-- ===========================================================================

CREATE TABLE payment_methods_new (
  payment_method_id INTEGER PRIMARY KEY,
  method_code       TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL COLLATE NOCASE UNIQUE,
  -- Behaviour, not identity: e.g. 'cash' enables tendered amount and change.
  -- 'credit' puts the amount on the customer's account: no money is received.
  kind              TEXT NOT NULL CHECK (kind IN ('cash', 'upi', 'card', 'other', 'credit')),
  sort_order        INTEGER NOT NULL DEFAULT 0,
  archived_at       INTEGER
) STRICT;

INSERT INTO payment_methods_new (payment_method_id, method_code, name, kind, sort_order, archived_at)
SELECT payment_method_id, method_code, name, kind, sort_order, archived_at FROM payment_methods;

DROP TABLE payment_methods;
ALTER TABLE payment_methods_new RENAME TO payment_methods;

-- Exactly one "on account" method, never archived away or turned into another kind.
CREATE UNIQUE INDEX payment_methods_one_credit ON payment_methods (kind) WHERE kind = 'credit';

-- A store may already have a method called "On account" or coded 'on_account';
-- the new one then takes a name and code that are still free.
INSERT INTO payment_methods (method_code, name, kind, sort_order)
SELECT
  CASE WHEN EXISTS (SELECT 1 FROM payment_methods WHERE method_code = 'on_account')
       THEN 'on_account_credit' ELSE 'on_account' END,
  CASE WHEN EXISTS (SELECT 1 FROM payment_methods WHERE name = 'On account')
       THEN 'On account (credit)' ELSE 'On account' END,
  'credit',
  (SELECT coalesce(max(sort_order), 0) + 1 FROM payment_methods);

CREATE TRIGGER payment_methods_credit_kind BEFORE UPDATE OF kind, archived_at ON payment_methods
WHEN OLD.kind = 'credit' OR NEW.kind = 'credit'
BEGIN
  SELECT RAISE(ABORT, 'the on-account method cannot change kind or be archived')
  WHERE OLD.kind IS NOT NEW.kind OR NEW.archived_at IS NOT NULL;
END;
CREATE TRIGGER payment_methods_credit_delete BEFORE DELETE ON payment_methods
WHEN OLD.kind = 'credit'
BEGIN SELECT RAISE(ABORT, 'the on-account method cannot be deleted'); END;

-- ===========================================================================
-- Credit settings on customers
-- ===========================================================================

ALTER TABLE customers ADD COLUMN allow_credit INTEGER NOT NULL DEFAULT 0
  CHECK (allow_credit IN (0, 1));
-- Null: the store-wide default limit applies (M17-05).
ALTER TABLE customers ADD COLUMN credit_limit_minor INTEGER
  CHECK (credit_limit_minor IS NULL OR credit_limit_minor BETWEEN 1 AND 1000000000000);

-- ===========================================================================
-- Document numbers for repayment receipts
-- ===========================================================================

CREATE TABLE document_sequences_new (
  document_type TEXT PRIMARY KEY CHECK (document_type IN (
    'sale_invoice', 'sale_return', 'purchase_order', 'goods_receipt', 'stock_adjustment',
    'supplier_payment', 'supplier_credit_note', 'customer_receipt'
  )),
  prefix        TEXT NOT NULL,
  next_number   INTEGER NOT NULL DEFAULT 1 CHECK (next_number >= 1),
  min_digits    INTEGER NOT NULL DEFAULT 6 CHECK (min_digits BETWEEN 1 AND 12)
) STRICT;

INSERT INTO document_sequences_new (document_type, prefix, next_number, min_digits)
SELECT document_type, prefix, next_number, min_digits FROM document_sequences;

DROP TABLE document_sequences;
ALTER TABLE document_sequences_new RENAME TO document_sequences;

INSERT INTO document_sequences (document_type, prefix) VALUES ('customer_receipt', 'RCP');

-- ===========================================================================
-- Repayments from customers
-- ===========================================================================

CREATE TABLE customer_receipts (
  customer_receipt_id INTEGER PRIMARY KEY,
  receipt_number      TEXT NOT NULL UNIQUE,
  -- Idempotency key from the screen: a retried save cannot record the
  -- repayment twice (like sales.checkout_key).
  request_key         TEXT NOT NULL UNIQUE CHECK (length(request_key) BETWEEN 1 AND 120),
  customer_id         INTEGER NOT NULL REFERENCES customers (customer_id),
  -- When the money was received. The ledger is ordered by this.
  received_at         INTEGER NOT NULL,
  -- Money taken at the counter: cash, UPI and the store's other methods,
  -- never the credit method itself.
  payment_method_id   INTEGER NOT NULL REFERENCES payment_methods (payment_method_id),
  amount_minor        INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  -- UPI reference and the like. Recorded, not verified.
  reference           TEXT,
  note                TEXT,
  recorded_by_user_id INTEGER NOT NULL REFERENCES users (user_id),
  recorded_at         INTEGER NOT NULL
) STRICT;

CREATE INDEX customer_receipts_customer_id ON customer_receipts (customer_id, received_at);
CREATE INDEX customer_receipts_received_at ON customer_receipts (received_at);
CREATE INDEX customer_receipts_payment_method_id ON customer_receipts (payment_method_id);
CREATE INDEX customer_receipts_recorded_by_user_id ON customer_receipts (recorded_by_user_id);

-- Which credit invoices a repayment settles. What is left is "on account".
CREATE TABLE customer_receipt_allocations (
  customer_receipt_allocation_id INTEGER PRIMARY KEY,
  customer_receipt_id            INTEGER NOT NULL REFERENCES customer_receipts (customer_receipt_id),
  sale_id                        INTEGER NOT NULL REFERENCES sales (sale_id),
  amount_minor                   INTEGER NOT NULL CHECK (amount_minor BETWEEN 1 AND 1000000000000),
  allocated_by_user_id           INTEGER NOT NULL REFERENCES users (user_id),
  allocated_at                   INTEGER NOT NULL,
  UNIQUE (customer_receipt_id, sale_id)
) STRICT;

CREATE INDEX customer_receipt_allocations_sale_id ON customer_receipt_allocations (sale_id);
CREATE INDEX customer_receipt_allocations_allocated_by_user_id
  ON customer_receipt_allocations (allocated_by_user_id);

-- ===========================================================================
-- Opening balances, adjustments and reversals
-- ===========================================================================

CREATE TABLE customer_credit_entries (
  customer_credit_entry_id          INTEGER PRIMARY KEY,
  customer_id                       INTEGER NOT NULL REFERENCES customers (customer_id),
  kind                              TEXT NOT NULL CHECK (kind IN ('opening', 'adjustment', 'reversal')),
  occurred_at                       INTEGER NOT NULL,
  -- Positive: the customer owes more. NULL for a reversal, whose amount is
  -- the opposite of what it reverses (see v_customer_ledger_entries).
  amount_minor                      INTEGER CHECK (amount_minor IS NULL OR (
                                      amount_minor <> 0 AND
                                      amount_minor BETWEEN -1000000000000 AND 1000000000000)),
  reason                            TEXT CHECK (reason IS NULL OR length(trim(reason)) > 0),
  reverses_customer_receipt_id      INTEGER REFERENCES customer_receipts (customer_receipt_id),
  reverses_customer_credit_entry_id INTEGER REFERENCES customer_credit_entries (customer_credit_entry_id),
  recorded_by_user_id               INTEGER NOT NULL REFERENCES users (user_id),
  approved_by_user_id               INTEGER REFERENCES users (user_id)
                                      CHECK (approved_by_user_id IS NULL OR
                                             approved_by_user_id IS NOT recorded_by_user_id),
  recorded_at                       INTEGER NOT NULL,
  CHECK ((kind = 'reversal') = (amount_minor IS NULL)),
  CHECK (kind = 'opening' OR reason IS NOT NULL),
  -- A reversal names exactly one thing; other entries name none.
  CHECK ((reverses_customer_receipt_id IS NOT NULL) +
         (reverses_customer_credit_entry_id IS NOT NULL) = (kind = 'reversal'))
) STRICT;

CREATE INDEX customer_credit_entries_customer_id ON customer_credit_entries (customer_id, occurred_at);
CREATE INDEX customer_credit_entries_recorded_by_user_id
  ON customer_credit_entries (recorded_by_user_id);
CREATE INDEX customer_credit_entries_approved_by_user_id ON customer_credit_entries (approved_by_user_id)
  WHERE approved_by_user_id IS NOT NULL;

-- Each repayment and entry can be reversed once.
CREATE UNIQUE INDEX customer_credit_entries_reverses_receipt
  ON customer_credit_entries (reverses_customer_receipt_id)
  WHERE reverses_customer_receipt_id IS NOT NULL;
CREATE UNIQUE INDEX customer_credit_entries_reverses_entry
  ON customer_credit_entries (reverses_customer_credit_entry_id)
  WHERE reverses_customer_credit_entry_id IS NOT NULL;

-- ===========================================================================
-- Integrity triggers: append-only records
-- ===========================================================================

CREATE TRIGGER customer_receipts_immutable_update BEFORE UPDATE ON customer_receipts
BEGIN SELECT RAISE(ABORT, 'customer_receipts are immutable; reverse the repayment instead'); END;
CREATE TRIGGER customer_receipts_immutable_delete BEFORE DELETE ON customer_receipts
BEGIN SELECT RAISE(ABORT, 'customer_receipts are immutable; reverse the repayment instead'); END;

CREATE TRIGGER customer_receipt_allocations_immutable_update BEFORE UPDATE ON customer_receipt_allocations
BEGIN SELECT RAISE(ABORT, 'customer_receipt_allocations cannot be edited; remove and add again'); END;

CREATE TRIGGER customer_credit_entries_immutable_update BEFORE UPDATE ON customer_credit_entries
BEGIN SELECT RAISE(ABORT, 'customer_credit_entries are immutable; add a reversal instead'); END;
CREATE TRIGGER customer_credit_entries_immutable_delete BEFORE DELETE ON customer_credit_entries
BEGIN SELECT RAISE(ABORT, 'customer_credit_entries are immutable; add a reversal instead'); END;

-- ===========================================================================
-- Integrity triggers: who may use the credit method
-- ===========================================================================

CREATE TRIGGER sale_payments_credit_rules BEFORE INSERT ON sale_payments
WHEN (SELECT kind FROM payment_methods WHERE payment_method_id = NEW.payment_method_id) = 'credit'
BEGIN
  SELECT RAISE(ABORT, 'a sale on credit needs a customer')
  WHERE (SELECT customer_id FROM sales WHERE sale_id = NEW.sale_id) IS NULL;
  SELECT RAISE(ABORT, 'this customer is not allowed to buy on credit')
  WHERE (SELECT c.allow_credit FROM sales s JOIN customers c ON c.customer_id = s.customer_id
         WHERE s.sale_id = NEW.sale_id) IS NOT 1;
END;

CREATE TRIGGER return_refunds_credit_rules BEFORE INSERT ON return_refunds
WHEN (SELECT kind FROM payment_methods WHERE payment_method_id = NEW.payment_method_id) = 'credit'
BEGIN
  SELECT RAISE(ABORT, 'a refund to the account needs a sale with a customer')
  WHERE (SELECT s.customer_id FROM sale_returns r JOIN sales s ON s.sale_id = r.sale_id
         WHERE r.sale_return_id = NEW.sale_return_id) IS NULL;
END;

CREATE TRIGGER expenses_not_on_credit BEFORE INSERT ON expenses
WHEN (SELECT kind FROM payment_methods WHERE payment_method_id = NEW.payment_method_id) = 'credit'
BEGIN SELECT RAISE(ABORT, 'an expense must be paid with real money, not on account'); END;
CREATE TRIGGER expenses_not_on_credit_update BEFORE UPDATE OF payment_method_id ON expenses
WHEN (SELECT kind FROM payment_methods WHERE payment_method_id = NEW.payment_method_id) = 'credit'
BEGIN SELECT RAISE(ABORT, 'an expense must be paid with real money, not on account'); END;

CREATE TRIGGER customer_receipts_rules BEFORE INSERT ON customer_receipts
BEGIN
  SELECT RAISE(ABORT, 'a repayment must be real money, not on account')
  WHERE (SELECT kind FROM payment_methods WHERE payment_method_id = NEW.payment_method_id) = 'credit';
END;

-- ===========================================================================
-- Derived data (views)
-- ===========================================================================

-- Each invoice that was sold (partly) on credit, and not voided: what was put
-- on the account, what returns refunded to the account, what repayments have
-- settled, and what is still owed. A reversed repayment's allocations do not
-- count. Returns refunded to the account reduce the invoice first; anything
-- beyond what it charged is credit on the account, not on the invoice.
CREATE VIEW v_customer_invoices AS
SELECT
  t.sale_id,
  t.invoice_number,
  t.customer_id,
  t.completed_at,
  t.charged_minor,
  t.returned_minor,
  t.allocated_minor,
  max(t.charged_minor - t.returned_minor - t.allocated_minor, 0) AS outstanding_minor,
  CASE
    WHEN t.charged_minor - t.returned_minor - t.allocated_minor <= 0 THEN 'paid'
    WHEN t.allocated_minor + t.returned_minor > 0 THEN 'part_paid'
    ELSE 'unpaid'
  END AS payment_status
FROM (
  SELECT
    c.sale_id,
    c.invoice_number,
    c.customer_id,
    c.completed_at,
    c.charged_minor,
    min(c.charged_minor, (
      SELECT coalesce(sum(rf.amount_minor), 0)
      FROM sale_returns r
      JOIN return_refunds rf ON rf.sale_return_id = r.sale_return_id
      JOIN payment_methods m ON m.payment_method_id = rf.payment_method_id AND m.kind = 'credit'
      WHERE r.sale_id = c.sale_id)) AS returned_minor,
    (SELECT coalesce(sum(a.amount_minor), 0)
     FROM customer_receipt_allocations a
     WHERE a.sale_id = c.sale_id
       AND NOT EXISTS (SELECT 1 FROM customer_credit_entries x
                       WHERE x.reverses_customer_receipt_id = a.customer_receipt_id)) AS allocated_minor
  FROM (
    SELECT s.sale_id, s.invoice_number, s.customer_id, s.completed_at,
           sum(p.amount_minor) AS charged_minor
    FROM sales s
    JOIN sale_payments p ON p.sale_id = s.sale_id
    JOIN payment_methods m ON m.payment_method_id = p.payment_method_id AND m.kind = 'credit'
    WHERE NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id)
    GROUP BY s.sale_id, s.invoice_number, s.customer_id, s.completed_at
  ) c
) t;

-- Every entry on every customer's account, signed: positive raises what the
-- customer owes. `component` says which total the entry belongs to, so a
-- reversal of a repayment counts under 'repayment' and a void under 'sale'.
-- This is the single definition that the two views below, the account screen
-- and the reports all read.
CREATE VIEW v_customer_ledger_entries AS
SELECT s.customer_id, 'sale' AS entry_type, 'sale' AS component, s.completed_at AS occurred_at,
       sum(p.amount_minor) AS amount_minor,
       'sales' AS source_table, s.sale_id AS source_id, s.invoice_number AS document_number
FROM sales s
JOIN sale_payments p ON p.sale_id = s.sale_id
JOIN payment_methods m ON m.payment_method_id = p.payment_method_id AND m.kind = 'credit'
GROUP BY s.sale_id, s.customer_id, s.completed_at, s.invoice_number
UNION ALL
SELECT s.customer_id, 'void', 'sale', v.voided_at,
       -(SELECT sum(p.amount_minor) FROM sale_payments p
         JOIN payment_methods m ON m.payment_method_id = p.payment_method_id AND m.kind = 'credit'
         WHERE p.sale_id = s.sale_id),
       'sale_voids', v.sale_id, s.invoice_number
FROM sale_voids v
JOIN sales s ON s.sale_id = v.sale_id
WHERE EXISTS (SELECT 1 FROM sale_payments p
              JOIN payment_methods m ON m.payment_method_id = p.payment_method_id AND m.kind = 'credit'
              WHERE p.sale_id = s.sale_id)
UNION ALL
SELECT s.customer_id, 'refund', 'refund', r.returned_at, -sum(rf.amount_minor),
       'sale_returns', r.sale_return_id, r.return_number
FROM sale_returns r
JOIN sales s ON s.sale_id = r.sale_id
JOIN return_refunds rf ON rf.sale_return_id = r.sale_return_id
JOIN payment_methods m ON m.payment_method_id = rf.payment_method_id AND m.kind = 'credit'
GROUP BY r.sale_return_id, s.customer_id, r.returned_at, r.return_number
UNION ALL
SELECT c.customer_id, 'repayment', 'repayment', c.received_at, -c.amount_minor,
       'customer_receipts', c.customer_receipt_id, c.receipt_number
FROM customer_receipts c
UNION ALL
SELECT e.customer_id, e.kind, e.kind, e.occurred_at, e.amount_minor,
       'customer_credit_entries', e.customer_credit_entry_id, NULL
FROM customer_credit_entries e
WHERE e.kind <> 'reversal'
UNION ALL
SELECT e.customer_id, 'reversal',
       CASE
         WHEN e.reverses_customer_receipt_id IS NOT NULL THEN 'repayment'
         ELSE (SELECT o.kind FROM customer_credit_entries o
               WHERE o.customer_credit_entry_id = e.reverses_customer_credit_entry_id)
       END,
       e.occurred_at,
       CASE
         WHEN e.reverses_customer_receipt_id IS NOT NULL THEN
           (SELECT c.amount_minor FROM customer_receipts c
            WHERE c.customer_receipt_id = e.reverses_customer_receipt_id)
         ELSE
           -(SELECT o.amount_minor FROM customer_credit_entries o
             WHERE o.customer_credit_entry_id = e.reverses_customer_credit_entry_id)
       END,
       'customer_credit_entries', e.customer_credit_entry_id,
       (SELECT c.receipt_number FROM customer_receipts c
        WHERE c.customer_receipt_id = e.reverses_customer_receipt_id)
FROM customer_credit_entries e
WHERE e.kind = 'reversal';

-- The account statement: every entry with the balance after it. Entries are
-- ordered by occurred_at, then reversals and voids after other entries of the
-- same moment (so they never come before what they undo), then source_table,
-- then source_id; read them in that order.
CREATE VIEW v_customer_ledger AS
SELECT
  l.customer_id,
  l.entry_type,
  l.component,
  l.occurred_at,
  l.amount_minor,
  l.source_table,
  l.source_id,
  l.document_number,
  sum(l.amount_minor) OVER (
    PARTITION BY l.customer_id
    ORDER BY l.occurred_at, l.entry_type IN ('reversal', 'void'), l.source_table, l.source_id
    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
  ) AS balance_minor
FROM v_customer_ledger_entries l;

-- One row per customer, including those with no entries. Each total is net of
-- its reversals (a void counts under sales).
-- balance = opening + adjustments + sold on credit - refunded to account - repaid.
CREATE VIEW v_customer_balances AS
SELECT
  c.customer_id,
  coalesce(sum(CASE WHEN l.component = 'opening' THEN l.amount_minor END), 0) AS opening_minor,
  coalesce(sum(CASE WHEN l.component = 'adjustment' THEN l.amount_minor END), 0) AS adjustments_minor,
  coalesce(sum(CASE WHEN l.component = 'sale' THEN l.amount_minor END), 0) AS sold_on_credit_minor,
  -coalesce(sum(CASE WHEN l.component = 'refund' THEN l.amount_minor END), 0) AS refunded_minor,
  -coalesce(sum(CASE WHEN l.component = 'repayment' THEN l.amount_minor END), 0) AS repaid_minor,
  coalesce(sum(l.amount_minor), 0) AS balance_minor
FROM customers c
LEFT JOIN v_customer_ledger_entries l ON l.customer_id = c.customer_id
GROUP BY c.customer_id;

-- ===========================================================================
-- Integrity triggers: cross-row business rules
-- ===========================================================================

-- A repayment is set against a credit invoice of the same customer, for no
-- more than the repayment has left and no more than the invoice still needs.
CREATE TRIGGER customer_receipt_allocations_rules BEFORE INSERT ON customer_receipt_allocations
BEGIN
  SELECT RAISE(ABORT, 'a repayment can only be set against an invoice sold on credit')
  WHERE NOT EXISTS (SELECT 1 FROM v_customer_invoices WHERE sale_id = NEW.sale_id);
  SELECT RAISE(ABORT, 'repayment and invoice have different customers')
  WHERE (SELECT customer_id FROM customer_receipts WHERE customer_receipt_id = NEW.customer_receipt_id)
    IS NOT (SELECT customer_id FROM sales WHERE sale_id = NEW.sale_id);
  SELECT RAISE(ABORT, 'a reversed repayment cannot be set against an invoice')
  WHERE EXISTS (SELECT 1 FROM customer_credit_entries
                WHERE reverses_customer_receipt_id = NEW.customer_receipt_id);
  SELECT RAISE(ABORT, 'allocations exceed the repayment amount')
  WHERE NEW.amount_minor + (
      SELECT coalesce(sum(amount_minor), 0) FROM customer_receipt_allocations
      WHERE customer_receipt_id = NEW.customer_receipt_id)
    > (SELECT amount_minor FROM customer_receipts WHERE customer_receipt_id = NEW.customer_receipt_id);
  SELECT RAISE(ABORT, 'allocations exceed what is still owed on the invoice')
  WHERE NEW.amount_minor >
    (SELECT outstanding_minor FROM v_customer_invoices WHERE sale_id = NEW.sale_id);
END;

CREATE TRIGGER customer_credit_entries_rules BEFORE INSERT ON customer_credit_entries
BEGIN
  -- One opening balance per customer. To correct it, reverse it and enter it again.
  SELECT RAISE(ABORT, 'the customer already has an opening balance; reverse it first')
  WHERE NEW.kind = 'opening' AND EXISTS (
    SELECT 1 FROM customer_credit_entries o
    WHERE o.customer_id = NEW.customer_id AND o.kind = 'opening'
      AND NOT EXISTS (SELECT 1 FROM customer_credit_entries r
                      WHERE r.reverses_customer_credit_entry_id = o.customer_credit_entry_id));
  SELECT RAISE(ABORT, 'a reversal cannot be reversed; enter the correct entry again')
  WHERE (SELECT kind FROM customer_credit_entries
         WHERE customer_credit_entry_id = NEW.reverses_customer_credit_entry_id) = 'reversal';
  SELECT RAISE(ABORT, 'a reversal must be for the customer of what it reverses')
  WHERE NEW.kind = 'reversal' AND NEW.customer_id IS NOT coalesce(
    (SELECT customer_id FROM customer_receipts
     WHERE customer_receipt_id = NEW.reverses_customer_receipt_id),
    (SELECT customer_id FROM customer_credit_entries
     WHERE customer_credit_entry_id = NEW.reverses_customer_credit_entry_id));
END;
