-- Sales documents (Phase C, M31-01): quotations (estimates), sale orders and delivery challans.
--
-- Unlike an invoice, these can be changed while they are open, so they are ordinary rows with their
-- own lines and tax rows, worked out when they are saved. An estimate has no effect on stock or
-- money. Sale orders and challans get their stock and money effects, and the link to the invoice
-- made from them, in the steps after this one.
--
-- Status: open, partial (some of it invoiced), closed (all of it invoiced) or cancelled.

-- Numbers: EST000001, SO000001 and DC000001.
CREATE TABLE document_sequences_new (
  document_type TEXT PRIMARY KEY CHECK (document_type IN (
    'sale_invoice', 'sale_return', 'purchase_order', 'goods_receipt', 'stock_adjustment',
    'supplier_payment', 'supplier_credit_note', 'customer_receipt', 'purchase_return',
    'warranty_claim', 'estimate', 'sale_order', 'delivery_challan'
  )),
  prefix        TEXT NOT NULL,
  next_number   INTEGER NOT NULL DEFAULT 1 CHECK (next_number >= 1),
  min_digits    INTEGER NOT NULL DEFAULT 6 CHECK (min_digits BETWEEN 1 AND 12)
) STRICT;

INSERT INTO document_sequences_new (document_type, prefix, next_number, min_digits)
SELECT document_type, prefix, next_number, min_digits FROM document_sequences;

DROP TABLE document_sequences;
ALTER TABLE document_sequences_new RENAME TO document_sequences;

INSERT INTO document_sequences (document_type, prefix) VALUES
  ('estimate', 'EST'), ('sale_order', 'SO'), ('delivery_challan', 'DC');

CREATE TABLE sales_documents (
  sales_document_id    INTEGER PRIMARY KEY,
  kind                 TEXT NOT NULL CHECK (kind IN ('estimate', 'sale_order', 'delivery_challan')),
  document_number      TEXT NOT NULL UNIQUE,
  -- An estimate may be for someone who is not a customer yet; an order and a challan are not.
  customer_id          INTEGER REFERENCES customers (customer_id),
  issued_at            INTEGER NOT NULL,
  -- YYYY-MM-DD: how long an estimate holds, or when an order is due.
  due_on               TEXT CHECK (due_on IS NULL OR due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  status               TEXT NOT NULL DEFAULT 'open'
                       CHECK (status IN ('open', 'partial', 'closed', 'cancelled')),
  prices_include_tax   INTEGER NOT NULL CHECK (prices_include_tax IN (0, 1)),
  -- Two-digit GST state code when the goods go to another state (IGST); NULL: the store's state.
  place_of_supply_code TEXT CHECK (place_of_supply_code IS NULL OR length(place_of_supply_code) = 2),
  shipping_address     TEXT,
  notes                TEXT,
  round_off_minor      INTEGER NOT NULL DEFAULT 0,
  created_by_user_id   INTEGER NOT NULL REFERENCES users (user_id),
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL,
  cancelled_at         INTEGER,
  cancel_reason        TEXT,
  CHECK (kind = 'estimate' OR customer_id IS NOT NULL),
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
) STRICT;

CREATE INDEX sales_documents_kind_status ON sales_documents (kind, status);
CREATE INDEX sales_documents_customer_id ON sales_documents (customer_id);
CREATE INDEX sales_documents_issued_at ON sales_documents (issued_at);
CREATE INDEX sales_documents_created_by_user_id ON sales_documents (created_by_user_id);

CREATE TABLE sales_document_items (
  sales_document_item_id INTEGER PRIMARY KEY,
  sales_document_id      INTEGER NOT NULL REFERENCES sales_documents (sales_document_id),
  line_number            INTEGER NOT NULL CHECK (line_number >= 1),
  variant_id             INTEGER NOT NULL REFERENCES product_variants (variant_id),
  -- Snapshots, as printed.
  description            TEXT NOT NULL,
  hsn_code               TEXT,
  unit_code              TEXT NOT NULL,
  quantity_milli         INTEGER NOT NULL CHECK (quantity_milli > 0),
  unit_price_minor       INTEGER NOT NULL CHECK (unit_price_minor >= 0),
  -- The whole discount on the line: its own plus its share of the bill discount.
  discount_minor         INTEGER NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  taxable_minor          INTEGER NOT NULL,
  total_minor            INTEGER NOT NULL,
  -- How much has been put on invoices so far (filled in when a document is converted).
  invoiced_milli         INTEGER NOT NULL DEFAULT 0 CHECK (invoiced_milli >= 0),
  UNIQUE (sales_document_id, line_number)
) STRICT;

CREATE INDEX sales_document_items_variant_id ON sales_document_items (variant_id);

CREATE TABLE sales_document_item_taxes (
  sales_document_item_id INTEGER NOT NULL REFERENCES sales_document_items (sales_document_item_id),
  tax_component_code     TEXT NOT NULL REFERENCES tax_components (tax_component_code),
  rate_bp                INTEGER NOT NULL CHECK (rate_bp BETWEEN 0 AND 10000),
  amount_minor           INTEGER NOT NULL CHECK (amount_minor >= 0),
  PRIMARY KEY (sales_document_item_id, tax_component_code)
) STRICT, WITHOUT ROWID;

CREATE INDEX sales_document_item_taxes_tax_component_code
  ON sales_document_item_taxes (tax_component_code);

-- The permissions. The codes and descriptions match src/shared/permissions.ts exactly; a test fails
-- if they drift. Managers and administrators have all three; a cashier may quote at the counter.
INSERT INTO permissions (permission_code, description) VALUES
  ('quote.manage', 'Make and change quotations'),
  ('order.manage', 'Make and change sale orders'),
  ('challan.manage', 'Make and change delivery challans');

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.role_id, v.column1
FROM roles r CROSS JOIN (VALUES ('quote.manage'), ('order.manage'), ('challan.manage')) v
WHERE r.role_code IN ('administrator', 'manager');

INSERT INTO role_permissions (role_id, permission_code)
SELECT r.role_id, 'quote.manage' FROM roles r WHERE r.role_code = 'cashier';
