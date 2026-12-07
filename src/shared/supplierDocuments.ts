/**
 * Printed supplier documents (M15-18): the payment voucher and the supplier
 * statement, for 58 mm and 80 mm thermal paper. Like the return receipt
 * (`returnReceipt.ts`), they reuse the receipt engine's layout helpers and
 * its HTML and ESC/POS output; only the content differs.
 *
 * Pure and dependency-free, like the sale receipt.
 */
import type {
  ReceiptPaperWidthMm,
  StoreProfile,
  SupplierPaymentDetail,
  SupplierStatement,
  SupplierStatementEntry
} from './ipc/contract'
import { formatMoney } from './money'
import {
  centerText,
  leftRight,
  RECEIPT_WIDTH_COLS,
  wrapText,
  type ReceiptDocument
} from './receipt'
import { SUPPLIER_PAYMENT_METHOD_LABELS } from './schemas/purchasing'
import { formatStoreTime } from './storeTime'

export const PAYMENT_VOUCHER_TITLE = '*** PAYMENT VOUCHER ***'
export const SUPPLIER_STATEMENT_TITLE = '*** SUPPLIER STATEMENT ***'

export interface SupplierDocumentOptions {
  paperWidthMm: ReceiptPaperWidthMm
  /** When the document is printed (epoch ms), shown on the statement. */
  printedAt: number
  /** Who prints it. */
  printedByName: string
}

/** "5 Oct 2026", for a business date (YYYY-MM-DD). */
export function formatBusinessDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

const KIND_LABELS: Record<SupplierStatementEntry['of'], string> = {
  opening: 'Opening balance',
  adjustment: 'Adjustment',
  bill: 'Bill',
  payment: 'Payment',
  credit_note: 'Credit note'
}

/**
 * How a statement line reads, on screen and on paper: "Bill GRN000012" with
 * "Supplier bill AW/2291", or "Payment PV000003 reversed" with its reason.
 */
export function describeStatementEntry(entry: SupplierStatementEntry): {
  title: string
  detail: string | null
} {
  // A return of goods has its own number (PRT); any other credit is a credit note.
  const label =
    entry.of === 'credit_note' && entry.documentNumber?.startsWith('PRT')
      ? 'Purchase return'
      : KIND_LABELS[entry.of]
  const name = entry.documentNumber ? `${label} ${entry.documentNumber}` : label
  if (entry.kind === 'reversal') return { title: `${name} reversed`, detail: entry.note }
  const details: string[] = []
  if (entry.kind === 'bill' && entry.reference) details.push(`Supplier bill ${entry.reference}`)
  if (entry.kind === 'payment' && entry.method) {
    details.push(
      [SUPPLIER_PAYMENT_METHOD_LABELS[entry.method], entry.reference].filter(Boolean).join(' ')
    )
  }
  if (entry.kind === 'credit_note' && entry.reference) {
    details.push(`Supplier ref. ${entry.reference}`)
  }
  if (entry.note) details.push(entry.note)
  return { title: name, detail: details.length > 0 ? details.join(' · ') : null }
}

/** The store's name, address and tax number, centred, as on every receipt. */
function storeHeader(store: StoreProfile, columns: number): { lines: string[]; address: string[] } {
  const lines: string[] = [...centerText(store.name.toUpperCase(), columns)]
  const cityLine = [store.city, store.regionCode, store.postalCode]
    .filter((part): part is string => Boolean(part && part.trim() !== ''))
    .join(' ')
  const address = [store.addressLine1, store.addressLine2, cityLine].filter(
    (part): part is string => Boolean(part && part.trim() !== '')
  )
  for (const line of address) lines.push(...centerText(line, columns))
  lines.push(...centerText(`Ph: ${store.phone}`, columns))
  if (store.taxRegistrationNumber) {
    const label = store.countryCode === 'IN' ? 'GSTIN' : 'Tax ID'
    lines.push(...centerText(`${label}: ${store.taxRegistrationNumber}`, columns))
  }
  return { lines, address }
}

function documentOf(
  store: StoreProfile,
  options: SupplierDocumentOptions,
  columns: number,
  number: string,
  storeAddressLines: string[],
  lines: string[],
  counterparty: string
): ReceiptDocument {
  return {
    paperWidthMm: options.paperWidthMm,
    columns,
    isReprint: false,
    isVoided: false,
    storeName: store.name,
    storeAddressLines,
    storePhone: store.phone,
    storeEmail: store.email,
    taxRegistrationNumber: store.taxRegistrationNumber,
    receiptHeader: null,
    receiptFooter: null,
    invoiceNumber: number,
    completedAtText: formatStoreTime(options.printedAt, store.timeZone),
    cashierName: options.printedByName,
    customerName: counterparty,
    lines
  }
}

/**
 * The payment voucher: what was paid to a supplier, how, and which bills it
 * settles, with a line for the supplier to sign. A reversed payment says so
 * in a banner, with the reason, so a copy can never pass as a live payment.
 */
