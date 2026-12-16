import type {
  NoInvoiceRefundDetail,
  NoInvoiceReturnDetail,
  NoInvoiceReturnLineDetail,
  NoInvoiceReturnListItem,
  NoInvoiceReturnListPage,
  ReturnListFilter
} from '@shared/ipc/contract'
import type { PaymentKind } from '@shared/payments'
import { catalogueReturnCredit, type ReturnDisposition } from '@shared/returns'
import type { SQLInputValue } from 'node:sqlite'
import { Repository } from '../db/repository'
import { likePattern } from '../db/search'
import { packColumns } from '../catalog/packStock'
import { itemName } from '../catalog/productRepository'
import { DEFAULT_RETURN_PAGE_SIZE } from './returnRepository'

/** A variant as the return needs it: what it is called, sold in, costs, and whether it can come back. */
export interface ReturnVariant {
  variantId: number
  description: string
  unitCode: string
  allowsFraction: boolean
  sellingPriceMinor: number
  returnable: boolean
}

/**
 * Returns without an invoice (M16-12): the goods, the reason and the refund,
 * saved together. They are never changed once saved.
 */
export class NoInvoiceReturnRepository extends Repository {
  findVariant(variantId: number): ReturnVariant | null {
    const row = this.db.get<{
      variant_id: number
      product_name: string
      variant_name: string | null
      unit_code: string
      allows_fraction: number
      selling_price_minor: number
      returnable: number
    }>(
      `SELECT v.variant_id, p.name AS product_name, v.variant_name, v.unit_code,
              u.allows_fraction, v.selling_price_minor, p.returnable
       FROM product_variants v
       JOIN products p ON p.product_id = v.product_id
       JOIN units u ON u.unit_code = v.unit_code
       WHERE v.variant_id = ?`,
      [variantId]
    )
    return row
      ? {
          variantId: row.variant_id,
          description: itemName(row.product_name, row.variant_name),
          unitCode: row.unit_code,
          allowsFraction: row.allows_fraction === 1,
          sellingPriceMinor: row.selling_price_minor,
          returnable: row.returnable === 1
        }
      : null
  }

  findCustomer(customerId: number): { customerId: number; name: string; active: boolean } | null {
    const row = this.db.get<{ customer_id: number; name: string; archived_at: number | null }>(
      'SELECT customer_id, name, archived_at FROM customers WHERE customer_id = ?',
      [customerId]
    )
    return row
      ? { customerId: row.customer_id, name: row.name, active: row.archived_at === null }
      : null
  }

  create(input: {
    customerId: number | null
    userId: number
    reason: string
    lines: readonly {
      variantId: number
      description: string
      unitCode: string
      disposition: ReturnDisposition
      quantityMilli: number
      catalogueUnitPriceMinor: number
      creditMinor: number
      returnReasonCode: string | null
    }[]
    refunds: readonly { paymentMethodId: number; amountMinor: number; reference: string | null }[]
  }): number {
    // Return numbers are shared with returns on invoices, so none repeats.
    const returnNumber = this.nextDocumentNumber(
      'sale_return',
      (candidate) =>
        this.db.get('SELECT 1 FROM sale_returns WHERE return_number = ?', [candidate]) !==
          undefined ||
        this.db.get('SELECT 1 FROM no_invoice_returns WHERE return_number = ?', [candidate]) !==
          undefined
    )
    const id = this.insert('no_invoice_returns', {
      return_number: returnNumber,
      customer_id: input.customerId,
      returned_at: this.now(),
      processed_by_user_id: input.userId,
      reason: input.reason
    })
    for (const line of input.lines) {
      this.insert('no_invoice_return_items', {
        no_invoice_return_id: id,
        variant_id: line.variantId,
        description: line.description,
        unit_code: line.unitCode,
        disposition: line.disposition,
        quantity_milli: line.quantityMilli,
        catalogue_unit_price_minor: line.catalogueUnitPriceMinor,
        credit_amount_minor: line.creditMinor,
        return_reason_code: line.returnReasonCode,
        ...packColumns(this.db, line.variantId)
      })
    }
    for (const refund of input.refunds) {
      this.insert('no_invoice_return_refunds', {
        no_invoice_return_id: id,
        payment_method_id: refund.paymentMethodId,
        amount_minor: refund.amountMinor,
        reference: refund.reference
      })
    }
    return id
  }

