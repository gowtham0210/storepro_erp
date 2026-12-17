import type {
  SupplierCreditNoteAllocation,
  SupplierCreditNoteKind,
  SupplierCreditNoteLine,
  SupplierCreditNoteReversal,
  SupplierReturnableLine
} from '@shared/ipc/contract'
import type { SupplierReturnBill, SupplierReturnBillLine } from '@shared/purchaseBill'
import { onHandMilli, withPackStock } from '../catalog/packStock'
import { itemName } from '../catalog/productRepository'
import { Repository } from '../db/repository'

export interface CreditNoteRow {
  supplierCreditNoteId: number
  creditNoteNumber: string
  kind: SupplierCreditNoteKind
  supplierId: number
  supplierName: string
  issuedAt: number
  supplierReference: string | null
  reason: string | null
  totalMinor: number
  allocatedMinor: number
  availableMinor: number
  reversed: boolean
  recordedAt: number
  recordedByName: string
}

type RawNote = Omit<CreditNoteRow, 'kind' | 'reversed'> & { isReturn: number; reversed: number }

const NOTE_SELECT = `
  SELECT n.supplier_credit_note_id AS supplierCreditNoteId, n.credit_note_number AS creditNoteNumber,
         n.supplier_id AS supplierId, s.name AS supplierName, n.issued_at AS issuedAt,
         n.supplier_reference AS supplierReference, n.reason,
         v.total_minor AS totalMinor, v.allocated_minor AS allocatedMinor,
         v.available_minor AS availableMinor, v.reversed, v.is_return AS isReturn,
         n.recorded_at AS recordedAt, u.display_name AS recordedByName
  FROM supplier_credit_notes n
  JOIN v_supplier_credit_notes v ON v.supplier_credit_note_id = n.supplier_credit_note_id
  JOIN suppliers s ON s.supplier_id = n.supplier_id
  JOIN users u ON u.user_id = n.recorded_by_user_id`

function toNote(row: RawNote): CreditNoteRow {
  const { isReturn, reversed, ...rest } = row
  return { ...rest, kind: isReturn === 1 ? 'return' : 'credit_note', reversed: reversed === 1 }
}

/** The goods a purchase return takes out of one bill line. */
export interface ReturnableItemRow {
  goodsReceiptItemId: number
  goodsReceiptId: number
  supplierId: number
  variantId: number
  quantityMilli: number
  unitCostMinor: number
  gstRateBp: number | null
  returnedMilli: number
  creditedGoodsMinor: number
  creditedGstMinor: number
  tracksInventory: boolean
  allowsFraction: boolean
  name: string
  onHandMilli: number | null
}

/**
 * Goods sent back to suppliers and supplier credit notes (M15-13, M15-14).
 * A note and its lines are never edited; a note is undone by a reversal in
 * the supplier ledger (migration 0009), and the stock and balance follow from
 * the views in migration 0020.
 */
export class SupplierReturnRepository extends Repository {
  // ---- What can go back ---------------------------------------------------

