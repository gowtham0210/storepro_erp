/**
 * Printed customer credit documents (M17-15): the repayment receipt and the
 * customer's account statement, for 58 mm and 80 mm thermal paper. They reuse
 * the receipt engine's layout helpers and its HTML and ESC/POS output, like
 * the supplier documents (`supplierDocuments.ts`).
 *
 * A repayment receipt is **not a tax invoice**: it records money received
 * against what the customer owes, and says so (docs/ledgers.md §3).
 *
 * Pure and dependency-free, like the sale receipt.
 */
import type {
  CustomerReceiptDetail,
  CustomerStatement,
  CustomerStatementEntry,
  ReceiptPaperWidthMm,
  StoreProfile
} from './ipc/contract'
import { formatMoney } from './money'
import {
  centerText,
  leftRight,
  RECEIPT_WIDTH_COLS,
  wrapText,
  type ReceiptDocument
} from './receipt'
import { formatStoreTime } from './storeTime'
import { formatBusinessDate } from './supplierDocuments'

export const REPAYMENT_RECEIPT_TITLE = '*** PAYMENT RECEIVED ***'
export const REPAYMENT_RECEIPT_NOTICE = 'Not a tax invoice'
export const CUSTOMER_STATEMENT_TITLE = '*** ACCOUNT STATEMENT ***'

export interface CustomerDocumentOptions {
  paperWidthMm: ReceiptPaperWidthMm
  /** When the document is printed (epoch ms). */
  printedAt: number
  printedByName: string
  /** M25-16: the devices the customer bought, when the Electronics module is on. */
  devices?: readonly PrintedDevice[] | undefined
}

/** M25-16: a device on the printed statement. */
export interface PrintedDevice {
  name: string
  serial: string
  invoiceNumber: string
  /** The last day of the warranty (YYYY-MM-DD), or null when there is none. */
  warrantyEndsOn: string | null
  /** Plain words for a warranty that is over for another reason, such as "returned". */
  warrantyNote: string | null
}

const KIND_LABELS: Record<CustomerStatementEntry['of'], string> = {
  opening: 'Opening balance',
  adjustment: 'Adjustment',
  sale: 'Sale',
  refund: 'Return',
  repayment: 'Repayment'
}

/** How an account line reads, on screen and on paper: "Sale INV000012 on account". */
export function describeAccountEntry(entry: CustomerStatementEntry): {
  title: string
  detail: string | null
} {
  const number = entry.documentNumber ? ` ${entry.documentNumber}` : ''
  switch (entry.kind) {
    case 'sale':
      return { title: `Sale${number} on account`, detail: null }
    case 'void':
      return { title: `Sale${number} voided`, detail: null }
    case 'refund':
      return { title: `Return${number} credited to account`, detail: null }
    case 'repayment':
      return {
        title: `Repayment${number}`,
        detail:
          [[entry.methodName, entry.reference].filter(Boolean).join(' '), entry.note]
            .filter(Boolean)
            .join(' · ') || null
      }
    case 'reversal':
      return { title: `${KIND_LABELS[entry.of]}${number} reversed`, detail: entry.note }
    default:
      return { title: KIND_LABELS[entry.of], detail: entry.note }
  }
}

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
  options: CustomerDocumentOptions,
  columns: number,
  number: string,
  storeAddressLines: string[],
  lines: string[],
  customerName: string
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
    receiptFooter: store.receiptFooter,
    invoiceNumber: number,
    completedAtText: formatStoreTime(options.printedAt, store.timeZone),
    cashierName: options.printedByName,
    customerName,
    lines
  }
}

/** "₹500.00", or "₹500.00 credit" for credit the store holds for the customer. */
function owedText(minor: number, money: (minor: number) => string): string {
  return minor < 0 ? `${money(-minor)} credit` : money(minor)
}

/**
 * The repayment receipt: money received from a customer against what they
 * owe, the invoices it settles, and what they owe after it. A reversed
 * repayment says so in a banner, so a copy can never pass as a live payment.
 */
