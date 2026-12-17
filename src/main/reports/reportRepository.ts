import type {
  DayBookRow,
  SaleProfit,
  ExpenseCategoryTotal,
  ExpenseMethodTotal,
  MovementType,
  PartyItemRow,
  PartyItemSide,
  PurchaseReceiptRow,
  PurchaseSupplierRow,
  StockCategoryRow,
  StockDetailRow,
  StockDetailTotals,
  StockLevelFilter,
  StockMovementRow,
  StockReportRow,
  StockReportTotals,
  TopProductRank,
  TopProductRow
} from '@shared/ipc/contract'
import type { PaymentKind } from '@shared/payments'
import { Repository } from '../db/repository'
import { collectGstData, type GstData } from './gst/gstReport'
import { buildPrefixMatchQuery, likePattern } from '../db/search'
import type { SQLInputValue } from 'node:sqlite'

/** Quantity × cost per receipt line, rounded half up exactly as `multiplyByQuantity` does. */
const RECEIPT_LINE_TOTAL = '((l.quantity_milli * l.unit_cost_minor * 2 + 1000) / 2000)'

const stockValueExpr = (qtyExpr: string): string =>
  `(CASE WHEN ${qtyExpr} > 0 AND v.cost_price_minor IS NOT NULL ` +
  `THEN (${qtyExpr} * v.cost_price_minor * 2 + 1000) / 2000 END)`

/** Stock worth at cost: what is on hand (never negative) × the cost price, rounded the same way. */
const STOCK_VALUE = stockValueExpr('s.on_hand_milli')

const STOCK_ORDER =
  'p.name COLLATE NOCASE, p.product_id, v.variant_name IS NOT NULL, v.variant_name, v.variant_id'

const LOW_STOCK =
  '(s.on_hand_milli <= 0 OR (v.reorder_level_milli IS NOT NULL AND s.on_hand_milli <= v.reorder_level_milli))'

/** Sums over finalised, non-voided sales in a period (see `src/shared/reports.ts`). */
export interface SalesTotals {
  billCount: number
  grossMinor: number
  discountMinor: number
  taxMinor: number
  roundOffMinor: number
  billedMinor: number
  voidedCount: number
  voidedMinor: number
}

export interface SaleFigures {
  completedAt: number
  grossMinor: number
  discountMinor: number
  taxMinor: number
  billedMinor: number
}

export interface ReturnFigures {
  returnedAt: number
  refundDueMinor: number
  taxMinor: number
}

export interface MethodMoney {
  paymentMethodId: number
  methodName: string
  kind: PaymentKind
  amountMinor: number
}

/** One group of sales for the by-cashier, by-category and by-customer reports (M19-14). */
export interface BreakdownSales {
  key: number
  label: string
  billCount: number
  grossMinor: number
  discountMinor: number
  taxMinor: number
  billedMinor: number
  roundOffMinor: number
  soldOnCreditMinor: number
}

export interface BreakdownRefunds {
  key: number
  label: string
  amountMinor: number
}

/** One sold or returned line for the profit report (M19-12). Returns are negative. */
export interface ProfitLine {
  at: number
  variantId: number
  name: string
  sku: string
  categoryId: number | null
  categoryName: string
  /** The bill the line belongs to (a return counts against its own bill); null for a return with no invoice. */
  saleId: number | null
  invoiceNumber: string | null
  /** Sales before tax; negative on a return. */
  revenueMinor: number
  /** Cost of the goods; negative when returned goods went back on the shelf; null when no cost price was recorded. */
  costMinor: number | null
}

/** One sold line for the discount report (M19-25). */
export interface DiscountLine {
  saleId: number
  customerId: number | null
  customerName: string
  variantId: number
  itemName: string
  sku: string
  grossMinor: number
  discountMinor: number
}

/** One returned line, as the returns report reads it (M16-15). */
export interface ReturnLineFigures {
  returnNumber: string
  returnedAt: number
  invoiceNumber: string | null
  userId: number
  cashierName: string
  variantId: number
  description: string
  sku: string
  unitCode: string
  quantityMilli: number
  disposition: 'restock' | 'quarantine' | 'write_off'
  reasonCode: string | null
  reasonName: string | null
  valueMinor: number
  withoutInvoice: boolean
}

/**
 * Report queries (M19-01). Every period is a half-open range of instants
 * `[from, to)`, which the service works out from business dates in the store's
 * time zone, so nothing here knows about time zones. The ledger views are the
 * single definition of every total (`v_sale_totals`, `v_sale_return_totals`),
 * so a report can't add things up differently from an invoice.
 */
export class ReportRepository extends Repository {
  salesTotals(from: number, to: number): SalesTotals {
    const row = this.db.get<{
      bill_count: number | null
      gross: number | null
      discount: number | null
      tax: number | null
      round_off: number | null
      billed: number | null
      voided_count: number | null
      voided: number | null
    }>(
      `SELECT
         sum(CASE WHEN is_voided = 0 THEN 1 ELSE 0 END) AS bill_count,
         sum(CASE WHEN is_voided = 0 THEN gross_minor ELSE 0 END) AS gross,
         sum(CASE WHEN is_voided = 0 THEN discount_minor ELSE 0 END) AS discount,
         sum(CASE WHEN is_voided = 0 THEN tax_minor ELSE 0 END) AS tax,
         sum(CASE WHEN is_voided = 0 THEN round_off_minor ELSE 0 END) AS round_off,
         sum(CASE WHEN is_voided = 0 THEN grand_total_minor ELSE 0 END) AS billed,
         sum(CASE WHEN is_voided = 1 THEN 1 ELSE 0 END) AS voided_count,
         sum(CASE WHEN is_voided = 1 THEN grand_total_minor ELSE 0 END) AS voided
       FROM v_sale_totals
       WHERE completed_at >= ? AND completed_at < ?`,
      [from, to]
    )
    return {
      billCount: row?.bill_count ?? 0,
      grossMinor: row?.gross ?? 0,
      discountMinor: row?.discount ?? 0,
      taxMinor: row?.tax ?? 0,
      roundOffMinor: row?.round_off ?? 0,
      billedMinor: row?.billed ?? 0,
      voidedCount: row?.voided_count ?? 0,
      voidedMinor: row?.voided ?? 0
    }
  }

  /** Each non-voided sale in the period, for grouping by the store's day. */
  saleFigures(from: number, to: number): SaleFigures[] {
    return this.db
      .all<{
        completed_at: number
        gross_minor: number
        discount_minor: number
        tax_minor: number
        grand_total_minor: number
      }>(
        `SELECT completed_at, gross_minor, discount_minor, tax_minor, grand_total_minor
         FROM v_sale_totals
         WHERE completed_at >= ? AND completed_at < ? AND is_voided = 0`,
        [from, to]
      )
      .map((row) => ({
        completedAt: row.completed_at,
        grossMinor: row.gross_minor,
        discountMinor: row.discount_minor,
        taxMinor: row.tax_minor,
        billedMinor: row.grand_total_minor
      }))
  }

  /** Each return in the period, with what it refunds and the tax in that. */
  returnFigures(from: number, to: number): ReturnFigures[] {
    return this.db
      .all<{ returned_at: number; refund_due_minor: number; tax_minor: number }>(
        `SELECT returned_at, refund_due_minor, tax_minor
         FROM v_sale_return_totals
         WHERE returned_at >= ?1 AND returned_at < ?2
         UNION ALL
         -- M16-12: returns without an invoice refund money too, with no tax recorded.
         SELECT returned_at, refund_due_minor, 0
         FROM v_no_invoice_return_totals
         WHERE returned_at >= ?1 AND returned_at < ?2`,
        [from, to]
      )
      .map((row) => ({
        returnedAt: row.returned_at,
        refundDueMinor: row.refund_due_minor,
        taxMinor: row.tax_minor
      }))
  }