  /** Lines of a supplier's posted bills, with what has gone back and what is on the shelf. */
  listReturnable(supplierId: number, goodsReceiptId: number | null): SupplierReturnableLine[] {
    const rows = this.db.all<{
      goodsReceiptItemId: number
      goodsReceiptId: number
      receiptNumber: string
      supplierInvoiceNumber: string | null
      billIncludesGst: number
      billTotalMinor: number
      variantId: number
      productName: string
      variantName: string | null
      sku: string
      unitCode: string
      allowsFraction: number
      unitCostMinor: number
      gstRateBp: number | null
      receivedMilli: number
      returnedMilli: number
      creditedGoodsMinor: number
      creditedGstMinor: number
      tracksInventory: number
      onHandMilli: number | null
      packFactorMilli: number | null
      stockUnitCode: string | null
    }>(
      `SELECT gi.goods_receipt_item_id AS goodsReceiptItemId, g.goods_receipt_id AS goodsReceiptId,
              g.receipt_number AS receiptNumber, g.supplier_invoice_number AS supplierInvoiceNumber,
              g.total_includes_gst AS billIncludesGst, gt.total_minor AS billTotalMinor,
              gi.variant_id AS variantId, p.name AS productName, v.variant_name AS variantName,
              v.sku, v.unit_code AS unitCode, u.allows_fraction AS allowsFraction,
              gi.unit_cost_minor AS unitCostMinor, gi.gst_rate_bp AS gstRateBp,
              gi.quantity_milli AS receivedMilli,
              coalesce(lc.returnedMilli, 0) AS returnedMilli,
              coalesce(lc.creditedGoodsMinor, 0) AS creditedGoodsMinor,
              coalesce(lc.creditedGstMinor, 0) AS creditedGstMinor,
              p.tracks_inventory AS tracksInventory,
              (SELECT h.on_hand_milli FROM v_stock_on_hand h
               WHERE h.variant_id = gi.variant_id) AS onHandMilli,
              gi.pack_factor_milli AS packFactorMilli,
              sv.unit_code AS stockUnitCode
       FROM goods_receipt_items gi
       JOIN goods_receipts g ON g.goods_receipt_id = gi.goods_receipt_id
       JOIN v_goods_receipt_totals gt ON gt.goods_receipt_id = g.goods_receipt_id
       JOIN product_variants v ON v.variant_id = gi.variant_id
       JOIN products p ON p.product_id = v.product_id
       JOIN units u ON u.unit_code = v.unit_code
       LEFT JOIN product_variants sv ON sv.variant_id = gi.stock_variant_id
       LEFT JOIN (
         SELECT i.goods_receipt_item_id,
                sum(i.quantity_milli) AS returnedMilli,
                sum(i.credit_amount_minor - i.gst_minor) AS creditedGoodsMinor,
                sum(i.gst_minor) AS creditedGstMinor
         FROM supplier_credit_note_items i
         JOIN goods_receipt_items gi2 ON gi2.goods_receipt_item_id = i.goods_receipt_item_id
         JOIN goods_receipts g2 ON g2.goods_receipt_id = gi2.goods_receipt_id
         WHERE g2.supplier_id = ?
           AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries r
                           WHERE r.reverses_supplier_credit_note_id = i.supplier_credit_note_id)
         GROUP BY i.goods_receipt_item_id
       ) lc ON lc.goods_receipt_item_id = gi.goods_receipt_item_id
       WHERE g.supplier_id = ? AND g.posted_at IS NOT NULL
         ${goodsReceiptId === null ? '' : 'AND g.goods_receipt_id = ?'}
       ORDER BY g.posted_at DESC, g.goods_receipt_id DESC, gi.line_number`,
      goodsReceiptId === null ? [supplierId, supplierId] : [supplierId, supplierId, goodsReceiptId]
    )
    const resolved = rows.map((row) => ({
      ...row,
      // v_stock_on_hand omits linked packs; seed tracked rows with 0 so withPackStock updates them.
      onHandMilli: row.tracksInventory === 1 ? (row.onHandMilli ?? 0) : null
    }))
    withPackStock(
      this.db,
      resolved,
      (row) => ({ variantId: row.variantId, onHandMilli: row.onHandMilli }),
      (row, onHand) => {
        row.onHandMilli = onHand
      }
    )
    const billCreditedByReceipt = new Map<number, number>()
    for (const row of resolved) {
      billCreditedByReceipt.set(
        row.goodsReceiptId,
        (billCreditedByReceipt.get(row.goodsReceiptId) ?? 0) +
          row.creditedGoodsMinor +
          row.creditedGstMinor
      )
    }
    return resolved.map((row) => {
      const left = row.receivedMilli - row.returnedMilli
      return {
        goodsReceiptItemId: row.goodsReceiptItemId,
        goodsReceiptId: row.goodsReceiptId,
        receiptNumber: row.receiptNumber,
        supplierInvoiceNumber: row.supplierInvoiceNumber,
        variantId: row.variantId,
        name: itemName(row.productName, row.variantName),
        sku: row.sku,
        unitCode: row.unitCode,
        allowsFraction: row.allowsFraction === 1,
        unitCostMinor: row.unitCostMinor,
        gstRateBp: row.gstRateBp,
        receivedMilli: row.receivedMilli,
        returnedMilli: row.returnedMilli,
        creditedGoodsMinor: row.creditedGoodsMinor,
        creditedGstMinor: row.creditedGstMinor,
        billTotalMinor: row.billTotalMinor,
        billCreditedMinor: billCreditedByReceipt.get(row.goodsReceiptId) ?? 0,
        billIncludesGst: row.billIncludesGst === 1,
        onHandMilli: row.onHandMilli,
        returnableMilli: Math.max(
          0,
          row.onHandMilli === null ? left : Math.min(left, row.onHandMilli)
        ),
        ...(row.packFactorMilli !== null && row.stockUnitCode !== null
          ? { pack: { factorMilli: row.packFactorMilli, stockUnitCode: row.stockUnitCode } }
          : {}),
        // Filled in by the service when Electronics is on and the item tracks serial numbers.
        devices: null
      }
    })
  }

