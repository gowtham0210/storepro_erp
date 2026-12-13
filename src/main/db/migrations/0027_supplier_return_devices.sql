-- Release 1.2.2, M15-20: devices go back to the supplier on a purchase return (D5).
--
-- Until now a purchase return took its whole quantity out of stock through v_inventory_movements
-- (0020). That is right for goods that are on the shelf, and for a device that is IN_STOCK. A device
-- that is FAULTY was never counted back into stock (RETURNED_FAULTY adds nothing), so taking it out
-- again would lower stock a second time and v_serial_stock_parity would no longer be empty.
--
-- The two purchase return branches of the stock view now leave out the faulty devices of each line:
--
--     movement = -(line quantity - 1000 x the line's FAULTY_TO_SUPPLIER devices)
--
-- A line of a product that does not track serial numbers has no such events, so nothing changes for
-- it, and no existing row changes meaning (the 1.2.2 migration 0025 wrote none of these events). A
-- line whose devices were all faulty moves nothing and is left out of the view. Reversing the note
-- puts back the same amount: the in-stock devices come back to IN_STOCK (+1 each, written by the
-- reversal) and the faulty ones to FAULTY (+0).
--
-- Everything else in the view is copied from 0020 word for word.

DROP VIEW v_inventory_movements;
CREATE VIEW v_inventory_movements AS
SELECT 'sale' AS movement_type, s.completed_at AS occurred_at, si.variant_id,
       -si.quantity_milli AS quantity_delta_milli,
       'sale_item' AS source_table, si.sale_item_id AS source_id, s.invoice_number AS document_number
FROM sale_items si JOIN sales s ON s.sale_id = si.sale_id
UNION ALL
SELECT 'sale_void', v.voided_at, si.variant_id, si.quantity_milli,
       'sale_item', si.sale_item_id, s.invoice_number
FROM sale_voids v JOIN sales s ON s.sale_id = v.sale_id JOIN sale_items si ON si.sale_id = v.sale_id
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
FROM stock_adjustment_items ai JOIN stock_adjustments a ON a.stock_adjustment_id = ai.stock_adjustment_id;
