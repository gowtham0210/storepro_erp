/**
 * The A4 return credit note of an electronics store (A4-08, docs/planning/A4_INVOICE_PLAN.md §4.2).
 *
 * Pure and dependency-free, like `invoiceA4.ts`, whose page rules and helpers it shares.
 * `buildCreditNoteA4` turns a saved return (with or without an invoice), the store profile and the
 * customer's record into ready-to-print text, and `renderCreditNoteA4Html` turns that into one A4
 * page. It only shows what the return already holds: the tax credited was worked out when the
 * return was saved.
 */
import { amountInWords } from './amountInWords'
import { escapeHtml, renderA4DocumentHtml } from './a4Page'
import type { StoreProfile } from './ipc/contract'
import {
  formatRate,
  INVOICE_CSS,
  nonEmpty,
  placeOfSupplyOf,
  plainMoney,
  storeAddressLines,
  type InvoiceA4Payment,
  type InvoiceA4Total,
  type InvoiceCustomer
} from './invoiceA4'
import { formatMoney, type CurrencyFormat } from './money'
import { UPI_RECORDED_NOTICE, type PaymentKind } from './payments'
import { formatQuantity } from './quantity'
import { isImeiShaped } from './serials'
import { formatStoreTime } from './storeTime'

/** A device that came back on a return. */
export interface CreditNoteDevice {
  serialPrimary: string
  serialSecondary: string | null
  condition: 'sealed' | 'opened' | 'faulty'
}

/** What the credit note prints. A return on an invoice and a return without one both fit it. */
export interface CreditNoteSource {
  returnNumber: string
  /** Null for a return without an invoice. */
  invoiceNumber: string | null
  invoiceDate: number | null
  returnedAt: number
  processedByName: string
  /** The manager who approved it, when someone had to. */
  approvedByName: string | null
  customerName: string | null
  reason: string | null
  pricesIncludeTax: boolean
  /** The state of the sale the goods came from, when it was supplied to another state (IGST). */
  placeOfSupplyCode?: string | null | undefined
  lines: readonly {
    description: string
    quantityMilli: number
    unitCode: string
    unitPriceMinor: number
    /** Null when the return records no tax (a return without an invoice). */
    taxMinor: number | null
    creditMinor: number
    /** What happens to the goods: "Back into stock", "Set aside (quarantine)" and so on. */
    goods: string | null
    why: string | null
    devices: readonly CreditNoteDevice[]
  }[]
  creditMinor: number
  taxSummary: readonly { code: string; rateBp: number; amountMinor: number }[]
  refundDueMinor: number
  refunds: readonly {
    kind: PaymentKind
    methodName: string
    reference: string | null
    amountMinor: number
  }[]
}

export interface CreditNoteA4Options {
  isReprint?: boolean
}

export interface CreditNoteA4Line {
  number: number
  description: string
  quantityText: string
  rateText: string
  /** Empty when the return records no tax. */
  taxText: string
  creditText: string
  /** The devices that came back and what happens to the goods, one per line. */
  detailLines: string[]
}

export interface CreditNoteA4Document {
  title: string
  isReprint: boolean
  store: {
    name: string
    addressLines: string[]
    contactLine: string
    taxIdLabel: string
    taxId: string | null
    headerNote: string | null
  }
  creditNoteNumber: string
  dateText: string
  /** "INV000123, 7 Dec 2026", or "No invoice". */
  againstText: string
  handledBy: string
  approvedBy: string | null
  placeOfSupply: string | null
  creditTo: {
    name: string
    isWalkIn: boolean
    addressLines: string[]
    phone: string | null
    taxId: string | null
  }
  showTax: boolean
  lines: CreditNoteA4Line[]
  pricesIncludeTax: boolean
  totals: InvoiceA4Total[]
  amountInWords: string
  refunds: InvoiceA4Payment[]
  notes: string[]
  signatory: string
}

const CONDITION_LABELS: Record<CreditNoteDevice['condition'], string> = {
  sealed: 'Sealed',
  opened: 'Opened',
  faulty: 'Faulty'
}