  /** One posted bill's total, GST flag and lines with returned and credited amounts so far. */
  findBillForReturn(goodsReceiptId: number): SupplierReturnBill | null {
    const header = this.db.get<{ totalMinor: number; includesGst: number }>(
      `SELECT gt.total_minor AS totalMinor, g.total_includes_gst AS includesGst
       FROM goods_receipts g
       JOIN v_goods_receipt_totals gt ON gt.goods_receipt_id = g.goods_receipt_id
       WHERE g.goods_receipt_id = ? AND g.posted_at IS NOT NULL`,
      [goodsReceiptId]
    )
    if (!header) return null
    const lines = this.db.all<SupplierReturnBillLine>(
      `SELECT gi.goods_receipt_item_id AS goodsReceiptItemId,
              gi.quantity_milli AS receivedMilli,
              coalesce(lc.returnedMilli, 0) AS returnedMilli,
              gi.unit_cost_minor AS unitCostMinor,
              gi.gst_rate_bp AS gstRateBp,
              coalesce(lc.creditedGoodsMinor, 0) AS creditedGoodsMinor,
              coalesce(lc.creditedGstMinor, 0) AS creditedGstMinor
       FROM goods_receipt_items gi
       LEFT JOIN (
         SELECT i.goods_receipt_item_id,
                sum(i.quantity_milli) AS returnedMilli,
                sum(i.credit_amount_minor - i.gst_minor) AS creditedGoodsMinor,
                sum(i.gst_minor) AS creditedGstMinor
         FROM supplier_credit_note_items i
         JOIN goods_receipt_items gi2 ON gi2.goods_receipt_item_id = i.goods_receipt_item_id
         WHERE gi2.goods_receipt_id = ?
           AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries r
                           WHERE r.reverses_supplier_credit_note_id = i.supplier_credit_note_id)
         GROUP BY i.goods_receipt_item_id
       ) lc ON lc.goods_receipt_item_id = gi.goods_receipt_item_id
       WHERE gi.goods_receipt_id = ?
       ORDER BY gi.line_number`,
      [goodsReceiptId, goodsReceiptId]
    )
    const creditedMinor = lines.reduce(
      (sum, line) => sum + line.creditedGoodsMinor + line.creditedGstMinor,
      0
    )
    return {
      totalMinor: header.totalMinor,
      includesGst: header.includesGst === 1,
      creditedMinor,
      lines
    }
  }

