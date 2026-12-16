-- Pack links (Task 3.1): share stock between pack sizes of the same product (e.g. 1 Box = 12 pcs).
--
-- `pack_links` points each larger pack (`variant_id`) to the smaller pack (`stock_variant_id`) that
-- holds its stock, at one level only. The five stock-moving line tables record `stock_variant_id`
-- and `pack_factor_milli` at the time of the transaction so later rate changes never alter history.
--
-- `v_inventory_movements` splits each of its 10 branches into "own stock" and "linked" halves
-- rather than using `coalesce()` on the variant or factor: `coalesce()` stops SQLite from using
-- the indexes and was measured as far too slow. `v_stock_on_hand` leaves linked packs out because
-- their stock is held in the smaller pack.

CREATE TABLE pack_links (
  variant_id       INTEGER PRIMARY KEY REFERENCES product_variants (variant_id), -- the larger pack
  stock_variant_id INTEGER NOT NULL REFERENCES product_variants (variant_id),      -- the smaller pack that holds the stock
  factor_milli     INTEGER NOT NULL CHECK (factor_milli BETWEEN 1 AND 100000000),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  CHECK (variant_id <> stock_variant_id)
) STRICT;

CREATE INDEX pack_links_stock_variant_id ON pack_links (stock_variant_id);

-- Same product, one level only, and variants on a link cannot be reassigned in place.
CREATE TRIGGER pack_links_rules_insert BEFORE INSERT ON pack_links
BEGIN
  SELECT RAISE(ABORT, 'linked pack sizes must belong to the same product')
  WHERE (SELECT product_id FROM product_variants WHERE variant_id = NEW.variant_id)
    IS NOT (SELECT product_id FROM product_variants WHERE variant_id = NEW.stock_variant_id);

  SELECT RAISE(ABORT, 'pack links allow one level only')
  WHERE EXISTS (SELECT 1 FROM pack_links WHERE variant_id = NEW.stock_variant_id)
     OR EXISTS (SELECT 1 FROM pack_links WHERE stock_variant_id = NEW.variant_id);
END;

CREATE TRIGGER pack_links_immutable_variants BEFORE UPDATE OF variant_id, stock_variant_id ON pack_links
BEGIN
  SELECT RAISE(ABORT, 'pack_links variants cannot be changed; remove the link and add it again');
END;

-- Rate and stock-holding pack saved on every line that moves or reserves stock.
ALTER TABLE sale_items ADD COLUMN stock_variant_id INTEGER REFERENCES product_variants (variant_id);
ALTER TABLE sale_items ADD COLUMN pack_factor_milli INTEGER
  CHECK ((pack_factor_milli IS NULL) = (stock_variant_id IS NULL) AND (pack_factor_milli IS NULL OR pack_factor_milli > 0));
CREATE INDEX sale_items_stock_variant_id ON sale_items (stock_variant_id) WHERE stock_variant_id IS NOT NULL;

ALTER TABLE goods_receipt_items ADD COLUMN stock_variant_id INTEGER REFERENCES product_variants (variant_id);
ALTER TABLE goods_receipt_items ADD COLUMN pack_factor_milli INTEGER
  CHECK ((pack_factor_milli IS NULL) = (stock_variant_id IS NULL) AND (pack_factor_milli IS NULL OR pack_factor_milli > 0));
CREATE INDEX goods_receipt_items_stock_variant_id ON goods_receipt_items (stock_variant_id) WHERE stock_variant_id IS NOT NULL;

ALTER TABLE stock_adjustment_items ADD COLUMN stock_variant_id INTEGER REFERENCES product_variants (variant_id);
ALTER TABLE stock_adjustment_items ADD COLUMN pack_factor_milli INTEGER
  CHECK ((pack_factor_milli IS NULL) = (stock_variant_id IS NULL) AND (pack_factor_milli IS NULL OR pack_factor_milli > 0));
CREATE INDEX stock_adjustment_items_stock_variant_id ON stock_adjustment_items (stock_variant_id) WHERE stock_variant_id IS NOT NULL;

