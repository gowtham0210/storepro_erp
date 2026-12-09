import type { SQLInputValue } from 'node:sqlite'
import type { WarrantyClaimStatus } from '@shared/ipc/contract'
import { Repository } from '../db/repository'
import { likePattern } from '../db/search'
import type { SerialStatus } from './serialRepository'

/** The events that end a sale of a device. */
const RETURN_EVENTS = `'RETURNED_RESTOCK', 'RETURNED_FAULTY', 'RETURNED_WRITTEN_OFF'`

/**
 * True when an event of these types follows the SOLD event `e` before the device is sold
 * again, so it belongs to that sale and not to a later one.
 */
function followsSale(types: string): string {
  return `EXISTS (SELECT 1 FROM serial_events later
                  WHERE later.serial_unit_id = e.serial_unit_id
                    AND later.event_type IN (${types})
                    AND later.serial_event_id > e.serial_event_id
                    AND later.serial_event_id < coalesce(
                      (SELECT min(n.serial_event_id) FROM serial_events n
                       WHERE n.serial_unit_id = e.serial_unit_id AND n.event_type = 'SOLD'
                         AND n.serial_event_id > e.serial_event_id), 9223372036854775807))`
}

export interface DeviceStockQueryRow {
  serialUnitId: number
  productName: string
  variantName: string | null
  sku: string
  serialPrimary: string
  serialSecondary: string | null
  status: SerialStatus
  statusAt: number
  receivedAt: number | null
  supplierName: string | null
  receiptNumber: string | null
}

export interface ActiveWarrantyRow {
  serialUnitId: number
  productName: string
  variantName: string | null
  serialPrimary: string
  serialSecondary: string | null
  saleId: number
  invoiceNumber: string
  soldAt: number
  customerName: string | null
  customerPhone: string | null
  warrantyMonths: number
  /** M25-20: a replacement device's end date, written on its claim; null for a sale. */
  warrantyEndsOn: string | null
}

/** M19-20: a claim not yet finished, before its days open are worked out. */
export interface OpenClaimQueryRow {
  claimId: number
  claimNumber: string
  openedAt: number
  status: WarrantyClaimStatus
  outOfWarranty: boolean
  productName: string
  variantName: string | null
  serialPrimary: string
  serialSecondary: string | null
  invoiceNumber: string
  customerName: string | null
  customerPhone: string | null
  problem: string
  serviceCentre: string | null
}

export interface SoldDeviceQueryRow {
  serialUnitId: number
  productName: string
  variantName: string | null
  serialPrimary: string
  serialSecondary: string | null
  saleId: number
  invoiceNumber: string
  soldAt: number
  customerName: string | null
  customerPhone: string | null
  warrantyMonths: number
  returned: boolean
}

/**
 * Read-only queries behind the device reports (M19-16 to M19-18). They read the serial
 * history and its views, and never write.
 */
