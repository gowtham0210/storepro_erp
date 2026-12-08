/**
 * The A4 supplier documents of an electronics store (A4-10, docs/planning/A4_INVOICE_PLAN.md §4.2):
 * the payment voucher and the supplier statement.
 *
 * Pure and dependency-free, like `invoiceA4.ts`, whose page rules and helpers they share. The
 * supplier's name, address, phone and GSTIN are the ones on the supplier record when the page is
 * printed. Each page is built as a plain document of ready-to-print text, then drawn as HTML (for
 * the printer) or as a sheet on the screen.
 */
import { amountInWords } from './amountInWords'
import { escapeHtml, renderA4DocumentHtml } from './a4Page'
import type { StoreProfile, SupplierPaymentDetail, SupplierStatement } from './ipc/contract'
import {
  INVOICE_CSS,
  nonEmpty,
  plainMoney,
  storeAddressLines,
  type InvoiceA4Total,
  type InvoiceCustomer
} from './invoiceA4'
import { formatMoney, type CurrencyFormat } from './money'
import { SUPPLIER_PAYMENT_METHOD_LABELS } from './schemas/purchasing'
import { formatStoreTime } from './storeTime'
import { describeStatementEntry, formatBusinessDate } from './supplierDocuments'

/** The supplier's details, read from the supplier record when the page is printed. */
export type SupplierParty = InvoiceCustomer

export interface SupplierA4Options {
  /** When the page is printed (epoch ms). */
  printedAt: number
  printedByName: string
}

interface A4Store {
  name: string
  addressLines: string[]
  contactLine: string
  taxIdLabel: string
  taxId: string | null
}

interface A4Party {
  name: string
  addressLines: string[]
  phone: string | null
  taxId: string | null
}

function storeOf(store: StoreProfile): A4Store {
  const contact = [`Ph: ${store.phone}`, nonEmpty(store.email)].filter(
    (part): part is string => part !== null
  )
  return {
    name: store.name,
    addressLines: storeAddressLines(store),
    contactLine: contact.join('  ·  '),
    taxIdLabel: store.countryCode === 'IN' ? 'GSTIN' : 'Tax ID',
    taxId: store.taxRegistrationNumber
  }
}

function partyOf(party: SupplierParty | null, fallbackName: string): A4Party {
  return {
    name: nonEmpty(party?.name) ?? fallbackName,
    addressLines: (nonEmpty(party?.address) ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== ''),
    phone: nonEmpty(party?.phone),
    taxId: nonEmpty(party?.taxRegistrationNumber)
  }
}

function storeBlockHtml(store: A4Store): string {
  const e = escapeHtml
  const lines = [
    ...store.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(store.contactLine ? [`<div>${e(store.contactLine)}</div>`] : []),
    ...(store.taxId ? [`<div>${e(store.taxIdLabel)}: ${e(store.taxId)}</div>`] : [])
  ].join('')
  return `<div class="store"><div class="store-name">${e(store.name)}</div>${lines}</div>`
}

function partyBoxHtml(heading: string, party: A4Party, taxIdLabel: string): string {
  const e = escapeHtml
  const lines = [
    `<div class="name">${e(party.name)}</div>`,
    ...party.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(party.phone ? [`<div>Ph: ${e(party.phone)}</div>`] : []),
    ...(party.taxId ? [`<div>${e(taxIdLabel)}: ${e(party.taxId)}</div>`] : [])
  ].join('')
  return `<div class="billto"><h2>${e(heading)}</h2>${lines}</div>`
}

function metaHtml(rows: readonly (readonly [string, string])[]): string {
  return rows
    .map(([label, value]) => `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`)
    .join('')
}

function cell(text: string, cls = ''): string {
  return `<td${cls ? ` class="${cls}"` : ''}>${escapeHtml(text)}</td>`
}

// ---- Payment voucher ---------------------------------------------------------------------------

export interface PaymentVoucherA4Document {
  title: string
  store: A4Store
  supplier: A4Party
  voucherNumber: string
  meta: [string, string][]
  /** Set when the payment was reversed: the page must never pass as a live payment. */
  isReversed: boolean
  /** The bills the payment settles, and what is left on account. */
  bills: { receiptNumber: string; supplierBill: string; amountText: string }[]
  onAccountText: string | null
  note: string | null
  reversalLines: string[]
  amountText: string
  amountInWords: string
  signatory: string
}