ALTER TABLE sales_document_items ADD COLUMN stock_variant_id INTEGER REFERENCES product_variants (variant_id);
ALTER TABLE sales_document_items ADD COLUMN pack_factor_milli INTEGER
  CHECK ((pack_factor_milli IS NULL) = (stock_variant_id IS NULL) AND (pack_factor_milli IS NULL OR pack_factor_milli > 0));
CREATE INDEX sales_document_items_stock_variant_id ON sales_document_items (stock_variant_id) WHERE stock_variant_id IS NOT NULL;

ALTER TABLE no_invoice_return_items ADD COLUMN stock_variant_id INTEGER REFERENCES product_variants (variant_id);
ALTER TABLE no_invoice_return_items ADD COLUMN pack_factor_milli INTEGER
  CHECK ((pack_factor_milli IS NULL) = (stock_variant_id IS NULL) AND (pack_factor_milli IS NULL OR pack_factor_milli > 0));
CREATE INDEX no_invoice_return_items_stock_variant_id ON no_invoice_return_items (stock_variant_id) WHERE stock_variant_id IS NOT NULL;

-- Rebuild the stock, parity and reservation views for linked packs.
DROP VIEW v_serial_stock_parity;
DROP VIEW v_stock_on_hand;
DROP VIEW v_inventory_movements;
DROP VIEW v_reserved_stock;

-- Own-stock branches first, then linked-pack branches (no coalesce() so SQLite uses the indexes).
CREATE VIEW v_inventory_movements AS
SELECT t.movement_type, t.occurred_at, t.variant_id, -t.stock_milli AS quantity_delta_milli,
       t.source_table, t.source_id, t.document_number