  /**
   * M16-15: every returned line in the period, from returns on invoices and
   * returns without one, with what was refunded for it (tax included, as the
   * return totals count it). Oldest first.
   */
  returnLines(from: number, to: number): ReturnLineFigures[] {
    return this.db
      .all<{
        return_number: string
        returned_at: number
        invoice_number: string | null
        user_id: number
        cashier_name: string
        variant_id: number
        description: string
        sku: string
        unit_code: string
        quantity_milli: number
        disposition: ReturnLineFigures['disposition']
        reason_name: string | null
        reason_code: string | null
        value_minor: number
        no_invoice: number
      }>(
        `SELECT r.return_number, r.returned_at, s.invoice_number, r.processed_by_user_id AS user_id,
                u.display_name AS cashier_name, si.variant_id AS variant_id, si.description, v.sku, si.unit_code,
                ri.quantity_milli, ri.disposition, rr.name AS reason_name,
                ri.return_reason_code AS reason_code,
                CASE WHEN a.prices_include_tax = 1 THEN a.credit_amount_minor
                     ELSE a.credit_amount_minor + a.tax_minor END AS value_minor,
                0 AS no_invoice
         FROM sale_return_items ri
         JOIN sale_returns r ON r.sale_return_id = ri.sale_return_id
         JOIN users u ON u.user_id = r.processed_by_user_id
         JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
         JOIN sales s ON s.sale_id = si.sale_id
         JOIN product_variants v ON v.variant_id = si.variant_id
         JOIN v_sale_return_item_amounts a ON a.sale_return_item_id = ri.sale_return_item_id
         LEFT JOIN return_reasons rr ON rr.return_reason_code = ri.return_reason_code
         WHERE r.returned_at >= ?1 AND r.returned_at < ?2
         UNION ALL
         SELECT r.return_number, r.returned_at, NULL, r.processed_by_user_id,
                u.display_name, i.variant_id, i.description, v.sku, i.unit_code,
                i.quantity_milli, i.disposition, rr.name, i.return_reason_code,
                i.credit_amount_minor, 1
         FROM no_invoice_return_items i
         JOIN no_invoice_returns r ON r.no_invoice_return_id = i.no_invoice_return_id
         JOIN users u ON u.user_id = r.processed_by_user_id
         JOIN product_variants v ON v.variant_id = i.variant_id
         LEFT JOIN return_reasons rr ON rr.return_reason_code = i.return_reason_code
         WHERE r.returned_at >= ?1 AND r.returned_at < ?2
         ORDER BY returned_at, return_number, variant_id`,
        [from, to]
      )
      .map((row) => ({
        returnNumber: row.return_number,
        returnedAt: row.returned_at,
        invoiceNumber: row.invoice_number,
        userId: row.user_id,
        cashierName: row.cashier_name,
        variantId: row.variant_id,
        description: row.description,
        sku: row.sku,
        unitCode: row.unit_code,
        quantityMilli: row.quantity_milli,
        disposition: row.disposition,
        reasonCode: row.reason_code,
        reasonName: row.reason_name,
        valueMinor: row.value_minor,
        withoutInvoice: row.no_invoice === 1
      }))
  }

  /** Money received per payment method on non-voided sales in the period. */
  collections(from: number, to: number): MethodMoney[] {
    return this.methodMoney(
      `SELECT m.payment_method_id, m.name, m.kind, sum(p.amount_minor) AS amount_minor
       FROM sale_payments p
       JOIN sales s ON s.sale_id = p.sale_id
       JOIN payment_methods m ON m.payment_method_id = p.payment_method_id
       WHERE s.completed_at >= ? AND s.completed_at < ?
         AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id)
       GROUP BY m.payment_method_id`,
      from,
      to
    )
  }

  /** Refund money paid out per payment method on returns in the period. */
  refundPayouts(from: number, to: number): MethodMoney[] {
    return this.methodMoney(
      `SELECT m.payment_method_id, m.name, m.kind, sum(f.amount_minor) AS amount_minor
       FROM (
         SELECT rf.payment_method_id, rf.amount_minor, r.returned_at
         FROM return_refunds rf
         JOIN sale_returns r ON r.sale_return_id = rf.sale_return_id
         UNION ALL
         SELECT nf.payment_method_id, nf.amount_minor, n.returned_at
         FROM no_invoice_return_refunds nf
         JOIN no_invoice_returns n ON n.no_invoice_return_id = nf.no_invoice_return_id
       ) f
       JOIN payment_methods m ON m.payment_method_id = f.payment_method_id
       WHERE f.returned_at >= ? AND f.returned_at < ?
       GROUP BY m.payment_method_id`,
      from,
      to
    )
  }

  private methodMoney(sql: string, from: number, to: number): MethodMoney[] {
    return this.db
      .all<{
        payment_method_id: number
        name: string
        kind: PaymentKind
        amount_minor: number
      }>(sql, [from, to])
      .map((row) => ({
        paymentMethodId: row.payment_method_id,
        methodName: row.name,
        kind: row.kind,
        amountMinor: row.amount_minor
      }))
  }

  /**
   * Items sold in the period, with what came back on returns in the same
   * period (M19-05). Ranked by net quantity or net value, highest first;
   * items whose net is nothing or less are left out.
   */
  /** Invoice and credit note lines with their GST, for the GST export. */
  gstData(from: number, to: number): GstData {
    return collectGstData(this.db, from, to)
  }

  topProducts(from: number, to: number, rankBy: TopProductRank, limit: number): TopProductRow[] {
    const order = rankBy === 'quantity' ? 'net_milli' : 'net_value_minor'
    return this.db
      .all<{
        variant_id: number
        product_name: string
        variant_name: string | null
        sku: string
        unit_code: string
        sold_milli: number
        returned_milli: number
        sold_value_minor: number
        returned_value_minor: number
      }>(
        `WITH sold AS (
           SELECT si.variant_id, sum(si.quantity_milli) AS milli, sum(a.net_minor) AS value_minor
           FROM sale_items si
           JOIN sales s ON s.sale_id = si.sale_id
           JOIN v_sale_item_amounts a ON a.sale_item_id = si.sale_item_id
           WHERE s.completed_at >= ?1 AND s.completed_at < ?2
             AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id)
           GROUP BY si.variant_id
         ),
         returned AS (
           SELECT si.variant_id, sum(ri.quantity_milli) AS milli,
                  sum(ri.credit_amount_minor) AS value_minor
           FROM sale_return_items ri
           JOIN sale_returns r ON r.sale_return_id = ri.sale_return_id
           JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
           WHERE r.returned_at >= ?1 AND r.returned_at < ?2
           GROUP BY si.variant_id
         )
         SELECT v.variant_id, p.name AS product_name, v.variant_name, v.sku, v.unit_code,
                sold.milli AS sold_milli, coalesce(returned.milli, 0) AS returned_milli,
                sold.value_minor AS sold_value_minor,
                coalesce(returned.value_minor, 0) AS returned_value_minor,
                sold.milli - coalesce(returned.milli, 0) AS net_milli,
                sold.value_minor - coalesce(returned.value_minor, 0) AS net_value_minor
         FROM sold
         LEFT JOIN returned ON returned.variant_id = sold.variant_id
         JOIN product_variants v ON v.variant_id = sold.variant_id
         JOIN products p ON p.product_id = v.product_id
         WHERE ${order} > 0
         ORDER BY ${order} DESC, p.name COLLATE NOCASE, v.variant_id
         LIMIT ?3`,
        [from, to, limit]
      )
      .map((row) => ({
        variantId: row.variant_id,
        name: row.variant_name ? `${row.product_name} ${row.variant_name}` : row.product_name,
        sku: row.sku,
        unitCode: row.unit_code,
        soldMilli: row.sold_milli,
        returnedMilli: row.returned_milli,
        netMilli: row.sold_milli - row.returned_milli,
        soldValueMinor: row.sold_value_minor,
        returnedValueMinor: row.returned_value_minor,
        netValueMinor: row.sold_value_minor - row.returned_value_minor
      }))
  }