export function buildCreditNoteA4(
  store: StoreProfile,
  source: CreditNoteSource,
  customer: InvoiceCustomer | null,
  options: CreditNoteA4Options = {}
): CreditNoteA4Document {
  const currency: CurrencyFormat = store.currency
  const money = (minor: number): string => formatMoney(minor, currency)
  const showTax = source.taxSummary.length > 0

  const lines: CreditNoteA4Line[] = source.lines.map((item, index) => {
    const detailLines = item.devices.map((d) => {
      const numbers = d.serialSecondary
        ? `${d.serialPrimary} / ${d.serialSecondary}`
        : d.serialPrimary
      return `${isImeiShaped(d.serialPrimary) ? 'IMEI' : 'S/N'}: ${numbers} · ${CONDITION_LABELS[d.condition]}`
    })
    if (item.goods) detailLines.push(`Goods: ${item.goods}`)
    if (item.why) detailLines.push(`Reason: ${item.why}`)
    return {
      number: index + 1,
      description: item.description,
      quantityText: `${formatQuantity(item.quantityMilli)} ${item.unitCode}`,
      rateText: plainMoney(item.unitPriceMinor, currency),
      taxText: item.taxMinor === null ? '' : plainMoney(item.taxMinor, currency),
      creditText: plainMoney(item.creditMinor, currency),
      detailLines
    }
  })

  const totals: InvoiceA4Total[] = [
    {
      label: source.pricesIncludeTax ? 'Goods value (incl. tax)' : 'Goods value',
      value: money(source.creditMinor),
      strong: false
    }
  ]
  for (const tax of source.taxSummary) {
    totals.push({
      label: `${tax.code} ${formatRate(tax.rateBp)}${source.pricesIncludeTax ? ' (incl.)' : ''}`,
      value: money(tax.amountMinor),
      strong: false
    })
  }
  totals.push({ label: 'Total credit', value: money(source.refundDueMinor), strong: true })

  const refunds: InvoiceA4Payment[] = source.refunds.map((refund) => {
    const reference = refund.reference ? ` (${refund.reference})` : ''
    return {
      // No money changes hands for the part credited to the customer's account.
      label:
        refund.kind === 'credit'
          ? 'Credited to account'
          : `Refunded: ${refund.methodName}${reference}`,
      value: money(refund.amountMinor),
      note: refund.kind === 'upi' ? UPI_RECORDED_NOTICE : null
    }
  })

  const notes: string[] = []
  const reason = nonEmpty(source.reason)
  if (reason) notes.push(`Reason: ${reason}`)
  const footer = nonEmpty(store.receiptFooter)
  if (footer) notes.push(footer)

  const name = nonEmpty(customer?.name) ?? nonEmpty(source.customerName)
  const contact = [`Ph: ${store.phone}`, nonEmpty(store.email)].filter(
    (part): part is string => part !== null
  )

  return {
    title: 'CREDIT NOTE',
    isReprint: options.isReprint === true,
    store: {
      name: store.name,
      addressLines: storeAddressLines(store),
      contactLine: contact.join('  ·  '),
      taxIdLabel: store.countryCode === 'IN' ? 'GSTIN' : 'Tax ID',
      taxId: store.taxRegistrationNumber,
      headerNote: nonEmpty(store.receiptHeader)
    },
    creditNoteNumber: source.returnNumber,
    dateText: formatStoreTime(source.returnedAt, store.timeZone),
    againstText:
      source.invoiceNumber === null
        ? 'No invoice'
        : source.invoiceDate === null
          ? source.invoiceNumber
          : `${source.invoiceNumber}, ${formatStoreTime(source.invoiceDate, store.timeZone, 'date')}`,
    handledBy: source.processedByName,
    approvedBy: nonEmpty(source.approvedByName),
    placeOfSupply: placeOfSupplyOf(store, source.placeOfSupplyCode),
    creditTo: {
      name: name ?? 'Walk-in customer',
      isWalkIn: name === null,
      addressLines: (nonEmpty(customer?.address) ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== ''),
      phone: nonEmpty(customer?.phone),
      taxId: nonEmpty(customer?.taxRegistrationNumber)
    },
    showTax,
    lines,
    pricesIncludeTax: source.pricesIncludeTax,
    totals,
    amountInWords: amountInWords(source.refundDueMinor, currency),
    refunds,
    notes,
    signatory: `For ${store.name}`
  }
}

function cell(text: string, cls = ''): string {
  return `<td${cls ? ` class="${cls}"` : ''}>${escapeHtml(text)}</td>`
}

