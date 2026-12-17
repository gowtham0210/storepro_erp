import type {
  HeldBillDetail,
  HeldBillLineDetail,
  HeldBillLineInput,
  HeldBillSummary,
  ItemLookup,
  LastPrice,
  SaleDetail,
  SaleReferences,
  SaleLineDetail,
  SaleListFilter,
  SaleListItem,
  SaleListPage,
  SaleVoidInfo
} from '@shared/ipc/contract'
import type { PriceSource } from '@shared/ipc/contract'
import { financialYearOf, formatInvoiceNumber, type InvoiceSeries } from '@shared/invoiceSeries'
import { businessDateOf } from '@shared/storeTime'
import type { CalculatedPayment } from '@shared/payments'
import type { TaxAmount, TaxComponentCode, TaxSummaryRow } from '@shared/pricing'
import type { SQLInputValue } from 'node:sqlite'
import { packColumns, withItemPackStock } from '../catalog/packStock'
import { itemName } from '../catalog/productRepository'
import type { Database } from '../db/database'
import { Repository } from '../db/repository'
import type { Clock } from '../lib/clock'
import type { PaymentRepository } from '../payments/paymentRepository'

export type SeriesRow = Omit<InvoiceSeries, 'tooLongForGst'> & { minDigits: number }

export const DEFAULT_PAGE_SIZE = 50

export interface CheckoutVariantSnapshot {
  variantId: number
  productId: number
  name: string
  sku: string
  hsnCode: string | null
  unitCode: string
  allowsFraction: boolean
  sellingPriceMinor: number
  mrpMinor: number | null
  costPriceMinor: number | null
  taxClassId: number
  rateBp: number
  cessRateBp: number
  tracksInventory: boolean
  active: boolean
}

interface VariantSnapshotRow {
  variant_id: number
  product_id: number
  product_name: string
  variant_name: string | null
  sku: string
  hsn_code: string | null
  unit_code: string
  allows_fraction: number
  selling_price_minor: number
  mrp_minor: number | null
  cost_price_minor: number | null
  tax_class_id: number
  rate_bp: number
  cess_rate_bp: number
  tracks_inventory: number
  product_archived_at: number | null
  variant_archived_at: number | null
}

export interface CreateSaleLineRecord {
  /** A note typed on this line, printed under the item. */
  note?: string | null
  variantId: number
  description: string
  hsnCode: string | null
  unitCode: string
  quantityMilli: number
  unitPriceMinor: number
  discountMinor: number
  unitCostMinor: number | null
  taxes: TaxAmount[]
  /** M10-11: where the unit price came from; null for a price kept from a held bill (M10-17). */
  priceSource: PriceSource | null
  priceListId: number | null
  /** M10-14: the offers the line was sold with. */
  offerId: number | null
  offerName: string | null
  offerSavingMinor: number
}

export interface CreateSaleRecord {
  checkoutKey: string
  cashierUserId: number
  customerId: number | null
  /** M10-11: the customer's own price list now. */
  priceListId: number | null
  pricesIncludeTax: boolean
  /** GST phase C: the state an inter-state sale was supplied in; null for the store's state. */
  placeOfSupplyCode?: string | null
  /** Where this bill's goods are delivered; null: the customer's saved delivery address. */
  shippingAddress?: string | null
  /** The buyer's order number and date, and details typed for this bill. */
  references?: SaleReferences | null
  /** Which number series the bill's number comes from; null: the standard series (M13-07). */
  seriesId?: number | null
  /** The store's time zone, for the financial year of the bill (series that restart each year use it). */
  timeZone: string
  /** M11-17: the customer's payment terms, kept on a sale that put money on their account. */
  paymentTermsDays?: number | null
  roundOffMinor: number
  lines: CreateSaleLineRecord[]
  payments: CalculatedPayment[]
  heldBillId: number | null
}

interface SaleHeaderRow {
  sale_id: number
  invoice_number: string
  checkout_key: string
  completed_at: number
  cashier_user_id: number
  cashier_name: string
  customer_id: number | null
  customer_name: string | null
  price_list_name: string | null
  prices_include_tax: number
  place_of_supply_code: string | null
  payment_terms_days: number | null
  gross_minor: number
  discount_minor: number
  taxable_minor: number
  tax_minor: number
  round_off_minor: number
  grand_total_minor: number
  paid_minor: number
}

interface SaleLineRow {
  sale_item_id: number
  line_number: number
  variant_id: number
  description: string
  line_note: string | null
  sku: string
  hsn_code: string | null
  unit_code: string
  allows_fraction: number
  quantity_milli: number
  unit_price_minor: number
  price_source: PriceSource | null
  offer_name: string | null
  offer_saving_minor: number
  price_list_name: string | null
  gross_minor: number
  discount_minor: number
  net_minor: number
  taxable_minor: number
  tax_minor: number
  total_minor: number
}

interface SaleItemTaxRow {
  sale_item_id: number
  tax_component_code: TaxComponentCode
  rate_bp: number
  amount_minor: number
}

