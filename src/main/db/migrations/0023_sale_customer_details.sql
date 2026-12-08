-- A4-15: the customer's name, address, phone and tax number as they were when the sale was made.
--
-- The A4 invoice prints these, so a reprint matches the first print even if the customer's record
-- is changed later. The sale itself is not touched (sales are immutable): the details are a
-- separate fact, one row per sale that had a customer. Sales made before this release have no row;
-- their A4 invoices read the customer's record as it is now, as before.

CREATE TABLE sale_customer_details (
  sale_id                INTEGER PRIMARY KEY REFERENCES sales (sale_id),
  customer_name          TEXT NOT NULL,
  phone                  TEXT,
  address                TEXT,
  tax_registration_number TEXT
) STRICT;

CREATE TRIGGER sale_customer_details_immutable_update BEFORE UPDATE ON sale_customer_details
BEGIN SELECT RAISE(ABORT, 'sale_customer_details are immutable'); END;
CREATE TRIGGER sale_customer_details_immutable_delete BEFORE DELETE ON sale_customer_details
BEGIN SELECT RAISE(ABORT, 'sale_customer_details are immutable'); END;
