-- Shelf or rack location on each pack size (Task 2.1): where the item is kept in the shop.
--
-- Free text up to 60 characters, or NULL when none is set. Empty or whitespace-only text is rejected.
ALTER TABLE product_variants
  ADD COLUMN location TEXT CHECK (location IS NULL OR (length(trim(location)) > 0 AND length(location) <= 60));