export function buildPaymentVoucherDocument(
  store: StoreProfile,
  payment: SupplierPaymentDetail,
  options: SupplierDocumentOptions
): ReceiptDocument {
  const columns = RECEIPT_WIDTH_COLS[options.paperWidthMm]
  const money = (minor: number): string => formatMoney(minor, store.currency)
  const dash = '-'.repeat(columns)
  const double = '='.repeat(columns)
  const header = storeHeader(store, columns)
  const lines = [...header.lines]

  if (payment.reversal) {
    lines.push(double)
    lines.push(...centerText('*** REVERSED - NOT PAID ***', columns))
    lines.push(double)
  }
  lines.push(dash)
  lines.push(...centerText(PAYMENT_VOUCHER_TITLE, columns))
  lines.push(dash)
  lines.push(
    ...leftRight(`Voucher: ${payment.paymentNumber}`, formatBusinessDate(payment.paidOn), columns)
  )
  lines.push(...wrapText(`Paid to: ${payment.supplierName}`, columns))
  const method = [SUPPLIER_PAYMENT_METHOD_LABELS[payment.method], payment.reference]
    .filter(Boolean)
    .join(' ')
  lines.push(...wrapText(`Paid by: ${method}`, columns))
  lines.push(...wrapText(`Recorded by: ${payment.recordedByName}`, columns))

  lines.push(double)
  lines.push(...leftRight('AMOUNT PAID', money(payment.amountMinor), columns))
  lines.push(double)

  if (payment.allocations.length > 0) {
    lines.push('Against bills:')
    for (const bill of payment.allocations) {
      const theirs = bill.supplierInvoiceNumber ? ` (${bill.supplierInvoiceNumber})` : ''
      lines.push(...leftRight(`  ${bill.receiptNumber}${theirs}`, money(bill.amountMinor), columns))
    }
  }
  const allocated = payment.allocations.reduce((sum, a) => sum + a.amountMinor, 0)
  if (payment.amountMinor > allocated) {
    lines.push(...leftRight('On account', money(payment.amountMinor - allocated), columns))
  }
  if (payment.note) lines.push(...wrapText(`Note: ${payment.note}`, columns))

  if (payment.reversal) {
    lines.push(dash)
    lines.push(
      ...wrapText(
        `Reversed on ${formatStoreTime(payment.reversal.reversedAt, store.timeZone)} by ${payment.reversal.reversedByName}${payment.reversal.approvedByName ? `, approved by ${payment.reversal.approvedByName}` : ''}`,
        columns
      )
    )
    lines.push(...wrapText(`Reason: ${payment.reversal.reason}`, columns))
  }

  lines.push(dash)
  lines.push('')
  lines.push('Received by:')
  lines.push('')
  lines.push('_'.repeat(Math.min(columns, 30)))
  lines.push('Supplier signature')

  return documentOf(
    store,
    options,
    columns,
    payment.paymentNumber,
    header.address,
    lines,
    payment.supplierName
  )
}

/**
 * The supplier statement: the balance brought forward, each entry with the
 * balance after it, the period's totals and the closing balance.
 */
export function buildSupplierStatementDocument(
  store: StoreProfile,
  statement: SupplierStatement,
  options: SupplierDocumentOptions
): ReceiptDocument {
  const columns = RECEIPT_WIDTH_COLS[options.paperWidthMm]
  const money = (minor: number): string => formatMoney(minor, store.currency)
  const balance = (minor: number): string => (minor < 0 ? `${money(-minor)} adv.` : money(minor))
  const dash = '-'.repeat(columns)
  const double = '='.repeat(columns)
  const header = storeHeader(store, columns)
  const lines = [...header.lines]

  lines.push(dash)
  lines.push(...centerText(SUPPLIER_STATEMENT_TITLE, columns))
  lines.push(dash)
  lines.push(...wrapText(`Supplier: ${statement.supplierName}`, columns))
  const period = statement.from
    ? `${formatBusinessDate(statement.from)} to ${formatBusinessDate(statement.to)}`
    : `Up to ${formatBusinessDate(statement.to)}`
  lines.push(...wrapText(`Period: ${period}`, columns))
  lines.push(...wrapText(`Printed: ${formatStoreTime(options.printedAt, store.timeZone)}`, columns))
  lines.push(dash)

  lines.push(
    ...leftRight(
      statement.from ? 'Balance brought forward' : 'Starting balance',
      balance(statement.broughtForwardMinor),
      columns
    )
  )
  lines.push(dash)
  if (statement.entries.length === 0) {
    lines.push(...centerText('No entries in this period', columns))
  }
  for (const entry of statement.entries) {
    const { title, detail } = describeStatementEntry(entry)
    const reversed = entry.reversed ? ' (reversed)' : ''
    lines.push(...wrapText(`${formatBusinessDate(entry.date)} ${title}${reversed}`, columns))
    if (detail) lines.push(...wrapText(detail, columns))
    const sign = entry.amountMinor < 0 ? '-' : '+'
    lines.push(
      ...leftRight(
        `${sign}${money(Math.abs(entry.amountMinor))}`,
        balance(entry.balanceMinor),
        columns
      )
    )
  }
  lines.push(dash)

  const { totals } = statement
  lines.push(...leftRight('Bills', money(totals.billedMinor), columns))
  lines.push(...leftRight('Payments', money(totals.paidMinor), columns))
  if (totals.creditedMinor !== 0) {
    lines.push(...leftRight('Credit notes', money(totals.creditedMinor), columns))
  }
  if (totals.otherMinor !== 0) {
    const sign = totals.otherMinor < 0 ? '-' : ''
    lines.push(
      ...leftRight(
        'Opening and adjustments',
        `${sign}${money(Math.abs(totals.otherMinor))}`,
        columns
      )
    )
  }
  lines.push(double)
  const closing = statement.closingBalanceMinor
  lines.push(
    ...leftRight(
      closing < 0 ? 'ADVANCE WITH SUPPLIER' : 'WE OWE',
      money(Math.abs(closing)),
      columns
    )
  )
  lines.push(double)
  lines.push(...wrapText(`Printed by: ${options.printedByName}`, columns))

  return documentOf(
    store,
    options,
    columns,
    `Statement ${statement.supplierName}`,
    header.address,
    lines,
    statement.supplierName
  )
}
