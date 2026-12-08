/**
 * The A4 customer account statement of an electronics store (A4-09,
 * docs/planning/A4_INVOICE_PLAN.md §4.2).
 *
 * Pure and dependency-free, like `invoiceA4.ts`, whose page rules and helpers it shares. It turns
 * the statement the screen already shows (balance brought forward, each entry with the balance
 * after it, the period's totals) plus the devices the customer bought into one A4 page.
 */
import { escapeHtml, renderA4DocumentHtml } from './a4Page'
import type { CustomerStatement, StoreProfile } from './ipc/contract'
import { describeAccountEntry } from './customerDocuments'
import {
  INVOICE_CSS,
  nonEmpty,
  plainMoney,
  storeAddressLines,
  type InvoiceA4Total,
  type InvoiceCustomer
} from './invoiceA4'
import { formatMoney, type CurrencyFormat } from './money'
import { formatStoreTime } from './storeTime'
import { formatBusinessDate } from './supplierDocuments'

/** A device the customer bought, as the statement lists it (the same as the receipt statement). */
export interface StatementDevice {
  name: string
  serial: string
  invoiceNumber: string
  /** The last day of the warranty (YYYY-MM-DD), or null when there is none. */
  warrantyEndsOn: string | null
  /** Plain words for a warranty that is over for another reason, such as "Returned". */
  warrantyNote: string | null
}

export interface CustomerStatementA4Options {
  /** When the statement is printed (epoch ms). */
  printedAt: number
  printedByName: string
  devices?: readonly StatementDevice[] | undefined
}

export interface CustomerStatementA4Row {
  date: string
  title: string
  detail: string | null
  reversed: boolean
  /** Empty when the entry does not make the customer owe more. */
  owesMoreText: string
  owesLessText: string
  balanceText: string
}

export interface CustomerStatementA4Document {
  title: string
  store: {
    name: string
    addressLines: string[]
    contactLine: string
    taxIdLabel: string
    taxId: string | null
  }
  customer: {
    name: string
    addressLines: string[]
    phone: string | null
    taxId: string | null
  }
  periodText: string
  printedText: string
  broughtForward: { label: string; balanceText: string }
  rows: CustomerStatementA4Row[]
  summary: InvoiceA4Total[]
  closing: { label: string; value: string }
  devices: { name: string; serial: string; invoiceNumber: string; warrantyText: string }[]
  notes: string[]
}

/** "500.00", or "500.00 credit" for credit the store holds for the customer. */
function balanceText(minor: number, currency: CurrencyFormat): string {
  return minor < 0 ? `${plainMoney(-minor, currency)} credit` : plainMoney(minor, currency)
}

export function buildCustomerStatementA4(
  store: StoreProfile,
  statement: CustomerStatement,
  customer: InvoiceCustomer | null,
  options: CustomerStatementA4Options
): CustomerStatementA4Document {
  const currency = store.currency
  const money = (minor: number): string => formatMoney(minor, currency)

  const rows = statement.entries.map((entry): CustomerStatementA4Row => {
    const { title, detail } = describeAccountEntry(entry)
    return {
      date: formatBusinessDate(entry.date),
      title,
      detail,
      reversed: entry.reversed,
      owesMoreText: entry.amountMinor > 0 ? plainMoney(entry.amountMinor, currency) : '',
      owesLessText: entry.amountMinor < 0 ? plainMoney(-entry.amountMinor, currency) : '',
      balanceText: balanceText(entry.balanceMinor, currency)
    }
  })

  const { totals } = statement
  const summary: InvoiceA4Total[] = [
    { label: 'Sold on account', value: money(totals.soldMinor), strong: false }
  ]
  if (totals.refundedMinor !== 0) {
    summary.push({ label: 'Returns credited', value: money(totals.refundedMinor), strong: false })
  }
  summary.push({ label: 'Repaid', value: money(totals.repaidMinor), strong: false })
  if (totals.otherMinor !== 0) {
    summary.push({
      label: 'Opening and adjustments',
      value: `${totals.otherMinor < 0 ? '-' : ''}${money(Math.abs(totals.otherMinor))}`,
      strong: false
    })
  }

  const closing = statement.closingBalanceMinor
  const contact = [`Ph: ${store.phone}`, nonEmpty(store.email)].filter(
    (part): part is string => part !== null
  )
  const footer = nonEmpty(store.receiptFooter)

  return {
    title: 'ACCOUNT STATEMENT',
    store: {
      name: store.name,
      addressLines: storeAddressLines(store),
      contactLine: contact.join('  ·  '),
      taxIdLabel: store.countryCode === 'IN' ? 'GSTIN' : 'Tax ID',
      taxId: store.taxRegistrationNumber
    },
    customer: {
      name: nonEmpty(customer?.name) ?? statement.customerName,
      addressLines: (nonEmpty(customer?.address) ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== ''),
      phone: nonEmpty(customer?.phone),
      taxId: nonEmpty(customer?.taxRegistrationNumber)
    },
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
      label: closing < 0 ? 'Credit held for you' : 'You owe',
      value: money(Math.abs(closing))
    },
    devices: (options.devices ?? []).map((d) => ({
      name: d.name,
      serial: d.serial,
      invoiceNumber: d.invoiceNumber,
      warrantyText: d.warrantyNote
        ? d.warrantyNote
        : d.warrantyEndsOn
          ? `Until ${formatBusinessDate(d.warrantyEndsOn)}`
          : 'No warranty'
    })),
    notes: footer ? [footer] : []
  }
}

