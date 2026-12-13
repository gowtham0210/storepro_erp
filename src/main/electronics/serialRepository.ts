import { Repository } from '../db/repository'

/** WITH_SUPPLIER and REPLACED come with Release 1.2.2 (migration 0025). */
export type SerialStatus =
  'IN_STOCK' | 'SOLD' | 'FAULTY' | 'WRITTEN_OFF' | 'WITH_SUPPLIER' | 'REPLACED'

export type SerialEventType =
  | 'RECEIVED'
  | 'ADJUSTED_IN'
  | 'SOLD'
  | 'SALE_VOIDED'
  | 'RETURNED_RESTOCK'
  | 'RETURNED_FAULTY'
  | 'RETURNED_WRITTEN_OFF'
  | 'ADJUSTED_OUT'
  | 'FAULTY_WRITTEN_OFF'
  | 'SERIAL_CORRECTED'
  // Release 1.2.2 (migration 0025): back to the supplier, and warranty replacements.
  | 'RETURNED_TO_SUPPLIER'
  | 'FAULTY_TO_SUPPLIER'
  | 'SUPPLIER_RETURN_REVERSED'
  | 'FAULTY_SUPPLIER_RETURN_REVERSED'
  | 'WARRANTY_REPLACED_OUT'
  | 'WARRANTY_REPLACEMENT_IN'

/** One physical device, with the identifiers it has now and where it is. */
export interface SerialDevice {
  serialUnitId: number
  variantId: number
  productId: number
  productName: string
  variantName: string | null
  sku: string
  serialPrimary: string
  serialSecondary: string | null
  /** True while it still has a `PENDING-SERIAL-` number (docs/electronics.md §7). */
  isPlaceholder: boolean
  status: SerialStatus
  /** When the status last changed. */
  statusAt: number
  receivedAt: number
}

export interface SerialHistoryEntry {
  serialEventId: number
  eventType: SerialEventType
  occurredAt: number
  byUserName: string
  approvedByUserName: string | null
  /** The document that caused it, e.g. 'Goods receipt GRN000001'; null for write-offs and corrections. */
  document: {
    type:
      | 'goods_receipt'
      | 'stock_adjustment'
      | 'sale'
      | 'sale_return'
      | 'purchase_return'
      | 'warranty_claim'
    number: string
  } | null
  returnCondition: 'sealed' | 'opened' | 'faulty' | null
  newSerialPrimary: string | null
  newSerialSecondary: string | null
  reason: string | null
}

/** What a stock line says, for checking serials against it. */
export interface SerialLine {
  variantId: number
  productId: number
  /** Receipt quantity, or the adjustment's change (positive adds stock). */
  quantityMilli: number
  /** How many devices already name this line. */
  deviceCount: number
}

export interface SerialVariantInfo {
  variantId: number
  productId: number
  name: string
  sku: string
  tracksInventory: boolean
  tracksSerials: boolean
  warrantyMonths: number
  allowsFraction: boolean
}

export interface SerialHolder {
  serialUnitId: number
  productName: string
  variantName: string | null
  serialPrimary: string
  status: SerialStatus
}

interface DeviceRow {
  serial_unit_id: number
  variant_id: number
  product_id: number
  product_name: string
  variant_name: string | null
  sku: string
  serial_primary: string
  serial_secondary: string | null
  status: SerialStatus
  status_at: number
  created_at: number
}

const DEVICE_SELECT = `
  SELECT c.serial_unit_id, c.variant_id, p.product_id, p.name AS product_name, v.variant_name, v.sku,
         c.serial_primary, c.serial_secondary, st.status, st.status_at, u.created_at
  FROM v_serial_current c
  JOIN serial_units u ON u.serial_unit_id = c.serial_unit_id
  JOIN product_variants v ON v.variant_id = c.variant_id
  JOIN products p ON p.product_id = v.product_id
  JOIN v_serial_status st ON st.serial_unit_id = c.serial_unit_id`

function toDevice(row: DeviceRow): SerialDevice {
  return {
    serialUnitId: row.serial_unit_id,
    variantId: row.variant_id,
    productId: row.product_id,
    productName: row.product_name,
    variantName: row.variant_name,
    sku: row.sku,
    serialPrimary: row.serial_primary,
    serialSecondary: row.serial_secondary,
    isPlaceholder: row.serial_primary.startsWith('PENDING-SERIAL-'),
    status: row.status,
    statusAt: row.status_at,
    receivedAt: row.created_at
  }
}

/**
 * Devices, their history and their settings (M25-02). The only code that writes
 * `serial_units`, `serial_events` and `serial_settings`. Rules live in SerialService;
 * the database itself refuses an illegal step (migration 0022).
 */
/**
 * The events that put a device in a customer's hands under a sale line: a sale, and (M25-20) a
 * device the service centre gave in place of one under warranty. A replacement is held under
 * the line of the sale it replaces.
 */
const HELD_EVENTS = "('SOLD', 'WARRANTY_REPLACEMENT_IN')"

