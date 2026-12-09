/**
 * M25-21: the warranty claim slip the customer takes home, on the receipt printer (58 mm or
 * 80 mm) or on A4. It names the claim, the device, the problem, where the claim stands, and the
 * shop's phone number, so the customer can ask about it and bring the slip to collect the device.
 *
 * Pure and dependency-free, like the receipts (`receipt.ts`) and the A4 documents
 * (`invoiceA4.ts`), whose layout helpers and page rules it shares.
 */
import { escapeHtml, renderA4DocumentHtml } from './a4Page'
import { INVOICE_CSS, nonEmpty, storeAddressLines } from './invoiceA4'
import type {
  ReceiptPaperWidthMm,
  StoreProfile,
  WarrantyClaim,
  WarrantyClaimStatus
} from './ipc/contract'
import {
  centerText,
  leftRight,
  RECEIPT_WIDTH_COLS,
  wrapText,
  type ReceiptDocument
} from './receipt'
import { formatStoreTime } from './storeTime'
import { formatBusinessDate } from './supplierDocuments'

export const CLAIM_SLIP_TITLE = 'WARRANTY CLAIM'

/** What the customer is told to do with the slip. */
export const CLAIM_SLIP_NOTICE =
  'Keep this slip. Bring it when you collect your device. Not a bill.'

const STATUS_WORDS: Record<WarrantyClaimStatus, string> = {
  OPEN: 'Received at the shop',
  SENT: 'With the service centre',
  REPAIRED: 'Repaired, ready to collect',
  REPLACED: 'Replaced, ready to collect',
  REJECTED: 'Not accepted, ready to collect',
  HANDED_BACK: 'Collected',
  CANCELLED: 'Cancelled'
}

export interface ClaimSlipOptions {
  /** When the slip is printed (epoch ms). */
  printedAt: number
  printedByName: string
}

/** The facts on the slip, the same on both papers. */
export interface ClaimSlipFacts {
  claimNumber: string
  openedText: string
  invoiceNumber: string
  customer: string | null
  device: string
  serial: string
  problem: string
  outOfWarranty: string | null
  status: string
  serviceCentre: string | null
  newDevice: string | null
  warrantyEndsText: string | null
  printedText: string
}

export function claimSlipFacts(
  store: StoreProfile,
  claim: WarrantyClaim,
  options: ClaimSlipOptions
): ClaimSlipFacts {
  const sent = [...claim.steps].reverse().find((s) => s.type === 'SENT')
  const replaced = claim.steps.find((s) => s.type === 'REPLACED')
  const customer = claim.customerName
    ? `${claim.customerName}${claim.customerPhone ? ` (${claim.customerPhone})` : ''}`
    : null
  return {
    claimNumber: claim.claimNumber,
    openedText: formatStoreTime(claim.openedAt, store.timeZone),
    invoiceNumber: claim.invoiceNumber,
    customer,
    device: `${claim.productName}${claim.variantName ? ` ${claim.variantName}` : ''}`,
    serial: `${claim.serialPrimary}${claim.serialSecondary ? ` / ${claim.serialSecondary}` : ''}`,
    problem: claim.problem,
    outOfWarranty: claim.outOfWarranty
      ? `Out of warranty${claim.reason ? `: ${claim.reason}` : ''}`
      : null,
    status: STATUS_WORDS[claim.status],
    serviceCentre: sent?.serviceCentre ?? null,
    newDevice: replaced?.replacementSerial ?? null,
    warrantyEndsText: replaced?.warrantyEndsOn ? formatBusinessDate(replaced.warrantyEndsOn) : null,
    printedText: `${formatStoreTime(options.printedAt, store.timeZone)} by ${options.printedByName}`
  }
}

