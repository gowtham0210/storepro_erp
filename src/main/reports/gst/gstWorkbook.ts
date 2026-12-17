import ExcelJS from 'exceljs'
import { normaliseGstin } from '@shared/gst'
import { GST_INVOICE_NUMBER_MAX } from '@shared/invoiceSeries'
import { formatQuantity } from '@shared/quantity'
import { formatStoreTime } from '@shared/storeTime'
import {
  documentSeries,
  groupB2b,
  groupB2c,
  groupB2cl,
  groupCreditNotes,
  groupHsn,
  isRegistered,
  purchaseTax,
  purchaseTotals,
  sumTax,
  table31,
  taxOf,
  type CreditNotePlace,
  type GstData,
  type GstLine,
  type PurchaseKind,
  type TaxAmounts
} from './gstReport'

export interface GstWorkbookInput {
  data: GstData
  storeName: string
  storeGstin: string | null
  /** From the first two digits of the store's GSTIN; null when there is no valid GSTIN. */
  storeState: string | null
  from: string
  to: string
  timeZone: string
  minorUnits: number
  /** When the file was made, as an instant. */
  generatedAt: number
}

type Kind = 'text' | 'date' | 'money' | 'quantity' | 'rate' | 'count'
interface Column {
  header: string
  kind: Kind
  width?: number
}
type Cell = string | number | null

const HEADER_FILL = 'FF1D4ED8'

