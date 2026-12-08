/**
 * The A4 repayment receipt of an electronics store (docs/planning/A4_INVOICE_PLAN.md §4.2): money
 * received from a customer against what they owe, the invoices it settles and what they owe
 * after it. It says "Not a tax invoice", like the receipt-printer version.
 *
 * Pure and dependency-free, like `invoiceA4.ts`, whose page rules and helpers it shares.
 */
import { amountInWords } from './amountInWords'
import { escapeHtml, renderA4DocumentHtml } from './a4Page'
import { REPAYMENT_RECEIPT_NOTICE } from './customerDocuments'
import type { CustomerReceiptDetail, StoreProfile } from './ipc/contract'
import {
  INVOICE_CSS,
  nonEmpty,
  plainMoney,
  storeAddressLines,
  type InvoiceCustomer
} from './invoiceA4'
import { formatMoney } from './money'
import { formatStoreTime } from './storeTime'
import { formatBusinessDate } from './supplierDocuments'

export interface CustomerReceiptA4Options {
  /** When the receipt is printed (epoch ms). */
  printedAt: number
  printedByName: string
}

export interface CustomerReceiptA4Document {
  title: string
  notice: string
  store: {
    name: string
    addressLines: string[]
    contactLine: string
    taxIdLabel: string
    taxId: string | null
  }
  customer: { name: string; addressLines: string[]; phone: string | null; taxId: string | null }
  receiptNumber: string
  meta: [string, string][]
  isReversed: boolean
  invoices: { invoiceNumber: string; amountText: string }[]
  onAccountText: string | null
  note: string | null
  reversalLines: string[]
  amountText: string
  amountInWords: string
  balance: { label: string; value: string; asAtText: string }
  signatory: string
  notes: string[]
}

export function buildCustomerReceiptA4(
  store: StoreProfile,
  receipt: CustomerReceiptDetail,
  balanceNowMinor: number,
  customer: InvoiceCustomer | null,
  options: CustomerReceiptA4Options
): CustomerReceiptA4Document {
  const currency = store.currency
  const contact = [`Ph: ${store.phone}`, nonEmpty(store.email)].filter(
    (part): part is string => part !== null
  )
  const method = [receipt.methodName, nonEmpty(receipt.reference)]
    .filter((part): part is string => Boolean(part))
    .join(' ')
  const allocated = receipt.allocations.reduce((sum, a) => sum + a.amountMinor, 0)
  const reversal = receipt.reversal
  const footer = nonEmpty(store.receiptFooter)
  return {
    title: 'PAYMENT RECEIVED',
    notice: REPAYMENT_RECEIPT_NOTICE,
    store: {
      name: store.name,
      addressLines: storeAddressLines(store),
      contactLine: contact.join('  ·  '),
      taxIdLabel: store.countryCode === 'IN' ? 'GSTIN' : 'Tax ID',
      taxId: store.taxRegistrationNumber
    },
    customer: {
      name: nonEmpty(customer?.name) ?? receipt.customerName,
      addressLines: (nonEmpty(customer?.address) ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== ''),
      phone: nonEmpty(customer?.phone),
      taxId: nonEmpty(customer?.taxRegistrationNumber)
    },
    receiptNumber: receipt.receiptNumber,
    meta: [
      ['Receipt no.', receipt.receiptNumber],
      ['Date', formatBusinessDate(receipt.receivedOn)],
      ['Paid by', method],
      ['Received by', receipt.recordedByName],
      [
        'Printed',
        `${formatStoreTime(options.printedAt, store.timeZone)} by ${options.printedByName}`
      ]
    ],
    isReversed: reversal !== null,
    invoices: receipt.allocations.map((a) => ({
      invoiceNumber: a.invoiceNumber,
      amountText: plainMoney(a.amountMinor, currency)
    })),
    onAccountText:
      receipt.amountMinor > allocated
        ? plainMoney(receipt.amountMinor - allocated, currency)
        : null,
    note: nonEmpty(receipt.note),
    reversalLines: reversal
      ? [
          `Reversed on ${formatStoreTime(reversal.reversedAt, store.timeZone)} by ${reversal.reversedByName}${
            reversal.approvedByName ? `, approved by ${reversal.approvedByName}` : ''
          }`,
          `Reason: ${reversal.reason}`
        ]
      : [],
    amountText: formatMoney(receipt.amountMinor, currency),
    amountInWords: amountInWords(receipt.amountMinor, currency),
    balance: {
      label: balanceNowMinor < 0 ? 'Credit held for you' : 'Balance owed now',
      value: formatMoney(Math.abs(balanceNowMinor), currency),
      asAtText: `As at ${formatStoreTime(options.printedAt, store.timeZone)}`
    },
    signatory: options.printedByName,
    notes: footer ? [footer] : []
  }
}