  get(noInvoiceReturnId: number): NoInvoiceReturnDetail | null {
    const header = this.db.get<{
      no_invoice_return_id: number
      return_number: string
      returned_at: number
      processed_by_name: string
      reason: string
      customer_id: number | null
      customer_name: string | null
      refund_due_minor: number
      refunded_minor: number
    }>(
      `SELECT r.no_invoice_return_id, r.return_number, r.returned_at,
              u.display_name AS processed_by_name, r.reason, r.customer_id,
              c.name AS customer_name, t.refund_due_minor, t.refunded_minor
       FROM no_invoice_returns r
       JOIN users u ON u.user_id = r.processed_by_user_id
       LEFT JOIN customers c ON c.customer_id = r.customer_id
       JOIN v_no_invoice_return_totals t ON t.no_invoice_return_id = r.no_invoice_return_id
       WHERE r.no_invoice_return_id = ?`,
      [noInvoiceReturnId]
    )
    if (!header) return null
    const lines = this.db
      .all<{
        no_invoice_return_item_id: number
        variant_id: number
        description: string
        sku: string
        unit_code: string
        disposition: ReturnDisposition
        quantity_milli: number
        catalogue_unit_price_minor: number
        credit_amount_minor: number
        return_reason_code: string | null
        return_reason_name: string | null
      }>(
        `SELECT i.no_invoice_return_item_id, i.variant_id, i.description, v.sku, i.unit_code,
                i.disposition, i.quantity_milli, i.catalogue_unit_price_minor,
                i.credit_amount_minor, i.return_reason_code, rr.name AS return_reason_name
         FROM no_invoice_return_items i
         LEFT JOIN return_reasons rr ON rr.return_reason_code = i.return_reason_code
         JOIN product_variants v ON v.variant_id = i.variant_id
         WHERE i.no_invoice_return_id = ?
         ORDER BY i.no_invoice_return_item_id`,
        [noInvoiceReturnId]
      )
      .map((row): NoInvoiceReturnLineDetail => ({
        noInvoiceReturnItemId: row.no_invoice_return_item_id,
        variantId: row.variant_id,
        description: row.description,
        sku: row.sku,
        unitCode: row.unit_code,
        disposition: row.disposition,
        quantityMilli: row.quantity_milli,
        catalogueUnitPriceMinor: row.catalogue_unit_price_minor,
        creditMinor: row.credit_amount_minor,
        priceEntered:
          row.credit_amount_minor !==
          catalogueReturnCredit(row.quantity_milli, row.catalogue_unit_price_minor),
        returnReasonCode: row.return_reason_code,
        returnReasonName: row.return_reason_name
      }))
    const refunds = this.db
      .all<{
        payment_method_id: number
        name: string
        kind: PaymentKind
        amount_minor: number
        reference: string | null
      }>(
        `SELECT f.payment_method_id, m.name, m.kind, f.amount_minor, f.reference
         FROM no_invoice_return_refunds f
         JOIN payment_methods m ON m.payment_method_id = f.payment_method_id
         WHERE f.no_invoice_return_id = ?
         ORDER BY f.no_invoice_return_refund_id`,
        [noInvoiceReturnId]
      )
      .map((row): NoInvoiceRefundDetail => ({
        paymentMethodId: row.payment_method_id,
        methodName: row.name,
        kind: row.kind,
        amountMinor: row.amount_minor,
        reference: row.reference
      }))
    return {
      noInvoiceReturnId: header.no_invoice_return_id,
      returnNumber: header.return_number,
      returnedAt: header.returned_at,
      processedByName: header.processed_by_name,
      reason: header.reason,
      customerId: header.customer_id,
      customerName: header.customer_name,
      lines,
      refundDueMinor: header.refund_due_minor,
      refundedMinor: header.refunded_minor,
      refunds
    }
  }

  list(filter: ReturnListFilter = {}): NoInvoiceReturnListPage {
    const where: string[] = []
    const params: SQLInputValue[] = []
    const search = filter.search?.trim()
    if (search) {
      const pattern = likePattern(search)
      where.push(
        `(r.return_number LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR r.reason LIKE ? ESCAPE '\\')`
      )
      params.push(pattern, pattern, pattern)
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const from = `FROM no_invoice_returns r
      JOIN users u ON u.user_id = r.processed_by_user_id
      LEFT JOIN customers c ON c.customer_id = r.customer_id
      JOIN v_no_invoice_return_totals t ON t.no_invoice_return_id = r.no_invoice_return_id`
    const total =
      this.db.get<{ n: number }>(`SELECT count(*) AS n ${from} ${whereSql}`, params)?.n ?? 0
    const rows = this.db.all<{
      no_invoice_return_id: number
      return_number: string
      returned_at: number
      processed_by_name: string
      customer_name: string | null
      item_count: number
      refund_due_minor: number
      reason: string
    }>(
      `SELECT r.no_invoice_return_id, r.return_number, r.returned_at,
              u.display_name AS processed_by_name, c.name AS customer_name,
              (SELECT count(*) FROM no_invoice_return_items x
               WHERE x.no_invoice_return_id = r.no_invoice_return_id) AS item_count,
              t.refund_due_minor, r.reason
       ${from}
       ${whereSql}
       ORDER BY r.returned_at DESC, r.no_invoice_return_id DESC
       LIMIT ? OFFSET ?`,
      [...params, filter.limit ?? DEFAULT_RETURN_PAGE_SIZE, filter.offset ?? 0]
    )
    return {
      total,
      items: rows.map((row): NoInvoiceReturnListItem => ({
        noInvoiceReturnId: row.no_invoice_return_id,
        returnNumber: row.return_number,
        returnedAt: row.returned_at,
        processedByName: row.processed_by_name,
        customerName: row.customer_name,
        itemCount: row.item_count,
        refundDueMinor: row.refund_due_minor,
        reason: row.reason
      }))
    }
  }
}
