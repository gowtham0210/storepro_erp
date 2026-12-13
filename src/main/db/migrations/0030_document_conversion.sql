-- Sales documents, part 2 (Phase C, M31-04 and M31-05): delivery challans take stock out, and a
-- document is put on an invoice a part at a time.
--
-- Links. `document_links` says "this much of this document line is on this invoice line". Nothing is
-- stored on the document about how much is invoiced: it is worked out from the links of invoices
-- that have not been voided (`v_sales_document_item_invoiced`). So voiding an invoice reopens the
-- document by itself. A link cannot be changed or removed.
--
-- Stock. A delivery challan moves its goods out of stock the day it is made (the goods have left the
-- shop), and a cancelled challan puts them back. An invoice made from a challan does not take that
-- quantity out again: its stock movement is the invoiced quantity less the part that came from a
-- challan. Voiding the invoice gives back only that same part, so the challan's goods stay out.
-- Quotations and sale orders move no stock; open orders only reserve it (`v_reserved_stock`).
--
-- The stock view is 0027's, with the two sale branches changed and the two challan branches added.

CREATE TABLE document_links (
  document_link_id       INTEGER PRIMARY KEY,
  sales_document_item_id INTEGER NOT NULL REFERENCES sales_document_items (sales_document_item_id),
  sale_item_id           INTEGER NOT NULL REFERENCES sale_items (sale_item_id),
  quantity_milli         INTEGER NOT NULL CHECK (quantity_milli > 0),
  UNIQUE (sales_document_item_id, sale_item_id)
) STRICT;

CREATE INDEX document_links_sale_item_id ON document_links (sale_item_id);

CREATE TRIGGER document_links_immutable_update BEFORE UPDATE ON document_links
BEGIN SELECT RAISE(ABORT, 'document_links are immutable'); END;
CREATE TRIGGER document_links_immutable_delete BEFORE DELETE ON document_links
BEGIN SELECT RAISE(ABORT, 'document_links are immutable'); END;

-- How much of each document line is on an invoice that still stands.
CREATE VIEW v_sales_document_item_invoiced AS
SELECT i.sales_document_item_id,
       coalesce(sum(l.quantity_milli), 0) AS invoiced_milli
FROM sales_document_items i
LEFT JOIN document_links l ON l.sales_document_item_id = i.sales_document_item_id
  AND NOT EXISTS (SELECT 1 FROM sale_items si JOIN sale_voids v ON v.sale_id = si.sale_id
                  WHERE si.sale_item_id = l.sale_item_id)
GROUP BY i.sales_document_item_id;

-- What open sale orders still promise to customers, per item.
CREATE VIEW v_reserved_stock AS
SELECT i.variant_id, sum(i.quantity_milli - inv.invoiced_milli) AS reserved_milli
FROM sales_document_items i
JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
JOIN v_sales_document_item_invoiced inv ON inv.sales_document_item_id = i.sales_document_item_id
WHERE d.kind = 'sale_order' AND d.status IN ('open', 'partial')
GROUP BY i.variant_id
HAVING sum(i.quantity_milli - inv.invoiced_milli) > 0;

DROP VIEW v_inventory_movements;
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
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'sale_return', r.returned_at, si.variant_id, ri.quantity_milli,
       'sale_return_item', ri.sale_return_item_id, r.return_number
FROM sale_return_items ri
JOIN sale_returns r ON r.sale_return_id = ri.sale_return_id
JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
WHERE ri.disposition = 'restock'
UNION ALL
SELECT 'sale_return', r.returned_at, ri.variant_id, ri.quantity_milli,
       'no_invoice_return_item', ri.no_invoice_return_item_id, r.return_number
FROM no_invoice_return_items ri
JOIN no_invoice_returns r ON r.no_invoice_return_id = ri.no_invoice_return_id
WHERE ri.disposition = 'restock'
UNION ALL
SELECT 'goods_receipt', g.posted_at, gi.variant_id, gi.quantity_milli,
       'goods_receipt_item', gi.goods_receipt_item_id, g.receipt_number
FROM goods_receipt_items gi JOIN goods_receipts g ON g.goods_receipt_id = gi.goods_receipt_id
WHERE g.posted_at IS NOT NULL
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
  WHERE r.reverses_supplier_credit_note_id IS NOT NULL
) t
WHERE t.stock_milli <> 0
UNION ALL
SELECT 'adjustment', a.adjusted_at, ai.variant_id, ai.quantity_delta_milli,
       'stock_adjustment_item', ai.stock_adjustment_item_id, a.adjustment_number
FROM stock_adjustment_items ai JOIN stock_adjustments a ON a.stock_adjustment_id = ai.stock_adjustment_id
UNION ALL
SELECT 'challan', d.issued_at, i.variant_id, -i.quantity_milli,
       'sales_document_item', i.sales_document_item_id, d.document_number
FROM sales_document_items i JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
WHERE d.kind = 'delivery_challan'
UNION ALL
SELECT 'challan_cancel', d.cancelled_at, i.variant_id, i.quantity_milli,
       'sales_document_item', i.sales_document_item_id, d.document_number
FROM sales_document_items i JOIN sales_documents d ON d.sales_document_id = i.sales_document_id
WHERE d.kind = 'delivery_challan' AND d.cancelled_at IS NOT NULL;