export class SerialRepository extends Repository {
  variantInfo(variantId: number): SerialVariantInfo | undefined {
    const row = this.db.get<{
      variant_id: number
      product_id: number
      name: string
      variant_name: string | null
      sku: string
      tracks_inventory: number
      tracks_serials: number | null
      warranty_months: number | null
      allows_fraction: number
    }>(
      `SELECT v.variant_id, p.product_id, p.name, v.variant_name, v.sku, p.tracks_inventory,
              s.tracks_serials, s.warranty_months, u.allows_fraction
       FROM product_variants v
       JOIN products p ON p.product_id = v.product_id
       JOIN units u ON u.unit_code = v.unit_code
       LEFT JOIN serial_settings s ON s.product_id = p.product_id
       WHERE v.variant_id = ?`,
      [variantId]
    )
    if (!row) return undefined
    return {
      variantId: row.variant_id,
      productId: row.product_id,
      name: row.variant_name ? `${row.name} ${row.variant_name}` : row.name,
      sku: row.sku,
      tracksInventory: row.tracks_inventory === 1,
      tracksSerials: row.tracks_serials === 1,
      warrantyMonths: row.warranty_months ?? 0,
      allowsFraction: row.allows_fraction === 1
    }
  }

  /** What a goods-receipt line says, and how many devices already name it. */
  receiptLine(goodsReceiptItemId: number): SerialLine | undefined {
    const row = this.db.get<{
      variant_id: number
      product_id: number
      quantity_milli: number
      n: number
    }>(
      `SELECT gi.variant_id, v.product_id, gi.quantity_milli,
              (SELECT count(*) FROM serial_events e WHERE e.goods_receipt_item_id = gi.goods_receipt_item_id) AS n
       FROM goods_receipt_items gi JOIN product_variants v ON v.variant_id = gi.variant_id
       WHERE gi.goods_receipt_item_id = ?`,
      [goodsReceiptItemId]
    )
    return row && this.line(row)
  }

  /** The lines of a goods receipt, to match typed serials to them. */
  receiptItems(goodsReceiptId: number): {
    goodsReceiptItemId: number
    lineNumber: number
    variantId: number
    quantityMilli: number
  }[] {
    return this.db
      .all<{
        goods_receipt_item_id: number
        line_number: number
        variant_id: number
        quantity_milli: number
      }>(
        `SELECT goods_receipt_item_id, line_number, variant_id, quantity_milli
         FROM goods_receipt_items WHERE goods_receipt_id = ? ORDER BY line_number`,
        [goodsReceiptId]
      )
      .map((r) => ({
        goodsReceiptItemId: r.goods_receipt_item_id,
        lineNumber: r.line_number,
        variantId: r.variant_id,
        quantityMilli: r.quantity_milli
      }))
  }

  /** The lines of a sale, by line number (the first line is 1). */
  saleItems(saleId: number): { saleItemId: number; lineNumber: number; variantId: number }[] {
    return this.db
      .all<{ sale_item_id: number; line_number: number; variant_id: number }>(
        'SELECT sale_item_id, line_number, variant_id FROM sale_items WHERE sale_id = ? ORDER BY line_number',
        [saleId]
      )
      .map((r) => ({
        saleItemId: r.sale_item_id,
        lineNumber: r.line_number,
        variantId: r.variant_id
      }))
  }

  /**
   * The devices sold on a sale, each with the sale line it was sold on and its status now.
   * A device returned or voided since is listed with its newer status. M25-20: a device the
   * service centre gave in place of one (WARRANTY_REPLACEMENT_IN) is held under the same line,
   * so it is listed too; the device it replaced is listed as REPLACED.
   */
  soldOnSale(saleId: number): { serialUnitId: number; saleItemId: number; status: SerialStatus }[] {
    return this.db
      .all<{ serial_unit_id: number; sale_item_id: number; status: SerialStatus }>(
        `SELECT e.serial_unit_id, e.sale_item_id, st.status
         FROM serial_events e
         JOIN sale_items si ON si.sale_item_id = e.sale_item_id
         JOIN v_serial_status st ON st.serial_unit_id = e.serial_unit_id
         WHERE si.sale_id = ? AND e.event_type IN ${HELD_EVENTS}
         ORDER BY e.serial_event_id`,
        [saleId]
      )
      .map((r) => ({
        serialUnitId: r.serial_unit_id,
        saleItemId: r.sale_item_id,
        status: r.status
      }))
  }