export class SerialReportRepository extends Repository {
  /** Devices matching the filter, by product then serial number, one page at a time. */
  devices(
    filter: {
      search: string | undefined
      status: SerialStatus | 'all'
      placeholdersOnly: boolean
    },
    offset: number,
    limit: number
  ): { rows: DeviceStockQueryRow[]; total: number } {
    const where: string[] = []
    const params: SQLInputValue[] = []
    if (filter.status !== 'all') {
      where.push('st.status = ?')
      params.push(filter.status)
    }
    if (filter.placeholdersOnly) where.push(`c.serial_primary LIKE 'PENDING-SERIAL-%'`)
    const search = filter.search?.trim()
    if (search) {
      const pattern = likePattern(search)
      where.push(`(c.serial_primary LIKE ? ESCAPE '\\' OR c.serial_secondary LIKE ? ESCAPE '\\'
                   OR p.name LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\')`)
      params.push(pattern, pattern, pattern, pattern)
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const from = `
      FROM v_serial_current c
      JOIN v_serial_status st ON st.serial_unit_id = c.serial_unit_id
      JOIN product_variants v ON v.variant_id = c.variant_id
      JOIN products p ON p.product_id = v.product_id`
    const total =
      this.db.get<{ n: number }>(`SELECT count(*) AS n ${from} ${whereSql}`, params)?.n ?? 0
    const rows = this.db
      .all<{
        serial_unit_id: number
        product_name: string
        variant_name: string | null
        sku: string
        serial_primary: string
        serial_secondary: string | null
        status: SerialStatus
        status_at: number
        received_at: number | null
        supplier_name: string | null
        receipt_number: string | null
      }>(
        `SELECT c.serial_unit_id, p.name AS product_name, v.variant_name, v.sku,
                c.serial_primary, c.serial_secondary, st.status, st.status_at,
                first.occurred_at AS received_at, sp.name AS supplier_name,
                gr.receipt_number
         ${from}
         LEFT JOIN serial_events first ON first.serial_event_id =
           (SELECT min(f.serial_event_id) FROM serial_events f
            WHERE f.serial_unit_id = c.serial_unit_id
              AND f.event_type IN ('RECEIVED', 'ADJUSTED_IN'))
         LEFT JOIN goods_receipt_items gri ON gri.goods_receipt_item_id = first.goods_receipt_item_id
         LEFT JOIN goods_receipts gr ON gr.goods_receipt_id = gri.goods_receipt_id
         LEFT JOIN suppliers sp ON sp.supplier_id = gr.supplier_id
         ${whereSql}
         ORDER BY p.name COLLATE NOCASE, v.sku, c.serial_primary
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      )
      .map((r): DeviceStockQueryRow => ({
        serialUnitId: r.serial_unit_id,
        productName: r.product_name,
        variantName: r.variant_name,
        sku: r.sku,
        serialPrimary: r.serial_primary,
        serialSecondary: r.serial_secondary,
        status: r.status,
        statusAt: r.status_at,
        receivedAt: r.received_at,
        supplierName: r.supplier_name,
        receiptNumber: r.receipt_number
      }))
    return { rows, total }
  }

  /** Every device the store has had, counted by status; and the placeholders still open. */
  statusCounts(): { byStatus: Record<SerialStatus, number>; placeholdersOpen: number } {
    const byStatus: Record<SerialStatus, number> = {
      IN_STOCK: 0,
      SOLD: 0,
      FAULTY: 0,
      WRITTEN_OFF: 0,
      WITH_SUPPLIER: 0,
      REPLACED: 0
    }
    for (const r of this.db.all<{ status: SerialStatus; n: number }>(
      'SELECT status, count(*) AS n FROM v_serial_status GROUP BY status'
    )) {
      byStatus[r.status] = r.n
    }
    const placeholdersOpen =
      this.db.get<{ n: number }>(
        `SELECT count(*) AS n
         FROM v_serial_current c JOIN v_serial_status st ON st.serial_unit_id = c.serial_unit_id
         WHERE c.serial_primary LIKE 'PENDING-SERIAL-%' AND st.status IN ('IN_STOCK', 'SOLD')`
      )?.n ?? 0
    return { byStatus, placeholdersOpen }
  }

  /** M19-20: claims not handed back or cancelled, oldest first. */
  openClaims(): OpenClaimQueryRow[] {
    return this.db
      .all<{
        warranty_claim_id: number
        claim_number: string
        opened_at: number
        status: WarrantyClaimStatus
        out_of_warranty: number
        product_name: string
        variant_name: string | null
        serial_primary: string
        serial_secondary: string | null
        invoice_number: string
        customer_name: string | null
        customer_phone: string | null
        problem: string
        service_centre: string | null
      }>(
        `SELECT c.warranty_claim_id, c.claim_number, c.opened_at, st.status, c.out_of_warranty,
                p.name AS product_name, v.variant_name, cur.serial_primary, cur.serial_secondary,
                s.invoice_number, cu.name AS customer_name, cu.phone AS customer_phone, c.problem,
                (SELECT e.service_centre FROM warranty_claim_events e
                 WHERE e.warranty_claim_id = c.warranty_claim_id AND e.event_type = 'SENT'
                 ORDER BY e.warranty_claim_event_id DESC LIMIT 1) AS service_centre
         FROM warranty_claims c
         JOIN v_warranty_claim_status st ON st.warranty_claim_id = c.warranty_claim_id
         JOIN v_serial_current cur ON cur.serial_unit_id = c.serial_unit_id
         JOIN product_variants v ON v.variant_id = cur.variant_id
         JOIN products p ON p.product_id = v.product_id
         JOIN sale_items si ON si.sale_item_id = c.sale_item_id
         JOIN sales s ON s.sale_id = si.sale_id
         LEFT JOIN customers cu ON cu.customer_id = s.customer_id
         WHERE st.status NOT IN ('HANDED_BACK', 'CANCELLED')
         ORDER BY c.opened_at, c.warranty_claim_id`
      )
      .map((r) => ({
        claimId: r.warranty_claim_id,
        claimNumber: r.claim_number,
        openedAt: r.opened_at,
        status: r.status,
        outOfWarranty: r.out_of_warranty === 1,
        productName: r.product_name,
        variantName: r.variant_name,
        serialPrimary: r.serial_primary,
        serialSecondary: r.serial_secondary,
        invoiceNumber: r.invoice_number,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        problem: r.problem,
        serviceCentre: r.service_centre
      }))
  }

  /** Sales that still give a warranty (not voided, not returned) and carry months. */
  activeWarranties(): ActiveWarrantyRow[] {
    return this.db
      .all<{
        serial_unit_id: number
        product_name: string
        variant_name: string | null
        serial_primary: string
        serial_secondary: string | null
        sale_id: number
        invoice_number: string
        sold_at: number
        customer_name: string | null
        customer_phone: string | null
        warranty_months: number
        warranty_ends_on: string | null
      }>(
        `SELECT w.serial_unit_id, p.name AS product_name, v.variant_name,
                c.serial_primary, c.serial_secondary, w.sale_id, w.invoice_number, w.sold_at,
                cu.name AS customer_name, cu.phone AS customer_phone, w.warranty_months,
                w.warranty_ends_on
         FROM v_serial_warranty w
         JOIN v_serial_current c ON c.serial_unit_id = w.serial_unit_id
         JOIN product_variants v ON v.variant_id = c.variant_id
         JOIN products p ON p.product_id = v.product_id
         JOIN sales s ON s.sale_id = w.sale_id
         LEFT JOIN customers cu ON cu.customer_id = s.customer_id
         WHERE (w.warranty_months > 0 OR w.warranty_ends_on IS NOT NULL)
           AND EXISTS (SELECT 1 FROM v_serial_status st
                       WHERE st.serial_unit_id = w.serial_unit_id AND st.status = 'SOLD')`
      )
      .map((r): ActiveWarrantyRow => ({
        serialUnitId: r.serial_unit_id,
        productName: r.product_name,
        variantName: r.variant_name,
        serialPrimary: r.serial_primary,
        serialSecondary: r.serial_secondary,
        saleId: r.sale_id,
        invoiceNumber: r.invoice_number,
        soldAt: r.sold_at,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        warrantyMonths: r.warranty_months,
        warrantyEndsOn: r.warranty_ends_on
      }))
  }

  /**
   * Devices sold between two instants (`from` included, `to` not), newest first. A sale that
   * was voided is left out; a device that came back from the sale is marked.
   */
  soldBetween(from: number, to: number, search: string | undefined): SoldDeviceQueryRow[] {
    const params: SQLInputValue[] = [from, to]
    let searchSql = ''
    const text = search?.trim()
    if (text) {
      const pattern = likePattern(text)
      searchSql = `AND (c.serial_primary LIKE ? ESCAPE '\\' OR c.serial_secondary LIKE ? ESCAPE '\\'
                        OR s.invoice_number LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\'
                        OR cu.name LIKE ? ESCAPE '\\')`
      params.push(pattern, pattern, pattern, pattern, pattern)
    }
    return this.db
      .all<{
        serial_unit_id: number
        product_name: string
        variant_name: string | null
        serial_primary: string
        serial_secondary: string | null
        sale_id: number
        invoice_number: string
        sold_at: number
        customer_name: string | null
        customer_phone: string | null
        warranty_months: number | null
        returned: number
      }>(
        `SELECT e.serial_unit_id, p.name AS product_name, v.variant_name,
                c.serial_primary, c.serial_secondary, s.sale_id, s.invoice_number,
                s.completed_at AS sold_at, cu.name AS customer_name, cu.phone AS customer_phone,
                w.warranty_months,
                CASE WHEN ${followsSale(RETURN_EVENTS)} THEN 1 ELSE 0 END AS returned
         FROM serial_events e
         JOIN sale_items si ON si.sale_item_id = e.sale_item_id
         JOIN sales s ON s.sale_id = si.sale_id
         JOIN v_serial_current c ON c.serial_unit_id = e.serial_unit_id
         JOIN product_variants v ON v.variant_id = c.variant_id
         JOIN products p ON p.product_id = v.product_id
         LEFT JOIN customers cu ON cu.customer_id = s.customer_id
         LEFT JOIN sale_item_warranties w ON w.sale_item_id = e.sale_item_id
         WHERE e.event_type = 'SOLD'
           AND s.completed_at >= ? AND s.completed_at < ?
           AND NOT ${followsSale(`'SALE_VOIDED'`)}
           ${searchSql}
         ORDER BY s.completed_at DESC, e.serial_event_id DESC`,
        params
      )
      .map((r): SoldDeviceQueryRow => ({
        serialUnitId: r.serial_unit_id,
        productName: r.product_name,
        variantName: r.variant_name,
        serialPrimary: r.serial_primary,
        serialSecondary: r.serial_secondary,
        saleId: r.sale_id,
        invoiceNumber: r.invoice_number,
        soldAt: r.sold_at,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        warrantyMonths: r.warranty_months ?? 0,
        returned: r.returned === 1
      }))
  }
}
