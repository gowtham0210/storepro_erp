/**
 * The A4 sale invoice of an electronics store (A4-04, docs/planning/A4_INVOICE_PLAN.md §4.2).
 *
 * Pure and dependency-free, like `receipt.ts`. `buildInvoiceA4` turns a saved sale, the store
 * profile and the customer's record into a plain document of ready-to-print text, and
 * `renderInvoiceA4Html` turns that into one A4 page for the printer. StorePro only shows what the
 * sale already holds: the tax engine decides the tax parts, the invoice never works them out.
 */
import { amountInWords } from './amountInWords'
import { escapeHtml, renderA4DocumentHtml } from './a4Page'
import type { SaleDetail, SaleReferences, StoreProfile } from './ipc/contract'
import { formatMoney, toDecimalString, type CurrencyFormat } from './money'
import type { TaxComponentCode } from './pricing'
import { formatQuantity } from './quantity'
import { deviceDetailLines } from './receipt'
import { INDIAN_STATES, indianStateByCode } from './regions'
import { addDays, businessDateOf, formatStoreTime } from './storeTime'
import { formatBusinessDate } from './supplierDocuments'

/** The buyer's details, read from the customer record when the invoice is printed. */
export interface InvoiceCustomer {
  name: string
  phone: string | null
  address: string | null
  taxRegistrationNumber: string | null
  /** Where the goods were delivered, when it is not the address above. */
  shippingAddress?: string | null | undefined
}

export interface InvoiceA4Options {
  /** A copy of an earlier print. It looks like the original, the same rule as the receipt (M13-05). */
  isReprint?: boolean
  /** The store's return window in days; null or left out prints no return line. */
  returnWindowDays?: number | null
  /**
   * Set when this bill is the replacement bill of an exchange (A4-07): the credit note of the
   * goods that came back, and what they were worth. The books record the whole bill as paid, but
   * the customer only paid the difference, so the invoice shows the credit as its own line.
   */
  exchangeCredit?: { returnNumber: string; goodsMinor: number } | null
}

export interface InvoiceA4Line {
  number: number
  description: string
  hsn: string | null
  quantityText: string
  rateText: string
  /** Empty when the line has no discount. */
  discountText: string
  taxableText: string
  /** The line's tax parts added up, for example "18%". */
  taxRateText: string
  taxText: string
  totalText: string
  /** The serial or IMEI number of each device and the warranty end date, under the description. */
  detailLines: string[]
}

export interface InvoiceA4TaxCell {
  rateText: string
  amountText: string
}

export interface InvoiceA4TaxRow {
  hsn: string | null
  taxableText: string
  /** One cell for each code in `componentCodes`; empty when the group has no such part. */
  cells: InvoiceA4TaxCell[]
  taxText: string
}

export interface InvoiceA4TaxSummary {
  componentCodes: TaxComponentCode[]
  rows: InvoiceA4TaxRow[]
  totalTaxableText: string
  totalCells: string[]
  totalTaxText: string
}

export interface InvoiceA4Total {
  label: string
  value: string
  strong: boolean
}

export interface InvoiceA4Payment {
  label: string
  value: string
  note: string | null
}