  /**
   * M25-11: the sale a device was last sold on, who bought it, and whether that sale still
   * gives a warranty (it does not once the sale is voided, the device comes back, or it is
   * replaced under a warranty claim). M25-20: a replacement device is held under the sale of
   * the device it replaced, with the warranty end date written on the claim.
   */
  lastSale(serialUnitId: number):
    | {
        saleId: number
        /** The sale line the device was sold on (M25-19: a warranty claim is held under it). */
        saleItemId: number
        invoiceNumber: string
        soldAt: number
        customerName: string | null
        customerPhone: string | null
        warrantyMonths: number
        /** M25-20: set for a replacement device: the end date written on its claim (D4). */
        warrantyEndsOn: string | null
        endedBy: 'voided' | 'returned' | 'replaced' | null
        /** M25-20: the claim the device was replaced on, when `endedBy` is `replaced`. */
        replacedOnClaim: string | null
      }
    | undefined {
    const row = this.db.get<{
      sale_id: number
      sale_item_id: number
      invoice_number: string
      sold_at: number
      customer_name: string | null
      customer_phone: string | null
      warranty_months: number | null
      warranty_ends_on: string | null
      ended_by: string | null
      replaced_on_claim: string | null
    }>(
      `SELECT s.sale_id, e.sale_item_id, s.invoice_number, s.completed_at AS sold_at,
              c.name AS customer_name, c.phone AS customer_phone,
              w.warranty_months,
              (SELECT ce.warranty_ends_on FROM warranty_claim_events ce
               WHERE ce.warranty_claim_id = e.warranty_claim_id AND ce.event_type = 'REPLACED')
                AS warranty_ends_on,
              (SELECT CASE later.event_type
                        WHEN 'SALE_VOIDED' THEN 'voided'
                        WHEN 'WARRANTY_REPLACED_OUT' THEN 'replaced'
                        ELSE 'returned' END
               FROM serial_events later
               WHERE later.serial_unit_id = e.serial_unit_id
                 AND later.serial_event_id > e.serial_event_id
                 AND later.event_type IN ('SALE_VOIDED', 'RETURNED_RESTOCK',
                                          'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF',
                                          'WARRANTY_REPLACED_OUT')
               ORDER BY later.serial_event_id LIMIT 1) AS ended_by,
              (SELECT wc.claim_number FROM serial_events later
               JOIN warranty_claims wc ON wc.warranty_claim_id = later.warranty_claim_id
               WHERE later.serial_unit_id = e.serial_unit_id
                 AND later.serial_event_id > e.serial_event_id
                 AND later.event_type = 'WARRANTY_REPLACED_OUT'
               ORDER BY later.serial_event_id LIMIT 1) AS replaced_on_claim
       FROM serial_events e
       JOIN sale_items si ON si.sale_item_id = e.sale_item_id
       JOIN sales s ON s.sale_id = si.sale_id
       LEFT JOIN customers c ON c.customer_id = s.customer_id
       LEFT JOIN sale_item_warranties w ON w.sale_item_id = e.sale_item_id
       WHERE e.serial_unit_id = ? AND e.event_type IN ${HELD_EVENTS}
       ORDER BY e.serial_event_id DESC LIMIT 1`,
      [serialUnitId]
    )
    if (!row) return undefined
    return {
      saleId: row.sale_id,
      saleItemId: row.sale_item_id,
      invoiceNumber: row.invoice_number,
      soldAt: row.sold_at,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      warrantyMonths: row.warranty_months ?? 0,
      warrantyEndsOn: row.warranty_ends_on,
      endedBy: row.ended_by === null ? null : (row.ended_by as 'voided' | 'returned' | 'replaced'),
      replacedOnClaim: row.replaced_on_claim
    }
  }

  /**
   * M25-13: every device sold on a sale, with its status now and the sale line it was sold
   * on last (a device returned and sold again is on another invoice's line). M25-20: with the
   * replacement devices held under its lines.
   */
  saleDevices(saleId: number): {
    serialUnitId: number
    saleItemId: number
    serialPrimary: string
    serialSecondary: string | null
    status: SerialStatus
    lastSoldItemId: number
  }[] {
    return this.db
      .all<{
        serial_unit_id: number
        sale_item_id: number
        serial_primary: string
        serial_secondary: string | null
        status: SerialStatus
        last_sold_item_id: number
      }>(
        `SELECT DISTINCT e.serial_unit_id, e.sale_item_id, c.serial_primary, c.serial_secondary,
                st.status,
                (SELECT l.sale_item_id FROM serial_events l
                 WHERE l.serial_unit_id = e.serial_unit_id AND l.event_type IN ${HELD_EVENTS}
                 ORDER BY l.serial_event_id DESC LIMIT 1) AS last_sold_item_id
         FROM serial_events e
         JOIN sale_items si ON si.sale_item_id = e.sale_item_id
         JOIN v_serial_current c ON c.serial_unit_id = e.serial_unit_id
         JOIN v_serial_status st ON st.serial_unit_id = e.serial_unit_id
         WHERE si.sale_id = ? AND e.event_type IN ${HELD_EVENTS}
         ORDER BY e.serial_event_id`,
        [saleId]
      )
      .map((r) => ({
        serialUnitId: r.serial_unit_id,
        saleItemId: r.sale_item_id,
        serialPrimary: r.serial_primary,
        serialSecondary: r.serial_secondary,
        status: r.status,
        lastSoldItemId: r.last_sold_item_id
      }))
  }

