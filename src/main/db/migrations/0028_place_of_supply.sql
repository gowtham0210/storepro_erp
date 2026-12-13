-- Place of supply on a sale (GST phase C, step 2).
--
-- The two-digit GST state code the goods were supplied in, kept on the sale so a reprint or a report
-- gives the same answer as the first print, even if the customer changes state later.
-- Only an inter-state sale (IGST) keeps a code. NULL means "the store's state": every sale before this
-- release, every sale inside the state, and every sale of a store that does not charge GST. Sales cannot be changed afterwards (the existing triggers).

ALTER TABLE sales
  ADD COLUMN place_of_supply_code TEXT CHECK (place_of_supply_code IS NULL OR length(place_of_supply_code) = 2);

-- The state a customer is in (two-digit GST state code), for a buyer with no GSTIN who has goods
-- delivered to another state. Optional: a buyer with a GSTIN is placed by the GSTIN.
ALTER TABLE customers
  ADD COLUMN state_code TEXT CHECK (state_code IS NULL OR length(state_code) = 2);

-- Where the goods are delivered, when it is not the billing address. A customer keeps a default; a sale
-- keeps what was used on that bill, with the other details of the buyer (they cannot be changed).
ALTER TABLE customers ADD COLUMN shipping_address TEXT;
ALTER TABLE sale_customer_details ADD COLUMN shipping_address TEXT;