export interface InvoiceA4Document {
  /** TAX INVOICE for a store registered for tax, INVOICE for one that is not. */
  title: string
  isReprint: boolean
  isVoided: boolean
  store: {
    name: string
    addressLines: string[]
    contactLine: string
    taxIdLabel: string
    taxId: string | null
    headerNote: string | null
  }
  invoiceNumber: string
  /** The words before the number: "Invoice no.", or "Quotation no." on a quotation. */
  numberLabel: string
  /** The words before the person who made it: "Cashier", or "Prepared by". */
  cashierLabel: string
  /** The banner of a voided or cancelled one. */
  voidedText: string
  /** True for a delivery challan: the page ends with a box for who received the goods. */
  receivedBy: boolean
  /** The line above the signature. */
  autoNote: string
  dateText: string
  cashierName: string
  /** The state the supply is made in, for a store registered for GST; otherwise null. */
  placeOfSupply: string | null
  /** The buyer's order number and date, and the shop's own details, printed with the invoice number (M11-18, M11-19). */
  referenceRows: { label: string; value: string }[]
  billTo: {
    name: string
    isWalkIn: boolean
    addressLines: string[]
    phone: string | null
    taxId: string | null
  }
  /** The delivery address, when the goods go somewhere other than the billing address. */
  shipTo: string[] | null
  /** False for a sale with no tax, so the tax columns and the tax summary are left out. */
  showTax: boolean
  lines: InvoiceA4Line[]
  taxSummary: InvoiceA4TaxSummary | null
  pricesIncludeTax: boolean
  totals: InvoiceA4Total[]
  amountInWords: string
  payments: InvoiceA4Payment[]
  refunds: InvoiceA4Payment[]
  /** Return window, warranty and the store's own footer, one paragraph each. */
  notes: string[]
  /** The shop's terms and conditions for this kind of document, one paragraph each (A4-20). */
  terms: string[]
  /** What the customer has not paid yet, in minor units: the amount on the UPI QR code (A4-19). */
  dueMinor: number
  /** The UPI QR code as an SVG picture, when the shop has set a UPI id and money is due. */
  upiQrSvg: string | null
  signatory: string
  /** What is printed under the signature line: "Authorised signatory", or the shop's own words. */
  signatoryTitle: string
}

/** The lines under the invoice number for what was typed on the bill: order number, order date and the shop's details. */
export function referenceRowsOf(
  references: SaleReferences | null | undefined
): { label: string; value: string }[] {
  if (!references) return []
  return [
    ...(references.poNumber ? [{ label: 'Order no.', value: references.poNumber }] : []),
    ...(references.poDate
      ? [{ label: 'Order date', value: formatBusinessDate(references.poDate) }]
      : []),
    ...references.custom
  ]
}

const COMPONENT_ORDER: readonly TaxComponentCode[] = ['CGST', 'SGST', 'IGST', 'CESS', 'TAX']

/**
 * How much of an exchange's replacement bill the returned goods covered: their value, but never
 * more than the bill's own payments (the customer is refunded the rest on the credit note).
 */
function exchangeCreditUsed(
  sale: SaleDetail,
  exchange: { returnNumber: string; goodsMinor: number } | null
): { returnNumber: string; usedMinor: number } | null {
  if (!exchange || exchange.goodsMinor <= 0) return null
  const paidMinor = sale.payments
    .filter((p) => p.kind !== 'credit')
    .reduce((sum, p) => sum + p.amountMinor, 0)
  const usedMinor = Math.min(exchange.goodsMinor, paidMinor)
  return usedMinor > 0 ? { returnNumber: exchange.returnNumber, usedMinor } : null
}

export function formatRate(rateBp: number): string {
  return `${(rateBp / 100).toFixed(rateBp % 100 === 0 ? 0 : 2)}%`
}

/** An amount with Indian-style grouping and no currency sign, for table cells. */
export function plainMoney(minor: number, currency: CurrencyFormat): string {
  const formatter = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: currency.minorUnits,
    maximumFractionDigits: currency.minorUnits
  })
  return formatter.format(toDecimalString(minor, currency.minorUnits) as unknown as number)
}