  findReturnableItem(goodsReceiptItemId: number): ReturnableItemRow | null {
    const row = this.db.get<
      Omit<ReturnableItemRow, 'tracksInventory' | 'allowsFraction' | 'name'> & {
        tracks: number
        fraction: number
        productName: string
        variantName: string | null
      }
    >(
      `SELECT gi.goods_receipt_item_id AS goodsReceiptItemId, gi.goods_receipt_id AS goodsReceiptId,
              g.supplier_id AS supplierId, gi.variant_id AS variantId,
              gi.quantity_milli AS quantityMilli, gi.unit_cost_minor AS unitCostMinor,
              gi.gst_rate_bp AS gstRateBp,
              coalesce(lc.returnedMilli, 0) AS returnedMilli,
              coalesce(lc.creditedGoodsMinor, 0) AS creditedGoodsMinor,
              coalesce(lc.creditedGstMinor, 0) AS creditedGstMinor,
              p.tracks_inventory AS tracks,
              un.allows_fraction AS fraction, p.name AS productName, v.variant_name AS variantName,
              (SELECT h.on_hand_milli FROM v_stock_on_hand h
               WHERE h.variant_id = gi.variant_id) AS onHandMilli
       FROM goods_receipt_items gi
       JOIN goods_receipts g ON g.goods_receipt_id = gi.goods_receipt_id
       JOIN product_variants v ON v.variant_id = gi.variant_id
       JOIN products p ON p.product_id = v.product_id
       JOIN units un ON un.unit_code = v.unit_code
       LEFT JOIN (
         SELECT i.goods_receipt_item_id,
                sum(i.quantity_milli) AS returnedMilli,
                sum(i.credit_amount_minor - i.gst_minor) AS creditedGoodsMinor,
                sum(i.gst_minor) AS creditedGstMinor
         FROM supplier_credit_note_items i
         WHERE i.goods_receipt_item_id = ?
           AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries r
                           WHERE r.reverses_supplier_credit_note_id = i.supplier_credit_note_id)
         GROUP BY i.goods_receipt_item_id
       ) lc ON lc.goods_receipt_item_id = gi.goods_receipt_item_id
       WHERE gi.goods_receipt_item_id = ? AND g.posted_at IS NOT NULL`,
      [goodsReceiptItemId, goodsReceiptItemId]
    )
    if (!row) return null
    const { tracks, fraction, productName, variantName, ...rest } = row
    const tracksInventory = tracks === 1
    return {
      ...rest,
      onHandMilli:
        tracksInventory && rest.onHandMilli === null
          ? onHandMilli(this.db, rest.variantId)
          : rest.onHandMilli,
      tracksInventory,
      allowsFraction: fraction === 1,
      name: itemName(productName, variantName)
    }
  }

  /** What is on the shelf now for an item whose stock is tracked; null when it is not tracked. */
  onHand(variantId: number): number | null {
    const row = this.db.get<{ n: number }>(
      'SELECT on_hand_milli AS n FROM v_stock_on_hand WHERE variant_id = ?',
      [variantId]
    )
    if (row !== undefined) return row.n
    const tracked = this.db.get<{ tracks_inventory: number }>(
      `SELECT p.tracks_inventory
       FROM product_variants v
       JOIN products p ON p.product_id = v.product_id
       WHERE v.variant_id = ?`,
      [variantId]
    )
    return tracked?.tracks_inventory === 1 ? onHandMilli(this.db, variantId) : null
  }

  // ---- Notes ----------------------------------------------------------------

  findIdByRequestKey(requestKey: string): number | null {
    return (
      this.db.get<{ id: number }>(
        'SELECT supplier_credit_note_id AS id FROM supplier_credit_notes WHERE request_key = ?',
        [requestKey]
      )?.id ?? null
    )
  }

  find(supplierCreditNoteId: number): CreditNoteRow | null {
    const row = this.db.get<RawNote>(`${NOTE_SELECT} WHERE n.supplier_credit_note_id = ?`, [
      supplierCreditNoteId
    ])
    return row ? toNote(row) : null
  }

  /** A supplier's notes, newest first. */
  list(
    supplierId: number,
    page: { limit: number; offset: number }
  ): { items: CreditNoteRow[]; total: number } {
    const total =
      this.db.get<{ n: number }>(
        'SELECT count(*) AS n FROM supplier_credit_notes WHERE supplier_id = ?',
        [supplierId]
      )?.n ?? 0
    const rows = this.db.all<RawNote>(
      `${NOTE_SELECT} WHERE n.supplier_id = ?
       ORDER BY n.issued_at DESC, n.supplier_credit_note_id DESC
       LIMIT ? OFFSET ?`,
      [supplierId, page.limit, page.offset]
    )
    return { items: rows.map(toNote), total }
  }