interface SaleVoidRow {
  voided_at: number
  voided_by_user_id: number
  voided_by_name: string
  approved_by_user_id: number | null
  approved_by_name: string | null
  reason: string
}

interface SaleListRow {
  sale_id: number
  invoice_number: string
  completed_at: number
  cashier_name: string
  customer_name: string | null
  price_list_name: string | null
  line_count: number
  grand_total_minor: number
  payment_summary: string | null
  is_voided: number
}

interface HeldBillSummaryRow {
  held_bill_id: number
  label: string | null
  customer_id: number | null
  customer_name: string | null
  held_by_user_id: number
  held_by_name: string
  held_at: number
  line_count: number
  item_summary: string | null
}

interface HeldBillLineRow {
  line_number: number
  variant_id: number
  product_id: number
  product_name: string
  variant_name: string | null
  sku: string
  unit_code: string
  allows_fraction: number
  selling_price_minor: number
  mrp_minor: number | null
  tax_class_id: number
  tracks_inventory: number
  on_hand_milli: number | null
  reorder_level_milli: number | null
  quantity_milli: number
  unit_price_override_minor: number | null
  discount_minor: number
}

const ON_HAND = `CASE WHEN p.tracks_inventory = 1
  THEN (SELECT coalesce(sum(m.quantity_delta_milli), 0) FROM v_inventory_movements m
        WHERE m.variant_id = v.variant_id)
  END`

/**
 * Completed sales, sale items, item taxes, sale voids and held bills (M11, M13-01).
 */
export class SalesRepository extends Repository {
  constructor(
    db: Database,
    clock: Clock,
    private readonly payments: PaymentRepository
  ) {
    super(db, clock)
  }

  findVariantForCheckout(variantId: number): CheckoutVariantSnapshot | null {
    const row = this.db.get<VariantSnapshotRow>(
      `SELECT v.variant_id, p.product_id, p.name AS product_name, v.variant_name, v.sku,
              p.hsn_code, v.unit_code, u.allows_fraction, v.selling_price_minor, v.mrp_minor,
              v.cost_price_minor, p.tax_class_id, tc.rate_bp, tc.cess_rate_bp, p.tracks_inventory,
              p.archived_at AS product_archived_at, v.archived_at AS variant_archived_at
       FROM product_variants v
       JOIN products p ON p.product_id = v.product_id
       JOIN units u ON u.unit_code = v.unit_code
       JOIN tax_classes tc ON tc.tax_class_id = p.tax_class_id
       WHERE v.variant_id = ?`,
      [variantId]
    )
    if (!row) return null
    return {
      variantId: row.variant_id,
      productId: row.product_id,
      name: itemName(row.product_name, row.variant_name),
      sku: row.sku,
      hsnCode: row.hsn_code,
      unitCode: row.unit_code,
      allowsFraction: row.allows_fraction === 1,
      sellingPriceMinor: row.selling_price_minor,
      mrpMinor: row.mrp_minor,
      costPriceMinor: row.cost_price_minor,
      taxClassId: row.tax_class_id,
      rateBp: row.rate_bp,
      cessRateBp: row.cess_rate_bp,
      tracksInventory: row.tracks_inventory === 1,
      active: row.product_archived_at === null && row.variant_archived_at === null
    }
  }

  findCustomer(customerId: number): {
    customerId: number
    name: string
    active: boolean
    allowCredit: boolean
    priceListId: number | null
    taxRegistrationNumber: string | null
    stateCode: string | null
    shippingAddress: string | null
    paymentTermsDays: number | null
  } | null {
    const row = this.db.get<{
      customer_id: number
      name: string
      archived_at: number | null
      allow_credit: number
      price_list_id: number | null
      tax_registration_number: string | null
      state_code: string | null
      shipping_address: string | null
      payment_terms_days?: number | null
    }>('SELECT * FROM customers WHERE customer_id = ?', [customerId])
    if (!row) return null
    return {
      customerId: row.customer_id,
      name: row.name,
      active: row.archived_at === null,
      allowCredit: row.allow_credit === 1,
      priceListId: row.price_list_id,
      taxRegistrationNumber: row.tax_registration_number,
      stateCode: row.state_code,
      shippingAddress: row.shipping_address,
      paymentTermsDays: row.payment_terms_days ?? null
    }
  }

  /** The ids of a sale's lines, in line order. */
  saleItemIds(saleId: number): number[] {
    return this.db
      .all<{ sale_item_id: number }>(
        'SELECT sale_item_id FROM sale_items WHERE sale_id = ? ORDER BY line_number',
        [saleId]
      )
      .map((r) => r.sale_item_id)
  }

  findSaleIdByCheckoutKey(checkoutKey: string): number | null {
    return (
      this.db.get<{ sale_id: number }>('SELECT sale_id FROM sales WHERE checkout_key = ?', [
        checkoutKey
      ])?.sale_id ?? null
    )
  }

