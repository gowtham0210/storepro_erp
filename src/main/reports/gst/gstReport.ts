import { GST_STATES, isGstinShape, normaliseGstin, placeOfSupply } from '@shared/gst'
import { purchaseGstMinor } from '@shared/purchaseBill'
import { isValidGstin } from '@shared/regions'
import type { Database } from '../../db/database'

/** One line of an invoice or a credit note, with the GST on it split by kind. All money is minor units. */
export interface GstLine {
  /** Invoice number, or credit note number. */
  number: string
  /** The invoice a credit note is against. */
  againstInvoice: string | null
  /** Whole value of the original invoice a credit note is against; null on invoice lines. */
  againstInvoiceValueMinor: number | null
  at: number
  customerName: string | null
  /** As typed on the sale; may be empty or not a real GSTIN. */
  gstin: string | null
  /** The state an inter-state sale was supplied in (IGST); null for the store's own state. */
  placeOfSupplyCode: string | null
  description: string
  hsn: string | null
  unitCode: string
  quantityMilli: number
  taxableMinor: number
  rateBp: number
  cgstMinor: number
  sgstMinor: number
  igstMinor: number
  cessMinor: number
  /** Taxable value plus tax. */
  lineTotalMinor: number
  /** Invoice round-off, carried on the invoice's first line only. */
  roundOffMinor: number
  /** True when the sale had a customer but no saved snapshot row, so today's record is used. */
  customerFromToday?: boolean | undefined
}

/** One received line from a posted goods receipt. Cost is before GST. */
export interface PurchaseGstLine {
  receiptNumber: string
  billNumber: string | null
  /** The supplier's bill date (YYYY-MM-DD) when entered. */
  billDate: string | null
  postedAt: number
  supplierName: string
  supplierGstin: string | null
  /** The supplier's GSTIN saved when the receipt was posted. */
  savedGstin: string | null
  /** The supplier's GSTIN on their record today. */
  todayGstin: string | null
  /** True when today's valid GSTIN replaced a blank or wrong saved one. */
  supplierGstinCorrected: boolean
  description: string
  hsn: string | null
  unitCode: string
  quantityMilli: number
  taxableMinor: number
  /** The GST rate entered on the receipt line; null when nobody entered one. */
  rateBp: number | null
}

export interface GstData {
  purchaseLines: PurchaseGstLine[]
  invoiceLines: GstLine[]
  creditNoteLines: GstLine[]
  /** Every invoice number in the period, voided ones included. */
  allInvoiceNumbers: string[]
  voidedInvoiceNumbers: string[]
  creditNoteNumbers: string[]
  /** Known prefixes for invoice numbers, so numbers can be split by series. */
  invoicePrefixes: string[]
  /** Known prefixes for credit note numbers. */
  creditNotePrefixes: string[]
  /** Returns taken without an invoice carry no tax in StorePro, so they cannot be reported. */
  noInvoiceReturnCount: number
}

interface LineRow {
  number: string
  against_invoice: string | null
  against_invoice_value_minor: number | null
  at: number
  customer_name: string | null
  gstin: string | null
  customer_from_today: number
  place_of_supply_code: string | null
  description: string
  hsn_code: string | null
  unit_code: string
  quantity_milli: number
  taxable_minor: number
  total_minor: number
  round_off_minor: number
  rate_bp: number
  cgst: number
  sgst: number
  igst: number
  cess: number
  first_line: number
}

function toLine(r: LineRow): GstLine {
  return {
    number: r.number,
    againstInvoice: r.against_invoice,
    againstInvoiceValueMinor: r.against_invoice_value_minor,
    at: r.at,
    customerName: r.customer_name,
    gstin: r.gstin,
    placeOfSupplyCode: r.place_of_supply_code,
    description: r.description,
    hsn: r.hsn_code,
    unitCode: r.unit_code,
    quantityMilli: r.quantity_milli,
    taxableMinor: r.taxable_minor,
    rateBp: r.rate_bp,
    cgstMinor: r.cgst,
    sgstMinor: r.sgst,
    igstMinor: r.igst,
    cessMinor: r.cess,
    lineTotalMinor: r.total_minor,
    roundOffMinor: r.first_line ? r.round_off_minor : 0,
    ...(r.customer_from_today ? { customerFromToday: true } : {})
  }
}

