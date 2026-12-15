-- Payment terms (Phase E, M11-17): how many days a customer has to pay a credit bill.
--
-- A customer keeps their terms. A credit sale keeps the terms it was made with, so a later change does not move the
-- due date of an old bill. NULL means "no terms": the store's overdue days apply, as before this release.
ALTER TABLE customers
  ADD COLUMN payment_terms_days INTEGER CHECK (payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 365);
ALTER TABLE sales
  ADD COLUMN payment_terms_days INTEGER CHECK (payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 365);