/** The slip for the receipt printer. */
export function buildClaimSlipDocument(
  store: StoreProfile,
  claim: WarrantyClaim,
  options: ClaimSlipOptions & { paperWidthMm: ReceiptPaperWidthMm }
): ReceiptDocument {
  const columns = RECEIPT_WIDTH_COLS[options.paperWidthMm]
  const facts = claimSlipFacts(store, claim, options)
  const ruleDash = '-'.repeat(columns)
  const lines: string[] = []
  const addressLines = storeAddressLines(store)

  lines.push(...centerText(store.name.toUpperCase(), columns))
  for (const address of addressLines) lines.push(...centerText(address, columns))
  lines.push(...centerText(`Ph: ${store.phone}`, columns))
  lines.push(ruleDash)
  lines.push(...centerText(`*** ${CLAIM_SLIP_TITLE} ***`, columns))
  lines.push(ruleDash)
  lines.push(...leftRight(`Claim: ${facts.claimNumber}`, '', columns))
  lines.push(...leftRight(`Opened: ${facts.openedText}`, '', columns))
  lines.push(...leftRight(`Invoice: ${facts.invoiceNumber}`, '', columns))
  if (facts.customer) lines.push(...wrapText(`Customer: ${facts.customer}`, columns))
  lines.push(ruleDash)
  lines.push(...wrapText(`Device: ${facts.device}`, columns))
  lines.push(...wrapText(`Serial: ${facts.serial}`, columns))
  lines.push(...wrapText(`Problem: ${facts.problem}`, columns))
  if (facts.outOfWarranty) lines.push(...wrapText(facts.outOfWarranty, columns))
  lines.push(ruleDash)
  lines.push(...wrapText(`Status: ${facts.status}`, columns))
  if (facts.serviceCentre)
    lines.push(...wrapText(`Service centre: ${facts.serviceCentre}`, columns))
  if (facts.newDevice) lines.push(...wrapText(`New device: ${facts.newDevice}`, columns))
  if (facts.warrantyEndsText) {
    lines.push(...wrapText(`Warranty to: ${facts.warrantyEndsText}`, columns))
  }
  lines.push(ruleDash)
  lines.push(...wrapText(CLAIM_SLIP_NOTICE, columns))
  lines.push(...wrapText(`To ask about it, call ${store.phone}.`, columns))
  lines.push(...wrapText(`Printed ${facts.printedText}`, columns))
  const footer = nonEmpty(store.receiptFooter)
  if (footer) {
    lines.push(ruleDash)
    lines.push(...centerText(footer, columns))
  }

  return {
    paperWidthMm: options.paperWidthMm,
    columns,
    isReprint: false,
    isVoided: false,
    storeName: store.name,
    storeAddressLines: addressLines,
    storePhone: store.phone,
    storeEmail: store.email,
    taxRegistrationNumber: store.taxRegistrationNumber,
    receiptHeader: null,
    receiptFooter: store.receiptFooter,
    invoiceNumber: claim.claimNumber,
    completedAtText: facts.openedText,
    cashierName: options.printedByName,
    customerName: claim.customerName,
    lines
  }
}

/** The same slip as one A4 page, for the invoice printer. */
export function renderClaimSlipA4Html(
  store: StoreProfile,
  claim: WarrantyClaim,
  options: ClaimSlipOptions
): string {
  const e = escapeHtml
  const facts = claimSlipFacts(store, claim, options)
  const contact = [`Ph: ${store.phone}`, nonEmpty(store.email)].filter(
    (part): part is string => part !== null
  )
  const storeLines = [...storeAddressLines(store), contact.join('  ·  ')]
    .map((line) => `<div>${e(line)}</div>`)
    .join('')
  const meta: [string, string][] = [
    ['Claim no.', facts.claimNumber],
    ['Opened', facts.openedText],
    ['Invoice', facts.invoiceNumber],
    ['Status', facts.status],
    ['Printed', facts.printedText]
  ]
  const rows: [string, string][] = [
    ['Device', facts.device],
    ['Serial / IMEI', facts.serial],
    ['Problem', facts.problem],
    ...(facts.outOfWarranty ? [['Warranty', facts.outOfWarranty] as [string, string]] : []),
    ...(facts.serviceCentre ? [['Service centre', facts.serviceCentre] as [string, string]] : []),
    ...(facts.newDevice ? [['New device', facts.newDevice] as [string, string]] : []),
    ...(facts.warrantyEndsText ? [['Warranty to', facts.warrantyEndsText] as [string, string]] : [])
  ]
  const footer = nonEmpty(store.receiptFooter)
  const bodyHtml = `<div class="head">
  <div class="store">
    <div class="store-name">${e(store.name)}</div>
    ${storeLines}
  </div>
  <div class="title-block">
    <div class="title">${e(CLAIM_SLIP_TITLE)}</div>
    <table class="meta">${meta.map(([label, value]) => `<tr><td>${e(label)}</td><td>${e(value)}</td></tr>`).join('')}</table>
  </div>
</div>
${facts.customer ? `<div class="billto"><h2>Customer</h2><div class="name">${e(facts.customer)}</div></div>` : ''}
<table class="items"><tbody>
${rows.map(([label, value]) => `<tr class="item"><td class="l">${e(label)}</td><td class="l">${e(value)}</td></tr>`).join('\n')}
</tbody></table>
<div class="closing">
  <div class="notes">
    <p>${e(CLAIM_SLIP_NOTICE)}</p>
    <p>${e(`To ask about it, call ${store.phone}.`)}</p>
    ${footer ? `<p>${e(footer)}</p>` : ''}
  </div>
  <div class="sign">
    <div class="auto">This is a computer-generated slip.</div>
    <div class="who">${e(options.printedByName)}<br />For ${e(store.name)}</div>
  </div>
</div>`
  return renderA4DocumentHtml({
    title: `${CLAIM_SLIP_TITLE} ${claim.claimNumber}`,
    pageLabel: `${store.name} · ${claim.claimNumber}`,
    css: INVOICE_CSS,
    bodyHtml
  })
}