function cell(text: string, cls = ''): string {
  return `<td${cls ? ` class="${cls}"` : ''}>${escapeHtml(text)}</td>`
}

export function renderCustomerStatementA4Html(doc: CustomerStatementA4Document): string {
  const e = escapeHtml
  const storeLines = [
    ...doc.store.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(doc.store.contactLine ? [`<div>${e(doc.store.contactLine)}</div>`] : []),
    ...(doc.store.taxId ? [`<div>${e(doc.store.taxIdLabel)}: ${e(doc.store.taxId)}</div>`] : [])
  ].join('')
  const meta = [
    ['Period', doc.periodText],
    ['Printed', doc.printedText]
  ]
    .map(([label, value]) => `<tr><td>${e(label ?? '')}</td><td>${e(value ?? '')}</td></tr>`)
    .join('')
  const customer = [
    `<div class="name">${e(doc.customer.name)}</div>`,
    ...doc.customer.addressLines.map((line) => `<div>${e(line)}</div>`),
    ...(doc.customer.phone ? [`<div>Ph: ${e(doc.customer.phone)}</div>`] : []),
    ...(doc.customer.taxId
      ? [`<div>${e(doc.store.taxIdLabel)}: ${e(doc.customer.taxId)}</div>`]
      : [])
  ].join('')

  const head = [
    '<th class="l">Date</th>',
    '<th class="l">Entry</th>',
    '<th>Owes more</th>',
    '<th>Owes less</th>',
    '<th>Balance</th>'
  ].join('')
  const bodyRows = [
    `<tr class="item"><td class="l"></td><td class="l desc"><strong>${e(doc.broughtForward.label)}</strong></td><td></td><td></td>${cell(doc.broughtForward.balanceText)}</tr>`,
    ...doc.rows.map((row) => {
      const detail = row.detail ? `<div class="detail">${e(row.detail)}</div>` : ''
      return `<tr class="item">${cell(row.date, 'l')}<td class="l desc">${e(row.title)}${
        row.reversed ? ' <em>(reversed)</em>' : ''
      }${detail}</td>${cell(row.owesMoreText)}${cell(row.owesLessText)}${cell(row.balanceText)}</tr>`
    }),
    ...(doc.rows.length === 0
      ? ['<tr class="item"><td class="l desc" colspan="5">No entries in this period</td></tr>']
      : [])
  ].join('\n')

  const summary = doc.summary
    .map((t) => `<tr><td>${e(t.label)}</td><td>${e(t.value)}</td></tr>`)
    .join('')

  const devices =
    doc.devices.length > 0
      ? `<h2 class="devices-title">Devices bought</h2>
<table class="items"><thead><tr><th class="l">Device</th><th class="l">Serial / IMEI</th><th class="l">Invoice</th><th class="l">Warranty</th></tr></thead><tbody>
${doc.devices
  .map(
    (d) =>
      `<tr class="item">${cell(d.name, 'l desc')}${cell(d.serial, 'l')}${cell(d.invoiceNumber, 'l')}${cell(d.warrantyText, 'l')}</tr>`
  )
  .join('\n')}
</tbody></table>`
      : ''

  const bodyHtml = `<div class="head">
  <div class="store">
    <div class="store-name">${e(doc.store.name)}</div>
    ${storeLines}
  </div>
  <div class="title-block">
    <div class="title">${e(doc.title)}</div>
    <table class="meta">${meta}</table>
  </div>
</div>
<div class="billto"><h2>Customer</h2>${customer}</div>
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
${devices}
<div class="notes">${doc.notes.map((note) => `<p>${e(note)}</p>`).join('')}<p>This is a computer-generated statement.</p></div>`

  return renderA4DocumentHtml({
    title: `${doc.title} ${doc.customer.name}`,
    pageLabel: `${doc.store.name} · Statement ${doc.customer.name}`,
    css: `${INVOICE_CSS}
  .devices-title { margin: 6mm 0 2mm 0; font-size: 10pt; }
  table.items td.desc em { color: #444444; font-style: normal; font-size: 8pt; }
`,
    bodyHtml
  })
}
