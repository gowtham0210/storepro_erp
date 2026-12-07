-- M16-12: returns without an invoice (docs/returns.md §9).
--
-- A customer brings goods back and has no invoice. The goods, the reason and
-- the refund are recorded here, not against a sale, so the original sale
-- tables and their rules are untouched. These returns use the same return
-- numbers (CN000001 ...), the same refund methods (including store credit
-- on the customer's account) and appear in the stock ledger, the customer
-- ledger and the returns figures like any other return.
--
-- No tax is recorded: there is no invoice to take the rate from. The refund
-- is the amount credited for the goods, nothing added.
--
-- Like the other return tables, these rows can't be changed or deleted.

CREATE TABLE no_invoice_returns (
  no_invoice_return_id INTEGER PRIMARY KEY,
  return_number        TEXT NOT NULL UNIQUE,
  -- Needed only to refund to store credit; otherwise optional.
  customer_id          INTEGER REFERENCES customers (customer_id),
  returned_at          INTEGER NOT NULL,
  processed_by_user_id INTEGER NOT NULL REFERENCES users (user_id),
  reason               TEXT NOT NULL CHECK (length(trim(reason)) > 0)
) STRICT;

CREATE INDEX no_invoice_returns_returned_at ON no_invoice_returns (returned_at);
CREATE INDEX no_invoice_returns_customer_id ON no_invoice_returns (customer_id);
CREATE INDEX no_invoice_returns_processed_by_user_id ON no_invoice_returns (processed_by_user_id);

CREATE TABLE no_invoice_return_items (
  no_invoice_return_item_id  INTEGER PRIMARY KEY,
  no_invoice_return_id       INTEGER NOT NULL REFERENCES no_invoice_returns (no_invoice_return_id),
  variant_id                 INTEGER NOT NULL REFERENCES product_variants (variant_id),
  -- The product's name when it was returned, as printed on bills.
  description                TEXT NOT NULL CHECK (length(trim(description)) > 0),
  unit_code                  TEXT NOT NULL REFERENCES units (unit_code),
  disposition                TEXT NOT NULL CHECK (disposition IN ('restock', 'quarantine', 'write_off')),
  quantity_milli             INTEGER NOT NULL CHECK (quantity_milli BETWEEN 1 AND 1000000000),
  -- What the catalogue sold the item for that day, for the record.
  catalogue_unit_price_minor INTEGER NOT NULL CHECK (catalogue_unit_price_minor BETWEEN 0 AND 1000000000),
  -- What is credited for the goods: the catalogue price times the quantity,
  -- or an amount a manager entered instead.
  credit_amount_minor        INTEGER NOT NULL CHECK (credit_amount_minor BETWEEN 0 AND 1000000000000),
  UNIQUE (no_invoice_return_id, variant_id, disposition)
) STRICT;

CREATE INDEX no_invoice_return_items_variant_id ON no_invoice_return_items (variant_id);
CREATE INDEX no_invoice_return_items_unit_code ON no_invoice_return_items (unit_code);

CREATE TABLE no_invoice_return_refunds (
  no_invoice_return_refund_id INTEGER PRIMARY KEY,
  no_invoice_return_id        INTEGER NOT NULL REFERENCES no_invoice_returns (no_invoice_return_id),
  payment_method_id           INTEGER NOT NULL REFERENCES payment_methods (payment_method_id),
  amount_minor                INTEGER NOT NULL CHECK (amount_minor > 0),
  reference                   TEXT
) STRICT;

CREATE INDEX no_invoice_return_refunds_return_id ON no_invoice_return_refunds (no_invoice_return_id);
CREATE INDEX no_invoice_return_refunds_method_id ON no_invoice_return_refunds (payment_method_id);

CREATE TRIGGER no_invoice_returns_immutable_update BEFORE UPDATE ON no_invoice_returns
BEGIN SELECT RAISE(ABORT, 'no_invoice_returns are immutable'); END;
CREATE TRIGGER no_invoice_returns_immutable_delete BEFORE DELETE ON no_invoice_returns
BEGIN SELECT RAISE(ABORT, 'no_invoice_returns are immutable'); END;
CREATE TRIGGER no_invoice_return_items_immutable_update BEFORE UPDATE ON no_invoice_return_items
BEGIN SELECT RAISE(ABORT, 'no_invoice_return_items are immutable'); END;
CREATE TRIGGER no_invoice_return_items_immutable_delete BEFORE DELETE ON no_invoice_return_items
BEGIN SELECT RAISE(ABORT, 'no_invoice_return_items are immutable'); END;
CREATE TRIGGER no_invoice_return_refunds_immutable_update BEFORE UPDATE ON no_invoice_return_refunds
BEGIN SELECT RAISE(ABORT, 'no_invoice_return_refunds are immutable'); END;
CREATE TRIGGER no_invoice_return_refunds_immutable_delete BEFORE DELETE ON no_invoice_return_refunds
BEGIN SELECT RAISE(ABORT, 'no_invoice_return_refunds are immutable'); END;

-- A refund to the customer's account needs a customer on the return.
CREATE TRIGGER no_invoice_return_refunds_credit_rules BEFORE INSERT ON no_invoice_return_refunds
WHEN (SELECT kind FROM payment_methods WHERE payment_method_id = NEW.payment_method_id) = 'credit'
BEGIN
  SELECT RAISE(ABORT, 'a refund to the account needs a customer on the return')
  WHERE (SELECT customer_id FROM no_invoice_returns
         WHERE no_invoice_return_id = NEW.no_invoice_return_id) IS NULL;
END;

-- What each return is worth and how much of it has been refunded.
CREATE VIEW v_no_invoice_return_totals AS
SELECT
  r.no_invoice_return_id,
  r.return_number,
  r.returned_at,
  sum(i.credit_amount_minor) AS refund_due_minor,
  (SELECT coalesce(sum(f.amount_minor), 0) FROM no_invoice_return_refunds f
   WHERE f.no_invoice_return_id = r.no_invoice_return_id) AS refunded_minor
FROM no_invoice_returns r
JOIN no_invoice_return_items i ON i.no_invoice_return_id = r.no_invoice_return_id
GROUP BY r.no_invoice_return_id;

-- The stock ledger and the customer ledger gain the new returns. Both are
-- views over the source documents, so they are dropped and made again.
DROP VIEW v_customer_ledger_entries;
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
SELECT r.customer_id, 'refund', 'refund', r.returned_at, -sum(rf.amount_minor),
       'no_invoice_returns', r.no_invoice_return_id, r.return_number
FROM no_invoice_returns r
JOIN no_invoice_return_refunds rf ON rf.no_invoice_return_id = r.no_invoice_return_id
JOIN payment_methods m ON m.payment_method_id = rf.payment_method_id AND m.kind = 'credit'
GROUP BY r.no_invoice_return_id, r.customer_id, r.returned_at, r.return_number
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
SELECT 'adjustment', a.adjusted_at, ai.variant_id, ai.quantity_delta_milli,
       'stock_adjustment_item', ai.stock_adjustment_item_id, a.adjustment_number
FROM stock_adjustment_items ai JOIN stock_adjustments a ON a.stock_adjustment_id = ai.stock_adjustment_id;