FROM (
  SELECT 'sale' AS movement_type, s.completed_at AS occurred_at, si.variant_id,
         si.quantity_milli - coalesce((
           SELECT sum(l.quantity_milli) FROM document_links l
           JOIN sales_document_items di ON di.sales_document_item_id = l.sales_document_item_id
           JOIN sales_documents d ON d.sales_document_id = di.sales_document_id
           WHERE l.sale_item_id = si.sale_item_id AND d.kind = 'delivery_challan'), 0) AS stock_milli,
         'sale_item' AS source_table, si.sale_item_id AS source_id, s.invoice_number AS document_number
  FROM sale_items si JOIN sales s ON s.sale_id = si.sale_id
  WHERE si.stock_variant_id IS NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'sale_void', t.voided_at, t.variant_id, t.stock_milli,
       'sale_item', t.sale_item_id, t.invoice_number
FROM (
  SELECT v.voided_at, si.variant_id, si.sale_item_id, s.invoice_number,
         si.quantity_milli - coalesce((
           SELECT sum(l.quantity_milli) FROM document_links l
           JOIN sales_document_items di ON di.sales_document_item_id = l.sales_document_item_id
           JOIN sales_documents d ON d.sales_document_id = di.sales_document_id
           WHERE l.sale_item_id = si.sale_item_id AND d.kind = 'delivery_challan'), 0) AS stock_milli
  FROM sale_voids v JOIN sales s ON s.sale_id = v.sale_id JOIN sale_items si ON si.sale_id = v.sale_id
  WHERE si.stock_variant_id IS NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'sale_return', r.returned_at, si.variant_id, ri.quantity_milli,
       'sale_return_item', ri.sale_return_item_id, r.return_number
FROM sale_return_items ri
JOIN sale_returns r ON r.sale_return_id = ri.sale_return_id
JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
WHERE ri.disposition = 'restock' AND si.stock_variant_id IS NULL
UNION ALL
SELECT 'sale_return', r.returned_at, ri.variant_id, ri.quantity_milli,
       'no_invoice_return_item', ri.no_invoice_return_item_id, r.return_number
FROM no_invoice_return_items ri
JOIN no_invoice_returns r ON r.no_invoice_return_id = ri.no_invoice_return_id
WHERE ri.disposition = 'restock' AND ri.stock_variant_id IS NULL
UNION ALL
SELECT 'goods_receipt', g.posted_at, gi.variant_id, gi.quantity_milli,
       'goods_receipt_item', gi.goods_receipt_item_id, g.receipt_number
FROM goods_receipt_items gi JOIN goods_receipts g ON g.goods_receipt_id = gi.goods_receipt_id
WHERE g.posted_at IS NOT NULL AND gi.stock_variant_id IS NULL
UNION ALL
SELECT 'purchase_return', t.issued_at, t.variant_id, -t.stock_milli,
       'supplier_credit_note_item', t.supplier_credit_note_item_id, t.credit_note_number
FROM (
  SELECT n.issued_at, gi.variant_id, i.supplier_credit_note_item_id, n.credit_note_number,
         i.quantity_milli - 1000 * (SELECT count(*) FROM serial_events e
                                    WHERE e.supplier_credit_note_item_id = i.supplier_credit_note_item_id
                                      AND e.event_type = 'FAULTY_TO_SUPPLIER') AS stock_milli
  FROM supplier_credit_note_items i
  JOIN supplier_credit_notes n ON n.supplier_credit_note_id = i.supplier_credit_note_id
  JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
  WHERE gi.stock_variant_id IS NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'purchase_return_void', t.occurred_at, t.variant_id, t.stock_milli,
       'supplier_credit_note_item', t.supplier_credit_note_item_id, t.credit_note_number
FROM (
  SELECT r.occurred_at, gi.variant_id, i.supplier_credit_note_item_id, n.credit_note_number,
         i.quantity_milli - 1000 * (SELECT count(*) FROM serial_events e
                                    WHERE e.supplier_credit_note_item_id = i.supplier_credit_note_item_id
                                      AND e.event_type = 'FAULTY_TO_SUPPLIER') AS stock_milli
  FROM supplier_ledger_entries r
  JOIN supplier_credit_notes n ON n.supplier_credit_note_id = r.reverses_supplier_credit_note_id
  JOIN supplier_credit_note_items i ON i.supplier_credit_note_id = n.supplier_credit_note_id
  JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
  WHERE r.reverses_supplier_credit_note_id IS NOT NULL AND gi.stock_variant_id IS NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'adjustment', a.adjusted_at, ai.variant_id, ai.quantity_delta_milli,
       'stock_adjustment_item', ai.stock_adjustment_item_id, a.adjustment_number
FROM stock_adjustment_items ai JOIN stock_adjustments a ON a.stock_adjustment_id = ai.stock_adjustment_id
WHERE ai.stock_variant_id IS NULL
UNION ALL
SELECT 'challan', d.issued_at, i.variant_id, -i.quantity_milli,
       'sales_document_item', i.sales_document_item_id, d.document_number
FROM sales_document_items i JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
WHERE d.kind = 'delivery_challan' AND i.stock_variant_id IS NULL
UNION ALL
SELECT 'challan_cancel', d.cancelled_at, i.variant_id, i.quantity_milli,
       'sales_document_item', i.sales_document_item_id, d.document_number
FROM sales_document_items i JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
WHERE d.kind = 'delivery_challan' AND d.cancelled_at IS NOT NULL AND i.stock_variant_id IS NULL
UNION ALL
SELECT t.movement_type, t.occurred_at, t.variant_id, -t.stock_milli * t.factor_milli / 1000,
       t.source_table, t.source_id, t.document_number
FROM (
  SELECT 'sale' AS movement_type, s.completed_at AS occurred_at,
         si.stock_variant_id AS variant_id, si.pack_factor_milli AS factor_milli,
         si.quantity_milli - coalesce((
           SELECT sum(l.quantity_milli) FROM document_links l
           JOIN sales_document_items di ON di.sales_document_item_id = l.sales_document_item_id
           JOIN sales_documents d ON d.sales_document_id = di.sales_document_id
           WHERE l.sale_item_id = si.sale_item_id AND d.kind = 'delivery_challan'), 0) AS stock_milli,
         'sale_item' AS source_table, si.sale_item_id AS source_id, s.invoice_number AS document_number
  FROM sale_items si JOIN sales s ON s.sale_id = si.sale_id
  WHERE si.stock_variant_id IS NOT NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'sale_void', t.voided_at, t.variant_id, t.stock_milli * t.factor_milli / 1000,
       'sale_item', t.sale_item_id, t.invoice_number
FROM (
  SELECT v.voided_at, si.stock_variant_id AS variant_id, si.pack_factor_milli AS factor_milli,
         si.sale_item_id, s.invoice_number,
         si.quantity_milli - coalesce((
           SELECT sum(l.quantity_milli) FROM document_links l
           JOIN sales_document_items di ON di.sales_document_item_id = l.sales_document_item_id
           JOIN sales_documents d ON d.sales_document_id = di.sales_document_id
           WHERE l.sale_item_id = si.sale_item_id AND d.kind = 'delivery_challan'), 0) AS stock_milli
  FROM sale_voids v JOIN sales s ON s.sale_id = v.sale_id JOIN sale_items si ON si.sale_id = v.sale_id
  WHERE si.stock_variant_id IS NOT NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'sale_return', r.returned_at, si.stock_variant_id, ri.quantity_milli * si.pack_factor_milli / 1000,
       'sale_return_item', ri.sale_return_item_id, r.return_number
FROM sale_return_items ri
JOIN sale_returns r ON r.sale_return_id = ri.sale_return_id
JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
WHERE ri.disposition = 'restock' AND si.stock_variant_id IS NOT NULL
UNION ALL
SELECT 'sale_return', r.returned_at, ri.stock_variant_id, ri.quantity_milli * ri.pack_factor_milli / 1000,
       'no_invoice_return_item', ri.no_invoice_return_item_id, r.return_number
FROM no_invoice_return_items ri
JOIN no_invoice_returns r ON r.no_invoice_return_id = ri.no_invoice_return_id
WHERE ri.disposition = 'restock' AND ri.stock_variant_id IS NOT NULL
UNION ALL
SELECT 'goods_receipt', g.posted_at, gi.stock_variant_id, gi.quantity_milli * gi.pack_factor_milli / 1000,
       'goods_receipt_item', gi.goods_receipt_item_id, g.receipt_number
FROM goods_receipt_items gi JOIN goods_receipts g ON g.goods_receipt_id = gi.goods_receipt_id
WHERE g.posted_at IS NOT NULL AND gi.stock_variant_id IS NOT NULL
UNION ALL
SELECT 'purchase_return', t.issued_at, t.variant_id, -t.stock_milli * t.factor_milli / 1000,
       'supplier_credit_note_item', t.supplier_credit_note_item_id, t.credit_note_number
FROM (
  SELECT n.issued_at, gi.stock_variant_id AS variant_id, gi.pack_factor_milli AS factor_milli,
         i.supplier_credit_note_item_id, n.credit_note_number,
         i.quantity_milli - 1000 * (SELECT count(*) FROM serial_events e
                                    WHERE e.supplier_credit_note_item_id = i.supplier_credit_note_item_id
                                      AND e.event_type = 'FAULTY_TO_SUPPLIER') AS stock_milli
  FROM supplier_credit_note_items i
  JOIN supplier_credit_notes n ON n.supplier_credit_note_id = i.supplier_credit_note_id
  JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
  WHERE gi.stock_variant_id IS NOT NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'purchase_return_void', t.occurred_at, t.variant_id, t.stock_milli * t.factor_milli / 1000,
       'supplier_credit_note_item', t.supplier_credit_note_item_id, t.credit_note_number
FROM (
  SELECT r.occurred_at, gi.stock_variant_id AS variant_id, gi.pack_factor_milli AS factor_milli,
         i.supplier_credit_note_item_id, n.credit_note_number,
         i.quantity_milli - 1000 * (SELECT count(*) FROM serial_events e
                                    WHERE e.supplier_credit_note_item_id = i.supplier_credit_note_item_id
                                      AND e.event_type = 'FAULTY_TO_SUPPLIER') AS stock_milli
  FROM supplier_ledger_entries r
  JOIN supplier_credit_notes n ON n.supplier_credit_note_id = r.reverses_supplier_credit_note_id
  JOIN supplier_credit_note_items i ON i.supplier_credit_note_id = n.supplier_credit_note_id
  JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
  WHERE r.reverses_supplier_credit_note_id IS NOT NULL AND gi.stock_variant_id IS NOT NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'adjustment', a.adjusted_at, ai.stock_variant_id, ai.quantity_delta_milli * ai.pack_factor_milli / 1000,
       'stock_adjustment_item', ai.stock_adjustment_item_id, a.adjustment_number
FROM stock_adjustment_items ai JOIN stock_adjustments a ON a.stock_adjustment_id = ai.stock_adjustment_id
WHERE ai.stock_variant_id IS NOT NULL
UNION ALL
SELECT 'challan', d.issued_at, i.stock_variant_id, -i.quantity_milli * i.pack_factor_milli / 1000,
       'sales_document_item', i.sales_document_item_id, d.document_number
FROM sales_document_items i JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
WHERE d.kind = 'delivery_challan' AND i.stock_variant_id IS NOT NULL
UNION ALL
SELECT 'challan_cancel', d.cancelled_at, i.stock_variant_id, i.quantity_milli * i.pack_factor_milli / 1000,
       'sales_document_item', i.sales_document_item_id, d.document_number
FROM sales_document_items i JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
WHERE d.kind = 'delivery_challan' AND d.cancelled_at IS NOT NULL AND i.stock_variant_id IS NOT NULL;

CREATE VIEW v_stock_on_hand AS
SELECT v.variant_id, coalesce(sum(m.quantity_delta_milli), 0) AS on_hand_milli
FROM product_variants v
JOIN products p ON p.product_id = v.product_id
LEFT JOIN v_inventory_movements m ON m.variant_id = v.variant_id
WHERE p.tracks_inventory = 1
  AND NOT EXISTS (SELECT 1 FROM pack_links l WHERE l.variant_id = v.variant_id)
GROUP BY v.variant_id;

CREATE VIEW v_serial_stock_parity AS
SELECT t.variant_id, t.on_hand_milli, 1000 * coalesce(n.in_stock, 0) AS serial_milli
FROM v_stock_on_hand t
JOIN product_variants v ON v.variant_id = t.variant_id
JOIN serial_settings ss ON ss.product_id = v.product_id AND ss.tracks_serials = 1
LEFT JOIN (SELECT u.variant_id, count(*) AS in_stock
           FROM serial_units u JOIN v_serial_status st ON st.serial_unit_id = u.serial_unit_id
           WHERE st.status = 'IN_STOCK'
           GROUP BY u.variant_id) n ON n.variant_id = t.variant_id
WHERE t.on_hand_milli <> 1000 * coalesce(n.in_stock, 0);

-- An open order has not moved any stock yet, so it follows the link as it is now, also when the
-- order was written before the packs were linked.
CREATE VIEW v_reserved_stock AS
SELECT t.variant_id, sum(t.reserved_milli) AS reserved_milli
FROM (
  SELECT CASE WHEN k.variant_id IS NULL THEN i.variant_id ELSE k.stock_variant_id END AS variant_id,
         CASE WHEN k.variant_id IS NULL THEN i.quantity_milli - inv.invoiced_milli
              ELSE (i.quantity_milli - inv.invoiced_milli) * k.factor_milli / 1000 END AS reserved_milli
  FROM sales_document_items i
  JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
  JOIN v_sales_document_item_invoiced inv ON inv.sales_document_item_id = i.sales_document_item_id
  LEFT JOIN pack_links k ON k.variant_id = i.variant_id
  WHERE d.kind = 'sale_order' AND d.status IN ('open', 'partial')
) t
GROUP BY t.variant_id
HAVING sum(t.reserved_milli) > 0;
