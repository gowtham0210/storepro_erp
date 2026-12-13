-- Advance payments on sale orders (Phase C, M31-03).
--
-- An advance is an ordinary customer repayment with nothing set against an invoice: the customer's
-- account then holds credit for them (a negative balance). This table only says which sale order the
-- money was taken for. The credit is spent by paying an invoice "On account", the way any held credit
-- is. A repayment that was reversed no longer counts as an advance (`v_order_advances`).

CREATE TABLE order_advances (
  customer_receipt_id INTEGER PRIMARY KEY REFERENCES customer_receipts (customer_receipt_id),
  sales_document_id   INTEGER NOT NULL REFERENCES sales_documents (sales_document_id)
) STRICT;

CREATE INDEX order_advances_sales_document_id ON order_advances (sales_document_id);

CREATE VIEW v_order_advances AS
SELECT a.sales_document_id, sum(r.amount_minor) AS advance_minor
FROM order_advances a
JOIN customer_receipts r ON r.customer_receipt_id = a.customer_receipt_id
WHERE NOT EXISTS (SELECT 1 FROM customer_credit_entries x
                  WHERE x.reverses_customer_receipt_id = r.customer_receipt_id)
GROUP BY a.sales_document_id;

-- Spending credit the store holds for a customer extends no credit, so it no longer needs the customer
-- to be allowed to buy on credit: a payment on account is allowed when the account already holds at
-- least that much for the customer. Everything else in the rule is as in 0010.
DROP TRIGGER sale_payments_credit_rules;

CREATE TRIGGER sale_payments_credit_rules BEFORE INSERT ON sale_payments
WHEN (SELECT kind FROM payment_methods WHERE payment_method_id = NEW.payment_method_id) = 'credit'
BEGIN
  SELECT RAISE(ABORT, 'a sale on credit needs a customer')
  WHERE (SELECT customer_id FROM sales WHERE sale_id = NEW.sale_id) IS NULL;
  SELECT RAISE(ABORT, 'this customer is not allowed to buy on credit')
  WHERE (SELECT c.allow_credit FROM sales s JOIN customers c ON c.customer_id = s.customer_id
         WHERE s.sale_id = NEW.sale_id) IS NOT 1
    AND (SELECT coalesce(sum(e.amount_minor), 0) FROM v_customer_ledger_entries e
         WHERE e.customer_id = (SELECT customer_id FROM sales WHERE sale_id = NEW.sale_id))
        > -NEW.amount_minor;
END;