  /** M25-13: the lines of a return just saved. */
  returnItems(saleReturnId: number): {
    saleReturnItemId: number
    saleItemId: number
    disposition: string
  }[] {
    return this.db
      .all<{ sale_return_item_id: number; sale_item_id: number; disposition: string }>(
        'SELECT sale_return_item_id, sale_item_id, disposition FROM sale_return_items WHERE sale_return_id = ?',
        [saleReturnId]
      )
      .map((r) => ({
        saleReturnItemId: r.sale_return_item_id,
        saleItemId: r.sale_item_id,
        disposition: r.disposition
      }))
  }

  /** M25-11: the devices ever sold on an invoice (any case of the number), and M25-20 their replacements. */
  devicesOnInvoice(invoiceNumber: string): number[] {
    return this.db
      .all<{ id: number }>(
        `SELECT DISTINCT e.serial_unit_id AS id
         FROM serial_events e
         JOIN sale_items si ON si.sale_item_id = e.sale_item_id
         JOIN sales s ON s.sale_id = si.sale_id
         WHERE e.event_type IN ${HELD_EVENTS} AND upper(s.invoice_number) = upper(?)
         ORDER BY id`,
        [invoiceNumber]
      )
      .map((r) => r.id)
  }

  /**
   * M25-16: the devices a customer bought, newest sale first. A device counts for the customer it
   * was last sold to, so one sold on to someone else after a return is not listed twice.
   */
  devicesBoughtBy(customerId: number): number[] {
    return this.db
      .all<{ id: number }>(
        `SELECT e.serial_unit_id AS id
         FROM serial_events e
         JOIN sale_items si ON si.sale_item_id = e.sale_item_id
         JOIN sales s ON s.sale_id = si.sale_id
         WHERE e.event_type IN ${HELD_EVENTS}
           AND s.customer_id = ?
           AND e.serial_event_id = (SELECT max(l.serial_event_id) FROM serial_events l
                                    WHERE l.serial_unit_id = e.serial_unit_id
                                      AND l.event_type IN ${HELD_EVENTS})
           AND NOT EXISTS (SELECT 1 FROM serial_events v
                           WHERE v.serial_unit_id = e.serial_unit_id
                             AND v.serial_event_id > e.serial_event_id
                             AND v.event_type = 'SALE_VOIDED')
         ORDER BY s.completed_at DESC, e.serial_event_id DESC`,
        [customerId]
      )
      .map((r) => r.id)
  }

  /** M25-11: the devices sold to customers whose phone number contains these digits. */
  devicesSoldToPhone(digits: string): number[] {
    return this.db
      .all<{ id: number }>(
        `SELECT DISTINCT e.serial_unit_id AS id
         FROM serial_events e
         JOIN sale_items si ON si.sale_item_id = e.sale_item_id
         JOIN sales s ON s.sale_id = si.sale_id
         JOIN customers c ON c.customer_id = s.customer_id
         WHERE e.event_type IN ${HELD_EVENTS}
           AND replace(replace(replace(replace(replace(c.phone, ' ', ''), '-', ''), '+', ''), '(', ''), ')', '')
               LIKE '%' || ? || '%'
         ORDER BY id`,
        [digits]
      )
      .map((r) => r.id)
  }

  /** A4-08: the devices that came back on a return, with the condition each was in. */
  returnedDevices(saleReturnId: number): {
    saleReturnItemId: number
    serialPrimary: string
    serialSecondary: string | null
    condition: 'sealed' | 'opened' | 'faulty'
  }[] {
    return this.db
      .all<{
        sale_return_item_id: number
        serial_primary: string
        serial_secondary: string | null
        return_condition: 'sealed' | 'opened' | 'faulty'
      }>(
        `SELECT e.sale_return_item_id, c.serial_primary, c.serial_secondary, e.return_condition
         FROM serial_events e
         JOIN sale_return_items sri ON sri.sale_return_item_id = e.sale_return_item_id
         JOIN v_serial_current c ON c.serial_unit_id = e.serial_unit_id
         WHERE sri.sale_return_id = ?
           AND e.event_type IN ('RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF')
         ORDER BY e.serial_event_id`,
        [saleReturnId]
      )
      .map((r) => ({
        saleReturnItemId: r.sale_return_item_id,
        serialPrimary: r.serial_primary,
        serialSecondary: r.serial_secondary,
        condition: r.return_condition
      }))
  }

  /**
   * M25-08: the serial numbers sold on a sale, with the warranty months of each line. Only what
   * was sold: a reprinted invoice shows the devices it sold, never a later replacement (M25-20).
   */
  soldIdentifiers(saleId: number): {
    saleItemId: number
    serialPrimary: string
    serialSecondary: string | null
    warrantyMonths: number
  }[] {
    return this.db
      .all<{
        sale_item_id: number
        serial_primary: string
        serial_secondary: string | null
        warranty_months: number
      }>(
        `SELECT e.sale_item_id, c.serial_primary, c.serial_secondary,
                coalesce(w.warranty_months, 0) AS warranty_months
         FROM serial_events e
         JOIN sale_items si ON si.sale_item_id = e.sale_item_id
         JOIN v_serial_current c ON c.serial_unit_id = e.serial_unit_id
         LEFT JOIN sale_item_warranties w ON w.sale_item_id = e.sale_item_id
         WHERE si.sale_id = ? AND e.event_type = 'SOLD'
         ORDER BY e.serial_event_id`,
        [saleId]
      )
      .map((r) => ({
        saleItemId: r.sale_item_id,
        serialPrimary: r.serial_primary,
        serialSecondary: r.serial_secondary,
        warrantyMonths: r.warranty_months
      }))
  }