  /**
   * Persist a sale, its item snapshots, tax rows and payment records inside an
   * active transaction, allocating the next sequential invoice number (M11-07, M13-01).
   */
  createSale(input: CreateSaleRecord): number {
    const invoiceNumber = this.allocateInvoiceNumber(
      input.seriesId ?? null,
      this.financialYear(input.timeZone)
    )
    const saleId = this.insert('sales', {
      invoice_number: invoiceNumber,
      checkout_key: input.checkoutKey,
      completed_at: this.now(),
      cashier_user_id: input.cashierUserId,
      customer_id: input.customerId,
      price_list_id: input.priceListId,
      prices_include_tax: input.pricesIncludeTax ? 1 : 0,
      round_off_minor: input.roundOffMinor,
      ...(input.placeOfSupplyCode ? { place_of_supply_code: input.placeOfSupplyCode } : {}),
      ...(input.paymentTermsDays == null ? {} : { payment_terms_days: input.paymentTermsDays })
    })

    // A4-15: keep the customer's details as they are now, so a reprint of the invoice matches.
    if (input.customerId !== null) {
      // The delivery address of this bill, else the customer's own. Written only when there is one.
      const shipping = input.shippingAddress?.trim() || null
      this.db.run(
        shipping
          ? `INSERT INTO sale_customer_details
               (sale_id, customer_name, phone, address, tax_registration_number, shipping_address)
             SELECT ?, name, phone, address, tax_registration_number, ?
             FROM customers WHERE customer_id = ?`
          : `INSERT INTO sale_customer_details
               (sale_id, customer_name, phone, address, tax_registration_number)
             SELECT ?, name, phone, address, tax_registration_number
             FROM customers WHERE customer_id = ?`,
        shipping ? [saleId, shipping, input.customerId] : [saleId, input.customerId]
      )
    }

    input.lines.forEach((line, index) => {
      const saleItemId = this.insert('sale_items', {
        sale_id: saleId,
        line_number: index + 1,
        variant_id: line.variantId,
        description: line.description,
        hsn_code: line.hsnCode,
        unit_code: line.unitCode,
        quantity_milli: line.quantityMilli,
        unit_price_minor: line.unitPriceMinor,
        discount_minor: line.discountMinor,
        unit_cost_minor: line.unitCostMinor,
        price_source: line.priceSource,
        price_list_id: line.priceListId,
        offer_id: line.offerId,
        offer_name: line.offerName,
        offer_saving_minor: line.offerSavingMinor,
        ...(line.note?.trim() ? { line_note: line.note.trim() } : {}),
        ...packColumns(this.db, line.variantId)
      })
      for (const tax of line.taxes) {
        this.insert('sale_item_taxes', {
          sale_item_id: saleItemId,
          tax_component_code: tax.code,
          rate_bp: tax.rateBp,
          amount_minor: tax.amountMinor
        })
      }
    })

    this.payments.recordSalePayments(saleId, input.payments)

    if (input.heldBillId !== null) {
      this.deleteHeldBill(input.heldBillId)
    }

    const refs = input.references
    if (refs && (refs.poNumber?.trim() || refs.poDate || refs.custom.length > 0)) {
      this.db.run(
        'INSERT INTO sale_references (sale_id, po_number, po_date, custom_fields) VALUES (?, ?, ?, ?)',
        [saleId, refs.poNumber?.trim() || null, refs.poDate || null, JSON.stringify(refs.custom)]
      )
    }

    return saleId
  }

  // ---- Number series (M13-07) ---------------------------------------------------------------

  /** The financial year today, such as "26-27". */
  financialYear(timeZone: string): string {
    return financialYearOf(businessDateOf(this.now(), timeZone))
  }

  private invoiceNumberTaken(candidate: string): boolean {
    return Boolean(this.db.get('SELECT 1 FROM sales WHERE invoice_number = ?', [candidate]))
  }

  private setting(key: string): string | null {
    return (
      this.db.get<{ setting_value: string }>(
        'SELECT setting_value FROM app_settings WHERE setting_key = ?',
        [key]
      )?.setting_value ?? null
    )
  }