export function buildRepaymentReceiptDocument(
  store: StoreProfile,
  receipt: CustomerReceiptDetail,
  balanceNowMinor: number,
  options: CustomerDocumentOptions
): ReceiptDocument {
  const columns = RECEIPT_WIDTH_COLS[options.paperWidthMm]
  const money = (minor: number): string => formatMoney(minor, store.currency)
  const dash = '-'.repeat(columns)
  const double = '='.repeat(columns)
  const header = storeHeader(store, columns)
  const lines = [...header.lines]

  if (receipt.reversal) {
    lines.push(double)
    lines.push(...centerText('*** REVERSED - NOT RECEIVED ***', columns))
    lines.push(double)
  }
  lines.push(dash)
  lines.push(...centerText(REPAYMENT_RECEIPT_TITLE, columns))
  lines.push(...centerText(REPAYMENT_RECEIPT_NOTICE, columns))
  lines.push(dash)
  lines.push(
    ...leftRight(
      `Receipt: ${receipt.receiptNumber}`,
      formatBusinessDate(receipt.receivedOn),
      columns
    )
  )
  lines.push(...wrapText(`Received from: ${receipt.customerName}`, columns))
  const method = [receipt.methodName, receipt.reference].filter(Boolean).join(' ')
  lines.push(...wrapText(`Paid by: ${method}`, columns))
  lines.push(...wrapText(`Received by: ${receipt.recordedByName}`, columns))

  lines.push(double)
  lines.push(...leftRight('AMOUNT RECEIVED', money(receipt.amountMinor), columns))
  lines.push(double)

  if (receipt.allocations.length > 0) {
    lines.push('Against invoices:')
    for (const invoice of receipt.allocations) {
      lines.push(...leftRight(`  ${invoice.invoiceNumber}`, money(invoice.amountMinor), columns))
    }
  }
  const allocated = receipt.allocations.reduce((sum, a) => sum + a.amountMinor, 0)
  if (receipt.amountMinor > allocated) {
    lines.push(...leftRight('On account', money(receipt.amountMinor - allocated), columns))
  }
  if (receipt.note) lines.push(...wrapText(`Note: ${receipt.note}`, columns))

  if (receipt.reversal) {
    lines.push(dash)
    lines.push(
      ...wrapText(
        `Reversed on ${formatStoreTime(receipt.reversal.reversedAt, store.timeZone)} by ${receipt.reversal.reversedByName}${receipt.reversal.approvedByName ? `, approved by ${receipt.reversal.approvedByName}` : ''}`,
        columns
      )
    )
    lines.push(...wrapText(`Reason: ${receipt.reversal.reason}`, columns))
  }

  lines.push(dash)
  lines.push(
    ...leftRight(
      balanceNowMinor < 0 ? 'Credit held for you' : 'Balance owed now',
      money(Math.abs(balanceNowMinor)),
      columns
    )
  )
  lines.push(...wrapText(`As at ${formatStoreTime(options.printedAt, store.timeZone)}`, columns))
  if (store.receiptFooter && store.receiptFooter.trim() !== '') {
    lines.push(dash)
    lines.push(...centerText(store.receiptFooter.trim(), columns))
  }

  return documentOf(
    store,
    options,
    columns,
    receipt.receiptNumber,
    header.address,
    lines,
    receipt.customerName
  )
}

/**
 * The customer's account statement: the balance brought forward, each entry
 * with the balance after it, the period's totals and what they owe at the end.
 */
export function buildCustomerStatementDocument(
  store: StoreProfile,
  statement: CustomerStatement,
  options: CustomerDocumentOptions
): ReceiptDocument {
  const columns = RECEIPT_WIDTH_COLS[options.paperWidthMm]
  const money = (minor: number): string => formatMoney(minor, store.currency)
  const dash = '-'.repeat(columns)
  const double = '='.repeat(columns)
  const header = storeHeader(store, columns)
  const lines = [...header.lines]

  lines.push(dash)
  lines.push(...centerText(CUSTOMER_STATEMENT_TITLE, columns))
  lines.push(dash)
  lines.push(...wrapText(`Customer: ${statement.customerName}`, columns))
  const period = statement.from
    ? `${formatBusinessDate(statement.from)} to ${formatBusinessDate(statement.to)}`
    : `Up to ${formatBusinessDate(statement.to)}`
  lines.push(...wrapText(`Period: ${period}`, columns))
  lines.push(...wrapText(`Printed: ${formatStoreTime(options.printedAt, store.timeZone)}`, columns))
  lines.push(dash)
  lines.push(
    ...leftRight(
      statement.from ? 'Balance brought forward' : 'Starting balance',
      owedText(statement.broughtForwardMinor, money),
      columns
    )
  )
  lines.push(dash)
  if (statement.entries.length === 0) {
    lines.push(...centerText('No entries in this period', columns))
  }
  for (const entry of statement.entries) {
    const { title, detail } = describeAccountEntry(entry)
    const reversed = entry.reversed ? ' (reversed)' : ''
    lines.push(...wrapText(`${formatBusinessDate(entry.date)} ${title}${reversed}`, columns))
    if (detail) lines.push(...wrapText(detail, columns))
    const sign = entry.amountMinor < 0 ? '-' : '+'
    lines.push(
      ...leftRight(
        `${sign}${money(Math.abs(entry.amountMinor))}`,
        owedText(entry.balanceMinor, money),
        columns
      )
    )
  }
  lines.push(dash)
  const { totals } = statement
  lines.push(...leftRight('Sold on account', money(totals.soldMinor), columns))
  if (totals.refundedMinor !== 0) {
    lines.push(...leftRight('Returns credited', money(totals.refundedMinor), columns))
  }
  lines.push(...leftRight('Repaid', money(totals.repaidMinor), columns))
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
    ...leftRight(closing < 0 ? 'CREDIT HELD FOR YOU' : 'YOU OWE', money(Math.abs(closing)), columns)
  )
  lines.push(double)
  if (options.devices && options.devices.length > 0) {
    lines.push(...centerText('DEVICES BOUGHT', columns))
    lines.push(dash)
    for (const device of options.devices) {
      lines.push(...wrapText(device.name, columns))
      lines.push(...wrapText(`  S/N ${device.serial}`, columns))
      const warranty = device.warrantyNote
        ? device.warrantyNote
        : device.warrantyEndsOn
          ? `Warranty until ${formatBusinessDate(device.warrantyEndsOn)}`
          : 'No warranty'
      lines.push(...wrapText(`  ${device.invoiceNumber}: ${warranty}`, columns))
    }
    lines.push(dash)
  }
  if (store.receiptFooter && store.receiptFooter.trim() !== '') {
    lines.push(...centerText(store.receiptFooter.trim(), columns))
  }

  return documentOf(
    store,
    options,
    columns,
    `Statement ${statement.customerName}`,
    header.address,
    lines,
    statement.customerName
  )
}
