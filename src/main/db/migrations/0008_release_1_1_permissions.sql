-- R11-06: the permissions Release 1.1 needs (customer credit, supplier dues,
-- enhanced returns, configurable pricing, profit reports).
--
-- The codes and descriptions match src/shared/permissions.ts exactly; a test
-- fails if they drift. Nothing here changes what any role could already do.
--
--   administrator       all of the new permissions
--   manager             all of the new permissions
--   cashier             sell on credit and record repayments. A sale above a
--                       customer's limit still needs a manager's approval
--                       (credit.override), as discounts above the limit do.
--   inventory_operator  none: these move money or change prices, so they stay
--                       with managers and administrators.

INSERT INTO permissions (permission_code, description) VALUES
  ('return.noinvoice', 'Take returns without an invoice'),
  ('credit.sell', 'Sell on credit to customers'),
  ('credit.collect', 'Record customer repayments'),
  ('credit.override', 'Sell on credit above a customer''s limit'),
  ('price.manage', 'Manage price lists, quantity prices and offers'),
  ('supplier.pay', 'Record payments to suppliers'),
  ('purchase.return', 'Return goods to suppliers and record credit notes'),
  ('report.profit', 'View profit and margin reports');

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.role_id, v.column1
FROM roles r CROSS JOIN (VALUES
  ('return.noinvoice'), ('credit.sell'), ('credit.collect'), ('credit.override'),
  ('price.manage'), ('supplier.pay'), ('purchase.return'), ('report.profit')
) v
WHERE r.role_code IN ('administrator', 'manager');

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.role_id, v.column1
FROM roles r CROSS JOIN (VALUES ('credit.sell'), ('credit.collect')) v
WHERE r.role_code = 'cashier';