export function nonEmpty(text: string | null | undefined): string | null {
  const trimmed = text?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

export function storeAddressLines(store: StoreProfile): string[] {
  const street = [store.addressLine1, store.addressLine2]
    .map(nonEmpty)
    .filter((part): part is string => part !== null)
  const cityLine = [store.city, store.regionCode, store.postalCode]
    .map(nonEmpty)
    .filter((part): part is string => part !== null)
    .join(' ')
  return [...street, cityLine].filter((line) => line !== '')
}

/**
 * The state a sale is supplied in (GST phase C): the one kept on the sale when the goods were
 * delivered to another state (IGST), else the store's own. The buyer's GSTIN no longer decides it
 * alone, so the state printed always agrees with the tax charged.
 */
export function placeOfSupplyOf(
  store: StoreProfile,
  placeOfSupplyCode: string | null | undefined
): string | null {
  if (store.countryCode !== 'IN' || store.taxRegistrationNumber === null) return null
  const state =
    (placeOfSupplyCode ? INDIAN_STATES.find((s) => s.gstCode === placeOfSupplyCode) : undefined) ??
    (store.regionCode === null ? undefined : indianStateByCode(store.regionCode))
  return state ? `${state.name} (${state.gstCode})` : null
}

/** The delivery address as lines, or null when there is none or it is the billing address. */
function shipToLines(customer: InvoiceCustomer | null): string[] | null {
  const ship = nonEmpty(customer?.shippingAddress)
  if (ship === null || ship === nonEmpty(customer?.address)) return null
  const lines = ship
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
  return lines.length > 0 ? lines : null
}

function buildTaxSummary(sale: SaleDetail, currency: CurrencyFormat): InvoiceA4TaxSummary | null {
  if (sale.taxSummary.length === 0) return null

  const present = new Set<TaxComponentCode>()
  for (const line of sale.lines) for (const tax of line.taxes) present.add(tax.code)
  for (const row of sale.taxSummary) present.add(row.code)
  const componentCodes = COMPONENT_ORDER.filter((code) => present.has(code))

  interface Group {
    hsn: string | null
    taxable: number
    parts: Map<TaxComponentCode, { rateBp: number; amount: number }>
  }
  const groups = new Map<string, Group>()
  for (const line of sale.lines) {
    const signature = line.taxes
      .map((t) => `${t.code}:${t.rateBp}`)
      .sort()
      .join('|')
    const key = `${line.hsnCode ?? ''}#${signature}`
    let group = groups.get(key)
    if (!group) {
      group = { hsn: line.hsnCode, taxable: 0, parts: new Map() }
      groups.set(key, group)
    }
    group.taxable += line.taxableMinor
    for (const tax of line.taxes) {
      const part = group.parts.get(tax.code)
      if (part) part.amount += tax.amountMinor
      else group.parts.set(tax.code, { rateBp: tax.rateBp, amount: tax.amountMinor })
    }
  }

  let totalTaxable = 0
  let totalTax = 0
  const totalByCode = new Map<TaxComponentCode, number>()
  const rows: InvoiceA4TaxRow[] = []
  for (const group of groups.values()) {
    let rowTax = 0
    const cells = componentCodes.map((code) => {
      const part = group.parts.get(code)
      if (!part) return { rateText: '', amountText: '' }
      rowTax += part.amount
      totalByCode.set(code, (totalByCode.get(code) ?? 0) + part.amount)
      return { rateText: formatRate(part.rateBp), amountText: plainMoney(part.amount, currency) }
    })
    totalTaxable += group.taxable
    totalTax += rowTax
    rows.push({
      hsn: group.hsn,
      taxableText: plainMoney(group.taxable, currency),
      cells,
      taxText: plainMoney(rowTax, currency)
    })
  }

  return {
    componentCodes,
    rows,
    totalTaxableText: plainMoney(totalTaxable, currency),
    totalCells: componentCodes.map((code) => plainMoney(totalByCode.get(code) ?? 0, currency)),
    totalTaxText: plainMoney(totalTax, currency)
  }
}

/**
 * Builds the A4 invoice of a saved sale. `customer` is the buyer's record when the sale has one;
 * a sale with no customer prints as a walk-in sale.
 */
export function buildInvoiceA4(
  store: StoreProfile,
  sale: SaleDetail,
  customer: InvoiceCustomer | null,
  options: InvoiceA4Options = {}
): InvoiceA4Document {
  const currency: CurrencyFormat = store.currency
  const showTax = sale.taxSummary.length > 0
  const isIndia = store.countryCode === 'IN'

  const lines: InvoiceA4Line[] = sale.lines.map((item, index) => ({
    number: index + 1,
    description: item.description,
    hsn: nonEmpty(item.hsnCode),
    quantityText: `${formatQuantity(item.quantityMilli)} ${item.unitCode}`,
    rateText: plainMoney(item.unitPriceMinor, currency),
    discountText: item.discountMinor > 0 ? plainMoney(item.discountMinor, currency) : '',
    taxableText: plainMoney(item.taxableMinor, currency),
    taxRateText: formatRate(item.taxes.reduce((sum, tax) => sum + tax.rateBp, 0)),
    taxText: plainMoney(item.taxMinor, currency),
    totalText: plainMoney(item.totalMinor, currency),
    detailLines: deviceDetailLines(item, store.timeZone)
  }))

  const totals: InvoiceA4Total[] = [
    { label: 'Gross amount', value: formatMoney(sale.grossMinor, currency), strong: false }
  ]
  if (sale.discountMinor > 0) {
    totals.push({
      label: 'Discount',
      value: `-${formatMoney(sale.discountMinor, currency)}`,
      strong: false
    })
  }
  if (showTax) {
    totals.push({
      label: 'Taxable amount',
      value: formatMoney(sale.taxableMinor, currency),
      strong: false
    })
    for (const row of sale.taxSummary) {
      totals.push({
        label: `${row.code} ${formatRate(row.rateBp)}`,
        value: formatMoney(row.amountMinor, currency),
        strong: false
      })
    }
  }
  if (sale.roundOffMinor !== 0) {
    const sign = sale.roundOffMinor > 0 ? '+' : '-'
    totals.push({
      label: 'Round off',
      value: `${sign}${formatMoney(Math.abs(sale.roundOffMinor), currency)}`,
      strong: false
    })
  }
  totals.push({
    label: 'Total payable',
    value: formatMoney(sale.grandTotalMinor, currency),
    strong: true
  })

  const credit = exchangeCreditUsed(sale, options.exchangeCredit ?? null)
  const payments: InvoiceA4Payment[] = []
  if (credit !== null) {
    payments.push({
      label: `Credit: goods returned (${credit.returnNumber})`,
      value: formatMoney(credit.usedMinor, currency),
      note: null
    })
  }
  let toTakeOff = credit?.usedMinor ?? 0
  for (const p of sale.payments) {
    const takenOff = p.kind === 'credit' ? 0 : Math.min(toTakeOff, p.amountMinor)
    toTakeOff -= takenOff
    const paidMinor = p.amountMinor - takenOff
    if (paidMinor === 0 && takenOff > 0) continue
    payments.push({
      label: `Paid: ${p.methodName}${p.reference ? ` (${p.reference})` : ''}`,
      value: formatMoney(paidMinor, currency),
      note:
        p.verificationNotice ??
        (takenOff === 0 && p.tenderedMinor !== null && p.tenderedMinor > p.amountMinor
          ? `Cash tendered ${formatMoney(p.tenderedMinor, currency)}`
          : null)
    })
  }
  if (sale.changeMinor > 0) {
    payments.push({
      label: 'Change returned',
      value: formatMoney(sale.changeMinor, currency),
      note: null
    })
  }
  const refunds: InvoiceA4Payment[] = sale.refunds.map((r) => ({
    label: `Refund (${r.returnNumber} · ${r.methodName})`,
    value: `-${formatMoney(r.amountMinor, currency)}`,
    note: null
  }))

  const notes: string[] = []
  const days = options.returnWindowDays ?? null
  if (days !== null && days > 0) {
    notes.push(
      `Goods can be returned within ${days} ${days === 1 ? 'day' : 'days'} of purchase, with this invoice.`
    )
  }
  if (sale.lines.some((item) => (item.serials?.length ?? 0) > 0)) {
    notes.push(
      'Warranty is counted from the date of this invoice. Please keep this invoice for any warranty claim.'
    )
  }
  const footer = nonEmpty(store.receiptFooter)
  if (footer) notes.push(footer)

  const buyerName = nonEmpty(customer?.name) ?? nonEmpty(sale.customerName)
  const contact = [`Ph: ${store.phone}`, nonEmpty(store.email)].filter(
    (part): part is string => part !== null
  )

  return {
    title: store.taxRegistrationNumber ? 'TAX INVOICE' : 'INVOICE',
    isReprint: options.isReprint === true,
    isVoided: sale.voidInfo !== null,
    store: {
      name: store.name,
      addressLines: storeAddressLines(store),
      contactLine: contact.join('  ·  '),
      taxIdLabel: isIndia ? 'GSTIN' : 'Tax ID',
      taxId: store.taxRegistrationNumber,
      headerNote: nonEmpty(store.receiptHeader)
    },
    invoiceNumber: sale.invoiceNumber,
    numberLabel: 'Invoice no.',
    cashierLabel: 'Cashier',
    voidedText: 'VOIDED INVOICE',
    receivedBy: false,
    autoNote: 'This is a computer-generated invoice.',
    dateText: formatStoreTime(sale.completedAt, store.timeZone),
    cashierName: sale.cashierName,
    placeOfSupply: placeOfSupplyOf(store, sale.placeOfSupplyCode),
    referenceRows: [
      ...referenceRowsOf(sale.references),
      ...(sale.paymentTermsDays == null
        ? []
        : [
            {
              label: 'Due date',
              value: formatBusinessDate(
                addDays(businessDateOf(sale.completedAt, store.timeZone), sale.paymentTermsDays)
              )
            }
          ])
    ],
    billTo: {
      name: buyerName ?? 'Walk-in customer',
      isWalkIn: buyerName === null,
      addressLines: (nonEmpty(customer?.address) ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== ''),
      phone: nonEmpty(customer?.phone),
      taxId: nonEmpty(customer?.taxRegistrationNumber)
    },
    shipTo: shipToLines(customer),
    showTax,
    lines,
    taxSummary: buildTaxSummary(sale, currency),
    pricesIncludeTax: sale.pricesIncludeTax,
    totals,
    amountInWords: amountInWords(sale.grandTotalMinor, currency),
    payments,
    refunds,
    notes,
    terms: [],
    dueMinor: sale.payments
      .filter((p) => p.kind === 'credit')
      .reduce((n, p) => n + p.amountMinor, 0),
    upiQrSvg: null,
    signatory: `For ${store.name}`,
    signatoryTitle: 'Authorised signatory'
  }
}

/** The page rules the A4 documents share (the credit note and the statements reuse them). */
export const INVOICE_CSS = `
  body { font-size: 9pt; }
  .copy-label {
    text-align: right;
    margin: 0 0 1.5mm 0;
    font-size: 8pt;
    font-weight: 700;
    letter-spacing: 0.3mm;
  }
  .banner {
    margin: 0 0 3mm 0;
    padding: 1.5mm 0;
    border: 0.6mm solid #000000;
    text-align: center;
    font-size: 12pt;
    font-weight: 700;
    letter-spacing: 0.6mm;
  }
  .watermark {
    position: fixed;
    top: 42%;
    left: 0;
    width: 100%;
    text-align: center;
    font-size: 64pt;
    font-weight: 700;
    letter-spacing: 3mm;
    color: rgba(0, 0, 0, 0.12);
    transform: rotate(-28deg);
  }
  .head { display: flex; justify-content: space-between; gap: 8mm; margin-bottom: 4mm; }
  .head .store { flex: 1 1 auto; }
  .store-name { font-size: 15pt; font-weight: 700; text-transform: uppercase; }
  .head .title-block { flex: 0 0 68mm; text-align: right; }
  .title { font-size: 16pt; font-weight: 700; letter-spacing: 0.4mm; margin-bottom: 2mm; }
  table.meta { margin-left: auto; border-collapse: collapse; }
  table.meta td { padding: 0.4mm 0 0.4mm 3mm; text-align: left; }
  table.meta td:first-child { color: #444444; text-align: right; }
  .note-top { margin: 0 0 3mm 0; color: #333333; }
  .billto { border: 0.3mm solid #000000; padding: 2mm 3mm; margin-bottom: 4mm; }
  .billto h2 { margin: 0 0 1mm 0; font-size: 8pt; text-transform: uppercase; color: #444444; }
  .billto .name { font-weight: 700; font-size: 10.5pt; }
  .billto .ship { margin-top: 1.5mm; padding-top: 1.5mm; border-top: 0.2mm dashed #888888; }
  .billto .ship .label { font-size: 8pt; text-transform: uppercase; color: #444444; }
  table.items { width: 100%; border-collapse: collapse; margin-bottom: 4mm; }
  table.items thead { display: table-header-group; }
  table.items tfoot { display: table-footer-group; }
  table.items tr { break-inside: avoid; page-break-inside: avoid; }
  table.items th {
    padding: 1.2mm 1.5mm;
    border-top: 0.3mm solid #000000;
    border-bottom: 0.3mm solid #000000;
    background: #eeeeee;
    font-size: 8pt;
    text-align: right;
  }
  table.items td { padding: 1.2mm 1.5mm; border-bottom: 0.15mm solid #999999; vertical-align: top; text-align: right; }
  table.items th.l, table.items td.l { text-align: left; }
  table.items td.num { width: 7mm; }
  table.items td { white-space: nowrap; }
  table.items td.desc { white-space: normal; }
  table.items th { white-space: nowrap; }
  .detail { margin-top: 0.6mm; font-size: 8pt; color: #222222; }
  .closing { break-inside: avoid; page-break-inside: avoid; }
  .closing .cols { display: flex; gap: 6mm; align-items: flex-start; }
  .closing .left { flex: 1 1 0; }
  .closing .right { flex: 0 0 78mm; }
  table.tax { width: 100%; border-collapse: collapse; font-size: 8pt; margin-bottom: 3mm; }
  table.tax th, table.tax td { padding: 0.8mm 1.2mm; border: 0.15mm solid #777777; text-align: right; }
  table.tax th { background: #eeeeee; }
  table.tax th.l, table.tax td.l { text-align: left; }
  table.tax tr.sum td { font-weight: 700; }
  table.totals { width: 100%; border-collapse: collapse; }
  table.totals td { padding: 0.8mm 0; }
  table.totals td:last-child { text-align: right; }
  table.totals tr.strong td {
    padding-top: 1.5mm;
    border-top: 0.3mm solid #000000;
    font-size: 11pt;
    font-weight: 700;
  }
  .words { margin: 2mm 0 3mm 0; font-weight: 600; }
  .pay { margin-top: 3mm; border-top: 0.15mm solid #999999; padding-top: 1.5mm; }
  .pay .row { display: flex; justify-content: space-between; padding: 0.4mm 0; }
  .pay .note { font-size: 8pt; color: #444444; margin-bottom: 0.6mm; }
  .notes { margin-top: 4mm; font-size: 8pt; color: #222222; }
  .notes p { margin: 0.8mm 0; }
  .upi { margin-top: 3mm; display: flex; gap: 3mm; align-items: center; font-size: 8pt; }
  .upi svg { width: 24mm; height: 24mm; }
  .terms { margin-top: 3mm; font-size: 7.5pt; color: #222222; }
  .terms h3 { margin: 0 0 0.8mm 0; font-size: 8pt; text-transform: uppercase; color: #444444; }
  .terms p { margin: 0.5mm 0; }
  .sign { margin-top: 12mm; display: flex; justify-content: space-between; align-items: flex-end; }
  .sign .auto { font-size: 8pt; color: #444444; }
  .sign .who { text-align: center; min-width: 60mm; border-top: 0.3mm solid #000000; padding-top: 1mm; }
`

function cell(text: string, cls = ''): string {
  return `<td${cls ? ` class="${cls}"` : ''}>${escapeHtml(text)}</td>`
}

function renderLines(doc: InvoiceA4Document): string {
  const head = [
    '<th class="l">#</th>',
    '<th class="l">Description</th>',
    '<th class="l">HSN</th>',
    '<th>Qty</th>',
    '<th>Rate</th>',
    '<th>Disc.</th>',
    ...(doc.showTax ? ['<th>Taxable</th>', '<th>Tax %</th>', '<th>Tax</th>'] : []),
    '<th>Amount</th>'
  ].join('')
  const rows = doc.lines
    .map((line) => {
      const detail =
        line.detailLines.length > 0
          ? `<div class="detail">${line.detailLines.map(escapeHtml).join('<br />')}</div>`
          : ''
      return `<tr class="item">${cell(String(line.number), 'l num')}<td class="l desc">${escapeHtml(
        line.description
      )}${detail}</td>${cell(line.hsn ?? '', 'l')}${cell(line.quantityText)}${cell(line.rateText)}${cell(line.discountText)}${
        doc.showTax ? `${cell(line.taxableText)}${cell(line.taxRateText)}${cell(line.taxText)}` : ''
      }${cell(line.totalText)}</tr>`
    })
    .join('\n')
  return `<table class="items">
<thead><tr>${head}</tr></thead>
<tbody>
${rows}
</tbody>
</table>`
}

function renderTaxSummary(summary: InvoiceA4TaxSummary): string {
  const head1 = summary.componentCodes
    .map((code) => `<th colspan="2">${escapeHtml(code)}</th>`)
    .join('')
  const head2 = summary.componentCodes.map(() => '<th>Rate</th><th>Amount</th>').join('')
  const rows = summary.rows
    .map(
      (row) =>
        `<tr>${cell(row.hsn ?? '-', 'l')}${cell(row.taxableText)}${row.cells
          .map((c) => `${cell(c.rateText)}${cell(c.amountText)}`)
          .join('')}${cell(row.taxText)}</tr>`
    )
    .join('\n')
  const totalRow = `<tr class="sum">${cell('Total', 'l')}${cell(summary.totalTaxableText)}${summary.totalCells
    .map((amount) => `<td></td>${cell(amount)}`)
    .join('')}${cell(summary.totalTaxText)}</tr>`
  return `<table class="tax">
<thead>
<tr><th class="l" rowspan="2">HSN</th><th rowspan="2">Taxable</th>${head1}<th rowspan="2">Total tax</th></tr>
<tr>${head2}</tr>
</thead>
<tbody>
${rows}
${totalRow}
</tbody>
</table>`
}

/**
 * A4-17: the line printed top right of each copy of a new invoice, for who keeps it. One copy
 * carries no label. The GST practitioner confirms these words (A4-01).
 */
export function invoiceCopyLabels(copies: 1 | 2 | 3): string[] {
  if (copies === 2) return ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR SUPPLIER']
  if (copies === 3) {
    return ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER']
  }
  return []
}

/** One A4 page for the printer, from a built invoice. `copyLabel` marks one of several copies. */
export function renderInvoiceA4Html(doc: InvoiceA4Document, copyLabel?: string): string {
  const e = escapeHtml
  const storeLines = [
    ...doc.store.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(doc.store.contactLine ? [`<div>${e(doc.store.contactLine)}</div>`] : []),
    ...(doc.store.taxId ? [`<div>${e(doc.store.taxIdLabel)}: ${e(doc.store.taxId)}</div>`] : [])
  ].join('')
  const meta = [
    [doc.numberLabel, doc.invoiceNumber],
    ['Date', doc.dateText],
    [doc.cashierLabel, doc.cashierName],
    ...(doc.placeOfSupply ? [['Place of supply', doc.placeOfSupply]] : []),
    ...doc.referenceRows.map((row) => [row.label, row.value])
  ]
    .map(([label, value]) => `<tr><td>${e(label ?? '')}</td><td>${e(value ?? '')}</td></tr>`)
    .join('')

  const banners = [...(doc.isVoided ? [doc.voidedText] : [])]
    .map((text) => `<div class="banner">${e(text)}</div>`)
    .join('\n')
  const watermark = doc.isVoided ? 'VOIDED' : null

  const billTo = [
    `<div class="name">${e(doc.billTo.name)}</div>`,
    ...doc.billTo.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(doc.billTo.phone ? [`<div>Ph: ${e(doc.billTo.phone)}</div>`] : []),
    ...(doc.billTo.taxId ? [`<div>${e(doc.store.taxIdLabel)}: ${e(doc.billTo.taxId)}</div>`] : [])
  ].join('')
  const shipTo =
    doc.shipTo === null
      ? ''
      : `<div class="ship"><div class="label">Ship to</div>${doc.shipTo
          .map((line) => `<div>${e(line)}</div>`)
          .join('')}</div>`

  const totals = doc.totals
    .map(
      (t) =>
        `<tr${t.strong ? ' class="strong"' : ''}><td>${e(t.label)}</td><td>${e(t.value)}</td></tr>`
    )
    .join('')
  const payments = [...doc.payments, ...doc.refunds]
  const paymentHtml =
    payments.length > 0
      ? `<div class="pay">${payments
          .map(
            (p) =>
              `<div class="row"><span>${e(p.label)}</span><span>${e(p.value)}</span></div>${
                p.note ? `<div class="note">${e(p.note)}</div>` : ''
              }`
          )
          .join('')}</div>`
      : ''

  const taxHtml = doc.taxSummary ? renderTaxSummary(doc.taxSummary) : ''
  const taxNote =
    doc.taxSummary && doc.pricesIncludeTax
      ? '<div class="notes"><p>Prices include tax.</p></div>'
      : ''

  const bodyHtml = `${watermark ? `<div class="watermark">${e(watermark)}</div>` : ''}
${copyLabel ? `<div class="copy-label">${e(copyLabel)}</div>` : ''}
${banners}
<div class="head">
  <div class="store">
    <div class="store-name">${e(doc.store.name)}</div>
    ${storeLines}
  </div>
  <div class="title-block">
    <div class="title">${e(doc.title)}</div>
    <table class="meta">${meta}</table>
  </div>
</div>
${doc.store.headerNote ? `<p class="note-top">${e(doc.store.headerNote)}</p>` : ''}
<div class="billto"><h2>Bill to</h2>${billTo}${shipTo}</div>
${renderLines(doc)}
<div class="closing">
  <div class="cols">
    <div class="left">
      ${taxHtml}
      ${taxNote}
      <div class="words">${e(doc.amountInWords)}</div>
    </div>
    <div class="right">
      <table class="totals">${totals}</table>
      ${paymentHtml}
    </div>
  </div>
  <div class="notes">${doc.notes.map((note) => `<p>${e(note)}</p>`).join('')}</div>
  ${doc.upiQrSvg ? `<div class="upi">${doc.upiQrSvg}<div>Scan to pay the balance by UPI</div></div>` : ''}
  ${doc.terms.length > 0 ? `<div class="terms"><h3>Terms and conditions</h3>${doc.terms.map((line) => `<p>${e(line)}</p>`).join('')}</div>` : ''}
  <div class="sign">
    <div class="auto">${e(doc.autoNote)}</div>
    ${doc.receivedBy ? '<div class="who">Received by<br />Name, signature and date</div>' : ''}
    <div class="who">${e(doc.signatory)}<br />${e(doc.signatoryTitle)}</div>
  </div>
</div>`

  return renderA4DocumentHtml({
    title: `${doc.title} ${doc.invoiceNumber}`,
    pageLabel: `${doc.store.name} · ${doc.invoiceNumber}`,
    css: INVOICE_CSS,
    bodyHtml
  })
}