function renderLines(doc: CreditNoteA4Document): string {
  const head = [
    '<th class="l">#</th>',
    '<th class="l">Item returned</th>',
    '<th>Qty</th>',
    '<th>Rate</th>',
    ...(doc.showTax ? ['<th>Tax</th>'] : []),
    '<th>Credit</th>'
  ].join('')
  const rows = doc.lines
    .map((line) => {
      const detail =
        line.detailLines.length > 0
          ? `<div class="detail">${line.detailLines.map(escapeHtml).join('<br />')}</div>`
          : ''
      return `<tr class="item">${cell(String(line.number), 'l num')}<td class="l desc">${escapeHtml(
        line.description
      )}${detail}</td>${cell(line.quantityText)}${cell(line.rateText)}${
        doc.showTax ? cell(line.taxText) : ''
      }${cell(line.creditText)}</tr>`
    })
    .join('\n')
  return `<table class="items"><thead><tr>${head}</tr></thead><tbody>
${rows}
</tbody></table>`
}

export function renderCreditNoteA4Html(doc: CreditNoteA4Document): string {
  const e = escapeHtml
  const storeLines = [
    ...doc.store.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(doc.store.contactLine ? [`<div>${e(doc.store.contactLine)}</div>`] : []),
    ...(doc.store.taxId ? [`<div>${e(doc.store.taxIdLabel)}: ${e(doc.store.taxId)}</div>`] : [])
  ].join('')
  const meta = [
    ['Credit note no.', doc.creditNoteNumber],
    ['Date', doc.dateText],
    ['Against invoice', doc.againstText],
    ['Handled by', doc.handledBy],
    ...(doc.approvedBy ? [['Approved by', doc.approvedBy]] : []),
    ...(doc.placeOfSupply ? [['Place of supply', doc.placeOfSupply]] : [])
  ]
    .map(([label, value]) => `<tr><td>${e(label ?? '')}</td><td>${e(value ?? '')}</td></tr>`)
    .join('')
  const banner = doc.isReprint ? '<div class="banner">DUPLICATE / REPRINT</div>' : ''
  const watermark = doc.isReprint ? '<div class="watermark">DUPLICATE</div>' : ''
  const creditTo = [
    `<div class="name">${e(doc.creditTo.name)}</div>`,
    ...doc.creditTo.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(doc.creditTo.phone ? [`<div>Ph: ${e(doc.creditTo.phone)}</div>`] : []),
    ...(doc.creditTo.taxId
      ? [`<div>${e(doc.store.taxIdLabel)}: ${e(doc.creditTo.taxId)}</div>`]
      : [])
  ].join('')
  const totals = doc.totals
    .map(
      (t) =>
        `<tr${t.strong ? ' class="strong"' : ''}><td>${e(t.label)}</td><td>${e(t.value)}</td></tr>`
    )
    .join('')
  const refundHtml =
    doc.refunds.length > 0
      ? `<div class="pay">${doc.refunds
          .map(
            (p) =>
              `<div class="row"><span>${e(p.label)}</span><span>${e(p.value)}</span></div>${
                p.note ? `<div class="note">${e(p.note)}</div>` : ''
              }`
          )
          .join('')}</div>`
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
    <table class="meta">${meta}</table>
  </div>
</div>
${doc.store.headerNote ? `<p class="note-top">${e(doc.store.headerNote)}</p>` : ''}
<div class="billto"><h2>Credit to</h2>${creditTo}</div>
${renderLines(doc)}
<div class="closing">
  <div class="cols">
    <div class="left">
      ${doc.showTax && doc.pricesIncludeTax ? '<div class="notes"><p>Prices include tax.</p></div>' : ''}
      <div class="words">${e(doc.amountInWords)}</div>
    </div>
    <div class="right">
      <table class="totals">${totals}</table>
      ${refundHtml}
    </div>
  </div>
  <div class="notes">${doc.notes.map((note) => `<p>${e(note)}</p>`).join('')}</div>
  <div class="sign">
    <div class="auto">This is a computer-generated credit note.</div>
    <div class="who">${e(doc.signatory)}<br />Authorised signatory</div>
  </div>
</div>`

  return renderA4DocumentHtml({
    title: `${doc.title} ${doc.creditNoteNumber}`,
    pageLabel: `${doc.store.name} · ${doc.creditNoteNumber}`,
    css: INVOICE_CSS,
    bodyHtml
  })
}