const SALE_TAX = (code: string, column: 'amount_minor' | 'rate_bp'): string =>
  `(SELECT coalesce(sum(t.${column}), 0) FROM sale_item_taxes t WHERE t.sale_item_id = si.sale_item_id AND t.tax_component_code = '${code}')`
const RETURN_TAX = (code: string, column: 'amount_minor' | 'rate_bp'): string =>
  `(SELECT coalesce(sum(t.${column}), 0) FROM sale_return_item_taxes t WHERE t.sale_return_item_id = ri.sale_return_item_id AND t.tax_component_code = '${code}')`

/**
 * Everything GST needs from finalised documents in [from, to): invoice lines (voided invoices left
 * out), credit note lines, and the document numbers for the "documents issued" table.
 * Reads the same views as the other reports, so the figures agree with them.
 */
export function collectGstData(db: Database, from: number, to: number): GstData {
  const customer = `
    LEFT JOIN sale_customer_details d ON d.sale_id = s.sale_id
    LEFT JOIN customers c ON c.customer_id = s.customer_id`
  const invoiceRows = db.all<LineRow>(
    `SELECT s.invoice_number AS number, NULL AS against_invoice,
            NULL AS against_invoice_value_minor, s.completed_at AS at,
            CASE WHEN d.sale_id IS NOT NULL THEN d.customer_name ELSE c.name END AS customer_name,
            CASE WHEN d.sale_id IS NOT NULL THEN d.tax_registration_number
                 ELSE c.tax_registration_number END AS gstin,
            (s.customer_id IS NOT NULL AND d.sale_id IS NULL) AS customer_from_today,
            s.place_of_supply_code,
            si.description, si.hsn_code, si.unit_code, si.quantity_milli,
            a.taxable_minor, a.total_minor, s.round_off_minor,
            ${SALE_TAX('CGST', 'rate_bp')} + ${SALE_TAX('SGST', 'rate_bp')} + ${SALE_TAX('IGST', 'rate_bp')} AS rate_bp,
            ${SALE_TAX('CGST', 'amount_minor')} AS cgst,
            ${SALE_TAX('SGST', 'amount_minor')} AS sgst,
            ${SALE_TAX('IGST', 'amount_minor')} AS igst,
            ${SALE_TAX('CESS', 'amount_minor')} AS cess,
            si.line_number = 1 AS first_line
     FROM sales s
     JOIN sale_items si ON si.sale_id = s.sale_id
     JOIN v_sale_item_amounts a ON a.sale_item_id = si.sale_item_id
     ${customer}
     WHERE s.completed_at >= ?1 AND s.completed_at < ?2
       AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id)
     ORDER BY s.completed_at, s.sale_id, si.line_number`,
    [from, to]
  )
  const creditRows = db.all<LineRow>(
    `SELECT r.return_number AS number, s.invoice_number AS against_invoice,
            (SELECT coalesce(sum(a2.total_minor), 0)
             FROM sale_items si2
             JOIN v_sale_item_amounts a2 ON a2.sale_item_id = si2.sale_item_id
             WHERE si2.sale_id = s.sale_id) + s.round_off_minor AS against_invoice_value_minor,
            r.returned_at AS at,
            CASE WHEN d.sale_id IS NOT NULL THEN d.customer_name ELSE c.name END AS customer_name,
            CASE WHEN d.sale_id IS NOT NULL THEN d.tax_registration_number
                 ELSE c.tax_registration_number END AS gstin,
            (s.customer_id IS NOT NULL AND d.sale_id IS NULL) AS customer_from_today,
            s.place_of_supply_code,
            si.description, si.hsn_code, si.unit_code, ri.quantity_milli,
            CASE WHEN s.prices_include_tax = 1 THEN ri.credit_amount_minor - ra.tax_minor
                 ELSE ri.credit_amount_minor END AS taxable_minor,
            CASE WHEN s.prices_include_tax = 1 THEN ri.credit_amount_minor
                 ELSE ri.credit_amount_minor + ra.tax_minor END AS total_minor,
            0 AS round_off_minor,
            ${RETURN_TAX('CGST', 'rate_bp')} + ${RETURN_TAX('SGST', 'rate_bp')} + ${RETURN_TAX('IGST', 'rate_bp')} AS rate_bp,
            ${RETURN_TAX('CGST', 'amount_minor')} AS cgst,
            ${RETURN_TAX('SGST', 'amount_minor')} AS sgst,
            ${RETURN_TAX('IGST', 'amount_minor')} AS igst,
            ${RETURN_TAX('CESS', 'amount_minor')} AS cess,
            0 AS first_line
     FROM sale_returns r
     JOIN sale_return_items ri ON ri.sale_return_id = r.sale_return_id
     JOIN v_sale_return_item_amounts ra ON ra.sale_return_item_id = ri.sale_return_item_id
     JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
     JOIN sales s ON s.sale_id = si.sale_id
     ${customer}
     WHERE r.returned_at >= ?1 AND r.returned_at < ?2
     ORDER BY r.returned_at, r.sale_return_id, ri.sale_return_item_id`,
    [from, to]
  )
  const purchaseRows = db.all<{
    receipt_number: string
    bill_number: string | null
    bill_date: string | null
    posted_at: number
    supplier_name: string
    saved_gstin: string | null
    today_gstin: string | null
    description: string
    hsn_code: string | null
    unit_code: string
    quantity_milli: number
    taxable_minor: number
    gst_rate_bp: number | null
  }>(
    `SELECT g.receipt_number, g.supplier_invoice_number AS bill_number,
            g.supplier_invoice_date AS bill_date, g.posted_at,
            coalesce(g.supplier_name, sp.name) AS supplier_name,
            g.supplier_tax_number AS saved_gstin,
            sp.tax_registration_number AS today_gstin,
            coalesce(
              gi.item_name,
              CASE WHEN v.variant_name IS NULL THEN p.name ELSE p.name || ' ' || v.variant_name END
            ) AS description,
            CASE WHEN gi.item_name IS NOT NULL THEN gi.hsn_code ELSE p.hsn_code END AS hsn_code,
            v.unit_code, gi.quantity_milli,
            (gi.quantity_milli * gi.unit_cost_minor * 2 + 1000) / 2000 AS taxable_minor,
            gi.gst_rate_bp
     FROM goods_receipts g
     JOIN goods_receipt_items gi ON gi.goods_receipt_id = g.goods_receipt_id
     JOIN suppliers sp ON sp.supplier_id = g.supplier_id
     JOIN product_variants v ON v.variant_id = gi.variant_id
     JOIN products p ON p.product_id = v.product_id
     WHERE g.posted_at >= ?1 AND g.posted_at < ?2
     ORDER BY g.posted_at, g.goods_receipt_id, gi.line_number`,
    [from, to]
  )
  const invoices = db.all<{ invoice_number: string; voided: number }>(
    `SELECT s.invoice_number,
            EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id) AS voided
     FROM sales s WHERE s.completed_at >= ?1 AND s.completed_at < ?2 ORDER BY s.sale_id`,
    [from, to]
  )
  const notes = db.all<{ return_number: string }>(
    `SELECT return_number FROM sale_returns WHERE returned_at >= ?1 AND returned_at < ?2 ORDER BY sale_return_id`,
    [from, to]
  )
  const noInvoice = db.get<{ n: number }>(
    `SELECT count(*) AS n FROM no_invoice_returns WHERE returned_at >= ?1 AND returned_at < ?2`,
    [from, to]
  )
  const invoicePrefixes = db
    .all<{ prefix: string }>(
      `SELECT prefix FROM document_sequences WHERE document_type = 'sale_invoice'
       UNION
       SELECT prefix FROM invoice_series`
    )
    .map((r) => r.prefix)
  const creditNotePrefixes = db
    .all<{ prefix: string }>(
      `SELECT prefix FROM document_sequences WHERE document_type = 'sale_return'`
    )
    .map((r) => r.prefix)
  return {
    purchaseLines: purchaseRows.map((r) => {
      const savedGstin = r.saved_gstin
      const todayGstin = r.today_gstin
      const supplierGstinCorrected = !isValidGstin(savedGstin) && isValidGstin(todayGstin)
      const supplierGstin = isValidGstin(savedGstin)
        ? savedGstin
        : isValidGstin(todayGstin)
          ? todayGstin
          : savedGstin
      return {
        receiptNumber: r.receipt_number,
        billNumber: r.bill_number,
        billDate: r.bill_date,
        postedAt: r.posted_at,
        supplierName: r.supplier_name,
        supplierGstin,
        savedGstin,
        todayGstin,
        supplierGstinCorrected,
        description: r.description,
        hsn: r.hsn_code,
        unitCode: r.unit_code,
        quantityMilli: r.quantity_milli,
        taxableMinor: r.taxable_minor,
        rateBp: r.gst_rate_bp
      }
    }),
    invoiceLines: invoiceRows.map(toLine),
    creditNoteLines: creditRows.map(toLine),
    allInvoiceNumbers: invoices.map((i) => i.invoice_number),
    voidedInvoiceNumbers: invoices.filter((i) => i.voided).map((i) => i.invoice_number),
    creditNoteNumbers: notes.map((n) => n.return_number),
    invoicePrefixes,
    creditNotePrefixes,
    noInvoiceReturnCount: noInvoice?.n ?? 0
  }
}

