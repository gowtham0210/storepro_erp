-- M16-08: whether a product can be taken back from a customer.
--
-- A product that is food, made to order or otherwise not returnable is marked
-- 0 here. The return policy (return window, manager override) is a store
-- setting kept in app_settings, so it needs no table.
--
-- Every existing product stays returnable, as it was before this release.

ALTER TABLE products
  ADD COLUMN returnable INTEGER NOT NULL DEFAULT 1 CHECK (returnable IN (0, 1));
