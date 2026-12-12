-- GST on purchases (GST export, phase B).
--
-- The GST rate the supplier charged on a received line, in basis points (500 = 5%). The unit cost
-- on a line is the price before GST, so the taxable value is quantity x cost and the tax is that
-- times the rate. NULL means nobody entered a rate (older receipts, or a store without GST): the
-- GST export lists those lines as "rate missing" instead of guessing.
--
-- Posted receipts are frozen by the existing triggers, so the rate is fixed on posting too.

ALTER TABLE goods_receipt_items
  ADD COLUMN gst_rate_bp INTEGER CHECK (gst_rate_bp IS NULL OR gst_rate_bp BETWEEN 0 AND 10000);