  // ---- Stock (M19-06) ------------------------------------------------------

  /** Current stock of active, stock-tracked items, with each item's worth at cost. */
  stock(filter: {
    search?: string | undefined
    categoryId?: number | undefined
    level?: StockLevelFilter | undefined
    offset: number
    limit: number
  }): { items: StockReportRow[]; totals: StockReportTotals; byCategory: StockCategoryRow[] } {
    const where = ['p.tracks_inventory = 1', 'v.archived_at IS NULL', 'p.archived_at IS NULL']
    const params: SQLInputValue[] = []
    const match = filter.search ? buildPrefixMatchQuery(filter.search) : null
    if (filter.search && match === null) {
      return {
        items: [],
        totals: { itemCount: 0, lowCount: 0, outCount: 0, valueMinor: 0, itemsWithoutCost: 0 },
        byCategory: []
      }
    }
    if (match !== null) {
      where.push(
        '(v.variant_id IN (SELECT rowid FROM variant_search WHERE variant_search MATCH ?) OR ' +
          'v.variant_id IN (SELECT k.stock_variant_id FROM pack_links k WHERE k.variant_id IN ' +
          '(SELECT rowid FROM variant_search WHERE variant_search MATCH ?)))'
      )
      params.push(match, match)
    }
    if (filter.categoryId !== undefined) {
      where.push('p.category_id = ?')
      params.push(filter.categoryId)
    }
    if (filter.level === 'low') where.push(LOW_STOCK)
    else if (filter.level === 'out') where.push('s.on_hand_milli <= 0')
    const from = `FROM product_variants v
      JOIN products p ON p.product_id = v.product_id
      JOIN v_stock_on_hand s ON s.variant_id = v.variant_id
      LEFT JOIN categories c ON c.category_id = p.category_id
      WHERE ${where.join(' AND ')}`

    const totals = this.db.get<{
      n: number
      low: number | null
      out: number | null
      value: number | null
      no_cost: number | null
    }>(
      `SELECT count(*) AS n,
              sum(CASE WHEN ${LOW_STOCK} THEN 1 ELSE 0 END) AS low,
              sum(CASE WHEN s.on_hand_milli <= 0 THEN 1 ELSE 0 END) AS out,
              sum(${STOCK_VALUE}) AS value,
              sum(CASE WHEN s.on_hand_milli > 0 AND v.cost_price_minor IS NULL THEN 1 ELSE 0 END) AS no_cost
       ${from}`,
      params
    )
    const byCategory = this.db
      .all<{
        category_id: number | null
        label: string
        n: number
        low: number
        out: number
        value: number
        no_cost: number
      }>(
        `SELECT p.category_id AS category_id,
                coalesce(c.name, 'No category') AS label,
                count(*) AS n,
                sum(CASE WHEN ${LOW_STOCK} THEN 1 ELSE 0 END) AS low,
                sum(CASE WHEN s.on_hand_milli <= 0 THEN 1 ELSE 0 END) AS out,
                coalesce(sum(${STOCK_VALUE}), 0) AS value,
                sum(CASE WHEN s.on_hand_milli > 0 AND v.cost_price_minor IS NULL THEN 1 ELSE 0 END) AS no_cost
         ${from}
         GROUP BY p.category_id, label
         ORDER BY value DESC, label COLLATE NOCASE`,
        params
      )
      .map((row) => ({
        categoryId: row.category_id,
        label: row.label,
        itemCount: row.n,
        lowCount: row.low,
        outCount: row.out,
        valueMinor: row.value,
        itemsWithoutCost: row.no_cost
      }))
    const rows = this.db.all<{
      variant_id: number
      product_name: string
      variant_name: string | null
      sku: string
      unit_code: string
      category_name: string | null
      on_hand_milli: number
      reorder_level_milli: number | null
      cost_price_minor: number | null
      value_minor: number | null
      is_low: number
    }>(
      `SELECT v.variant_id, p.name AS product_name, v.variant_name, v.sku, v.unit_code,
              c.name AS category_name, s.on_hand_milli, v.reorder_level_milli,
              v.cost_price_minor, ${STOCK_VALUE} AS value_minor,
              ${LOW_STOCK} AS is_low
       ${from}
       ORDER BY ${STOCK_ORDER}
       LIMIT ? OFFSET ?`,
      [...params, filter.limit, filter.offset]
    )
    return {
      totals: {
        itemCount: totals?.n ?? 0,
        lowCount: totals?.low ?? 0,
        outCount: totals?.out ?? 0,
        valueMinor: totals?.value ?? 0,
        itemsWithoutCost: totals?.no_cost ?? 0
      },
      byCategory,
      items: rows.map((row) => ({
        variantId: row.variant_id,
        name: row.variant_name ? `${row.product_name} ${row.variant_name}` : row.product_name,
        sku: row.sku,
        unitCode: row.unit_code,
        categoryName: row.category_name,
        onHandMilli: row.on_hand_milli,
        reorderLevelMilli: row.reorder_level_milli,
        costPriceMinor: row.cost_price_minor,
        valueMinor: row.value_minor,
        isLow: row.is_low === 1
      }))
    }
  }