  /** The warranty months copied onto a sale line at checkout. */
  insertWarranty(saleItemId: number, warrantyMonths: number): void {
    this.db.run('INSERT INTO sale_item_warranties (sale_item_id, warranty_months) VALUES (?, ?)', [
      saleItemId,
      warrantyMonths
    ])
  }

  /** The lines of a held bill, by line number (the first line is 1). */
  heldItems(heldBillId: number): { heldBillItemId: number; lineNumber: number }[] {
    return this.db
      .all<{ held_bill_item_id: number; line_number: number }>(
        'SELECT held_bill_item_id, line_number FROM held_bill_items WHERE held_bill_id = ? ORDER BY line_number',
        [heldBillId]
      )
      .map((r) => ({ heldBillItemId: r.held_bill_item_id, lineNumber: r.line_number }))
  }

  insertHeldSerial(heldBillItemId: number, serialUnitId: number): void {
    this.db.run(
      'INSERT INTO held_bill_item_serials (held_bill_item_id, serial_unit_id) VALUES (?, ?)',
      [heldBillItemId, serialUnitId]
    )
  }

  /** The devices picked on a held bill, by line number. */
  heldSerials(heldBillId: number): { lineNumber: number; serialUnitId: number }[] {
    return this.db
      .all<{ line_number: number; serial_unit_id: number }>(
        `SELECT i.line_number, s.serial_unit_id
         FROM held_bill_items i JOIN held_bill_item_serials s ON s.held_bill_item_id = i.held_bill_item_id
         WHERE i.held_bill_id = ? ORDER BY i.line_number, s.serial_unit_id`,
        [heldBillId]
      )
      .map((r) => ({ lineNumber: r.line_number, serialUnitId: r.serial_unit_id }))
  }

  /** The pack size with this SKU or barcode (as typed, no case change), if there is one. */
  variantIdByCode(code: string): number | undefined {
    return this.db.get<{ variant_id: number }>(
      `SELECT variant_id FROM product_variants WHERE sku = ?1
         UNION ALL
         SELECT variant_id FROM barcodes WHERE barcode = ?1
         LIMIT 1`,
      [code]
    )?.variant_id
  }

  /** The lines of a stock adjustment, in the order they were saved. */
  adjustmentItems(stockAdjustmentId: number): {
    stockAdjustmentItemId: number
    variantId: number
    quantityDeltaMilli: number
  }[] {
    return this.db
      .all<{
        stock_adjustment_item_id: number
        variant_id: number
        quantity_delta_milli: number
      }>(
        `SELECT stock_adjustment_item_id, variant_id, quantity_delta_milli
         FROM stock_adjustment_items WHERE stock_adjustment_id = ? ORDER BY stock_adjustment_item_id`,
        [stockAdjustmentId]
      )
      .map((r) => ({
        stockAdjustmentItemId: r.stock_adjustment_item_id,
        variantId: r.variant_id,
        quantityDeltaMilli: r.quantity_delta_milli
      }))
  }

  /** What a stock-adjustment line says, and how many devices already name it. */
  adjustmentLine(stockAdjustmentItemId: number): SerialLine | undefined {
    const row = this.db.get<{
      variant_id: number
      product_id: number
      quantity_milli: number
      n: number
    }>(
      `SELECT ai.variant_id, v.product_id, ai.quantity_delta_milli AS quantity_milli,
              (SELECT count(*) FROM serial_events e WHERE e.stock_adjustment_item_id = ai.stock_adjustment_item_id) AS n
       FROM stock_adjustment_items ai JOIN product_variants v ON v.variant_id = ai.variant_id
       WHERE ai.stock_adjustment_item_id = ?`,
      [stockAdjustmentItemId]
    )
    return row && this.line(row)
  }

  private line(row: {
    variant_id: number
    product_id: number
    quantity_milli: number
    n: number
  }): SerialLine {
    return {
      variantId: row.variant_id,
      productId: row.product_id,
      quantityMilli: row.quantity_milli,
      deviceCount: row.n
    }
  }

  settings(productId: number): { tracksSerials: boolean; warrantyMonths: number } | undefined {
    const row = this.db.get<{ tracks_serials: number; warranty_months: number }>(
      'SELECT tracks_serials, warranty_months FROM serial_settings WHERE product_id = ?',
      [productId]
    )
    return row && { tracksSerials: row.tracks_serials === 1, warrantyMonths: row.warranty_months }
  }

  saveSettings(productId: number, tracksSerials: boolean, warrantyMonths: number): void {
    this.db.run(
      `INSERT INTO serial_settings (product_id, tracks_serials, warranty_months) VALUES (?, ?, ?)
       ON CONFLICT (product_id) DO UPDATE SET tracks_serials = excluded.tracks_serials,
                                              warranty_months = excluded.warranty_months`,
      [productId, tracksSerials ? 1 : 0, warrantyMonths]
    )
  }