  private putSetting(key: string, value: string): void {
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [key, value, this.now()]
    )
  }

  /** Whether the standard series starts again at 1 each financial year. */
  standardResetsYearly(): boolean {
    return this.setting('invoice_standard_yearly') === '1'
  }

  setStandardResetsYearly(on: boolean): void {
    this.putSetting('invoice_standard_yearly', on ? '1' : '0')
  }

  /**
   * The next invoice number of a series, and the counter moved on. A series that restarts each year
   * goes back to 1 on the first bill of a new financial year, and its numbers carry the year.
   */
  allocateInvoiceNumber(seriesId: number | null, fy: string): string {
    if (seriesId === null) {
      if (!this.standardResetsYearly()) {
        return this.nextDocumentNumber('sale_invoice', (c) => this.invoiceNumberTaken(c))
      }
      if (this.setting('invoice_standard_fy') !== fy) {
        this.db.run(
          "UPDATE document_sequences SET next_number = 1 WHERE document_type = 'sale_invoice'"
        )
        this.putSetting('invoice_standard_fy', fy)
      }
      const seq = this.db.get<{ prefix: string; next_number: number; min_digits: number }>(
        "SELECT prefix, next_number, min_digits FROM document_sequences WHERE document_type = 'sale_invoice'"
      )
      if (!seq) throw new Error('Document sequence sale_invoice not found')
      let count = seq.next_number
      while (this.invoiceNumberTaken(formatInvoiceNumber(seq.prefix, count, seq.min_digits, fy)))
        count++
      this.db.run(
        "UPDATE document_sequences SET next_number = ? WHERE document_type = 'sale_invoice'",
        [count + 1]
      )
      return formatInvoiceNumber(seq.prefix, count, seq.min_digits, fy)
    }
    const row = this.db.get<{
      prefix: string
      next_number: number
      min_digits: number
      resets_yearly: number
      last_fy: string | null
      active: number
    }>('SELECT * FROM invoice_series WHERE series_id = ?', [seriesId])
    if (!row || row.active !== 1) throw new Error('That number series is not in use')
    const yearly = row.resets_yearly === 1
    let count = yearly && row.last_fy !== fy ? 1 : row.next_number
    while (
      this.invoiceNumberTaken(
        formatInvoiceNumber(row.prefix, count, row.min_digits, yearly ? fy : null)
      )
    )
      count++
    this.db.run(
      'UPDATE invoice_series SET next_number = ?, last_fy = ?, updated_at = ? WHERE series_id = ?',
      [count + 1, yearly ? fy : row.last_fy, this.now(), seriesId]
    )
    return formatInvoiceNumber(row.prefix, count, row.min_digits, yearly ? fy : null)
  }

  /** The standard series and the added ones, for the settings screen and the bill. */
  listSeries(fy: string): SeriesRow[] {
    const standard = this.db.get<{ prefix: string; next_number: number; min_digits: number }>(
      "SELECT prefix, next_number, min_digits FROM document_sequences WHERE document_type = 'sale_invoice'"
    )
    const out: SeriesRow[] = []
    if (standard) {
      const yearly = this.standardResetsYearly()
      const fresh = yearly && this.setting('invoice_standard_fy') !== fy
      out.push({
        seriesId: null,
        prefix: standard.prefix,
        isStandard: true,
        nextNumberText: formatInvoiceNumber(
          standard.prefix,
          fresh ? 1 : standard.next_number,
          standard.min_digits,
          yearly ? fy : null
        ),
        resetsYearly: yearly,
        active: true,
        minDigits: standard.min_digits
      })
    }
    for (const row of this.db.all<{
      series_id: number
      prefix: string
      next_number: number
      min_digits: number
      resets_yearly: number
      last_fy: string | null
      active: number
    }>('SELECT * FROM invoice_series ORDER BY series_id')) {
      const yearly = row.resets_yearly === 1
      const fresh = yearly && row.last_fy !== fy
      out.push({
        seriesId: row.series_id,
        prefix: row.prefix,
        isStandard: false,
        nextNumberText: formatInvoiceNumber(
          row.prefix,
          fresh ? 1 : row.next_number,
          row.min_digits,
          yearly ? fy : null
        ),
        resetsYearly: yearly,
        active: row.active === 1,
        minDigits: row.min_digits
      })
    }
    return out
  }

  /** True when another series (or the standard one) already uses this prefix. */
  seriesPrefixTaken(prefix: string, exceptSeriesId: number | null): boolean {
    const standard = this.db.get<{ prefix: string }>(
      "SELECT prefix FROM document_sequences WHERE document_type = 'sale_invoice'"
    )
    if (standard?.prefix.toUpperCase() === prefix.toUpperCase()) return true
    return Boolean(
      this.db.get('SELECT 1 FROM invoice_series WHERE prefix = ? AND series_id IS NOT ?', [
        prefix,
        exceptSeriesId
      ])
    )
  }

  createSeries(input: { prefix: string; resetsYearly: boolean; active: boolean }): number {
    return this.insertWithTimestamps('invoice_series', {
      prefix: input.prefix,
      resets_yearly: input.resetsYearly ? 1 : 0,
      active: input.active ? 1 : 0
    })
  }

  updateSeries(
    seriesId: number,
    input: { prefix: string; resetsYearly: boolean; active: boolean }
  ): void {
    this.update('invoice_series', 'series_id', seriesId, {
      prefix: input.prefix,
      resets_yearly: input.resetsYearly ? 1 : 0,
      active: input.active ? 1 : 0
    })
  }

  /** How many bills use a series' prefix; a prefix cannot change once a bill has it. */
  seriesBillCount(prefix: string): number {
    return (
      this.db.get<{ n: number }>('SELECT count(*) AS n FROM sales WHERE invoice_number LIKE ?', [
        `${prefix.replace(/[\\%_]/g, '\\$&')}%`
      ])?.n ?? 0
    )
  }

  /** M11-20: the unit prices charged to a customer for an item, newest bill first. */
  lastPrices(customerId: number, variantId: number, limit: number): LastPrice[] {
    return this.db.all<LastPrice>(
      `SELECT s.invoice_number AS invoiceNumber, s.completed_at AS completedAt,
              si.unit_price_minor AS unitPriceMinor, si.quantity_milli AS quantityMilli
       FROM sale_items si
       JOIN sales s ON s.sale_id = si.sale_id
       WHERE s.customer_id = ? AND si.variant_id = ?
         AND NOT EXISTS (SELECT 1 FROM sale_voids x WHERE x.sale_id = s.sale_id)
       ORDER BY s.completed_at DESC, s.sale_id DESC
       LIMIT ?`,
      [customerId, variantId, limit]
    )
  }

  /** M11-18, M11-19: what was typed for this bill, or null when nothing was. */
  referencesOf(saleId: number): SaleReferences | null {
    const row = this.db.get<{
      po_number: string | null
      po_date: string | null
      custom_fields: string
    }>('SELECT po_number, po_date, custom_fields FROM sale_references WHERE sale_id = ?', [saleId])
    if (!row) return null
    return {
      poNumber: row.po_number,
      poDate: row.po_date,
      custom: JSON.parse(row.custom_fields) as { label: string; value: string }[]
    }
  }

  /**
   * A4-15: the customer's details as they were when the sale was made, or null for a sale without
   * a customer and for a sale made before the details were kept.
   */
  customerDetailsOf(saleId: number): {
    name: string
    phone: string | null
    address: string | null
    taxRegistrationNumber: string | null
    shippingAddress: string | null
  } | null {
    const row = this.db.get<{
      customer_name: string
      phone: string | null
      address: string | null
      tax_registration_number: string | null
      shipping_address: string | null
    }>(
      `SELECT customer_name, phone, address, tax_registration_number, shipping_address
       FROM sale_customer_details WHERE sale_id = ?`,
      [saleId]
    )
    return row
      ? {
          name: row.customer_name,
          phone: row.phone,
          address: row.address,
          taxRegistrationNumber: row.tax_registration_number,
          shippingAddress: row.shipping_address
        }
      : null
  }

  get(saleId: number): SaleDetail | null {
    const header = this.db.get<SaleHeaderRow>(
      `SELECT t.sale_id, t.invoice_number, s.checkout_key, t.completed_at, t.cashier_user_id,
              u.display_name AS cashier_name, t.customer_id, c.name AS customer_name,
              (SELECT l.name FROM price_lists l WHERE l.price_list_id = s.price_list_id) AS price_list_name,
              s.prices_include_tax, s.place_of_supply_code, s.payment_terms_days, t.gross_minor, t.discount_minor, t.taxable_minor,
              t.tax_minor, t.round_off_minor, t.grand_total_minor, t.paid_minor
       FROM v_sale_totals t
       JOIN sales s ON s.sale_id = t.sale_id
       JOIN users u ON u.user_id = t.cashier_user_id
       LEFT JOIN customers c ON c.customer_id = t.customer_id
       WHERE t.sale_id = ?`,
      [saleId]
    )
    if (!header) return null

    const taxRows = this.db.all<SaleItemTaxRow>(
      `SELECT sit.sale_item_id, sit.tax_component_code, sit.rate_bp, sit.amount_minor
       FROM sale_item_taxes sit
       JOIN sale_items si ON si.sale_item_id = sit.sale_item_id
       WHERE si.sale_id = ?
       ORDER BY sit.sale_item_id, sit.tax_component_code`,
      [saleId]
    )
    const taxesByItem = new Map<number, TaxAmount[]>()
    for (const row of taxRows) {
      const list = taxesByItem.get(row.sale_item_id) ?? []
      list.push({
        code: row.tax_component_code,
        rateBp: row.rate_bp,
        amountMinor: row.amount_minor
      })
      taxesByItem.set(row.sale_item_id, list)
    }

    const lines = this.db
      .all<SaleLineRow>(
        `SELECT si.sale_item_id, si.line_number, si.variant_id, si.description, si.line_note, v.sku,
                si.hsn_code, si.unit_code, un.allows_fraction, si.quantity_milli,
                si.unit_price_minor, si.price_source, si.offer_name, si.offer_saving_minor,
                (SELECT l.name FROM price_lists l WHERE l.price_list_id = si.price_list_id) AS price_list_name,
                a.gross_minor, a.discount_minor, a.net_minor,
                a.taxable_minor, a.tax_minor, a.total_minor
         FROM sale_items si
         JOIN v_sale_item_amounts a ON a.sale_item_id = si.sale_item_id
         JOIN product_variants v ON v.variant_id = si.variant_id
         JOIN units un ON un.unit_code = si.unit_code
         WHERE si.sale_id = ?
         ORDER BY si.line_number`,
        [saleId]
      )
      .map((row): SaleLineDetail => ({
        saleItemId: row.sale_item_id,
        lineNumber: row.line_number,
        variantId: row.variant_id,
        description: row.description,
        note: row.line_note,
        sku: row.sku,
        hsnCode: row.hsn_code,
        unitCode: row.unit_code,
        allowsFraction: row.allows_fraction === 1,
        quantityMilli: row.quantity_milli,
        unitPriceMinor: row.unit_price_minor,
        priceSource: row.price_source,
        priceListName: row.price_list_name,
        offerName: row.offer_name,
        offerSavingMinor: row.offer_saving_minor,
        grossMinor: row.gross_minor,
        discountMinor: row.discount_minor,
        netMinor: row.net_minor,
        taxableMinor: row.taxable_minor,
        taxMinor: row.tax_minor,
        totalMinor: row.total_minor,
        taxes: taxesByItem.get(row.sale_item_id) ?? []
      }))

    const summary = new Map<string, TaxSummaryRow>()
    for (const line of lines) {
      for (const tax of line.taxes) {
        const key = `${tax.code}:${tax.rateBp}`
        const existing = summary.get(key) ?? { ...tax, amountMinor: 0, taxableMinor: 0 }
        existing.amountMinor += tax.amountMinor
        existing.taxableMinor += line.taxableMinor
        summary.set(key, existing)
      }
    }

    const payments = this.payments.listSalePayments(saleId)
    const refunds = this.payments.listRefundsForSale(saleId)
    const tenderedMinor = payments.reduce((sum, p) => sum + (p.tenderedMinor ?? p.amountMinor), 0)
    const changeMinor = payments.reduce((sum, p) => sum + p.changeMinor, 0)

    const voidRow = this.db.get<SaleVoidRow>(
      `SELECT sv.voided_at, sv.voided_by_user_id, u.display_name AS voided_by_name,
              sv.approved_by_user_id, ap.display_name AS approved_by_name, sv.reason
       FROM sale_voids sv
       JOIN users u ON u.user_id = sv.voided_by_user_id
       LEFT JOIN users ap ON ap.user_id = sv.approved_by_user_id
       WHERE sv.sale_id = ?`,
      [saleId]
    )
    const voidInfo: SaleVoidInfo | null = voidRow
      ? {
          voidedAt: voidRow.voided_at,
          voidedByUserId: voidRow.voided_by_user_id,
          voidedByName: voidRow.voided_by_name,
          approvedByUserId: voidRow.approved_by_user_id,
          approvedByName: voidRow.approved_by_name,
          reason: voidRow.reason
        }
      : null

    return {
      saleId: header.sale_id,
      invoiceNumber: header.invoice_number,
      checkoutKey: header.checkout_key,
      completedAt: header.completed_at,
      cashierUserId: header.cashier_user_id,
      cashierName: header.cashier_name,
      customerId: header.customer_id,
      customerName: header.customer_name,
      priceListName: header.price_list_name,
      pricesIncludeTax: header.prices_include_tax === 1,
      placeOfSupplyCode: header.place_of_supply_code,
      paymentTermsDays: header.payment_terms_days,
      grossMinor: header.gross_minor,
      discountMinor: header.discount_minor,
      taxableMinor: header.taxable_minor,
      taxMinor: header.tax_minor,
      roundOffMinor: header.round_off_minor,
      grandTotalMinor: header.grand_total_minor,
      paidMinor: header.paid_minor,
      tenderedMinor,
      changeMinor,
      lines,
      taxSummary: [...summary.values()],
      payments,
      refunds,
      voidInfo,
      references: this.referencesOf(saleId)
    }
  }

  findByInvoice(invoiceNumber: string): SaleDetail | null {
    const row = this.db.get<{ sale_id: number }>(
      'SELECT sale_id FROM sales WHERE invoice_number = ? COLLATE NOCASE',
      [invoiceNumber.trim()]
    )
    return row ? this.get(row.sale_id) : null
  }

  list(filter: SaleListFilter): SaleListPage {
    const conditions: string[] = []
    const params: SQLInputValue[] = []

    const search = filter.search?.trim()
    if (search) {
      const pattern = `%${search}%`
      conditions.push(
        '(t.invoice_number LIKE ? COLLATE NOCASE OR c.name LIKE ? COLLATE NOCASE OR u.display_name LIKE ? COLLATE NOCASE)'
      )
      params.push(pattern, pattern, pattern)
    }

    if (filter.status === 'completed') {
      conditions.push('t.is_voided = 0')
    } else if (filter.status === 'voided') {
      conditions.push('t.is_voided = 1')
    }

    if (filter.from !== undefined) {
      conditions.push('t.completed_at >= ?')
      params.push(filter.from)
    }
    if (filter.to !== undefined) {
      conditions.push('t.completed_at < ?')
      params.push(filter.to)
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    const total =
      this.db.get<{ n: number }>(
        `SELECT count(*) AS n
         FROM v_sale_totals t
         JOIN users u ON u.user_id = t.cashier_user_id
         LEFT JOIN customers c ON c.customer_id = t.customer_id
         ${where}`,
        params
      )?.n ?? 0

    const limit = filter.limit ?? DEFAULT_PAGE_SIZE
    const offset = filter.offset ?? 0

    const items = this.db
      .all<SaleListRow>(
        `SELECT t.sale_id, t.invoice_number, t.completed_at, u.display_name AS cashier_name,
                c.name AS customer_name,
                (SELECT l.name FROM price_lists l
                 JOIN sales sl ON sl.price_list_id = l.price_list_id
                 WHERE sl.sale_id = t.sale_id) AS price_list_name,
                t.line_count, t.grand_total_minor, t.is_voided,
                (SELECT group_concat(m.name, ', ')
                 FROM (SELECT DISTINCT pm.name, pm.sort_order
                       FROM sale_payments sp
                       JOIN payment_methods pm ON pm.payment_method_id = sp.payment_method_id
                       WHERE sp.sale_id = t.sale_id
                       ORDER BY pm.sort_order, pm.name) m) AS payment_summary
         FROM v_sale_totals t
         JOIN users u ON u.user_id = t.cashier_user_id
         LEFT JOIN customers c ON c.customer_id = t.customer_id
         ${where}
         ORDER BY t.completed_at DESC, t.sale_id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      )
      .map((row): SaleListItem => ({
        saleId: row.sale_id,
        invoiceNumber: row.invoice_number,
        completedAt: row.completed_at,
        cashierName: row.cashier_name,
        customerName: row.customer_name,
        priceListName: row.price_list_name,
        lineCount: row.line_count,
        grandTotalMinor: row.grand_total_minor,
        paymentSummary: row.payment_summary ?? '—',
        isVoided: row.is_voided === 1
      }))

    return { items, total }
  }

  hasReturns(saleId: number): boolean {
    return (
      this.db.get('SELECT 1 AS found FROM sale_returns WHERE sale_id = ? LIMIT 1', [saleId]) !==
      undefined
    )
  }

  voidSale(input: {
    saleId: number
    voidedByUserId: number
    approvedByUserId: number | null
    reason: string
  }): void {
    this.insert('sale_voids', {
      sale_id: input.saleId,
      voided_at: this.now(),
      voided_by_user_id: input.voidedByUserId,
      approved_by_user_id: input.approvedByUserId,
      reason: input.reason
    })
  }

  holdBill(input: {
    label: string | null
    customerId: number | null
    heldByUserId: number
    items: readonly (HeldBillLineInput & { priceChecked?: boolean })[]
  }): HeldBillSummary {
    const heldBillId = this.insert('held_bills', {
      label: input.label,
      customer_id: input.customerId,
      held_by_user_id: input.heldByUserId,
      held_at: this.now()
    })
    input.items.forEach((line, index) => {
      this.insert('held_bill_items', {
        held_bill_id: heldBillId,
        line_number: index + 1,
        variant_id: line.variantId,
        quantity_milli: line.quantityMilli,
        unit_price_override_minor: line.unitPriceOverrideMinor ?? null,
        discount_minor: line.discountMinor ?? 0,
        price_checked: line.priceChecked === true ? 1 : 0
      })
    })
    const summary = this.findHeldBillSummary(heldBillId)
    if (!summary) throw new Error(`Held bill ${heldBillId} not found after insert`)
    return summary
  }

  listHeldBills(): HeldBillSummary[] {
    return this.db
      .all<HeldBillSummaryRow>(
        `SELECT hb.held_bill_id, hb.label, hb.customer_id, c.name AS customer_name,
                hb.held_by_user_id, u.display_name AS held_by_name, hb.held_at,
                (SELECT count(*) FROM held_bill_items hbi WHERE hbi.held_bill_id = hb.held_bill_id) AS line_count,
                (SELECT group_concat(item_name, ', ')
                 FROM (SELECT p.name || coalesce(' ' || v.variant_name, '') AS item_name
                       FROM held_bill_items hbi
                       JOIN product_variants v ON v.variant_id = hbi.variant_id
                       JOIN products p ON p.product_id = v.product_id
                       WHERE hbi.held_bill_id = hb.held_bill_id
                       ORDER BY hbi.line_number
                       LIMIT 4)) AS item_summary
         FROM held_bills hb
         JOIN users u ON u.user_id = hb.held_by_user_id
         LEFT JOIN customers c ON c.customer_id = hb.customer_id
         ORDER BY hb.held_at DESC, hb.held_bill_id DESC`
      )
      .map((row) => ({
        heldBillId: row.held_bill_id,
        label: row.label,
        customerId: row.customer_id,
        customerName: row.customer_name,
        heldByUserId: row.held_by_user_id,
        heldByName: row.held_by_name,
        heldAt: row.held_at,
        lineCount: row.line_count,
        itemSummary: row.item_summary ?? ''
      }))
  }

  findHeldBillSummary(heldBillId: number): HeldBillSummary | null {
    const row = this.db.get<HeldBillSummaryRow>(
      `SELECT hb.held_bill_id, hb.label, hb.customer_id, c.name AS customer_name,
              hb.held_by_user_id, u.display_name AS held_by_name, hb.held_at,
              (SELECT count(*) FROM held_bill_items hbi WHERE hbi.held_bill_id = hb.held_bill_id) AS line_count,
              (SELECT group_concat(item_name, ', ')
               FROM (SELECT p.name || coalesce(' ' || v.variant_name, '') AS item_name
                     FROM held_bill_items hbi
                     JOIN product_variants v ON v.variant_id = hbi.variant_id
                     JOIN products p ON p.product_id = v.product_id
                     WHERE hbi.held_bill_id = hb.held_bill_id
                     ORDER BY hbi.line_number
                     LIMIT 4)) AS item_summary
       FROM held_bills hb
       JOIN users u ON u.user_id = hb.held_by_user_id
       LEFT JOIN customers c ON c.customer_id = hb.customer_id
       WHERE hb.held_bill_id = ?`,
      [heldBillId]
    )
    if (!row) return null
    return {
      heldBillId: row.held_bill_id,
      label: row.label,
      customerId: row.customer_id,
      customerName: row.customer_name,
      heldByUserId: row.held_by_user_id,
      heldByName: row.held_by_name,
      heldAt: row.held_at,
      lineCount: row.line_count,
      itemSummary: row.item_summary ?? ''
    }
  }

  /** The prices held with a bill that were the right price when it was held (M10-17). */
  checkedHeldPrices(heldBillId: number): Map<number, Set<number>> {
    const prices = new Map<number, Set<number>>()
    for (const row of this.db.all<{ variant_id: number; unit_price_override_minor: number }>(
      `SELECT variant_id, unit_price_override_minor FROM held_bill_items
        WHERE held_bill_id = ? AND price_checked = 1 AND unit_price_override_minor IS NOT NULL`,
      [heldBillId]
    )) {
      const set = prices.get(row.variant_id) ?? new Set<number>()
      set.add(row.unit_price_override_minor)
      prices.set(row.variant_id, set)
    }
    return prices
  }

  getHeldBill(heldBillId: number): HeldBillDetail | null {
    const header = this.findHeldBillSummary(heldBillId)
    if (!header) return null
    const items = this.db
      .all<HeldBillLineRow>(
        `SELECT hbi.line_number, v.variant_id, p.product_id, p.name AS product_name, v.variant_name,
                v.sku, v.unit_code, u.allows_fraction, v.selling_price_minor, v.mrp_minor,
                p.tax_class_id, p.tracks_inventory, ${ON_HAND} AS on_hand_milli,
                v.reorder_level_milli,
                hbi.quantity_milli, hbi.unit_price_override_minor, hbi.discount_minor
         FROM held_bill_items hbi
         JOIN product_variants v ON v.variant_id = hbi.variant_id
         JOIN products p ON p.product_id = v.product_id
         JOIN units u ON u.unit_code = v.unit_code
         WHERE hbi.held_bill_id = ?
         ORDER BY hbi.line_number`,
        [heldBillId]
      )
      .map((row): HeldBillLineDetail => {
        const item: ItemLookup = {
          variantId: row.variant_id,
          productId: row.product_id,
          name: itemName(row.product_name, row.variant_name),
          sku: row.sku,
          unitCode: row.unit_code,
          allowsFraction: row.allows_fraction === 1,
          sellingPriceMinor: row.selling_price_minor,
          mrpMinor: row.mrp_minor,
          taxClassId: row.tax_class_id,
          tracksInventory: row.tracks_inventory === 1,
          onHandMilli: row.on_hand_milli,
          reorderLevelMilli: row.reorder_level_milli
        }
        return {
          lineNumber: row.line_number,
          item,
          quantityMilli: row.quantity_milli,
          unitPriceOverrideMinor: row.unit_price_override_minor,
          discountMinor: row.discount_minor
        }
      })

    withItemPackStock(
      this.db,
      items.map((line) => line.item)
    )

    const customerAllowsCredit =
      header.customerId !== null &&
      this.db.get<{ allow_credit: number }>(
        'SELECT allow_credit FROM customers WHERE customer_id = ?',
        [header.customerId]
      )?.allow_credit === 1
    return {
      heldBillId: header.heldBillId,
      label: header.label,
      customerId: header.customerId,
      customerName: header.customerName,
      customerAllowsCredit,
      heldByName: header.heldByName,
      heldAt: header.heldAt,
      items
    }
  }

  deleteHeldBill(heldBillId: number): boolean {
    return this.db.run('DELETE FROM held_bills WHERE held_bill_id = ?', [heldBillId]).changes > 0
  }

  /**
   * M17-12: repayments set against a voided credit invoice go back on account.
   * Returns the repayment numbers that were freed.
   */
  freeRepaymentsOf(saleId: number): string[] {
    const freed = this.db
      .all<{ receipt_number: string }>(
        `SELECT DISTINCT r.receipt_number FROM customer_receipt_allocations a
         JOIN customer_receipts r ON r.customer_receipt_id = a.customer_receipt_id
         WHERE a.sale_id = ? ORDER BY r.receipt_number`,
        [saleId]
      )
      .map((row) => row.receipt_number)
    this.db.run('DELETE FROM customer_receipt_allocations WHERE sale_id = ?', [saleId])
    return freed
  }
}