  /**
   * Opening, in, out and closing stock for tracked items over `[from, to)`, valued at current cost.
   * Active items always appear; archived ones only when opening, in, out or closing is non-zero.
   */
  stockDetail(
    from: number,
    to: number,
    filter: {
      search?: string | undefined
      categoryId?: number | undefined
      movedOnly?: boolean | undefined
      offset: number
      limit: number
    }
  ): { items: StockDetailRow[]; totals: StockDetailTotals } {
    const match = filter.search ? buildPrefixMatchQuery(filter.search) : null
    if (filter.search && match === null) {
      return {
        items: [],
        totals: { itemCount: 0, closingValueMinor: 0, itemsWithoutCost: 0 }
      }
    }
    const openingExpr = 'coalesce(m.opening_milli, 0)'
    const inExpr = 'coalesce(m.in_milli, 0)'
    const outExpr = 'coalesce(m.out_milli, 0)'
    const closingExpr = `(${openingExpr} + ${inExpr} - ${outExpr})`
    const closingValueExpr = stockValueExpr(closingExpr)
    const where = [
      'p.tracks_inventory = 1',
      `((v.archived_at IS NULL AND p.archived_at IS NULL) OR ${openingExpr} <> 0 OR ${inExpr} > 0 OR ${outExpr} > 0)`,
      `(NOT EXISTS (SELECT 1 FROM pack_links k WHERE k.variant_id = v.variant_id) OR ${openingExpr} <> 0 OR ${inExpr} > 0 OR ${outExpr} > 0)`
    ]
    const filterParams: SQLInputValue[] = []
    if (match !== null) {
      where.push(
        '(v.variant_id IN (SELECT rowid FROM variant_search WHERE variant_search MATCH ?) OR ' +
          'v.variant_id IN (SELECT k.stock_variant_id FROM pack_links k WHERE k.variant_id IN ' +
          '(SELECT rowid FROM variant_search WHERE variant_search MATCH ?)))'
      )
      filterParams.push(match, match)
    }
    if (filter.categoryId !== undefined) {
      where.push('p.category_id = ?')
      filterParams.push(filter.categoryId)
    }
    if (filter.movedOnly) {
      where.push(`(${inExpr} > 0 OR ${outExpr} > 0)`)
    }
    const cte = `WITH mov AS (
      SELECT variant_id,
             sum(CASE WHEN occurred_at < ? THEN quantity_delta_milli ELSE 0 END) AS opening_milli,
             sum(CASE WHEN occurred_at >= ? AND quantity_delta_milli > 0 THEN quantity_delta_milli ELSE 0 END) AS in_milli,
             sum(CASE WHEN occurred_at >= ? AND quantity_delta_milli < 0 THEN -quantity_delta_milli ELSE 0 END) AS out_milli
      FROM v_inventory_movements
      WHERE occurred_at < ?
      GROUP BY variant_id
    )`
    const body = `FROM product_variants v
      JOIN products p ON p.product_id = v.product_id
      LEFT JOIN mov m ON m.variant_id = v.variant_id
      LEFT JOIN categories c ON c.category_id = p.category_id
      WHERE ${where.join(' AND ')}`
    const baseParams: SQLInputValue[] = [from, from, from, to, ...filterParams]

    const totals = this.db.get<{
      n: number
      closing_value: number | null
      no_cost: number | null
    }>(
      `${cte}
       SELECT count(*) AS n,
              sum(${closingValueExpr}) AS closing_value,
              sum(CASE WHEN ${closingExpr} > 0 AND v.cost_price_minor IS NULL THEN 1 ELSE 0 END) AS no_cost
       ${body}`,
      baseParams
    )
    const rows = this.db.all<{
      variant_id: number
      product_name: string
      variant_name: string | null
      sku: string
      unit_code: string
      category_name: string | null
      opening_milli: number
      in_milli: number
      out_milli: number
      closing_milli: number
      cost_price_minor: number | null
      closing_value_minor: number | null
    }>(
      `${cte}
       SELECT v.variant_id, p.name AS product_name, v.variant_name, v.sku, v.unit_code,
              c.name AS category_name,
              ${openingExpr} AS opening_milli,
              ${inExpr} AS in_milli,
              ${outExpr} AS out_milli,
              ${closingExpr} AS closing_milli,
              v.cost_price_minor,
              ${closingValueExpr} AS closing_value_minor
       ${body}
       ORDER BY ${STOCK_ORDER}
       LIMIT ? OFFSET ?`,
      [...baseParams, filter.limit, filter.offset]
    )
    return {
      totals: {
        itemCount: totals?.n ?? 0,
        closingValueMinor: totals?.closing_value ?? 0,
        itemsWithoutCost: totals?.no_cost ?? 0
      },
      items: rows.map((row) => ({
        variantId: row.variant_id,
        name: row.variant_name ? `${row.product_name} ${row.variant_name}` : row.product_name,
        sku: row.sku,
        unitCode: row.unit_code,
        categoryName: row.category_name,
        openingMilli: row.opening_milli,
        inMilli: row.in_milli,
        outMilli: row.out_milli,
        closingMilli: row.closing_milli,
        costPriceMinor: row.cost_price_minor,
        closingValueMinor: row.closing_value_minor
      }))
    }
  }

  /** Every stock movement in the period across all items, newest first. */
  stockMovements(
    from: number,
    to: number,
    filter: { movementType?: MovementType | undefined; offset: number; limit: number }
  ): { items: StockMovementRow[]; total: number } {
    const params: SQLInputValue[] = [from, to]
    let where = 'm.occurred_at >= ? AND m.occurred_at < ?'
    if (filter.movementType) {
      where += ' AND m.movement_type = ?'
      params.push(filter.movementType)
    }
    const total =
      this.db.get<{ n: number }>(
        `SELECT count(*) AS n FROM v_inventory_movements m WHERE ${where}`,
        params
      )?.n ?? 0
    const rows = this.db.all<{
      occurred_at: number
      movement_type: MovementType
      variant_id: number
      product_name: string
      variant_name: string | null
      sku: string
      unit_code: string
      quantity_delta_milli: number
      document_number: string
    }>(
      `SELECT m.occurred_at, m.movement_type, m.variant_id, p.name AS product_name,
              v.variant_name, v.sku, v.unit_code, m.quantity_delta_milli, m.document_number
       FROM v_inventory_movements m
       JOIN product_variants v ON v.variant_id = m.variant_id
       JOIN products p ON p.product_id = v.product_id
       WHERE ${where}
       ORDER BY m.occurred_at DESC, m.source_table DESC, m.source_id DESC
       LIMIT ? OFFSET ?`,
      [...params, filter.limit, filter.offset]
    )
    return {
      total,
      items: rows.map((row) => ({
        occurredAt: row.occurred_at,
        movementType: row.movement_type,
        variantId: row.variant_id,
        name: row.variant_name ? `${row.product_name} ${row.variant_name}` : row.product_name,
        sku: row.sku,
        unitCode: row.unit_code,
        quantityDeltaMilli: row.quantity_delta_milli,
        documentNumber: row.document_number
      }))
    }
  }