  /** The product with each pack size's unit and stock, for the rules on switching tracking on. */
  productForTracking(productId: number):
    | {
        productId: number
        name: string
        tracksInventory: boolean
        variants: {
          variantId: number
          name: string
          allowsFraction: boolean
          onHandMilli: number
        }[]
      }
    | undefined {
    const product = this.db.get<{ name: string; tracks_inventory: number }>(
      'SELECT name, tracks_inventory FROM products WHERE product_id = ?',
      [productId]
    )
    if (!product) return undefined
    const variants = this.db
      .all<{
        variant_id: number
        variant_name: string | null
        allows_fraction: number
        on_hand_milli: number
      }>(
        `SELECT v.variant_id, v.variant_name, u.allows_fraction,
                coalesce((SELECT sum(m.quantity_delta_milli) FROM v_inventory_movements m
                          WHERE m.variant_id = v.variant_id), 0) AS on_hand_milli
         FROM product_variants v JOIN units u ON u.unit_code = v.unit_code
         WHERE v.product_id = ? ORDER BY v.variant_id`,
        [productId]
      )
      .map((v) => ({
        variantId: v.variant_id,
        name: v.variant_name ? `${product.name} ${v.variant_name}` : product.name,
        allowsFraction: v.allows_fraction === 1,
        onHandMilli: v.on_hand_milli
      }))
    return {
      productId,
      name: product.name,
      tracksInventory: product.tracks_inventory === 1,
      variants
    }
  }

  /** Whether any device of the product is in one of these statuses. */
  hasDevices(productId: number, statuses: readonly SerialStatus[]): boolean {
    const marks = statuses.map(() => '?').join(', ')
    return (
      this.db.get(
        `SELECT 1 FROM serial_units u
         JOIN product_variants v ON v.variant_id = u.variant_id
         JOIN v_serial_status st ON st.serial_unit_id = u.serial_unit_id
         WHERE v.product_id = ? AND st.status IN (${marks}) LIMIT 1`,
        [productId, ...statuses]
      ) !== undefined
    )
  }

  nextUnitId(): number {
    return (
      this.db.get<{ n: number }>(
        'SELECT coalesce(max(serial_unit_id), 0) + 1 AS n FROM serial_units'
      )?.n ?? 1
    )
  }

  insertUnit(unit: {
    serialUnitId?: number
    variantId: number
    serialPrimary: string
    serialSecondary: string | null
  }): number {
    return this.insert('serial_units', {
      ...(unit.serialUnitId === undefined ? {} : { serial_unit_id: unit.serialUnitId }),
      variant_id: unit.variantId,
      serial_primary: unit.serialPrimary,
      serial_secondary: unit.serialSecondary,
      created_at: this.now()
    })
  }

  insertEvent(event: {
    serialUnitId: number
    eventType: SerialEventType
    byUserId: number
    approvedByUserId?: number | null
    goodsReceiptItemId?: number
    stockAdjustmentItemId?: number
    saleItemId?: number
    saleReturnItemId?: number
    /** M15-20: the purchase return line a device went back to the supplier on, or came back from. */
    supplierCreditNoteItemId?: number
    returnCondition?: 'sealed' | 'opened' | 'faulty'
    newSerialPrimary?: string
    newSerialSecondary?: string | null
    reason?: string | null
    /** M25-20: the claim a WARRANTY_REPLACED_OUT or WARRANTY_REPLACEMENT_IN event belongs to. */
    warrantyClaimId?: number
  }): number {
    return this.insert('serial_events', {
      serial_unit_id: event.serialUnitId,
      event_type: event.eventType,
      occurred_at: this.now(),
      by_user_id: event.byUserId,
      approved_by_user_id: event.approvedByUserId ?? null,
      goods_receipt_item_id: event.goodsReceiptItemId ?? null,
      stock_adjustment_item_id: event.stockAdjustmentItemId ?? null,
      sale_item_id: event.saleItemId ?? null,
      sale_return_item_id: event.saleReturnItemId ?? null,
      supplier_credit_note_item_id: event.supplierCreditNoteItemId ?? null,
      return_condition: event.returnCondition ?? null,
      new_serial_primary: event.newSerialPrimary ?? null,
      new_serial_secondary: event.newSerialSecondary ?? null,
      reason: event.reason ?? null,
      warranty_claim_id: event.warrantyClaimId ?? null
    })
  }