function cell(text: string, cls = ''): string {
  return `<td${cls ? ` class="${cls}"` : ''}>${escapeHtml(text)}</td>`
}

export function renderCustomerReceiptA4Html(doc: CustomerReceiptA4Document): string {
  const e = escapeHtml
  const storeLines = [
    ...doc.store.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(doc.store.contactLine ? [`<div>${e(doc.store.contactLine)}</div>`] : []),
    ...(doc.store.taxId ? [`<div>${e(doc.store.taxIdLabel)}: ${e(doc.store.taxId)}</div>`] : [])
  ].join('')
  const meta = doc.meta
    .map(([label, value]) => `<tr><td>${e(label)}</td><td>${e(value)}</td></tr>`)
    .join('')
  const customer = [
    `<div class="name">${e(doc.customer.name)}</div>`,
    ...doc.customer.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(doc.customer.phone ? [`<div>Ph: ${e(doc.customer.phone)}</div>`] : []),
    ...(doc.customer.taxId
      ? [`<div>${e(doc.store.taxIdLabel)}: ${e(doc.customer.taxId)}</div>`]
      : [])
  ].join('')
  const rows = [
    ...doc.invoices.map(
      (i) => `<tr class="item">${cell(i.invoiceNumber, 'l')}${cell(i.amountText)}</tr>`
    ),
    ...(doc.onAccountText !== null
      ? [`<tr class="item">${cell('On account', 'l')}${cell(doc.onAccountText)}</tr>`]
      : [])
  ].join('\n')
  const invoices =
    rows === ''
      ? ''
      : `<table class="items"><thead><tr><th class="l">Against invoice</th><th>Amount</th></tr></thead><tbody>
${rows}
</tbody></table>`
  const banner = doc.isReversed ? '<div class="banner">REVERSED - NOT RECEIVED</div>' : ''
  const watermark = doc.isReversed ? '<div class="watermark">REVERSED</div>' : ''
  const reversal =
    doc.reversalLines.length > 0
      ? `<div class="notes">${doc.reversalLines.map((line) => `<p>${e(line)}</p>`).join('')}</div>`
      : ''

  const bodyHtml = `${watermark}
${banner}
<div class="head">
  <div class="store">
    <div class="store-name">${e(doc.store.name)}</div>
    ${storeLines}
  </div>
  <div class="title-block">
    <div class="title">${e(doc.title)}</div>
    <div>${e(doc.notice)}</div>
    <table class="meta">${meta}</table>
  </div>
</div>
<div class="billto"><h2>Received from</h2>${customer}</div>
${invoices}
<div class="closing">
  <div class="cols">
    <div class="left">
      <div class="words">${e(doc.amountInWords)}</div>
      ${doc.note ? `<div class="notes"><p>Note: ${e(doc.note)}</p></div>` : ''}
    </div>
    <div class="right">
      <table class="totals">
        <tr class="strong"><td>Amount received</td><td>${e(doc.amountText)}</td></tr>
        <tr><td>${e(doc.balance.label)}</td><td>${e(doc.balance.value)}</td></tr>
      </table>
      <div class="notes"><p>${e(doc.balance.asAtText)}</p></div>
    </div>
  </div>
  ${reversal}
  <div class="notes">${doc.notes.map((note) => `<p>${e(note)}</p>`).join('')}</div>
  <div class="sign">
    <div class="auto">This is a computer-generated receipt.</div>
    <div class="who">${e(doc.signatory)}<br />Authorised signatory</div>
  </div>
</div>`

  return renderA4DocumentHtml({
    title: `${doc.title} ${doc.receiptNumber}`,
    pageLabel: `${doc.store.name} · ${doc.receiptNumber}`,
    css: INVOICE_CSS,
    bodyHtml
  })
}