/** Plain-language lines about what the file does not cover. Shown on the Summary sheet and the Notes sheet. */
export function gstNotes(input: GstWorkbookInput): string[] {
  const { data } = input
  const notes: string[] = [
    'This file is GST data for your auditor or GST practitioner. It is not a filed return. Check the layouts against the current GST portal or offline tool before uploading anything.',
    "Each sale carries the state it was supplied in. A sale inside the store's own state is split into CGST and SGST; a sale delivered to another state carries IGST and that state. The place of supply is what the cashier chose on the bill, and it is the part a GST practitioner should confirm.",
    'A buyer counts as registered (B2B) only when the GSTIN on the sale is a real one: the right shape, a real state code and the right last character. Everything else is listed under B2C. An unregistered buyer in another state with an invoice above ₹1 lakh is listed under B2C large.',
    'HSN summaries show sales minus credit notes. Rates are the sum of CGST, SGST and IGST rates on each line.',
    'The B2C sheet is sales minus returns, so it can be below zero in a month with more returns than sales. The Credit notes sheet lists every credit note; those marked "Already taken off B2C" must not be entered again.',
    "Input tax credit comes from posted goods receipts. The cost on a receipt line is taken as the price before GST, and the tax is the GST rate entered on that line. Tax credit is claimable only from suppliers with a valid GSTIN; CGST and SGST are used when the supplier is in the store's state and IGST when it is in another.",
    'The GST on goods returned to suppliers (debit notes) is not taken off the tax credit here. Ask your GST practitioner how to report it.'
  ]
  if (!input.storeGstin) {
    notes.push(
      'The store has no GSTIN saved in Settings. Add it so the Summary and B2B sheets show it.'
    )
  }
  const taxed = data.purchaseLines.map((l) => purchaseTax(l, input.storeGstin))
  const missing = taxed.filter((l) => l.kind === 'rate-missing').length
  if (missing > 0) {
    notes.push(
      `${missing} received ${missing === 1 ? 'line has' : 'lines have'} no GST rate, so no tax credit is counted for ${missing === 1 ? 'it' : 'them'}. They are marked "Rate missing" in the purchase register.`
    )
  }
  const unregisteredSuppliers = new Set(
    taxed.filter((l) => l.kind === 'unregistered').map((l) => l.line.supplierName)
  )
  if (unregisteredSuppliers.size > 0) {
    notes.push(
      `No tax credit is counted for goods from suppliers with no GSTIN: ${[...unregisteredSuppliers].join('; ')}.`
    )
  }
  const wrongSuppliers = new Set(
    taxed
      .filter((l) => l.kind === 'gstin-wrong')
      .map((l) => `${l.line.supplierName} (${l.line.supplierGstin})`)
  )
  if (wrongSuppliers.size > 0) {
    notes.push(
      `These suppliers have a GSTIN with a mistake, so no tax credit is counted for their goods: ${[...wrongSuppliers].join('; ')}. Correct it in Suppliers.`
    )
  }
  const correctedReceipts = new Map<string, string>()
  for (const l of data.purchaseLines) {
    if (l.supplierGstinCorrected && !correctedReceipts.has(l.receiptNumber)) {
      correctedReceipts.set(l.receiptNumber, l.supplierName)
    }
  }
  const correctedList = [...correctedReceipts.entries()]
  for (const [receiptNumber, supplierName] of correctedList.slice(0, 10)) {
    notes.push(
      `Receipt ${receiptNumber}: the GSTIN of ${supplierName} was added or corrected after the goods were received. The corrected GSTIN is used.`
    )
  }
  if (correctedList.length > 10) {
    notes.push(`... and ${correctedList.length - 10} more.`)
  }
  const unset = new Set(
    [...data.invoiceLines, ...data.creditNoteLines].filter((l) => !l.hsn).map((l) => l.description)
  )
  if (unset.size > 0) {
    notes.push(
      `${unset.size} ${unset.size === 1 ? 'item has' : 'items have'} no HSN code, shown as "(not set)" in the HSN summary. Add the code on the product.`
    )
  }
  const badGstin = new Set(
    [...data.invoiceLines, ...data.creditNoteLines]
      .filter((l) => (l.gstin ?? '').trim() !== '' && !isRegistered(l))
      .map((l) => `${l.customerName ?? 'Unnamed'} (${l.gstin})`)
  )
  if (badGstin.size > 0) {
    notes.push(
      `These customers have a tax number that is not a valid GSTIN, so their sales are listed as B2C: ${[...badGstin].join('; ')}.`
    )
  }
  const legacyInvoices = new Set(
    [...data.invoiceLines, ...data.creditNoteLines]
      .filter((l) => l.customerFromToday)
      .map((l) => l.againstInvoice ?? l.number)
  ).size
  if (legacyInvoices > 0) {
    notes.push(
      legacyInvoices === 1
        ? "1 invoice was made before StorePro kept the customer's details with the bill. It shows the customer's details of today."
        : `${legacyInvoices} invoices were made before StorePro kept the customer's details with the bill. They show the customer's details of today.`
    )
  }
  if (data.noInvoiceReturnCount > 0) {
    notes.push(
      `${data.noInvoiceReturnCount} ${data.noInvoiceReturnCount === 1 ? 'return was' : 'returns were'} taken without an invoice. StorePro records no tax on these, so they are not in the credit notes.`
    )
  }
  const tooLong = data.allInvoiceNumbers.filter((n) => n.length > GST_INVOICE_NUMBER_MAX)
  const example = tooLong[0]
  if (input.storeGstin && example !== undefined) {
    const n = tooLong.length
    notes.push(
      `${n} invoice ${n === 1 ? 'number' : 'numbers'} in this period ${n === 1 ? 'is' : 'are'} longer than the ${GST_INVOICE_NUMBER_MAX} characters GST allows, for example ${example}. Bills keep their numbers; use a shorter prefix for new ones.`
    )
  }
  return notes
}