  /**
   * M15-20: the devices that came in on a bill line (their RECEIVED event names it), with where each
   * is now. These are the only devices that can go back to the supplier on that line.
   */
  devicesReceivedOn(goodsReceiptItemId: number): {
    serialUnitId: number
    serialPrimary: string
    serialSecondary: string | null
    status: SerialStatus
  }[] {
    // Looks each device up by its own id. Joining the status and name views here made them run
    // for every device in the shop (about 35 ms a bill line with 50,000 devices).
    return this.db.all(
      `SELECT u.serial_unit_id AS serialUnitId,
              COALESCE(fix.new_serial_primary, u.serial_primary) AS serialPrimary,
              CASE WHEN fix.serial_event_id IS NULL THEN u.serial_secondary
                   ELSE fix.new_serial_secondary END AS serialSecondary,
              CASE last.event_type
                WHEN 'SOLD' THEN 'SOLD'
                WHEN 'WARRANTY_REPLACEMENT_IN' THEN 'SOLD'
                WHEN 'RETURNED_FAULTY' THEN 'FAULTY'
                WHEN 'FAULTY_SUPPLIER_RETURN_REVERSED' THEN 'FAULTY'
                WHEN 'RETURNED_WRITTEN_OFF' THEN 'WRITTEN_OFF'
                WHEN 'ADJUSTED_OUT' THEN 'WRITTEN_OFF'
                WHEN 'FAULTY_WRITTEN_OFF' THEN 'WRITTEN_OFF'
                WHEN 'RETURNED_TO_SUPPLIER' THEN 'WITH_SUPPLIER'
                WHEN 'FAULTY_TO_SUPPLIER' THEN 'WITH_SUPPLIER'
                WHEN 'WARRANTY_REPLACED_OUT' THEN 'REPLACED'
                ELSE 'IN_STOCK'
              END AS status
       FROM serial_events e
       JOIN serial_units u ON u.serial_unit_id = e.serial_unit_id
       LEFT JOIN serial_events fix ON fix.serial_event_id =
         (SELECT max(m.serial_event_id) FROM serial_events m
          WHERE m.serial_unit_id = u.serial_unit_id AND m.event_type = 'SERIAL_CORRECTED')
       JOIN serial_events last ON last.serial_event_id =
         (SELECT max(m.serial_event_id) FROM serial_events m
          WHERE m.serial_unit_id = u.serial_unit_id AND m.event_type <> 'SERIAL_CORRECTED')
       WHERE e.event_type = 'RECEIVED' AND e.goods_receipt_item_id = ?
       ORDER BY e.serial_event_id`,
      [goodsReceiptItemId]
    )
  }

  /** M15-20: the bill line a device came in on, or null when it did not come in on a bill (D6). */
  receivedOn(serialUnitId: number): number | null {
    return (
      this.db.get<{ id: number }>(
        `SELECT goods_receipt_item_id AS id FROM serial_events
         WHERE serial_unit_id = ? AND event_type = 'RECEIVED'`,
        [serialUnitId]
      )?.id ?? null
    )
  }

  /**
   * M15-20: the devices that went back to the supplier on the lines of a purchase return, and
   * whether each still sits with the supplier on that line (so a reversal puts back the right ones).
   */
  returnedToSupplier(supplierCreditNoteId: number): {
    supplierCreditNoteItemId: number
    lineNumber: number
    serialUnitId: number
    serialPrimary: string
    serialSecondary: string | null
    faulty: boolean
    stillWithSupplier: boolean
  }[] {
    const rows = this.db.all<{
      supplierCreditNoteItemId: number
      lineNumber: number
      serialUnitId: number
      serialPrimary: string
      serialSecondary: string | null
      eventType: string
      stillWithSupplier: number
    }>(
      `SELECT i.supplier_credit_note_item_id AS supplierCreditNoteItemId, i.line_number AS lineNumber,
              e.serial_unit_id AS serialUnitId, c.serial_primary AS serialPrimary,
              c.serial_secondary AS serialSecondary, e.event_type AS eventType,
              (st.status_event_id = e.serial_event_id) AS stillWithSupplier
       FROM supplier_credit_note_items i
       JOIN serial_events e ON e.supplier_credit_note_item_id = i.supplier_credit_note_item_id
                           AND e.event_type IN ('RETURNED_TO_SUPPLIER', 'FAULTY_TO_SUPPLIER')
       JOIN v_serial_current c ON c.serial_unit_id = e.serial_unit_id
       JOIN v_serial_status st ON st.serial_unit_id = e.serial_unit_id
       WHERE i.supplier_credit_note_id = ?
       ORDER BY i.line_number, e.serial_event_id`,
      [supplierCreditNoteId]
    )
    return rows.map((r) => ({
      supplierCreditNoteItemId: r.supplierCreditNoteItemId,
      lineNumber: r.lineNumber,
      serialUnitId: r.serialUnitId,
      serialPrimary: r.serialPrimary,
      serialSecondary: r.serialSecondary,
      faulty: r.eventType === 'FAULTY_TO_SUPPLIER',
      stillWithSupplier: r.stillWithSupplier === 1
    }))
  }

  findById(serialUnitId: number): SerialDevice | undefined {
    const row = this.db.get<DeviceRow>(`${DEVICE_SELECT} WHERE c.serial_unit_id = ?`, [
      serialUnitId
    ])
    return row && toDevice(row)
  }