export function buildPaymentVoucherA4(
  store: StoreProfile,
  payment: SupplierPaymentDetail,
  supplier: SupplierParty | null,
  options: SupplierA4Options
): PaymentVoucherA4Document {
  const currency = store.currency
  const method = [SUPPLIER_PAYMENT_METHOD_LABELS[payment.method], nonEmpty(payment.reference)]
    .filter((part): part is string => Boolean(part))
    .join(' ')
  const allocated = payment.allocations.reduce((sum, a) => sum + a.amountMinor, 0)
  const reversal = payment.reversal
  return {
    title: 'PAYMENT VOUCHER',
    store: storeOf(store),
    supplier: partyOf(supplier, payment.supplierName),
    voucherNumber: payment.paymentNumber,
    meta: [
      ['Voucher no.', payment.paymentNumber],
      ['Date', formatBusinessDate(payment.paidOn)],
      ['Paid by', method],
      ['Recorded by', payment.recordedByName],
      [
        'Printed',
        `${formatStoreTime(options.printedAt, store.timeZone)} by ${options.printedByName}`
      ]
    ],
    isReversed: reversal !== null,
    bills: payment.allocations.map((bill) => ({
      receiptNumber: bill.receiptNumber,
      supplierBill: bill.supplierInvoiceNumber ?? '',
      amountText: plainMoney(bill.amountMinor, currency)
    })),
    onAccountText:
      payment.amountMinor > allocated
        ? plainMoney(payment.amountMinor - allocated, currency)
        : null,
    note: nonEmpty(payment.note),
    reversalLines: reversal
      ? [
          `Reversed on ${formatStoreTime(reversal.reversedAt, store.timeZone)} by ${reversal.reversedByName}${
            reversal.approvedByName ? `, approved by ${reversal.approvedByName}` : ''
          }`,
          `Reason: ${reversal.reason}`
        ]
      : [],
    amountText: formatMoney(payment.amountMinor, currency),
    amountInWords: amountInWords(payment.amountMinor, currency),
    signatory: options.printedByName
  }
}

export function renderPaymentVoucherA4Html(doc: PaymentVoucherA4Document): string {
  const e = escapeHtml
  const banner = doc.isReversed ? '<div class="banner">REVERSED - NOT PAID</div>' : ''
  const watermark = doc.isReversed ? '<div class="watermark">REVERSED</div>' : ''
  const billRows = [
    ...doc.bills.map(
      (b) =>
        `<tr class="item">${cell(b.receiptNumber, 'l')}${cell(b.supplierBill, 'l')}${cell(b.amountText)}</tr>`
    ),
    ...(doc.onAccountText !== null
      ? [
          `<tr class="item">${cell('On account', 'l')}${cell('', 'l')}${cell(doc.onAccountText)}</tr>`
        ]
      : [])
  ].join('\n')
  const bills =
    billRows === ''
      ? ''
      : `<table class="items"><thead><tr><th class="l">Against bill</th><th class="l">Supplier's bill no.</th><th>Amount</th></tr></thead><tbody>
${billRows}
</tbody></table>`
  const reversal =
    doc.reversalLines.length > 0
      ? `<div class="notes">${doc.reversalLines.map((line) => `<p>${e(line)}</p>`).join('')}</div>`
      : ''

  const bodyHtml = `${watermark}
${banner}
<div class="head">
  ${storeBlockHtml(doc.store)}
  <div class="title-block">
    <div class="title">${e(doc.title)}</div>
    <table class="meta">${metaHtml(doc.meta)}</table>
  </div>
</div>
${partyBoxHtml('Paid to', doc.supplier, doc.store.taxIdLabel)}
${bills}
<div class="closing">
  <div class="cols">
    <div class="left">
      <div class="words">${e(doc.amountInWords)}</div>
      ${doc.note ? `<div class="notes"><p>Note: ${e(doc.note)}</p></div>` : ''}
    </div>
    <div class="right">
      <table class="totals"><tr class="strong"><td>Amount paid</td><td>${e(doc.amountText)}</td></tr></table>
    </div>
  </div>
  ${reversal}
  <div class="sign">
    <div class="who">Received by<br />Supplier signature</div>
    <div class="who">${e(doc.signatory)}<br />Authorised signatory</div>
  </div>
  <div class="notes"><p>This is a computer-generated voucher.</p></div>
</div>`

  return renderA4DocumentHtml({
    title: `${doc.title} ${doc.voucherNumber}`,
    pageLabel: `${doc.store.name} · ${doc.voucherNumber}`,
    css: INVOICE_CSS,
    bodyHtml
  })
}

// ---- Supplier statement ------------------------------------------------------------------------

export interface SupplierStatementA4Row {
  date: string
  title: string
  detail: string | null
  reversed: boolean
  /** Empty when the entry does not make the store owe more. */
  oweMoreText: string
  oweLessText: string
  balanceText: string
}

export interface SupplierStatementA4Document {
  title: string
  store: A4Store
  supplier: A4Party
  periodText: string
  printedText: string
  broughtForward: { label: string; balanceText: string }
  rows: SupplierStatementA4Row[]
  summary: InvoiceA4Total[]
  closing: { label: string; value: string }
}

/** "500.00", or "500.00 advance" when the supplier holds an advance from the store. */
function balanceText(minor: number, currency: CurrencyFormat): string {
  return minor < 0 ? `${plainMoney(-minor, currency)} advance` : plainMoney(minor, currency)
}