/** Builds the workbook. Money is written as numbers in major units (rupees) with two decimals. */
export async function buildGstWorkbook(input: GstWorkbookInput): Promise<Uint8Array> {
  const { data, minorUnits, timeZone } = input
  const scale = 10 ** minorUnits
  const money = (minor: number): number => minor / scale
  const date = (at: number): string => formatStoreTime(at, timeZone, 'date')
  const rate = (bp: number): number => bp / 10_000
  const customerOf = (l: GstLine): string => l.customerName ?? ''

  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'StorePro'
  workbook.created = new Date(input.generatedAt)

  const sheet = (
    name: string,
    columns: Column[],
    rows: Cell[][],
    totals?: (number | null)[]
  ): ExcelJS.Worksheet => {
    const ws = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
    ws.columns = columns.map((c, i) => ({
      header: c.header,
      key: `c${i}`,
      width: c.width ?? (c.kind === 'text' ? 28 : 16)
    }))
    const head = ws.getRow(1)
    head.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } }
    head.alignment = { vertical: 'middle', wrapText: true }
    rows.forEach((r) => ws.addRow(r))
    if (totals) {
      const row = ws.addRow(['Total', ...totals.slice(1)])
      row.font = { bold: true }
      row.border = { top: { style: 'thin' } }
    }
    columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1)
      if (c.kind === 'money') col.numFmt = '#,##0.00'
      else if (c.kind === 'quantity') col.numFmt = '#,##0.###'
      else if (c.kind === 'rate') col.numFmt = '0.##%'
      else if (c.kind === 'count') col.numFmt = '0'
      if (c.kind !== 'text' && c.kind !== 'date') col.alignment = { horizontal: 'right' }
    })
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } }
    return ws
  }
  /** Column totals for the money columns; other columns stay empty. */
  const totalsFor = (columns: Column[], rows: Cell[][]): (number | null)[] =>
    columns.map((c, i) =>
      c.kind === 'money' || c.kind === 'quantity'
        ? Math.round(rows.reduce((s, r) => s + Number(r[i] ?? 0), 0) * 1000) / 1000
        : null
    )

  const taxCols: Column[] = [
    { header: 'Taxable value', kind: 'money' },
    { header: 'CGST', kind: 'money' },
    { header: 'SGST', kind: 'money' },
    { header: 'IGST', kind: 'money' },
    { header: 'Cess', kind: 'money' }
  ]
  const taxCells = (t: TaxAmounts): Cell[] => [
    money(t.taxableMinor),
    money(t.cgstMinor),
    money(t.sgstMinor),
    money(t.igstMinor),
    money(t.cessMinor)
  ]

  const invoiceLines = data.invoiceLines
  const creditLines = data.creditNoteLines
  const salesTotal = sumTax(invoiceLines)
  const creditTotal = sumTax(creditLines)
  const b2b = groupB2b(invoiceLines, input.storeGstin)
  const b2c = groupB2c(invoiceLines, creditLines, input.storeGstin)
  const b2cl = groupB2cl(invoiceLines, input.storeGstin)
  const notes = gstNotes(input)

  // --- Summary -------------------------------------------------------------
  const summary = workbook.addWorksheet('Summary')
  summary.columns = [
    { width: 38 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 18 },
    { width: 18 }
  ]
  const put = (cells: Cell[], bold = false, format = '#,##0.00'): void => {
    const row = summary.addRow(cells)
    if (bold) row.font = { bold: true }
    row.eachCell((cell) => {
      if (typeof cell.value === 'number') cell.numFmt = format
    })
  }
  put([`GST data: ${input.storeName}`], true)
  put(['GSTIN', input.storeGstin ?? '(not set)'])
  put(['State', input.storeState ?? '(not known)'])
  put(['Period', `${input.from} to ${input.to}`])
  put(['Made on', formatStoreTime(input.generatedAt, timeZone, 'dateTime')])
  put([])
  put(['', 'Taxable value', 'CGST', 'SGST', 'IGST', 'Cess'], true)
  const line = (label: string, t: TaxAmounts): void => put([label, ...taxCells(t)])
  line('Sales (invoices)', salesTotal)
  line('Less: credit notes (returns)', creditTotal)
  const negated: TaxAmounts = {
    taxableMinor: -creditTotal.taxableMinor,
    cgstMinor: -creditTotal.cgstMinor,
    sgstMinor: -creditTotal.sgstMinor,
    igstMinor: -creditTotal.igstMinor,
    cessMinor: -creditTotal.cessMinor
  }
  line('Net outward supplies', sumTax([salesTotal, negated]))
  summary.getRow(summary.rowCount).font = { bold: true }
  put([])
  const count = (label: string, n: number): void => put([label, n], false, '0')
  count('Invoices', new Set(invoiceLines.map((l) => l.number)).size)
  count(
    'Of which to registered buyers (B2B)',
    new Set(invoiceLines.filter(isRegistered).map((l) => l.number)).size
  )
  count('Credit notes', new Set(creditLines.map((l) => l.number)).size)
  count('Voided invoices (left out)', data.voidedInvoiceNumbers.length)
  put([])
  put(['Total tax on sales (CGST + SGST + IGST + cess)', money(taxOf(salesTotal))])
  put(['Total tax on credit notes', money(taxOf(creditTotal))])
  const purchaseSummary = purchaseTotals(
    data.purchaseLines.map((l) => purchaseTax(l, input.storeGstin))
  )
  put(['Input tax credit from purchases', money(taxOf(purchaseSummary.itc))])
  count('Supplier bills received', purchaseSummary.billCount)
  put([])
  put(['Notes'], true)
  notes.forEach((n) => {
    const row = summary.addRow([n])
    summary.mergeCells(row.number, 1, row.number, 6)
    row.alignment = { wrapText: true, vertical: 'top' }
    row.height = Math.max(30, Math.ceil(n.length / 100) * 16)
  })

  // --- GSTR-1 B2B ----------------------------------------------------------
  const b2bCols: Column[] = [
    { header: 'GSTIN of buyer', kind: 'text', width: 20 },
    { header: 'Buyer name', kind: 'text' },
    { header: 'Invoice number', kind: 'text', width: 18 },
    { header: 'Invoice date', kind: 'date' },
    { header: 'Invoice value', kind: 'money' },
    { header: 'Place of supply', kind: 'text' },
    { header: 'Rate', kind: 'rate', width: 9 },
    ...taxCols
  ]
  const b2bRows = b2b.map((r): Cell[] => [
    r.gstin,
    r.customerName ?? '',
    r.number,
    date(r.date),
    money(r.invoiceValueMinor),
    r.placeOfSupply,
    rate(r.rateBp),
    ...taxCells(r)
  ])
  const b2bTotals = totalsFor(b2bCols, b2bRows)
  // The invoice value repeats on each rate row of an invoice, so it is not added up.
  b2bTotals[4] = null
  sheet('GSTR-1 B2B', b2bCols, b2bRows, b2bTotals)

  // --- GSTR-1 B2C small ------------------------------------------------------
  const b2cCols: Column[] = [
    { header: 'Place of supply', kind: 'text', width: 24 },
    { header: 'Rate', kind: 'rate', width: 9 },
    ...taxCols
  ]
  const b2cRows = b2c.map((r): Cell[] => [
    r.placeOfSupply || (input.storeState ?? ''),
    rate(r.rateBp),
    ...taxCells(r)
  ])
  sheet('GSTR-1 B2C', b2cCols, b2cRows, totalsFor(b2cCols, b2cRows))

  // --- GSTR-1 B2C large ------------------------------------------------------
  const b2clCols: Column[] = [
    { header: 'Invoice number', kind: 'text', width: 18 },
    { header: 'Invoice date', kind: 'date' },
    { header: 'Invoice value', kind: 'money' },
    { header: 'Place of supply', kind: 'text', width: 24 },
    { header: 'Rate', kind: 'rate', width: 9 },
    ...taxCols
  ]
  const b2clRows = b2cl.map((r): Cell[] => [
    r.number,
    date(r.date),
    money(r.invoiceValueMinor),
    r.placeOfSupply,
    rate(r.rateBp),
    ...taxCells(r)
  ])
  const b2clTotals = totalsFor(b2clCols, b2clRows)
  // The invoice value repeats on each rate row of an invoice, so it is not added up.
  b2clTotals[2] = null
  sheet('GSTR-1 B2C large', b2clCols, b2clRows, b2clTotals)

  // --- Credit notes ------------------------------------------------------------
  const cnCols: Column[] = [
    { header: 'Type', kind: 'text', width: 14 },
    { header: 'Where it is reported', kind: 'text' },
    { header: 'GSTIN of buyer', kind: 'text', width: 20 },
    { header: 'Buyer name', kind: 'text' },
    { header: 'Credit note number', kind: 'text', width: 18 },
    { header: 'Credit note date', kind: 'date' },
    { header: 'Against invoice', kind: 'text', width: 18 },
    { header: 'Note value', kind: 'money' },
    { header: 'Place of supply', kind: 'text' },
    { header: 'Rate', kind: 'rate', width: 9 },
    ...taxCols
  ]
  const reportedIn: Record<CreditNotePlace, string> = {
    registered: 'Credit notes, registered',
    unregistered: 'Credit notes, unregistered',
    b2c: 'Already taken off B2C'
  }
  const cnRows = groupCreditNotes(creditLines, input.storeGstin).map((r): Cell[] => [
    r.kind,
    reportedIn[r.place],
    r.gstin,
    r.customerName ?? '',
    r.number,
    date(r.date),
    r.againstInvoice ?? '',
    money(r.noteValueMinor),
    r.placeOfSupply,
    rate(r.rateBp),
    ...taxCells(r)
  ])
  const cnTotals = totalsFor(cnCols, cnRows)
  // The note value repeats on each rate row of a credit note, so it is not added up.
  cnTotals[7] = null
  sheet('Credit notes', cnCols, cnRows, cnTotals)

  // --- HSN ---------------------------------------------------------------------
  const hsnCols: Column[] = [
    { header: 'HSN', kind: 'text', width: 12 },
    { header: 'Description', kind: 'text', width: 34 },
    { header: 'Unit', kind: 'text', width: 8 },
    { header: 'Quantity', kind: 'quantity' },
    { header: 'Total value', kind: 'money' },
    { header: 'Rate', kind: 'rate', width: 9 },
    ...taxCols
  ]
  for (const [name, registered] of [
    ['HSN B2B', true],
    ['HSN B2C', false]
  ] as const) {
    const rows = groupHsn(invoiceLines, creditLines, registered).map((r): Cell[] => [
      r.hsn || '(not set)',
      r.description,
      r.unitCode,
      Number(formatQuantity(r.quantityMilli).replace(/,/g, '')),
      money(r.totalValueMinor),
      rate(r.rateBp),
      ...taxCells(r)
    ])
    sheet(name, hsnCols, rows, totalsFor(hsnCols, rows))
  }

  // --- Documents issued --------------------------------------------------------
  const docCols: Column[] = [
    { header: 'Document type', kind: 'text', width: 24 },
    { header: 'From number', kind: 'text', width: 18 },
    { header: 'To number', kind: 'text', width: 18 },
    { header: 'Total issued', kind: 'count' },
    { header: 'Cancelled', kind: 'count' },
    { header: 'Net issued', kind: 'count' }
  ]
  const series = [
    ...documentSeries(
      'Invoices',
      data.allInvoiceNumbers,
      data.voidedInvoiceNumbers,
      data.invoicePrefixes
    ),
    ...documentSeries('Credit notes', data.creditNoteNumbers, [], data.creditNotePrefixes)
  ]
  sheet(
    'Documents issued',
    docCols,
    series.map((s): Cell[] => [s.kind, s.from, s.to, s.total, s.cancelled, s.total - s.cancelled])
  )

  // --- GSTR-3B 3.1 ---------------------------------------------------------------
  const { taxable, nilRated } = table31(invoiceLines, creditLines)
  const tbCols: Column[] = [{ header: 'Nature of supply', kind: 'text', width: 56 }, ...taxCols]
  sheet('GSTR-3B 3.1', tbCols, [
    [
      '(a) Outward taxable supplies (other than zero rated, nil rated and exempt)',
      ...taxCells(taxable)
    ],
    ['(b) Outward taxable supplies (zero rated)', ...taxCells(sumTax([]))],
    ['(c) Other outward supplies (nil rated, exempt)', ...taxCells(nilRated)],
    ['(d) Inward supplies (liable to reverse charge)', ...taxCells(sumTax([]))],
    ['(e) Non-GST outward supplies', ...taxCells(sumTax([]))]
  ])

  // --- Sales register -----------------------------------------------------------
  const regCols: Column[] = [
    { header: 'Invoice number', kind: 'text', width: 18 },
    { header: 'Date', kind: 'date' },
    { header: 'Customer', kind: 'text' },
    { header: 'GSTIN', kind: 'text', width: 20 },
    { header: 'Type', kind: 'text', width: 8 },
    { header: 'Item', kind: 'text', width: 34 },
    { header: 'HSN', kind: 'text', width: 12 },
    { header: 'Unit', kind: 'text', width: 8 },
    { header: 'Quantity', kind: 'quantity' },
    { header: 'Rate', kind: 'rate', width: 9 },
    ...taxCols,
    { header: 'Line total', kind: 'money' },
    { header: 'Round-off', kind: 'money' }
  ]
  const regRows = invoiceLines.map((l): Cell[] => [
    l.number,
    date(l.at),
    customerOf(l),
    l.gstin ?? '',
    isRegistered(l) ? 'B2B' : 'B2C',
    l.description,
    l.hsn ?? '',
    l.unitCode,
    Number(formatQuantity(l.quantityMilli).replace(/,/g, '')),
    rate(l.rateBp),
    ...taxCells(l),
    money(l.lineTotalMinor),
    money(l.roundOffMinor)
  ])
  sheet('Sales register', regCols, regRows, totalsFor(regCols, regRows))

  // --- Purchase register -----------------------------------------------------------
  const purchases = data.purchaseLines.map((l) => purchaseTax(l, input.storeGstin))
  const purCols: Column[] = [
    { header: 'Supplier', kind: 'text' },
    { header: 'Supplier GSTIN', kind: 'text', width: 20 },
    { header: 'Supplier bill number', kind: 'text', width: 18 },
    { header: 'Supplier bill date', kind: 'text' },
    { header: 'Receipt number', kind: 'text', width: 16 },
    { header: 'Received on', kind: 'date' },
    { header: 'Item', kind: 'text', width: 34 },
    { header: 'HSN', kind: 'text', width: 12 },
    { header: 'Quantity', kind: 'quantity' },
    { header: 'Tax credit', kind: 'text', width: 16 },
    { header: 'Rate', kind: 'rate', width: 9 },
    ...taxCols
  ]
  const kindLabel: Record<PurchaseKind, string> = {
    claimable: 'Claimable',
    unregistered: 'No GSTIN',
    'gstin-wrong': 'Check GSTIN',
    'rate-missing': 'Rate missing'
  }
  const purRows = purchases.map((t): Cell[] => [
    t.line.supplierName,
    t.kind === 'gstin-wrong' ? (t.line.supplierGstin ?? '') : normaliseGstin(t.line.supplierGstin),
    t.line.billNumber ?? '',
    t.line.billDate ?? '',
    t.line.receiptNumber,
    date(t.line.postedAt),
    t.line.description,
    t.line.hsn ?? '',
    Number(formatQuantity(t.line.quantityMilli).replace(/,/g, '')),
    kindLabel[t.kind],
    t.rateBp === null ? null : rate(t.rateBp),
    ...taxCells(t)
  ])
  sheet('Purchase register', purCols, purRows, totalsFor(purCols, purRows))

  // --- GSTR-3B input tax credit -----------------------------------------------------
  const pt = purchaseTotals(purchases)
  const itcCols: Column[] = [
    { header: 'Details', kind: 'text', width: 60 },
    { header: 'CGST', kind: 'money' },
    { header: 'SGST', kind: 'money' },
    { header: 'IGST', kind: 'money' },
    { header: 'Cess', kind: 'money' }
  ]
  sheet('GSTR-3B ITC', itcCols, [
    [
      '4(A)(5) All other input tax credit',
      money(pt.itc.cgstMinor),
      money(pt.itc.sgstMinor),
      money(pt.itc.igstMinor),
      money(pt.itc.cessMinor)
    ],
    ['4(B) Credit to be reversed (not worked out by StorePro)', 0, 0, 0, 0],
    [
      'Net input tax credit available',
      money(pt.itc.cgstMinor),
      money(pt.itc.sgstMinor),
      money(pt.itc.igstMinor),
      money(pt.itc.cessMinor)
    ],
    [
      `Purchases from suppliers with no valid GSTIN (taxable value, no credit): ${money(pt.unregisteredTaxableMinor).toFixed(2)}`,
      null,
      null,
      null,
      null
    ],
    [`Received lines with no GST rate entered: ${pt.rateMissingLines}`, null, null, null, null]
  ])

  // --- Notes -----------------------------------------------------------------------
  const notesSheet = workbook.addWorksheet('Notes')
  notesSheet.columns = [{ width: 120 }]
  notes.forEach((n) => {
    const row = notesSheet.addRow([n])
    row.alignment = { wrapText: true, vertical: 'top' }
  })

  const buffer = await workbook.xlsx.writeBuffer()
  return new Uint8Array(buffer as ArrayBuffer)
}