  /** Every device that has `value` as a current identifier, in either slot. */
  findByIdentifier(value: string): SerialDevice[] {
    return this.db
      .all<DeviceRow>(
        `SELECT * FROM (
           ${DEVICE_SELECT} WHERE c.serial_primary = ?1
           UNION ALL
           ${DEVICE_SELECT} WHERE c.serial_secondary = ?1
         ) ORDER BY serial_unit_id`,
        [value]
      )
      .map(toDevice)
  }

  /**
   * The device that already holds `value`, if any. A 15-digit IMEI is unique across
   * the store; any other value only within its product (docs/electronics.md §2.1).
   * `exceptUnitId` leaves out the device being corrected.
   */
  findHolder(
    value: string,
    scope: { imei: true } | { imei: false; productId: number },
    exceptUnitId?: number
  ): SerialHolder | undefined {
    const rows = this.db.all<DeviceRow>(
      `${DEVICE_SELECT} WHERE c.serial_primary = ?1
       UNION ALL
       ${DEVICE_SELECT} WHERE c.serial_secondary = ?1`,
      [value]
    )
    const row = rows.find(
      (r) => r.serial_unit_id !== exceptUnitId && (scope.imei || r.product_id === scope.productId)
    )
    return (
      row && {
        serialUnitId: row.serial_unit_id,
        productName: row.product_name,
        variantName: row.variant_name,
        serialPrimary: row.serial_primary,
        status: row.status
      }
    )
  }

  history(serialUnitId: number): SerialHistoryEntry[] {
    return this.db
      .all<{
        serial_event_id: number
        event_type: SerialEventType
        occurred_at: number
        by_name: string
        approved_by_name: string | null
        receipt_number: string | null
        adjustment_number: string | null
        invoice_number: string | null
        return_number: string | null
        purchase_return_number: string | null
        claim_number: string | null
        return_condition: 'sealed' | 'opened' | 'faulty' | null
        new_serial_primary: string | null
        new_serial_secondary: string | null
        reason: string | null
      }>(
        `SELECT e.serial_event_id, e.event_type, e.occurred_at,
                bu.display_name AS by_name, au.display_name AS approved_by_name,
                gr.receipt_number, sa.adjustment_number,
                coalesce(s.invoice_number, rs.invoice_number) AS invoice_number,
                srt.return_number, scn.credit_note_number AS purchase_return_number,
                wc.claim_number,
                e.return_condition, e.new_serial_primary, e.new_serial_secondary, e.reason
         FROM serial_events e
         JOIN users bu ON bu.user_id = e.by_user_id
         LEFT JOIN users au ON au.user_id = e.approved_by_user_id
         LEFT JOIN goods_receipt_items gi ON gi.goods_receipt_item_id = e.goods_receipt_item_id
         LEFT JOIN goods_receipts gr ON gr.goods_receipt_id = gi.goods_receipt_id
         LEFT JOIN stock_adjustment_items ai ON ai.stock_adjustment_item_id = e.stock_adjustment_item_id
         LEFT JOIN stock_adjustments sa ON sa.stock_adjustment_id = ai.stock_adjustment_id
         LEFT JOIN sale_items si ON si.sale_item_id = e.sale_item_id
         LEFT JOIN sales s ON s.sale_id = si.sale_id
         LEFT JOIN sale_return_items sri ON sri.sale_return_item_id = e.sale_return_item_id
         LEFT JOIN sale_returns srt ON srt.sale_return_id = sri.sale_return_id
         LEFT JOIN sale_items rsi ON rsi.sale_item_id = sri.sale_item_id
         LEFT JOIN sales rs ON rs.sale_id = rsi.sale_id
         LEFT JOIN supplier_credit_note_items sci
           ON sci.supplier_credit_note_item_id = e.supplier_credit_note_item_id
         LEFT JOIN supplier_credit_notes scn ON scn.supplier_credit_note_id = sci.supplier_credit_note_id
         LEFT JOIN warranty_claims wc ON wc.warranty_claim_id = e.warranty_claim_id
         WHERE e.serial_unit_id = ?
         ORDER BY e.serial_event_id`,
        [serialUnitId]
      )
      .map((r) => ({
        serialEventId: r.serial_event_id,
        eventType: r.event_type,
        occurredAt: r.occurred_at,
        byUserName: r.by_name,
        approvedByUserName: r.approved_by_name,
        document: r.receipt_number
          ? { type: 'goods_receipt' as const, number: r.receipt_number }
          : r.adjustment_number
            ? { type: 'stock_adjustment' as const, number: r.adjustment_number }
            : r.return_number
              ? { type: 'sale_return' as const, number: r.return_number }
              : r.purchase_return_number
                ? { type: 'purchase_return' as const, number: r.purchase_return_number }
                : r.claim_number
                  ? { type: 'warranty_claim' as const, number: r.claim_number }
                  : r.invoice_number
                    ? { type: 'sale' as const, number: r.invoice_number }
                    : null,
        returnCondition: r.return_condition,
        newSerialPrimary: r.new_serial_primary,
        newSerialSecondary: r.new_serial_secondary,
        reason: r.reason
      }))
  }
}