// ---------------------------------------------------------------------------
// Grouping into the tables an auditor and the GST return use. Pure.
// ---------------------------------------------------------------------------

export interface TaxAmounts {
  taxableMinor: number
  cgstMinor: number
  sgstMinor: number
  igstMinor: number
  cessMinor: number
}

const ZERO: TaxAmounts = { taxableMinor: 0, cgstMinor: 0, sgstMinor: 0, igstMinor: 0, cessMinor: 0 }

function add(a: TaxAmounts, line: TaxAmounts, sign: 1 | -1 = 1): TaxAmounts {
  return {
    taxableMinor: a.taxableMinor + sign * line.taxableMinor,
    cgstMinor: a.cgstMinor + sign * line.cgstMinor,
    sgstMinor: a.sgstMinor + sign * line.sgstMinor,
    igstMinor: a.igstMinor + sign * line.igstMinor,
    cessMinor: a.cessMinor + sign * line.cessMinor
  }
}

export const taxOf = (t: TaxAmounts): number =>
  t.cgstMinor + t.sgstMinor + t.igstMinor + t.cessMinor

/**
 * A buyer counts as registered only when the number on the sale is a real GSTIN: the right shape, a
 * real state and the right last character. A number with a typing mistake is reported as unregistered
 * and listed in the notes.
 */