  insertNote(note: {
    requestKey: string
    isReturn: boolean
    supplierId: number
    issuedAt: number
    supplierReference: string | null
    reason: string
    userId: number
  }): number {
    const number = this.nextDocumentNumber(
      note.isReturn ? 'purchase_return' : 'supplier_credit_note',
      (candidate) =>
        this.db.get('SELECT 1 FROM supplier_credit_notes WHERE credit_note_number = ?', [
          candidate
        ]) !== undefined
    )
    return this.insert('supplier_credit_notes', {
      credit_note_number: number,
      request_key: note.requestKey,
      supplier_id: note.supplierId,
      issued_at: note.issuedAt,
      supplier_reference: note.supplierReference,
      reason: note.reason,
      recorded_by_user_id: note.userId,
      recorded_at: this.now()
    })
  }

  /** Goods sent back: the line names the bill line and quantity; the credit includes GST when applicable. */
  insertGoodsLine(line: {
    supplierCreditNoteId: number
    lineNumber: number
    goodsReceiptItemId: number
    quantityMilli: number
    creditAmountMinor: number
    gstMinor: number
  }): number {
    return this.insert('supplier_credit_note_items', {
      supplier_credit_note_id: line.supplierCreditNoteId,
      line_number: line.lineNumber,
      goods_receipt_item_id: line.goodsReceiptItemId,
      quantity_milli: line.quantityMilli,
      credit_amount_minor: line.creditAmountMinor,
      gst_minor: line.gstMinor
    })
  }

  /** An amount with a description, for a credit with no goods. */
  insertAmountLine(line: {
    supplierCreditNoteId: number
    lineNumber: number
    description: string
    creditAmountMinor: number
  }): number {
    return this.insert('supplier_credit_note_items', {
      supplier_credit_note_id: line.supplierCreditNoteId,
      line_number: line.lineNumber,
      description: line.description,
      credit_amount_minor: line.creditAmountMinor
    })
  }

  /** The items whose goods are on a credit note (none for a note that has no goods). */
  goodsVariantIds(supplierCreditNoteId: number): number[] {
    return this.db
      .all<{ variant_id: number }>(
        `SELECT DISTINCT gi.variant_id
         FROM supplier_credit_note_items i
         JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
         WHERE i.supplier_credit_note_id = ?`,
        [supplierCreditNoteId]
      )
      .map((r) => r.variant_id)
  }

  /** The goods lines of a note: where each came from, for the serial numbers that go with them. */
  goodsLines(supplierCreditNoteId: number): {
    supplierCreditNoteItemId: number
    lineNumber: number
    goodsReceiptItemId: number
    variantId: number
    quantityMilli: number
  }[] {
    return this.db.all(
      `SELECT i.supplier_credit_note_item_id AS supplierCreditNoteItemId, i.line_number AS lineNumber,
              i.goods_receipt_item_id AS goodsReceiptItemId, gi.variant_id AS variantId,
              i.quantity_milli AS quantityMilli
       FROM supplier_credit_note_items i
       JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
       WHERE i.supplier_credit_note_id = ?
       ORDER BY i.line_number`,
      [supplierCreditNoteId]
    )
  }