export function buildSupplierStatementA4(
  store: StoreProfile,
  statement: SupplierStatement,
  supplier: SupplierParty | null,
  options: SupplierA4Options
): SupplierStatementA4Document {
  const currency = store.currency
  const money = (minor: number): string => formatMoney(minor, currency)
  const rows = statement.entries.map((entry): SupplierStatementA4Row => {
    const { title, detail } = describeStatementEntry(entry)
    return {
      date: formatBusinessDate(entry.date),
      title,
      detail,
      reversed: entry.reversed,
      oweMoreText: entry.amountMinor > 0 ? plainMoney(entry.amountMinor, currency) : '',
      oweLessText: entry.amountMinor < 0 ? plainMoney(-entry.amountMinor, currency) : '',
      balanceText: balanceText(entry.balanceMinor, currency)
    }
  })
  const { totals } = statement
  const summary: InvoiceA4Total[] = [
    { label: 'Bills', value: money(totals.billedMinor), strong: false },
    { label: 'Payments', value: money(totals.paidMinor), strong: false }
  ]
  if (totals.creditedMinor !== 0) {
    summary.push({ label: 'Credit notes', value: money(totals.creditedMinor), strong: false })
  }
  if (totals.otherMinor !== 0) {
    summary.push({
      label: 'Opening and adjustments',
      value: `${totals.otherMinor < 0 ? '-' : ''}${money(Math.abs(totals.otherMinor))}`,
      strong: false
    })
  }
  const closing = statement.closingBalanceMinor
  return {
    title: 'SUPPLIER STATEMENT',
    store: storeOf(store),
    supplier: partyOf(supplier, statement.supplierName),
    periodText: statement.from
      ? `${formatBusinessDate(statement.from)} to ${formatBusinessDate(statement.to)}`
      : `Up to ${formatBusinessDate(statement.to)}`,
    printedText: `${formatStoreTime(options.printedAt, store.timeZone)} by ${options.printedByName}`,
    broughtForward: {
      label: statement.from ? 'Balance brought forward' : 'Starting balance',
      balanceText: balanceText(statement.broughtForwardMinor, currency)
    },
    rows,
    summary,
    closing: {
      label: closing < 0 ? 'Advance with supplier' : 'We owe',
      value: money(Math.abs(closing))
    }
  }
}

export function renderSupplierStatementA4Html(doc: SupplierStatementA4Document): string {
  const e = escapeHtml
  const head = [
    '<th class="l">Date</th>',
    '<th class="l">Entry</th>',
    '<th>We owe more</th>',
    '<th>We owe less</th>',
    '<th>Balance</th>'
  ].join('')
  const bodyRows = [
    `<tr class="item"><td class="l"></td><td class="l desc"><strong>${e(doc.broughtForward.label)}</strong></td><td></td><td></td>${cell(doc.broughtForward.balanceText)}</tr>`,
    ...doc.rows.map((row) => {
      const detail = row.detail ? `<div class="detail">${e(row.detail)}</div>` : ''
      return `<tr class="item">${cell(row.date, 'l')}<td class="l desc">${e(row.title)}${
        row.reversed ? ' <em>(reversed)</em>' : ''
      }${detail}</td>${cell(row.oweMoreText)}${cell(row.oweLessText)}${cell(row.balanceText)}</tr>`
    }),
    ...(doc.rows.length === 0
      ? ['<tr class="item"><td class="l desc" colspan="5">No entries in this period</td></tr>']
      : [])
  ].join('\n')
  const summary = doc.summary
    .map((t) => `<tr><td>${e(t.label)}</td><td>${e(t.value)}</td></tr>`)
    .join('')

  const bodyHtml = `<div class="head">
  ${storeBlockHtml(doc.store)}
  <div class="title-block">
    <div class="title">${e(doc.title)}</div>
    <table class="meta">${metaHtml([
      ['Period', doc.periodText],
      ['Printed', doc.printedText]
    ])}</table>
  </div>
</div>
${partyBoxHtml('Supplier', doc.supplier, doc.store.taxIdLabel)}
<table class="items"><thead><tr>${head}</tr></thead><tbody>
${bodyRows}
</tbody></table>
<div class="closing">
  <div class="cols">
    <div class="left"></div>
    <div class="right">
      <table class="totals">${summary}<tr class="strong"><td>${e(doc.closing.label)}</td><td>${e(doc.closing.value)}</td></tr></table>
    </div>
  </div>
</div>
<div class="notes"><p>This is a computer-generated statement.</p></div>`

  return renderA4DocumentHtml({
    title: `${doc.title} ${doc.supplier.name}`,
    pageLabel: `${doc.store.name} · Statement ${doc.supplier.name}`,
    css: `${INVOICE_CSS}
  table.items td.desc em { color: #444444; font-style: normal; font-size: 8pt; }
`,
    bodyHtml
  })
}