export const isRegistered = (line: GstLine): boolean => isValidGstin(line.gstin)

/** "33-Tamil Nadu", the way the place of supply is written in the tables. */
export function stateLabel(code: string): string {
  return `${code}-${GST_STATES[code] ?? code}`
}

/** An unregistered buyer's inter-state invoice above this value is reported as B2C large (₹1 lakh). */
export const B2CL_LIMIT_MINOR = 1_00_000_00

/** The state a line was supplied in: the one kept for IGST, else the store's own. */
function stateOf(line: GstLine, storeGstin: string | null): string {
  if (line.placeOfSupplyCode) return stateLabel(line.placeOfSupplyCode)
  return isGstinShape(storeGstin) ? stateLabel(normaliseGstin(storeGstin).slice(0, 2)) : ''
}

export interface InvoiceRateRow extends TaxAmounts {
  number: string
  date: number
  customerName: string | null
  gstin: string
  placeOfSupply: string
  rateBp: number
  /** The whole invoice's value including round-off, repeated on each of its rate rows. */
  invoiceValueMinor: number
}

/** B2B: one row per invoice and rate, for buyers with a GSTIN. */
export function groupB2b(lines: readonly GstLine[], storeGstin: string | null): InvoiceRateRow[] {
  const rows = new Map<string, InvoiceRateRow>()
  const values = new Map<string, number>()
  for (const l of lines.filter(isRegistered)) {
    values.set(l.number, (values.get(l.number) ?? 0) + l.lineTotalMinor + l.roundOffMinor)
    const key = `${l.number}|${l.rateBp}`
    const base: InvoiceRateRow = rows.get(key) ?? {
      ...ZERO,
      number: l.number,
      date: l.at,
      customerName: l.customerName,
      gstin: normaliseGstin(l.gstin),
      placeOfSupply: stateOf(l, storeGstin) || (placeOfSupply(l.gstin) ?? ''),
      rateBp: l.rateBp,
      invoiceValueMinor: 0
    }
    rows.set(key, { ...base, ...add(base, l) })
  }
  return [...rows.values()].map((r) => ({ ...r, invoiceValueMinor: values.get(r.number) ?? 0 }))
}

export interface RateRow extends TaxAmounts {
  rateBp: number
  invoiceCount?: number
  /** The state the goods were supplied in, such as "27-Maharashtra". */
  placeOfSupply: string
}