  listLines(supplierCreditNoteId: number): SupplierCreditNoteLine[] {
    const rows = this.db.all<{
      lineNumber: number
      description: string | null
      productName: string | null
      variantName: string | null
      quantityMilli: number | null
      unitCode: string | null
      unitCostMinor: number | null
      receiptNumber: string | null
      amountMinor: number
      gstMinor: number
    }>(
      `SELECT i.line_number AS lineNumber, i.description, p.name AS productName,
              v.variant_name AS variantName, i.quantity_milli AS quantityMilli,
              v.unit_code AS unitCode, gi.unit_cost_minor AS unitCostMinor,
              g.receipt_number AS receiptNumber, i.credit_amount_minor AS amountMinor,
              i.gst_minor AS gstMinor
       FROM supplier_credit_note_items i
       LEFT JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = i.goods_receipt_item_id
       LEFT JOIN goods_receipts g ON g.goods_receipt_id = gi.goods_receipt_id
       LEFT JOIN product_variants v ON v.variant_id = gi.variant_id
       LEFT JOIN products p ON p.product_id = v.product_id
       WHERE i.supplier_credit_note_id = ?
       ORDER BY i.line_number`,
      [supplierCreditNoteId]
    )
    return rows.map((row) => ({
      lineNumber: row.lineNumber,
      description:
        row.productName === null
          ? (row.description ?? '')
          : itemName(row.productName, row.variantName),
      quantityMilli: row.quantityMilli,
      unitCode: row.unitCode,
      unitCostMinor: row.unitCostMinor,
      receiptNumber: row.receiptNumber,
      amountMinor: row.amountMinor,
      gstMinor: row.gstMinor,
      devices: []
    }))
  }

  // ---- Setting a note against bills ------------------------------------------

  listAllocations(supplierCreditNoteId: number): SupplierCreditNoteAllocation[] {
    return this.db.all<SupplierCreditNoteAllocation>(
      `SELECT a.goods_receipt_id AS goodsReceiptId, g.receipt_number AS receiptNumber,
              g.supplier_invoice_number AS supplierInvoiceNumber, a.amount_minor AS amountMinor
       FROM supplier_credit_note_allocations a
       JOIN goods_receipts g ON g.goods_receipt_id = a.goods_receipt_id
       WHERE a.supplier_credit_note_id = ?
       ORDER BY a.supplier_credit_note_allocation_id`,
      [supplierCreditNoteId]
    )
  }

  /** Allocations can be removed and added, never edited (migration 0020). */
  deleteAllocations(supplierCreditNoteId: number): void {
    this.db.run('DELETE FROM supplier_credit_note_allocations WHERE supplier_credit_note_id = ?', [
      supplierCreditNoteId
    ])
  }

  insertAllocation(allocation: {
    supplierCreditNoteId: number
    goodsReceiptId: number
    amountMinor: number
    userId: number
  }): number {
    return this.insert('supplier_credit_note_allocations', {
      supplier_credit_note_id: allocation.supplierCreditNoteId,
      goods_receipt_id: allocation.goodsReceiptId,
      amount_minor: allocation.amountMinor,
      allocated_by_user_id: allocation.userId,
      allocated_at: this.now()
    })
  }

  // ---- Reversal --------------------------------------------------------------

  findReversal(supplierCreditNoteId: number): SupplierCreditNoteReversal | null {
    return (
      this.db.get<SupplierCreditNoteReversal>(
        `SELECT r.occurred_at AS reversedAt, r.reason, u.display_name AS reversedByName,
                a.display_name AS approvedByName
         FROM supplier_ledger_entries r
         JOIN users u ON u.user_id = r.recorded_by_user_id
         LEFT JOIN users a ON a.user_id = r.approved_by_user_id
         WHERE r.reverses_supplier_credit_note_id = ?`,
        [supplierCreditNoteId]
      ) ?? null
    )
  }

  /** The reversal's amount, and the goods it puts back, are worked out from the note by the views. */
  insertReversal(reversal: {
    supplierId: number
    supplierCreditNoteId: number
    reason: string
    userId: number
    approvedByUserId: number | null
  }): number {
    const now = this.now()
    return this.insert('supplier_ledger_entries', {
      supplier_id: reversal.supplierId,
      kind: 'reversal',
      occurred_at: now,
      reason: reversal.reason,
      reverses_supplier_credit_note_id: reversal.supplierCreditNoteId,
      recorded_by_user_id: reversal.userId,
      approved_by_user_id: reversal.approvedByUserId,
      recorded_at: now
    })
  }
}
