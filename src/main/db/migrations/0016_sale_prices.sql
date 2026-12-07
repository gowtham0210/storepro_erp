-- M10-11: what priced a bill and its lines, kept on the sale (docs/pricing-and-tax.md).
--
-- sales.price_list_id is the customer's own list when the sale was made, so
-- the invoice history can show it later even if the customer is moved to
-- another list. sale_items.price_source says where each line's unit price
-- came from, and price_list_id which list, so a reprint and the reports can
-- say why a price was what it was. Sales made before this have no value
-- (NULL): they were all sold at the catalogue price or a price typed in.

ALTER TABLE sales ADD COLUMN price_list_id INTEGER REFERENCES price_lists (price_list_id);
CREATE INDEX sales_price_list_id ON sales (price_list_id);

ALTER TABLE sale_items ADD COLUMN price_source TEXT
  CHECK (price_source IS NULL OR price_source IN ('catalogue', 'standard_list', 'customer_list', 'manual'));
ALTER TABLE sale_items ADD COLUMN price_list_id INTEGER REFERENCES price_lists (price_list_id);
CREATE INDEX sale_items_price_list_id ON sale_items (price_list_id);