/** The numbers of unregistered, inter-state invoices worth more than ₹1 lakh (B2C large). */
function b2clInvoices(lines: readonly GstLine[]): Set<string> {
  const values = new Map<string, number>()
  for (const l of lines) {
    if (isRegistered(l) || !l.placeOfSupplyCode) continue
    values.set(l.number, (values.get(l.number) ?? 0) + l.lineTotalMinor + l.roundOffMinor)
  }
  return new Set([...values].filter(([, value]) => value > B2CL_LIMIT_MINOR).map(([n]) => n))
}

export type CreditNotePlace = 'registered' | 'unregistered' | 'b2c'

/** Where a credit note line is reported: registered notes, large inter-state notes, or off B2C. */
export function creditNotePlace(line: GstLine): CreditNotePlace {
  if (isRegistered(line)) return 'registered'
  if (
    line.placeOfSupplyCode &&
    line.againstInvoiceValueMinor !== null &&
    line.againstInvoiceValueMinor > B2CL_LIMIT_MINOR
  ) {
    return 'unregistered'
  }
  return 'b2c'
}

const isZeroAmounts = (t: TaxAmounts): boolean =>
  t.taxableMinor === 0 &&
  t.cgstMinor === 0 &&
  t.sgstMinor === 0 &&
  t.igstMinor === 0 &&
  t.cessMinor === 0

/**
 * B2C small: every sale not in B2B or B2C large, minus credit notes reported in B2C, added up by
 * the state it was supplied in and the rate. A sale inside the store's state carries the store's
 * state. Rows where every amount nets to zero are dropped; negative rows from returns are kept.
 */
export function groupB2c(
  lines: readonly GstLine[],
  creditLines: readonly GstLine[],
  storeGstin: string | null
): RateRow[] {
  const large = b2clInvoices(lines)
  const rows = new Map<string, RateRow>()
  const apply = (l: GstLine, sign: 1 | -1): void => {
    const state = stateOf(l, storeGstin)
    const key = `${state}|${l.rateBp}`
    const base = rows.get(key) ?? { ...ZERO, rateBp: l.rateBp, placeOfSupply: state }
    rows.set(key, { ...base, ...add(base, l, sign) })
  }
  for (const l of lines) {
    if (!isRegistered(l) && !large.has(l.number)) apply(l, 1)
  }
  for (const l of creditLines) {
    if (creditNotePlace(l) === 'b2c') apply(l, -1)
  }
  return [...rows.values()]
    .filter((r) => !isZeroAmounts(r))
    .sort((a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.rateBp - b.rateBp)
}

/** B2C large: one row per invoice and rate, for an unregistered buyer in another state above ₹1 lakh. */
export function groupB2cl(lines: readonly GstLine[], storeGstin: string | null): InvoiceRateRow[] {
  const large = b2clInvoices(lines)
  const rows = new Map<string, InvoiceRateRow>()
  const values = new Map<string, number>()
  for (const l of lines.filter((x) => large.has(x.number) && !isRegistered(x))) {
    values.set(l.number, (values.get(l.number) ?? 0) + l.lineTotalMinor + l.roundOffMinor)
    const key = `${l.number}|${l.rateBp}`
    const base: InvoiceRateRow = rows.get(key) ?? {
      ...ZERO,
      number: l.number,
      date: l.at,
      customerName: l.customerName,
      gstin: '',
      placeOfSupply: stateOf(l, storeGstin),
      rateBp: l.rateBp,
      invoiceValueMinor: 0
    }
    rows.set(key, { ...base, ...add(base, l) })
  }
  return [...rows.values()].map((r) => ({ ...r, invoiceValueMinor: values.get(r.number) ?? 0 }))
}

export interface CreditNoteRow extends TaxAmounts {
  number: string
  date: number
  againstInvoice: string | null
  kind: 'Registered' | 'Unregistered'
  place: CreditNotePlace
  customerName: string | null
  gstin: string
  placeOfSupply: string
  rateBp: number
  /** The whole credit note's value, repeated on each of its rate rows. */
  noteValueMinor: number
}

/** Credit notes: one row per note and rate, with where each note is reported. */
export function groupCreditNotes(
  lines: readonly GstLine[],
  storeGstin: string | null
): CreditNoteRow[] {
  const rows = new Map<string, CreditNoteRow>()
  const values = new Map<string, number>()
  for (const l of lines) {
    values.set(l.number, (values.get(l.number) ?? 0) + l.lineTotalMinor)
    const key = `${l.number}|${l.rateBp}`
    const base: CreditNoteRow = rows.get(key) ?? {
      ...ZERO,
      number: l.number,
      date: l.at,
      againstInvoice: l.againstInvoice,
      kind: isRegistered(l) ? 'Registered' : 'Unregistered',
      place: creditNotePlace(l),
      customerName: l.customerName,
      gstin: isRegistered(l) ? normaliseGstin(l.gstin) : '',
      placeOfSupply: stateOf(l, storeGstin) || (placeOfSupply(l.gstin) ?? ''),
      rateBp: l.rateBp,
      noteValueMinor: 0
    }
    rows.set(key, { ...base, ...add(base, l) })
  }
  return [...rows.values()].map((r) => ({ ...r, noteValueMinor: values.get(r.number) ?? 0 }))
}

export interface HsnRow extends TaxAmounts {
  hsn: string
  description: string
  unitCode: string
  rateBp: number
  quantityMilli: number
  totalValueMinor: number
}

/** HSN summary of sales minus credit notes, for registered buyers or for everyone else. */
export function groupHsn(
  invoiceLines: readonly GstLine[],
  creditLines: readonly GstLine[],
  registered: boolean
): HsnRow[] {
  const rows = new Map<string, HsnRow>()
  const apply = (l: GstLine, sign: 1 | -1): void => {
    if (isRegistered(l) !== registered) return
    const hsn = l.hsn ?? ''
    const key = `${hsn}|${l.unitCode}|${l.rateBp}`
    const base: HsnRow = rows.get(key) ?? {
      ...ZERO,
      hsn,
      description: l.description,
      unitCode: l.unitCode,
      rateBp: l.rateBp,
      quantityMilli: 0,
      totalValueMinor: 0
    }
    rows.set(key, {
      ...base,
      ...add(base, l, sign),
      quantityMilli: base.quantityMilli + sign * l.quantityMilli,
      totalValueMinor: base.totalValueMinor + sign * l.lineTotalMinor
    })
  }
  invoiceLines.forEach((l) => apply(l, 1))
  creditLines.forEach((l) => apply(l, -1))
  return [...rows.values()].sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rateBp - b.rateBp)
}