  /**
   * Items sold to each customer (net of returns) or bought from each supplier in `[from, to)`.
   * Voided bills and draft receipts are left out; rows where both quantity and amount are 0 are omitted.
   */
  partyItems(
    side: PartyItemSide,
    from: number,
    to: number,
    filter: {
      partySearch?: string | undefined
      itemSearch?: string | undefined
      offset: number
      limit: number
    }
  ): { items: PartyItemRow[]; total: number; totalAmountMinor: number } {
    const itemTerm = filter.itemSearch?.trim()
    const match = itemTerm ? buildPrefixMatchQuery(itemTerm) : null
    if (itemTerm && match === null) {
      return { items: [], total: 0, totalAmountMinor: 0 }
    }
    const itemNameSql = `CASE WHEN trim(coalesce(v.variant_name, '')) = '' THEN p.name ELSE p.name || ' ' || v.variant_name END`
    const cte =
      side === 'sales'
        ? `WITH grouped AS (
            SELECT raw.party_id,
                   coalesce(c.name, 'Walk-in customers') AS party_name,
                   raw.variant_id,
                   ${itemNameSql} AS item_name,
                   v.sku,
                   v.unit_code,
                   sum(raw.quantity_milli) AS quantity_milli,
                   sum(raw.amount_minor) AS amount_minor
            FROM (
              SELECT s.customer_id AS party_id, si.variant_id, si.quantity_milli, a.total_minor AS amount_minor
              FROM sale_items si
              JOIN sales s ON s.sale_id = si.sale_id
              JOIN v_sale_item_amounts a ON a.sale_item_id = si.sale_item_id
              WHERE s.completed_at >= ? AND s.completed_at < ?
                AND NOT EXISTS (SELECT 1 FROM sale_voids x WHERE x.sale_id = s.sale_id)
              UNION ALL
              SELECT s.customer_id, a.variant_id, -a.quantity_milli,
                     -(CASE WHEN a.prices_include_tax = 1 THEN a.credit_amount_minor
                            ELSE a.credit_amount_minor + a.tax_minor END)
              FROM v_sale_return_item_amounts a
              JOIN sale_returns r ON r.sale_return_id = a.sale_return_id
              JOIN sales s ON s.sale_id = r.sale_id
              WHERE r.returned_at >= ? AND r.returned_at < ?
              UNION ALL
              SELECT r.customer_id, i.variant_id, -i.quantity_milli, -i.credit_amount_minor
              FROM no_invoice_return_items i
              JOIN no_invoice_returns r ON r.no_invoice_return_id = i.no_invoice_return_id
              WHERE r.returned_at >= ? AND r.returned_at < ?
            ) raw
            JOIN product_variants v ON v.variant_id = raw.variant_id
            JOIN products p ON p.product_id = v.product_id
            LEFT JOIN customers c ON c.customer_id = raw.party_id
            GROUP BY raw.party_id, raw.variant_id
            HAVING sum(raw.quantity_milli) <> 0 OR sum(raw.amount_minor) <> 0
          )`
        : `WITH grouped AS (
            SELECT g.supplier_id AS party_id,
                   sup.name AS party_name,
                   l.variant_id,
                   ${itemNameSql} AS item_name,
                   v.sku,
                   v.unit_code,
                   sum(l.quantity_milli) AS quantity_milli,
                   sum(${RECEIPT_LINE_TOTAL}) AS amount_minor
            FROM goods_receipts g
            JOIN suppliers sup ON sup.supplier_id = g.supplier_id
            JOIN goods_receipt_items l ON l.goods_receipt_id = g.goods_receipt_id
            JOIN product_variants v ON v.variant_id = l.variant_id
            JOIN products p ON p.product_id = v.product_id
            WHERE g.posted_at >= ? AND g.posted_at < ?
            GROUP BY g.supplier_id, l.variant_id
            HAVING sum(l.quantity_milli) <> 0 OR sum(${RECEIPT_LINE_TOTAL}) <> 0
          )`

    const where: string[] = []
    const filterParams: SQLInputValue[] = []
    const partyTerm = filter.partySearch?.trim()
    if (partyTerm) {
      where.push(`party_name LIKE ? ESCAPE '\\'`)
      filterParams.push(likePattern(partyTerm))
    }
    if (match !== null) {
      where.push('variant_id IN (SELECT rowid FROM variant_search WHERE variant_search MATCH ?)')
      filterParams.push(match)
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const baseParams: SQLInputValue[] =
      side === 'sales' ? [from, to, from, to, from, to] : [from, to]
    const params = [...baseParams, ...filterParams]

    const totals = this.db.get<{ n: number; total_amount: number }>(
      `${cte}
       SELECT count(*) AS n, coalesce(sum(amount_minor), 0) AS total_amount
       FROM grouped
       ${whereSql}`,
      params
    )
    const rows = this.db.all<{
      party_id: number | null
      party_name: string
      variant_id: number
      item_name: string
      sku: string
      unit_code: string
      quantity_milli: number
      amount_minor: number
    }>(
      `${cte}
       SELECT party_id, party_name, variant_id, item_name, sku, unit_code,
              quantity_milli, amount_minor
       FROM grouped
       ${whereSql}
       ORDER BY amount_minor DESC, party_name COLLATE NOCASE, item_name COLLATE NOCASE, variant_id
       LIMIT ? OFFSET ?`,
      [...params, filter.limit, filter.offset]
    )
    return {
      total: totals?.n ?? 0,
      totalAmountMinor: totals?.total_amount ?? 0,
      items: rows.map((row) => ({
        partyId: row.party_id,
        partyName: row.party_name,
        variantId: row.variant_id,
        itemName: row.item_name,
        sku: row.sku,
        unitCode: row.unit_code,
        quantityMilli: row.quantity_milli,
        amountMinor: row.amount_minor
      }))
    }
  }

  // ---- Purchases (M19-07) --------------------------------------------------

  /** Posted goods receipts in the period, by supplier. */
  purchasesBySupplier(from: number, to: number, supplierId?: number): PurchaseSupplierRow[] {
    const params: SQLInputValue[] = [from, to]
    let where = 'g.posted_at >= ? AND g.posted_at < ?'
    if (supplierId !== undefined) {
      where += ' AND g.supplier_id = ?'
      params.push(supplierId)
    }
    return this.db
      .all<{
        supplier_id: number
        name: string
        receipt_count: number
        goods_minor: number
        gst_minor: number
        round_off_minor: number
        total_minor: number
      }>(
        `SELECT s.supplier_id, s.name,
                count(g.goods_receipt_id) AS receipt_count,
                coalesce(sum(t.goods_minor), 0) AS goods_minor,
                coalesce(sum(t.gst_minor), 0) AS gst_minor,
                coalesce(sum(t.round_off_minor), 0) AS round_off_minor,
                coalesce(sum(t.total_minor), 0) AS total_minor
         FROM goods_receipts g
         JOIN suppliers s ON s.supplier_id = g.supplier_id
         JOIN v_goods_receipt_totals t ON t.goods_receipt_id = g.goods_receipt_id
         WHERE ${where}
         GROUP BY s.supplier_id
         ORDER BY total_minor DESC, s.name COLLATE NOCASE`,
        params
      )
      .map((row) => ({
        supplierId: row.supplier_id,
        supplierName: row.name,
        receiptCount: row.receipt_count,
        goodsMinor: row.goods_minor,
        gstMinor: row.gst_minor,
        roundOffMinor: row.round_off_minor,
        totalMinor: row.total_minor
      }))
  }

  purchaseReceipts(
    from: number,
    to: number,
    filter: { supplierId?: number | undefined; offset: number; limit: number }
  ): PurchaseReceiptRow[] {
    const params: SQLInputValue[] = [from, to]
    let where = 'g.posted_at >= ? AND g.posted_at < ?'
    if (filter.supplierId !== undefined) {
      where += ' AND g.supplier_id = ?'
      params.push(filter.supplierId)
    }
    return this.db
      .all<{
        goods_receipt_id: number
        receipt_number: string
        supplier_id: number
        supplier_name: string
        posted_at: number
        supplier_invoice_number: string | null
        order_number: string | null
        goods_minor: number
        gst_minor: number
        round_off_minor: number
        total_minor: number
        gst_not_included: number
      }>(
        `SELECT g.goods_receipt_id, g.receipt_number, g.supplier_id, s.name AS supplier_name,
                g.posted_at, g.supplier_invoice_number, po.order_number,
                t.goods_minor, t.gst_minor, t.round_off_minor, t.total_minor, t.gst_not_included
         FROM goods_receipts g
         JOIN suppliers s ON s.supplier_id = g.supplier_id
         JOIN v_goods_receipt_totals t ON t.goods_receipt_id = g.goods_receipt_id
         LEFT JOIN goods_receipt_purchase_orders link ON link.goods_receipt_id = g.goods_receipt_id
         LEFT JOIN purchase_orders po ON po.purchase_order_id = link.purchase_order_id
         WHERE ${where}
         ORDER BY g.posted_at DESC, g.goods_receipt_id DESC
         LIMIT ? OFFSET ?`,
        [...params, filter.limit, filter.offset]
      )
      .map((row) => ({
        goodsReceiptId: row.goods_receipt_id,
        receiptNumber: row.receipt_number,
        supplierId: row.supplier_id,
        supplierName: row.supplier_name,
        postedAt: row.posted_at,
        supplierInvoiceNumber: row.supplier_invoice_number,
        orderNumber: row.order_number,
        goodsMinor: row.goods_minor,
        gstMinor: row.gst_minor,
        roundOffMinor: row.round_off_minor,
        totalMinor: row.total_minor,
        gstNotIncluded: row.gst_not_included === 1
      }))
  }

  // ---- Expenses (M19-08) ---------------------------------------------------

  /** Expenses dated within the business dates `first` to `last`, both included. */
  expenseTotals(
    first: string,
    last: string
  ): {
    count: number
    totalMinor: number
    voidedCount: number
    voidedMinor: number
    byCategory: ExpenseCategoryTotal[]
    byMethod: ExpenseMethodTotal[]
  } {
    const overall = this.db.get<{
      n: number | null
      total: number | null
      voided_n: number | null
      voided: number | null
    }>(
      `SELECT sum(CASE WHEN archived_at IS NULL THEN 1 ELSE 0 END) AS n,
              sum(CASE WHEN archived_at IS NULL THEN amount_minor ELSE 0 END) AS total,
              sum(CASE WHEN archived_at IS NOT NULL THEN 1 ELSE 0 END) AS voided_n,
              sum(CASE WHEN archived_at IS NOT NULL THEN amount_minor ELSE 0 END) AS voided
       FROM expenses WHERE expense_date >= ? AND expense_date <= ?`,
      [first, last]
    )
    const byCategory = this.db
      .all<{ expense_category_id: number; name: string; n: number; total: number }>(
        `SELECT c.expense_category_id, c.name, count(*) AS n, sum(e.amount_minor) AS total
         FROM expenses e JOIN expense_categories c ON c.expense_category_id = e.expense_category_id
         WHERE e.expense_date >= ? AND e.expense_date <= ? AND e.archived_at IS NULL
         GROUP BY c.expense_category_id
         ORDER BY total DESC, c.name COLLATE NOCASE`,
        [first, last]
      )
      .map((row) => ({
        expenseCategoryId: row.expense_category_id,
        name: row.name,
        count: row.n,
        totalMinor: row.total
      }))
    const byMethod = this.db
      .all<{ payment_method_id: number; name: string; n: number; total: number }>(
        `SELECT m.payment_method_id, m.name, count(*) AS n, sum(e.amount_minor) AS total
         FROM expenses e JOIN payment_methods m ON m.payment_method_id = e.payment_method_id
         WHERE e.expense_date >= ? AND e.expense_date <= ? AND e.archived_at IS NULL
         GROUP BY m.payment_method_id
         ORDER BY total DESC, m.name COLLATE NOCASE`,
        [first, last]
      )
      .map((row) => ({
        paymentMethodId: row.payment_method_id,
        methodName: row.name,
        count: row.n,
        totalMinor: row.total
      }))
    return {
      count: overall?.n ?? 0,
      totalMinor: overall?.total ?? 0,
      voidedCount: overall?.voided_n ?? 0,
      voidedMinor: overall?.voided ?? 0,
      byCategory,
      byMethod
    }
  }

  /**
   * M17-16: customers who owe money, with what was added to their account
   * since `since` (epoch ms). Repayments settle the oldest money first, so
   * what they owe beyond those recent additions is older than `since`.
   */
  creditReminders(since: number): {
    customerId: number
    name: string
    phone: string | null
    email: string | null
    balanceMinor: number
    recentMinor: number
    lastRepaymentAt: number | null
    lastSaleAt: number | null
  }[] {
    return this.db.all(
      `SELECT c.customer_id AS customerId, c.name, c.phone, c.email,
              b.balance_minor AS balanceMinor,
              (SELECT coalesce(sum(l.amount_minor), 0) FROM v_customer_ledger_entries l
               WHERE l.customer_id = c.customer_id AND l.amount_minor > 0
                 AND l.occurred_at >= ?) AS recentMinor,
              (SELECT max(r.received_at) FROM customer_receipts r
               WHERE r.customer_id = c.customer_id
                 AND NOT EXISTS (SELECT 1 FROM customer_credit_entries x
                                 WHERE x.reverses_customer_receipt_id = r.customer_receipt_id))
                AS lastRepaymentAt,
              (SELECT max(l.occurred_at) FROM v_customer_ledger_entries l
               WHERE l.customer_id = c.customer_id AND l.entry_type = 'sale') AS lastSaleAt
       FROM customers c
       JOIN v_customer_balances b ON b.customer_id = c.customer_id
       WHERE b.balance_minor > 0`,
      [since]
    )
  }

  /**
   * M19-10: every entry on the account of each customer who owes money, oldest
   * first, so what they owe can be split by age. Customers owing nothing, or
   * who have paid ahead, are left out.
   */
  receivableEntries(): {
    customerId: number
    name: string
    phone: string | null
    occurredAt: number
    amountMinor: number
    lastRepaymentAt: number | null
  }[] {
    return this.db.all(
      `SELECT c.customer_id AS customerId, c.name, c.phone, l.occurred_at AS occurredAt,
              l.amount_minor AS amountMinor,
              (SELECT max(r.received_at) FROM customer_receipts r
               WHERE r.customer_id = c.customer_id
                 AND NOT EXISTS (SELECT 1 FROM customer_credit_entries x
                                 WHERE x.reverses_customer_receipt_id = r.customer_receipt_id))
                AS lastRepaymentAt
       FROM customers c
       JOIN v_customer_balances b ON b.customer_id = c.customer_id AND b.balance_minor > 0
       JOIN v_customer_ledger_entries l ON l.customer_id = c.customer_id
       ORDER BY c.customer_id, l.occurred_at`
    )
  }

  /** M19-10: money customers have paid ahead (accounts in credit), in total. */
  customerAdvances(): number {
    return (
      this.db.get<{ total: number }>(
        'SELECT coalesce(sum(-balance_minor), 0) AS total FROM v_customer_balances WHERE balance_minor < 0'
      )?.total ?? 0
    )
  }

  /** M19-11: every entry on the account of each supplier the store owes, oldest first. */
  payableEntries(): {
    supplierId: number
    name: string
    occurredAt: number
    amountMinor: number
  }[] {
    return this.db.all(
      `SELECT s.supplier_id AS supplierId, s.name, l.occurred_at AS occurredAt,
              l.amount_minor AS amountMinor
       FROM suppliers s
       JOIN v_supplier_balances b ON b.supplier_id = s.supplier_id AND b.balance_minor > 0
       JOIN v_supplier_ledger_entries l ON l.supplier_id = s.supplier_id
       ORDER BY s.supplier_id, l.occurred_at`
    )
  }

  /** M19-11: what is still owed on each supplier's bills, by when it is due. */
  payableBillsDue(): { supplierId: number; dueDate: string; outstandingMinor: number }[] {
    return this.db.all(
      `SELECT supplier_id AS supplierId, payment_due_date AS dueDate,
              outstanding_minor AS outstandingMinor
       FROM v_supplier_bills
       WHERE outstanding_minor > 0 AND payment_due_date IS NOT NULL`
    )
  }

  /** M19-11: money paid to suppliers ahead of bills (accounts in credit), in total. */
  supplierAdvances(): number {
    return (
      this.db.get<{ total: number }>(
        'SELECT coalesce(sum(-balance_minor), 0) AS total FROM v_supplier_balances WHERE balance_minor < 0'
      )?.total ?? 0
    )
  }

  /**
   * M19-12: every line sold, and every line returned, in the period, with its
   * sales before tax and the cost recorded on the sale line. A return on an
   * invoice takes off the sales before tax it refunded; if the goods went back
   * on the shelf it also takes off their cost, otherwise the cost stays (the
   * goods are lost). A return without an invoice has no recorded cost.
   */
  profitLines(from: number, to: number): ProfitLine[] {
    const item = `COALESCE(NULLIF(trim(v.variant_name), ''), '')`
    return this.db.all<ProfitLine>(
      `SELECT s.completed_at AS at, s.sale_id AS saleId, s.invoice_number AS invoiceNumber,
              si.variant_id AS variantId,
              CASE WHEN ${item} = '' THEN p.name ELSE p.name || ' ' || v.variant_name END AS name,
              v.sku, p.category_id AS categoryId,
              coalesce(c.name, 'No category') AS categoryName,
              a.taxable_minor AS revenueMinor,
              CASE WHEN si.unit_cost_minor IS NULL THEN NULL
                   ELSE (si.quantity_milli * si.unit_cost_minor + 500) / 1000 END AS costMinor
       FROM sale_items si
       JOIN sales s ON s.sale_id = si.sale_id
       JOIN v_sale_item_amounts a ON a.sale_item_id = si.sale_item_id
       JOIN product_variants v ON v.variant_id = si.variant_id
       JOIN products p ON p.product_id = v.product_id
       LEFT JOIN categories c ON c.category_id = p.category_id
       WHERE s.completed_at >= ?1 AND s.completed_at < ?2
         AND NOT EXISTS (SELECT 1 FROM sale_voids x WHERE x.sale_id = s.sale_id)
       UNION ALL
       SELECT r.returned_at, si.sale_id, (SELECT x.invoice_number FROM sales x WHERE x.sale_id = si.sale_id), si.variant_id,
              CASE WHEN ${item} = '' THEN p.name ELSE p.name || ' ' || v.variant_name END,
              v.sku, p.category_id, coalesce(c.name, 'No category'),
              -(CASE WHEN a.prices_include_tax = 1 THEN a.credit_amount_minor - a.tax_minor
                     ELSE a.credit_amount_minor END),
              CASE WHEN si.unit_cost_minor IS NULL THEN NULL
                   WHEN ri.disposition = 'restock'
                     THEN -((ri.quantity_milli * si.unit_cost_minor + 500) / 1000)
                   ELSE 0 END
       FROM sale_return_items ri
       JOIN sale_returns r ON r.sale_return_id = ri.sale_return_id
       JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
       JOIN v_sale_return_item_amounts a ON a.sale_return_item_id = ri.sale_return_item_id
       JOIN product_variants v ON v.variant_id = si.variant_id
       JOIN products p ON p.product_id = v.product_id
       LEFT JOIN categories c ON c.category_id = p.category_id
       WHERE r.returned_at >= ?1 AND r.returned_at < ?2
       UNION ALL
       SELECT r.returned_at, NULL, NULL, i.variant_id,
              CASE WHEN ${item} = '' THEN p.name ELSE p.name || ' ' || v.variant_name END,
              v.sku, p.category_id, coalesce(c.name, 'No category'),
              -i.credit_amount_minor, NULL
       FROM no_invoice_return_items i
       JOIN no_invoice_returns r ON r.no_invoice_return_id = i.no_invoice_return_id
       JOIN product_variants v ON v.variant_id = i.variant_id
       JOIN products p ON p.product_id = v.product_id
       LEFT JOIN categories c ON c.category_id = p.category_id
       WHERE r.returned_at >= ?1 AND r.returned_at < ?2`,
      [from, to]
    )
  }

  /**
   * M19-21: every document of the period that moved money, or sold something: bills, refunds (on
   * invoices and without one), customers' repayments (advances included), supplier payments and
   * expenses. A bill's money in is what was paid, and a return's money out is what was paid back,
   * not what went on account. Voided bills, reversed repayments and payments, and voided expenses are
   * left out.
   */
  dayBookRows(from: number, to: number, fromDate: string, toDate: string): DayBookRow[] {
    return this.db.all<DayBookRow>(
      `SELECT t.completed_at AS at, 'sale' AS kind, t.invoice_number AS number,
              coalesce(c.name, 'Walk-in') AS party, t.grand_total_minor AS billMinor,
              (SELECT coalesce(sum(p.amount_minor), 0) FROM sale_payments p
               JOIN payment_methods m ON m.payment_method_id = p.payment_method_id
               WHERE p.sale_id = t.sale_id AND m.kind <> 'credit') AS inMinor,
              0 AS outMinor, NULL AS note
       FROM v_sale_totals t
       LEFT JOIN customers c ON c.customer_id = t.customer_id
       WHERE t.completed_at >= ?1 AND t.completed_at < ?2 AND t.is_voided = 0
       UNION ALL
       SELECT r.returned_at, 'return', r.return_number, coalesce(c.name, 'Walk-in'), NULL, 0,
              (SELECT coalesce(sum(f.amount_minor), 0) FROM return_refunds f
               JOIN payment_methods m ON m.payment_method_id = f.payment_method_id
               WHERE f.sale_return_id = r.sale_return_id AND m.kind <> 'credit'),
              r.reason
       FROM sale_returns r
       JOIN sales s ON s.sale_id = r.sale_id
       LEFT JOIN customers c ON c.customer_id = s.customer_id
       WHERE r.returned_at >= ?1 AND r.returned_at < ?2
       UNION ALL
       SELECT n.returned_at, 'return', n.return_number, coalesce(c.name, 'Walk-in'), NULL, 0,
              (SELECT coalesce(sum(f.amount_minor), 0) FROM no_invoice_return_refunds f
               JOIN payment_methods m ON m.payment_method_id = f.payment_method_id
               WHERE f.no_invoice_return_id = n.no_invoice_return_id AND m.kind <> 'credit'),
              n.reason
       FROM no_invoice_returns n
       LEFT JOIN customers c ON c.customer_id = n.customer_id
       WHERE n.returned_at >= ?1 AND n.returned_at < ?2
       UNION ALL
       SELECT cr.received_at, 'repayment', cr.receipt_number, c.name, NULL, cr.amount_minor, 0,
              cr.reference
       FROM customer_receipts cr
       JOIN customers c ON c.customer_id = cr.customer_id
       WHERE cr.received_at >= ?1 AND cr.received_at < ?2
         AND NOT EXISTS (SELECT 1 FROM customer_credit_entries x
                         WHERE x.reverses_customer_receipt_id = cr.customer_receipt_id)
       UNION ALL
       SELECT sp.paid_at, 'supplier_payment', sp.payment_number, s.name, NULL, 0, sp.amount_minor,
              sp.reference
       FROM supplier_payments sp
       JOIN suppliers s ON s.supplier_id = sp.supplier_id
       WHERE sp.paid_at >= ?1 AND sp.paid_at < ?2
         AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries x
                         WHERE x.reverses_supplier_payment_id = sp.supplier_payment_id)
       UNION ALL
       SELECT e.recorded_at, 'expense', '', k.name, NULL, 0, e.amount_minor, e.description
       FROM expenses e
       JOIN expense_categories k ON k.expense_category_id = e.expense_category_id
       WHERE e.expense_date >= ?3 AND e.expense_date <= ?4 AND e.archived_at IS NULL
       ORDER BY 1, 2, 3`,
      [from, to, fromDate, toDate]
    )
  }

  /**
   * M19-25: every line sold in the period, with what it came to before discount and the discount on
   * it (its own and its share of the bill discount). Voided bills are left out.
   */
  discountLines(from: number, to: number): DiscountLine[] {
    return this.db.all<DiscountLine>(
      `SELECT s.sale_id AS saleId, s.customer_id AS customerId,
              coalesce(c.name, 'Walk-in') AS customerName,
              si.variant_id AS variantId,
              CASE WHEN trim(coalesce(v.variant_name, '')) = '' THEN p.name
                   ELSE p.name || ' ' || v.variant_name END AS itemName, v.sku,
              a.gross_minor AS grossMinor, a.discount_minor AS discountMinor
       FROM sale_items si
       JOIN sales s ON s.sale_id = si.sale_id
       JOIN v_sale_item_amounts a ON a.sale_item_id = si.sale_item_id
       JOIN product_variants v ON v.variant_id = si.variant_id
       JOIN products p ON p.product_id = v.product_id
       LEFT JOIN customers c ON c.customer_id = s.customer_id
       WHERE s.completed_at >= ? AND s.completed_at < ?
         AND NOT EXISTS (SELECT 1 FROM sale_voids x WHERE x.sale_id = s.sale_id)`,
      [from, to]
    )
  }

  /** M11-22: the figures of one bill: sales before tax, and the cost recorded on each line when it was sold. */
  saleProfit(saleId: number): SaleProfit | null {
    const row = this.db.get<{
      lines: number
      revenue: number
      costed_revenue: number
      cost: number
      uncosted: number
    }>(
      `SELECT count(*) AS lines,
              coalesce(sum(a.taxable_minor), 0) AS revenue,
              coalesce(sum(CASE WHEN si.unit_cost_minor IS NULL THEN 0 ELSE a.taxable_minor END), 0) AS costed_revenue,
              coalesce(sum(CASE WHEN si.unit_cost_minor IS NULL THEN 0
                                ELSE (si.quantity_milli * si.unit_cost_minor + 500) / 1000 END), 0) AS cost,
              coalesce(sum(CASE WHEN si.unit_cost_minor IS NULL THEN 1 ELSE 0 END), 0) AS uncosted
       FROM sale_items si
       JOIN v_sale_item_amounts a ON a.sale_item_id = si.sale_item_id
       WHERE si.sale_id = ?`,
      [saleId]
    )
    if (!row || row.lines === 0) return null
    return {
      revenueMinor: row.revenue,
      costMinor: row.cost,
      costedRevenueMinor: row.costed_revenue,
      profitMinor: row.costed_revenue - row.cost,
      uncostedLines: row.uncosted
    }
  }

  /**
   * M19-13: customers' repayments received in the period, per payment method.
   * A repayment that was reversed is left out, so the figure is what stayed
   * collected.
   */
  repaymentsByMethod(from: number, to: number): MethodMoney[] {
    return this.methodMoney(
      `SELECT m.payment_method_id, m.name, m.kind, sum(r.amount_minor) AS amount_minor
       FROM customer_receipts r
       JOIN payment_methods m ON m.payment_method_id = r.payment_method_id
       WHERE r.received_at >= ? AND r.received_at < ?
         AND NOT EXISTS (SELECT 1 FROM customer_credit_entries x
                         WHERE x.reverses_customer_receipt_id = r.customer_receipt_id)
       GROUP BY m.payment_method_id`,
      from,
      to
    )
  }

  /** M19-13: what customers owe today, adding up only the accounts that owe. */
  totalOwedByCustomers(): number {
    return (
      this.db.get<{ total: number }>(
        'SELECT coalesce(sum(balance_minor), 0) AS total FROM v_customer_balances WHERE balance_minor > 0'
      )?.total ?? 0
    )
  }

  /** M19-13: what the store owes suppliers today, adding up only the accounts it owes. */
  totalOwedToSuppliers(): number {
    return (
      this.db.get<{ total: number }>(
        'SELECT coalesce(sum(balance_minor), 0) AS total FROM v_supplier_balances WHERE balance_minor > 0'
      )?.total ?? 0
    )
  }

  /**
   * M19-14: finalised, non-voided sales in the period, grouped by cashier,
   * category or customer. For a category the groups are made from the bill
   * lines, so a bill with items from two categories counts in both and
   * round-off (which belongs to the whole bill) is left out of `billedMinor`.
   */
  salesBreakdown(
    by: 'cashier' | 'category' | 'customer',
    from: number,
    to: number
  ): BreakdownSales[] {
    if (by === 'category') {
      return this.db.all<BreakdownSales>(
        `SELECT coalesce(p.category_id, 0) AS key,
                coalesce(c.name, 'No category') AS label,
                count(DISTINCT s.sale_id) AS billCount,
                sum(a.gross_minor) AS grossMinor, sum(a.discount_minor) AS discountMinor,
                sum(a.tax_minor) AS taxMinor, sum(a.total_minor) AS billedMinor,
                0 AS roundOffMinor, 0 AS soldOnCreditMinor
         FROM sale_items si
         JOIN sales s ON s.sale_id = si.sale_id
         JOIN v_sale_item_amounts a ON a.sale_item_id = si.sale_item_id
         JOIN product_variants v ON v.variant_id = si.variant_id
         JOIN products p ON p.product_id = v.product_id
         LEFT JOIN categories c ON c.category_id = p.category_id
         WHERE s.completed_at >= ? AND s.completed_at < ?
           AND NOT EXISTS (SELECT 1 FROM sale_voids x WHERE x.sale_id = s.sale_id)
         GROUP BY key, label`,
        [from, to]
      )
    }
    const [key, label, join] =
      by === 'cashier'
        ? ['t.cashier_user_id', 'u.display_name', 'JOIN users u ON u.user_id = t.cashier_user_id']
        : [
            'coalesce(t.customer_id, 0)',
            `coalesce(c.name, 'Walk-in customers')`,
            'LEFT JOIN customers c ON c.customer_id = t.customer_id'
          ]
    return this.db.all<BreakdownSales>(
      `SELECT ${key} AS key, ${label} AS label, count(*) AS billCount,
              sum(t.gross_minor) AS grossMinor, sum(t.discount_minor) AS discountMinor,
              sum(t.tax_minor) AS taxMinor, sum(t.grand_total_minor) AS billedMinor,
              sum(t.round_off_minor) AS roundOffMinor,
              sum((SELECT coalesce(sum(p.amount_minor), 0) FROM sale_payments p
                   JOIN payment_methods m ON m.payment_method_id = p.payment_method_id
                   WHERE p.sale_id = t.sale_id AND m.kind = 'credit')) AS soldOnCreditMinor
       FROM v_sale_totals t
       ${join}
       WHERE t.completed_at >= ? AND t.completed_at < ? AND t.is_voided = 0
       GROUP BY key, label`,
      [from, to]
    )
  }

  /**
   * M19-14: what was refunded in the period, for the same groups. A refund counts for the cashier
   * who processed the return, the customer of the bill it came off (or the customer named on a
   * return without a bill), and the category of the goods that came back.
   */
  refundsBreakdown(
    by: 'cashier' | 'category' | 'customer',
    from: number,
    to: number
  ): BreakdownRefunds[] {
    if (by === 'category') {
      return this.db.all<BreakdownRefunds>(
        `SELECT g.key, coalesce(c.name, 'No category') AS label, g.amountMinor FROM (
          SELECT key, sum(amount) AS amountMinor FROM (
           SELECT coalesce(p.category_id, 0) AS key,
                  CASE WHEN a.prices_include_tax = 1 THEN a.credit_amount_minor
                       ELSE a.credit_amount_minor + a.tax_minor END AS amount
           FROM v_sale_return_item_amounts a
           JOIN sale_returns r ON r.sale_return_id = a.sale_return_id
           JOIN product_variants v ON v.variant_id = a.variant_id
           JOIN products p ON p.product_id = v.product_id
           WHERE r.returned_at >= ?1 AND r.returned_at < ?2
           UNION ALL
           SELECT coalesce(p.category_id, 0), i.credit_amount_minor
           FROM no_invoice_return_items i
           JOIN no_invoice_returns r ON r.no_invoice_return_id = i.no_invoice_return_id
           JOIN product_variants v ON v.variant_id = i.variant_id
           JOIN products p ON p.product_id = v.product_id
           WHERE r.returned_at >= ?1 AND r.returned_at < ?2
          ) GROUP BY key
         ) g LEFT JOIN categories c ON c.category_id = g.key`,
        [from, to]
      )
    }
    const [invoiceKey, noInvoiceKey, label, join] =
      by === 'cashier'
        ? [
            'r.processed_by_user_id',
            'r.processed_by_user_id',
            'u.display_name',
            'JOIN users u ON u.user_id = g.key'
          ]
        : [
            'coalesce(s.customer_id, 0)',
            'coalesce(r.customer_id, 0)',
            `coalesce(c.name, 'Walk-in customers')`,
            'LEFT JOIN customers c ON c.customer_id = g.key'
          ]
    return this.db.all<BreakdownRefunds>(
      `SELECT g.key, ${label} AS label, g.amountMinor FROM (
       SELECT key, sum(amount) AS amountMinor FROM (
         SELECT ${invoiceKey} AS key, t.refund_due_minor AS amount
         FROM v_sale_return_totals t
         JOIN sale_returns r ON r.sale_return_id = t.sale_return_id
         JOIN sales s ON s.sale_id = r.sale_id
         WHERE r.returned_at >= ?1 AND r.returned_at < ?2
         UNION ALL
         SELECT ${noInvoiceKey}, t.refund_due_minor
         FROM v_no_invoice_return_totals t
         JOIN no_invoice_returns r ON r.no_invoice_return_id = t.no_invoice_return_id
         WHERE r.returned_at >= ?1 AND r.returned_at < ?2
       ) GROUP BY key
       ) g ${join}`,
      [from, to]
    )
  }
}