export interface DocumentSeries {
  kind: string
  from: string
  to: string
  total: number
  cancelled: number
}

const SERIES_TAIL = /^(\d\d-\d\d-)?(\d{6,})$/
const FALLBACK_TAIL = /^(.*)(\d{6})$/

/**
 * Splits a document number into its series key (prefix plus any financial year) and sequential
 * count, trying the store's known prefixes longest first.
 */
export function seriesOf(
  number: string,
  prefixes: readonly string[]
): { series: string; count: number } {
  const byLength = [...prefixes].sort((a, b) => b.length - a.length)
  for (const prefix of byLength) {
    if (!number.startsWith(prefix)) continue
    const match = SERIES_TAIL.exec(number.slice(prefix.length))
    const digits = match?.[2]
    if (!match || digits === undefined) continue
    if (digits.length > 6 && digits.startsWith('0')) continue
    const count = Number(digits)
    if (count < 1) continue
    return { series: prefix + (match[1] ?? ''), count }
  }
  const fallback = FALLBACK_TAIL.exec(number)
  if (fallback && fallback[1] !== undefined && fallback[2] !== undefined) {
    return { series: fallback[1], count: Number(fallback[2]) }
  }
  return { series: number, count: 0 }
}

/**
 * Groups document numbers by series (and financial year when carried in the number), in order of
 * first appearance, with the lowest and highest count in each series as `from` and `to`.
 */
export function documentSeries(
  kind: string,
  numbers: readonly string[],
  cancelled: readonly string[],
  prefixes: readonly string[]
): DocumentSeries[] {
  if (numbers.length === 0) return []
  const groups = new Map<
    string,
    {
      from: string
      fromCount: number
      to: string
      toCount: number
      total: number
      cancelled: number
    }
  >()
  for (const number of numbers) {
    const { series, count } = seriesOf(number, prefixes)
    const group = groups.get(series)
    if (!group) {
      groups.set(series, {
        from: number,
        fromCount: count,
        to: number,
        toCount: count,
        total: 1,
        cancelled: 0
      })
      continue
    }
    group.total += 1
    if (count < group.fromCount) {
      group.from = number
      group.fromCount = count
    }
    if (count > group.toCount) {
      group.to = number
      group.toCount = count
    }
  }
  for (const number of cancelled) {
    const { series } = seriesOf(number, prefixes)
    const group = groups.get(series)
    if (group) group.cancelled += 1
  }
  return [...groups.values()].map((g) => ({
    kind,
    from: g.from,
    to: g.to,
    total: g.total,
    cancelled: g.cancelled
  }))
}

/** GSTR-3B table 3.1: outward supplies after credit notes. Taxed at a rate above 0, or exempt and nil rated. */
export function table31(
  invoiceLines: readonly GstLine[],
  creditLines: readonly GstLine[]
): { taxable: TaxAmounts; nilRated: TaxAmounts } {
  let taxable = ZERO
  let nilRated = ZERO
  for (const l of invoiceLines) {
    if (l.rateBp > 0) taxable = add(taxable, l)
    else nilRated = add(nilRated, l)
  }
  for (const l of creditLines) {
    if (l.rateBp > 0) taxable = add(taxable, l, -1)
    else nilRated = add(nilRated, l, -1)
  }
  return { taxable, nilRated }
}

export const sumTax = (rows: readonly TaxAmounts[]): TaxAmounts =>
  rows.reduce((total, r) => add(total, r), ZERO)

// ---------------------------------------------------------------------------
// Purchases and input tax credit
// ---------------------------------------------------------------------------

/** Why a purchase line does or does not carry tax that can be claimed. */
export type PurchaseKind = 'claimable' | 'unregistered' | 'gstin-wrong' | 'rate-missing'

export interface PurchaseTaxLine extends TaxAmounts {
  line: PurchaseGstLine
  kind: PurchaseKind
  rateBp: number | null
}

/**
 * The GST on a purchase line. The supplier's GSTIN decides the kind of tax: the same state as the
 * store means CGST and SGST (half each), another state means IGST. A supplier with no valid GSTIN
 * cannot pass on tax credit, and a line with no rate entered is not guessed at.
 */
export function purchaseTax(line: PurchaseGstLine, storeGstin: string | null): PurchaseTaxLine {
  const none = { ...ZERO, taxableMinor: line.taxableMinor }
  if ((line.supplierGstin ?? '').trim() === '') {
    return { line, kind: 'unregistered', rateBp: line.rateBp, ...none }
  }
  if (!isValidGstin(line.supplierGstin)) {
    return { line, kind: 'gstin-wrong', rateBp: line.rateBp, ...none }
  }
  if (line.rateBp === null) return { line, kind: 'rate-missing', rateBp: null, ...none }
  const tax = purchaseGstMinor(line.taxableMinor, line.rateBp)
  const sameState =
    !isGstinShape(storeGstin) ||
    normaliseGstin(storeGstin).slice(0, 2) === normaliseGstin(line.supplierGstin).slice(0, 2)
  if (!sameState) {
    return { line, kind: 'claimable', rateBp: line.rateBp, ...none, igstMinor: tax }
  }
  const half = Math.floor(tax / 2)
  return {
    line,
    kind: 'claimable',
    rateBp: line.rateBp,
    ...none,
    cgstMinor: half,
    sgstMinor: tax - half
  }
}

export interface PurchaseTotals {
  /** Tax that can be claimed, from suppliers with a valid GSTIN and a rate. */
  itc: TaxAmounts
  /** Goods bought from suppliers with no valid GSTIN: no tax credit. */
  unregisteredTaxableMinor: number
  rateMissingLines: number
  billCount: number
}

export function purchaseTotals(lines: readonly PurchaseTaxLine[]): PurchaseTotals {
  let itc = ZERO
  let unregistered = 0
  let missing = 0
  for (const l of lines) {
    if (l.kind === 'claimable') itc = add(itc, l)
    else if (l.kind === 'unregistered' || l.kind === 'gstin-wrong') unregistered += l.taxableMinor
    else missing += 1
  }
  return {
    itc,
    unregisteredTaxableMinor: unregistered,
    rateMissingLines: missing,
    billCount: new Set(lines.map((l) => l.line.receiptNumber)).size
  }
}
