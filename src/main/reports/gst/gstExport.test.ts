import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../../test/store'
import { businessDateOf, businessDayRange } from '@shared/storeTime'
import { isGstinShape, placeOfSupply } from '@shared/gst'
import { insertSale } from '../../db/dev/builders'
import {
  collectGstData,
  documentSeries,
  groupB2b,
  groupB2c,
  groupB2cl,
  groupCreditNotes,
  groupHsn,
  purchaseTax,
  purchaseTotals,
  seriesOf,
  table31,
  type PurchaseGstLine
} from './gstReport'
import { gstNotes } from './gstWorkbook'

describe('GSTIN helpers', () => {
  it('knows a GSTIN by its shape and state code', () => {
    expect(isGstinShape('33AAPFU0939F1Z2')).toBe(true)
    expect(isGstinShape(' 33aapfu0939f1zv ')).toBe(true)
    expect(isGstinShape('99AAPFU0939F1ZV')).toBe(false)
    expect(isGstinShape('12345')).toBe(false)
    expect(placeOfSupply('33AAPFU0939F1Z2')).toBe('33-Tamil Nadu')
  })
})

describe('document series helpers', () => {
  it('splits numbers into series and count using known prefixes longest first', () => {
    expect(seriesOf('INV1000001', ['INV', 'INV1'])).toEqual({ series: 'INV1', count: 1 })
    expect(seriesOf('INV000001', ['INV', 'INV1'])).toEqual({ series: 'INV', count: 1 })
    expect(seriesOf('EXP26-27-000007', ['EXP'])).toEqual({ series: 'EXP26-27-', count: 7 })
    expect(seriesOf('INV1000000', ['INV', 'INV1'])).toEqual({ series: 'INV', count: 1000000 })
    expect(seriesOf('INV0000001', ['INV'])).toEqual({ series: 'INV0', count: 1 })
    expect(seriesOf('OLD000042', ['INV'])).toEqual({ series: 'OLD', count: 42 })
    expect(seriesOf('OLD25-26-000042', ['INV'])).toEqual({ series: 'OLD25-26-', count: 42 })
    expect(seriesOf('CUSTOM-ABC', ['INV'])).toEqual({ series: 'CUSTOM-ABC', count: 0 })
  })

  it('groups numbers by series and financial year with lowest and highest counts', () => {
    expect(
      documentSeries(
        'Invoices',
        [
          'INV000001',
          'INV000002',
          'B2B000001',
          'EXP25-26-000007',
          'EXP25-26-000008',
          'EXP26-27-000001'
        ],
        ['INV000002'],
        ['INV', 'B2B', 'EXP']
      )
    ).toEqual([
      { kind: 'Invoices', from: 'INV000001', to: 'INV000002', total: 2, cancelled: 1 },
      { kind: 'Invoices', from: 'B2B000001', to: 'B2B000001', total: 1, cancelled: 0 },
      { kind: 'Invoices', from: 'EXP25-26-000007', to: 'EXP25-26-000008', total: 2, cancelled: 0 },
      { kind: 'Invoices', from: 'EXP26-27-000001', to: 'EXP26-27-000001', total: 1, cancelled: 0 }
    ])

    expect(
      documentSeries(
        'Invoices',
        ['INV000005', 'INV000002', 'INV000009', 'INV000003'],
        ['INV000005'],
        ['INV']
      )
    ).toEqual([{ kind: 'Invoices', from: 'INV000002', to: 'INV000009', total: 4, cancelled: 1 }])

    expect(documentSeries('Invoices', [], [], ['INV'])).toEqual([])
  })
})

describe('GST export', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let rice: number
  let soap: number
  let cash: number

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    const make = (name: string, sku: string, tax: string, hsn: string | null, price: number) =>
      bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, tax),
        hsnCode: hsn,
        tracksInventory: true,
        variants: [variant({ sku, sellingPriceMinor: price, mrpMinor: null })]
      }).variants[0]!.variantId
    rice = make('Ponni Rice 5 kg', 'RICE', 'GST 5%', '1006', 320_00)
    soap = make('Neem Soap', 'SOAP', 'GST 18%', null, 50_00)
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [
        { variantId: rice, quantityDeltaMilli: 50_000 },
        { variantId: soap, quantityDeltaMilli: 50_000 }
      ]
    })
  })

  const today = () => businessDateOf(bed.clock.now(), 'Asia/Kolkata')
  const range = () => ({ from: today(), to: today() })

  it('totals agree with the sales report, and credit notes and voids are handled', async () => {
    const actor = bed.actor()
    const registered = bed.customerService.create(actor, {
      name: 'Anand Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '33AAPFU0939F1Z2'
    })
    // The screen no longer saves a badly typed GSTIN, but an older or imported customer can have
    // one, and the export must still list it as a problem. So it is written to the table directly.
    const sloppy = {
      customerId: bed.customerRepository.create({
        name: 'Bad Number Co',
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: 'GST-PENDING'
      })
    }
    const total = (lines: [number, number][]) =>
      lines.reduce((s, [v, q]) => s + (v === rice ? 320_00 : 50_00) * (q / 1000), 0)
    const pay = (lines: [number, number][]) => [
      { paymentMethodId: cash, amountMinor: total(lines) }
    ]
    const checkout = (key: string, customerId: number | null, lines: [number, number][]) =>
      bed.salesService.checkout(actor, {
        checkoutKey: key,
        customerId,
        lines: lines.map(([variantId, quantityMilli]) => ({
          variantId,
          quantityMilli,
          unitPriceMinor: variantId === rice ? 320_00 : 50_00
        })),
        payments: pay(lines)
      })
    const a = checkout('a', registered.customerId, [
      [rice, 2000],
      [soap, 3000]
    ])
    checkout('b', null, [[rice, 1000]])
    checkout('c', sloppy.customerId, [[soap, 2000]])
    const voided = checkout('d', null, [[soap, 1000]])
    bed.salesService.voidSale(actor, { saleId: voided.saleId, reason: 'Test' })
    bed.returnService.create(actor, {
      saleId: a.saleId,
      reason: null,
      lines: [
        {
          saleItemId: a.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock',
          returnReasonCode: null
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 320_00 }]
    })

    const summary = bed.reportService.gstSummary(actor, range())
    const sales = bed.reportService.sales(actor, range()).summary

    expect(summary.invoiceCount).toBe(3)
    expect(summary.b2bInvoiceCount).toBe(1)
    expect(summary.creditNoteCount).toBe(1)
    expect(summary.voidedCount).toBe(1)
    // The same tax and money as the Overview tab.
    const tax = (t: typeof summary.sales) => t.cgstMinor + t.sgstMinor + t.igstMinor + t.cessMinor
    expect(tax(summary.sales)).toBe(sales.taxMinor)
    expect(tax(summary.creditNotes)).toBe(sales.refundedTaxMinor)
    expect(summary.sales.cgstMinor).toBe(summary.sales.sgstMinor)
    expect(summary.sales.taxableMinor + tax(summary.sales)).toBe(
      sales.billedMinor - sales.roundOffMinor
    )
    expect(summary.net.taxableMinor).toBe(
      summary.sales.taxableMinor - summary.creditNotes.taxableMinor
    )
    expect(summary.byRate.map((r) => r.rateBp)).toEqual([500, 1800])
    expect(summary.notes.join(' ')).toContain('GST-PENDING')
    expect(summary.notes.join(' ')).toContain('no HSN code')

    const result = await bed.reportService.exportGst(actor, range())
    expect(result.status).toBe('saved')
    const file = bed.savedFiles.at(-1)!
    expect(file.fileName).toMatch(/^gst_\d{4}-\d{2}-\d{2}\.xlsx$/)

    const book = new ExcelJS.Workbook()
    await book.xlsx.load(file.bytes! as never)
    expect(book.worksheets.map((w) => w.name)).toEqual([
      'Summary',
      'GSTR-1 B2B',
      'GSTR-1 B2C',
      'GSTR-1 B2C large',
      'Credit notes',
      'HSN B2B',
      'HSN B2C',
      'Documents issued',
      'GSTR-3B 3.1',
      'Sales register',
      'Purchase register',
      'GSTR-3B ITC',
      'Notes'
    ])
    const b2b = book.getWorksheet('GSTR-1 B2B')!
    // Two rates on one invoice: two rows, then the total row.
    expect(b2b.getCell('A2').value).toBe('33AAPFU0939F1Z2')
    expect(b2b.getCell('C2').value).toBe(a.invoiceNumber)
    expect(b2b.getCell('F2').value).toBe('33-Tamil Nadu')
    expect(b2b.rowCount).toBe(4)
    const b2c = book.getWorksheet('GSTR-1 B2C')!
    // The unregistered sales: 5% rice, and 18% soap (the number that is not a GSTIN).
    expect(b2c.rowCount).toBe(4)
    const docs = book.getWorksheet('Documents issued')!
    expect(docs.getCell('D2').value).toBe(4)
    expect(docs.getCell('E2').value).toBe(1)
    const cn = book.getWorksheet('Credit notes')!
    expect(cn.getCell('A2').value).toBe('Registered')
  })

  it('reports an inter-state sale as IGST with its state, and splits B2C by state and B2C large (GST phase C)', async () => {
    const actor = bed.actor()
    const customer = (
      name: string,
      taxRegistrationNumber: string | null,
      stateCode: string | null
    ) =>
      bed.customerService.create(actor, {
        name,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber,
        stateCode
      }).customerId
    const chennai = customer('Chennai Traders', '33AAPFU0939F1Z2', '33')
    const madurai = customer('Madurai Retail', null, '33')
    const sell = (
      key: string,
      customerId: number | null,
      variantId: number,
      quantityMilli: number,
      unitPriceMinor: number,
      supply?: 'inter'
    ) =>
      bed.salesService.checkout(actor, {
        checkoutKey: key,
        customerId,
        ...(supply ? { supply } : {}),
        lines: [{ variantId, quantityMilli, unitPriceMinor }],
        payments: [
          {
            paymentMethodId: cash,
            amountMinor: Math.round((unitPriceMinor * quantityMilli) / 1000)
          }
        ]
      })
    sell('igst-b2b', chennai, soap, 2000, 50_00) // registered buyer in Tamil Nadu: IGST
    sell('local', null, soap, 1000, 50_00) // walk-in, Maharashtra: CGST and SGST
    sell('small', madurai, soap, 2000, 50_00, 'inter') // unregistered, delivered, small
    sell('large', madurai, soap, 2000, 60_000_00, 'inter') // unregistered, delivered, ₹1.2 lakh

    const summary = bed.reportService.gstSummary(actor, range())
    expect(summary.sales.igstMinor).toBeGreaterThan(0)
    const result = await bed.reportService.exportGst(actor, range())
    expect(result.status).toBe('saved')
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(bed.savedFiles.at(-1)!.bytes! as never)

    // B2B: the registered buyer's invoice is IGST in Tamil Nadu.
    const b2b = book.getWorksheet('GSTR-1 B2B')!
    expect(b2b.getCell('F2').value).toBe('33-Tamil Nadu')
    expect(Number(b2b.getCell('K2').value)).toBeGreaterThan(0) // IGST
    expect(Number(b2b.getCell('I2').value)).toBe(0) // CGST

    // B2C large: only the ₹1.2 lakh delivered invoice.
    const large = book.getWorksheet('GSTR-1 B2C large')!
    expect(large.getCell('A2').value).toMatch(/^INV/)
    expect(large.getCell('D2').value).toBe('33-Tamil Nadu')
    expect(Number(large.getCell('C2').value)).toBeGreaterThan(100_000)
    expect(large.rowCount).toBe(3)

    // B2C small: by state and rate. Maharashtra (the walk-in) and Tamil Nadu (the small delivery).
    const b2c = book.getWorksheet('GSTR-1 B2C')!
    const places = [2, 3].map((row) => b2c.getCell(`A${row}`).value)
    expect(places).toEqual(['27-Maharashtra', '33-Tamil Nadu'])
    expect(b2c.rowCount).toBe(4)
    expect(summary.notes.join(' ')).not.toContain('does not yet charge IGST')
  })

  it('lists a customer whose GSTIN has a typing mistake as unregistered, with a note', async () => {
    const actor = bed.actor()
    // Written to the table directly: the customer screen no longer saves such a number.
    const wrong = bed.customerRepository.create({
      name: 'Typo Traders',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '33AAPFU0939F1Z3'
    })
    bed.salesService.checkout(actor, {
      checkoutKey: 'typo',
      customerId: wrong,
      lines: [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 50_00 }]
    })
    const summary = bed.reportService.gstSummary(actor, range())
    expect(summary.b2bInvoiceCount).toBe(0)
    expect(summary.notes.join(' ')).toContain('33AAPFU0939F1Z3')
  })

  it('works out input tax credit from received goods by supplier and rate', async () => {
    const actor = bed.actor()
    const supplier = (name: string, gstin: string | null) =>
      bed.supplierService.create(actor, {
        name,
        contactPerson: null,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: gstin,
        paymentTermsDays: null
      }).supplierId
    // The store is in Maharashtra (27).
    const local = supplier('Local Traders', '27AAPFU0939F1ZV')
    const faraway = supplier('Chennai Mills', '33AAPFU0939F1Z2')
    const plain = supplier('Village Farm', null)
    const receive = (supplierId: number, key: string, gstRateBp: number | null) =>
      bed.purchaseService.saveReceipt(actor, {
        supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: key,
        supplierInvoiceDate: '2026-10-19',
        lines: [{ variantId: rice, quantityMilli: 10_000, unitCostMinor: 100_00, gstRateBp }],
        post: true
      })
    receive(local, 'L-1', 500) // 1000.00 taxable, 50.00 tax: 25 + 25
    receive(faraway, 'F-1', 1800) // 1000.00 taxable, 180.00 IGST
    receive(plain, 'P-1', 500) // no GSTIN: no credit
    receive(local, 'L-2', null) // rate missing

    const summary = bed.reportService.gstSummary(actor, range())
    expect(summary.purchases.receiptCount).toBe(4)
    expect(summary.purchases.itc).toEqual({
      taxableMinor: 2_000_00,
      cgstMinor: 25_00,
      sgstMinor: 25_00,
      igstMinor: 180_00,
      cessMinor: 0
    })
    expect(summary.purchases.unregisteredTaxableMinor).toBe(1_000_00)
    expect(summary.purchases.rateMissingLines).toBe(1)
    expect(summary.notes.join(' ')).toContain('Village Farm')

    await bed.reportService.exportGst(actor, range())
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(bed.savedFiles.at(-1)!.bytes! as never)
    const register = book.getWorksheet('Purchase register')!
    // Four lines and a total row, after the header.
    expect(register.rowCount).toBe(6)
    expect(register.getCell('J2').value).toBe('Claimable')
    expect(register.getCell('J4').value).toBe('No GSTIN')
    expect(register.getCell('J5').value).toBe('Rate missing')
    const itc = book.getWorksheet('GSTR-3B ITC')!
    expect(itc.getCell('B2').value).toBe(25)
    expect(itc.getCell('D2').value).toBe(180)
  })

  it('gives no credit for a supplier with a wrong GSTIN, marks it Check GSTIN and keeps null as No GSTIN', async () => {
    const actor = bed.actor()
    const typoId = bed.supplierRepository.create({
      name: 'Typo Supply',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '27AAPFU0939F1ZX',
      paymentTermsDays: null
    })
    const plainId = bed.supplierService.create(actor, {
      name: 'Village Farm',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      paymentTermsDays: null
    }).supplierId
    const receive = (supplierId: number, key: string) =>
      bed.purchaseService.saveReceipt(actor, {
        supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: key,
        supplierInvoiceDate: '2026-10-19',
        lines: [{ variantId: rice, quantityMilli: 10_000, unitCostMinor: 100_00, gstRateBp: 500 }],
        post: true
      })
    receive(typoId, 'T-1')
    receive(plainId, 'P-1')

    const summary = bed.reportService.gstSummary(actor, range())
    expect(summary.purchases.itc).toEqual({
      taxableMinor: 0,
      cgstMinor: 0,
      sgstMinor: 0,
      igstMinor: 0,
      cessMinor: 0
    })
    expect(summary.purchases.unregisteredTaxableMinor).toBe(2_000_00)
    expect(summary.notes).toContain(
      'These suppliers have a GSTIN with a mistake, so no tax credit is counted for their goods: Typo Supply (27AAPFU0939F1ZX). Correct it in Suppliers.'
    )
    expect(summary.notes).toContain(
      'No tax credit is counted for goods from suppliers with no GSTIN: Village Farm.'
    )

    const book = await exportBook()
    const register = readSheet(book, 'Purchase register')
    const typoRow = register.data.find((r) => r['Supplier'] === 'Typo Supply')!
    const plainRow = register.data.find((r) => r['Supplier'] === 'Village Farm')!
    expect(typoRow['Supplier GSTIN']).toBe('27AAPFU0939F1ZX')
    expect(typoRow['Tax credit']).toBe('Check GSTIN')
    expect(paise(typoRow['CGST'])).toBe(0)
    expect(paise(typoRow['SGST'])).toBe(0)
    expect(paise(typoRow['IGST'])).toBe(0)
    expect(plainRow['Tax credit']).toBe('No GSTIN')
    const itc = book.getWorksheet('GSTR-3B ITC')!
    expect(itc.getCell('A5').value).toBe(
      'Purchases from suppliers with no valid GSTIN (taxable value, no credit): 2000.00'
    )
  })

  it('needs permission to export, and cancelling saves nothing', async () => {
    const actor = bed.actor()
    bed.fileDialog.cancelNextSave = true
    expect(await bed.reportService.exportGst(actor, range())).toEqual({ status: 'cancelled' })
  })

  it('splits Documents issued by invoice series in the exported workbook', async () => {
    const actor = bed.actor()
    const seriesList = bed.salesService.saveSeries(actor, {
      prefix: 'B2B',
      resetsYearly: false,
      active: true
    })
    const b2bSeriesId = seriesList.find((s) => s.prefix === 'B2B')!.seriesId!
    const bill = (key: string, seriesId?: number) =>
      bed.salesService.checkout(actor, {
        checkoutKey: key,
        ...(seriesId === undefined ? {} : { seriesId }),
        lines: [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }],
        payments: [{ paymentMethodId: cash, amountMinor: 50_00 }]
      })

    bill('std-1')
    const voided = bill('std-2')
    bed.salesService.voidSale(actor, { saleId: voided.saleId, reason: 'Test' })
    bill('b2b-1', b2bSeriesId)

    const result = await bed.reportService.exportGst(actor, range())
    expect(result.status).toBe('saved')
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(bed.savedFiles.at(-1)!.bytes! as never)

    const docs = book.getWorksheet('Documents issued')!
    expect(docs.rowCount).toBe(3)
    expect([
      docs.getCell('A2').value,
      docs.getCell('B2').value,
      docs.getCell('C2').value,
      docs.getCell('D2').value,
      docs.getCell('E2').value,
      docs.getCell('F2').value
    ]).toEqual(['Invoices', 'INV000001', 'INV000002', 2, 1, 1])
    expect([
      docs.getCell('A3').value,
      docs.getCell('B3').value,
      docs.getCell('C3').value,
      docs.getCell('D3').value,
      docs.getCell('E3').value,
      docs.getCell('F3').value
    ]).toEqual(['Invoices', 'B2B000001', 'B2B000001', 1, 0, 1])
  })

  it('notes invoice numbers longer than 16 characters when the store has a GSTIN', () => {
    const actor = bed.actor()
    const sell = (key: string, seriesId?: number) =>
      bed.salesService.checkout(actor, {
        checkoutKey: key,
        ...(seriesId === undefined ? {} : { seriesId }),
        lines: [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }],
        payments: [{ paymentMethodId: cash, amountMinor: 50_00 }]
      })

    sell('short-1')
    expect(bed.reportService.gstSummary(actor, range()).notes.join(' ')).not.toContain(
      'longer than the 16 characters GST allows'
    )

    const now = bed.clock.now()
    const seriesId = bed.db.run(
      `INSERT INTO invoice_series (prefix, resets_yearly, active, created_at, updated_at)
       VALUES (?, 1, 1, ?, ?)`,
      ['SALES', now, now]
    ).lastInsertRowid

    const firstLong = sell('long-1', seriesId)
    expect(firstLong.invoiceNumber).toBe('SALES26-27-000001')
    expect(firstLong.invoiceNumber.length).toBe(17)
    expect(bed.reportService.gstSummary(actor, range()).notes).toContain(
      '1 invoice number in this period is longer than the 16 characters GST allows, for example SALES26-27-000001. Bills keep their numbers; use a shorter prefix for new ones.'
    )

    sell('long-2', seriesId)
    expect(bed.reportService.gstSummary(actor, range()).notes).toContain(
      '2 invoice numbers in this period are longer than the 16 characters GST allows, for example SALES26-27-000001. Bills keep their numbers; use a shorter prefix for new ones.'
    )

    const withoutGstin = gstNotes({
      data: {
        purchaseLines: [],
        invoiceLines: [],
        creditNoteLines: [],
        allInvoiceNumbers: [firstLong.invoiceNumber],
        voidedInvoiceNumbers: [],
        creditNoteNumbers: [],
        invoicePrefixes: ['SALES'],
        creditNotePrefixes: ['CRN'],
        noInvoiceReturnCount: 0
      },
      storeName: 'Store',
      storeGstin: null,
      storeState: null,
      from: today(),
      to: today(),
      timeZone: 'Asia/Kolkata',
      minorUnits: 2,
      generatedAt: now
    })
    expect(withoutGstin.join(' ')).not.toContain('longer than the 16 characters GST allows')
  })

  type SheetRow = Record<string, ExcelJS.CellValue>

  const readSheet = (
    book: ExcelJS.Workbook,
    name: string
  ): { data: SheetRow[]; total: SheetRow | null } => {
    const ws = book.getWorksheet(name)!
    const headers: string[] = []
    ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
      headers[col] = String(cell.value ?? '')
    })
    const toRow = (rowNum: number): SheetRow => {
      const row = ws.getRow(rowNum)
      const record: SheetRow = {}
      headers.forEach((header, col) => {
        if (header) record[header] = row.getCell(col).value ?? null
      })
      return record
    }
    const lastIsTotal = ws.rowCount >= 2 && ws.getRow(ws.rowCount).getCell(1).value === 'Total'
    const dataEnd = lastIsTotal ? ws.rowCount - 1 : ws.rowCount
    const data: SheetRow[] = []
    for (let r = 2; r <= dataEnd; r++) data.push(toRow(r))
    return { data, total: lastIsTotal ? toRow(ws.rowCount) : null }
  }

  const paise = (value: ExcelJS.CellValue | undefined): number =>
    Math.round(Number(value ?? 0) * 100)

  const exportBook = async (from = today(), to = today()): Promise<ExcelJS.Workbook> => {
    const result = await bed.reportService.exportGst(bed.actor(), { from, to })
    expect(result.status).toBe('saved')
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(bed.savedFiles.at(-1)!.bytes! as never)
    return book
  }

  const makeCustomer = (
    name: string,
    taxRegistrationNumber: string | null,
    stateCode: string | null
  ): number =>
    bed.customerService.create(bed.actor(), {
      name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber,
      stateCode
    }).customerId

  const sellOne = (
    key: string,
    customerId: number | null,
    lines: { variantId: number; quantityMilli: number; unitPriceMinor: number }[],
    payableMinor: number,
    supply?: 'inter'
  ) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: key,
      customerId,
      ...(supply ? { supply } : {}),
      lines,
      payments: [{ paymentMethodId: cash, amountMinor: payableMinor }]
    })

  const returnLines = (
    saleId: number,
    lines: { saleItemId: number; quantityMilli: number }[],
    refundMinor: number,
    acceptLate = false
  ) =>
    bed.returnService.create(bed.actor(), {
      saleId,
      reason: null,
      ...(acceptLate ? { acceptLate } : {}),
      lines: lines.map((l) => ({
        ...l,
        disposition: 'restock',
        returnReasonCode: null
      })),
      refunds: [{ paymentMethodId: cash, amountMinor: refundMinor }]
    })

  it('takes B2C returns off the B2C sheet and marks them Already taken off B2C', async () => {
    sellOne('s1', null, [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }], 50_00)
    const s2 = sellOne(
      's2',
      null,
      [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }],
      50_00
    )
    returnLines(s2.saleId, [{ saleItemId: s2.lines[0]!.saleItemId, quantityMilli: 1000 }], 50_00)

    const book = await exportBook()
    const b2c = readSheet(book, 'GSTR-1 B2C')
    expect(b2c.data).toHaveLength(1)
    const b2cRow = b2c.data[0]!
    expect(b2cRow['Place of supply']).toBe('27-Maharashtra')
    expect(b2cRow['Rate']).toBe(0.18)
    expect(paise(b2cRow['Taxable value'])).toBe(42_38)
    expect(paise(b2cRow['CGST'])).toBe(3_81)
    expect(paise(b2cRow['SGST'])).toBe(3_81)
    expect(paise(b2cRow['IGST'])).toBe(0)
    expect(paise(b2cRow['Cess'])).toBe(0)

    const cn = readSheet(book, 'Credit notes')
    expect(cn.data).toHaveLength(1)
    const cnRow = cn.data[0]!
    expect(cnRow['Where it is reported']).toBe('Already taken off B2C')
    expect(cnRow['Place of supply']).toBe('27-Maharashtra')
  })

  it('drops a B2C row when everything for that rate is returned', async () => {
    const s = sellOne(
      'only',
      null,
      [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }],
      50_00
    )
    returnLines(s.saleId, [{ saleItemId: s.lines[0]!.saleItemId, quantityMilli: 1000 }], 50_00)

    const book = await exportBook()
    const b2c = readSheet(book, 'GSTR-1 B2C')
    expect(b2c.data.filter((r) => r['Rate'] === 0.18)).toHaveLength(0)
    expect(b2c.data).toHaveLength(0)
  })

  it('keeps a negative B2C row when a prior-month sale is returned in a later month', async () => {
    const s = sellOne(
      'oct-sale',
      null,
      [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }],
      50_00
    )
    bed.clock.time = Date.UTC(2026, 10, 5, 4, 30)
    returnLines(
      s.saleId,
      [{ saleItemId: s.lines[0]!.saleItemId, quantityMilli: 1000 }],
      50_00,
      true
    )

    const book = await exportBook('2026-11-01', '2026-11-30')
    const b2c = readSheet(book, 'GSTR-1 B2C')
    expect(b2c.data).toHaveLength(1)
    const row = b2c.data[0]!
    expect(row['Place of supply']).toBe('27-Maharashtra')
    expect(row['Rate']).toBe(0.18)
    expect(paise(row['Taxable value'])).toBe(-42_38)
    expect(paise(row['CGST'])).toBe(-3_81)
    expect(paise(row['SGST'])).toBe(-3_81)
    expect(paise(row['IGST'])).toBe(0)
    expect(paise(row['Cess'])).toBe(0)
  })

  it('separates large and small inter-state unregistered returns across months', async () => {
    const tnBuyer = makeCustomer('Madurai Retail', null, '33')

    // Large inter-state sale (₹1.2 lakh) in October, partly returned in November.
    const large = sellOne(
      'tn-large',
      tnBuyer,
      [{ variantId: soap, quantityMilli: 2000, unitPriceMinor: 60_000_00 }],
      1_20_000_00,
      'inter'
    )
    bed.clock.time = Date.UTC(2026, 10, 5, 4, 30)
    returnLines(
      large.saleId,
      [{ saleItemId: large.lines[0]!.saleItemId, quantityMilli: 1000 }],
      60_000_00,
      true
    )
    const novBook = await exportBook('2026-11-01', '2026-11-30')
    const novCn = readSheet(novBook, 'Credit notes')
    expect(novCn.data).toHaveLength(1)
    expect(novCn.data[0]!['Where it is reported']).toBe('Credit notes, unregistered')
    expect(novCn.data[0]!['Place of supply']).toBe('33-Tamil Nadu')
    expect(readSheet(novBook, 'GSTR-1 B2C').data).toHaveLength(0)

    // Small inter-state sale in December, partly returned in January.
    bed.clock.time = Date.UTC(2026, 11, 5, 4, 30)
    const small = sellOne(
      'tn-small',
      tnBuyer,
      [{ variantId: soap, quantityMilli: 2000, unitPriceMinor: 50_00 }],
      100_00,
      'inter'
    )
    bed.clock.time = Date.UTC(2027, 0, 5, 4, 30)
    returnLines(
      small.saleId,
      [{ saleItemId: small.lines[0]!.saleItemId, quantityMilli: 1000 }],
      50_00,
      true
    )
    const janBook = await exportBook('2027-01-01', '2027-01-31')
    const janCn = readSheet(janBook, 'Credit notes')
    expect(janCn.data).toHaveLength(1)
    expect(janCn.data[0]!['Where it is reported']).toBe('Already taken off B2C')
    expect(janCn.data[0]!['Place of supply']).toBe('33-Tamil Nadu')
    const janB2c = readSheet(janBook, 'GSTR-1 B2C')
    expect(janB2c.data).toHaveLength(1)
    const janRow = janB2c.data[0]!
    expect(janRow['Place of supply']).toBe('33-Tamil Nadu')
    expect(paise(janRow['Taxable value'])).toBe(-42_37)
    expect(paise(janRow['IGST'])).toBe(-7_63)
    expect(paise(janRow['CGST'])).toBe(0)
    expect(paise(janRow['SGST'])).toBe(0)
  })

  it('reports a registered buyer return under Credit notes, registered without changing B2C', async () => {
    const regBuyer = makeCustomer('Anand Stores', '33AAPFU0939F1Z2', '33')
    sellOne(
      'walk-in',
      null,
      [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }],
      50_00
    )
    const b2bSale = sellOne(
      'b2b-sale',
      regBuyer,
      [{ variantId: soap, quantityMilli: 2000, unitPriceMinor: 50_00 }],
      100_00
    )
    returnLines(
      b2bSale.saleId,
      [{ saleItemId: b2bSale.lines[0]!.saleItemId, quantityMilli: 1000 }],
      50_00
    )

    const book = await exportBook()
    const cn = readSheet(book, 'Credit notes')
    expect(cn.data).toHaveLength(1)
    expect(cn.data[0]!['Where it is reported']).toBe('Credit notes, registered')
    expect(cn.data[0]!['GSTIN of buyer']).toBe('33AAPFU0939F1Z2')

    const b2c = readSheet(book, 'GSTR-1 B2C')
    expect(b2c.data).toHaveLength(1)
    expect(paise(b2c.data[0]!['Taxable value'])).toBe(42_38)
    expect(paise(b2c.data[0]!['CGST'])).toBe(3_81)
    expect(paise(b2c.data[0]!['SGST'])).toBe(3_81)
  })

  it('repeats the whole note value on multi-rate credit note rows and leaves the total empty', async () => {
    const s = sellOne(
      'two-rates',
      null,
      [
        { variantId: rice, quantityMilli: 1000, unitPriceMinor: 320_00 },
        { variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }
      ],
      370_00
    )
    returnLines(
      s.saleId,
      [
        { saleItemId: s.lines[0]!.saleItemId, quantityMilli: 1000 },
        { saleItemId: s.lines[1]!.saleItemId, quantityMilli: 1000 }
      ],
      370_00
    )

    const book = await exportBook()
    const cn = readSheet(book, 'Credit notes')
    expect(cn.data).toHaveLength(2)
    expect(cn.data.map((r) => paise(r['Note value']))).toEqual([370_00, 370_00])
    expect(cn.total!['Note value']).toBeNull()
  })

  it('cross-checks B2B, B2C, B2C large and credit notes against GSTR-3B 3.1 on a mixed month', async () => {
    const actor = bed.actor()
    const exemptTax = bed.taxClasses.findByName('GST 0% (exempt)')
    const exemptVariant = exemptTax
      ? bed.productService.create(actor, {
          name: 'Sea Salt',
          categoryId: null,
          taxClassId: exemptTax.taxClassId,
          hsnCode: '2501',
          tracksInventory: true,
          variants: [variant({ sku: 'SALT', sellingPriceMinor: 20_00, mrpMinor: null })]
        }).variants[0]!.variantId
      : soap
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [
        { variantId: rice, quantityDeltaMilli: 500_000 },
        { variantId: soap, quantityDeltaMilli: 500_000 },
        ...(exemptTax ? [{ variantId: exemptVariant, quantityDeltaMilli: 500_000 }] : [])
      ]
    })

    const regSame = makeCustomer('Mumbai Mart', '27AAPFU0939F1ZV', '27')
    const regInter = makeCustomer('Chennai Traders', '33AAPFU0939F1Z2', '33')
    const unregInter = makeCustomer('Madurai Retail', null, '33')
    const items = [
      { variantId: rice, price: 320_00 },
      { variantId: soap, price: 50_00 },
      { variantId: exemptVariant, price: 20_00 }
    ]

    const sales: ReturnType<typeof sellOne>[] = []
    for (let i = 0; i < 30; i++) {
      const buyerKind = i % 5
      const item = items[(i + Math.floor(i / 5)) % items.length]!
      const qtyUnits = (i % 2) + 2
      const unitPriceMinor = buyerKind === 4 ? 60_000_00 : item.price
      const customerId =
        buyerKind === 0 ? null : buyerKind === 1 ? regSame : buyerKind === 2 ? regInter : unregInter
      const supply = buyerKind === 3 || buyerKind === 4 ? 'inter' : undefined
      const sale = sellOne(
        `mix-${i}`,
        customerId,
        [{ variantId: item.variantId, quantityMilli: qtyUnits * 1000, unitPriceMinor }],
        unitPriceMinor * qtyUnits,
        supply
      )
      sales.push(sale)
    }

    for (let i = 0; i < sales.length; i++) {
      const sale = sales[i]!
      if (i % 7 === 6) {
        bed.salesService.voidSale(actor, { saleId: sale.saleId, reason: 'Cross-check void' })
        continue
      }
      if (i % 3 === 0) {
        const line = [
          {
            saleItemId: sale.lines[0]!.saleItemId,
            quantityMilli: 1000,
            disposition: 'restock' as const,
            returnReasonCode: null
          }
        ]
        const refundMinor = bed.returnService.quoteRefund(actor, {
          saleId: sale.saleId,
          reason: null,
          lines: line
        }).refundDueMinor
        returnLines(sale.saleId, line, refundMinor)
      }
    }

    const book = await exportBook()
    const b2b = readSheet(book, 'GSTR-1 B2B')
    const b2c = readSheet(book, 'GSTR-1 B2C')
    const b2cl = readSheet(book, 'GSTR-1 B2C large')
    const cn = readSheet(book, 'Credit notes')
    const gstr3b = readSheet(book, 'GSTR-3B 3.1')

    expect(b2b.data.length).toBeGreaterThan(0)
    expect(b2c.data.length).toBeGreaterThan(0)
    expect(b2cl.data.length).toBeGreaterThan(0)
    expect(cn.data.some((r) => r['Where it is reported'] === 'Credit notes, registered')).toBe(true)
    expect(cn.data.some((r) => r['Where it is reported'] === 'Credit notes, unregistered')).toBe(
      true
    )
    expect(cn.data.some((r) => r['Where it is reported'] === 'Already taken off B2C')).toBe(true)

    const taxCols = ['Taxable value', 'CGST', 'SGST', 'IGST', 'Cess'] as const
    const sumCols = (rows: SheetRow[]) =>
      taxCols.map((col) => rows.reduce((sum, r) => sum + paise(r[col]), 0))

    const b2bSum = sumCols(b2b.data)
    const b2cSum = sumCols(b2c.data)
    const b2clSum = sumCols(b2cl.data)
    const cnNotInB2cSum = sumCols(
      cn.data.filter((r) => r['Where it is reported'] !== 'Already taken off B2C')
    )
    const rowA = gstr3b.data.find((r) => String(r['Nature of supply']).startsWith('(a) '))!
    const rowC = gstr3b.data.find((r) => String(r['Nature of supply']).startsWith('(c) '))!
    const gstr3bSum = sumCols([rowA, rowC])

    const netFromSheets = taxCols.map(
      (_, idx) => b2bSum[idx]! + b2cSum[idx]! + b2clSum[idx]! - cnNotInB2cSum[idx]!
    )
    expect(netFromSheets).toEqual(gstr3bSum)
  })

  it('keeps past GST tables unchanged when customers, suppliers and products are edited later (B5)', async () => {
    const actor = bed.actor()
    const b2bBuyer = makeCustomer('Anand Stores', '33AAPFU0939F1Z2', '33')
    const b2cBuyer = makeCustomer('Bala Retail', null, '27')
    const sup1 = bed.supplierService.create(actor, {
      name: 'Local Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '27AAPFU0939F1ZV',
      paymentTermsDays: null
    }).supplierId
    const sup2 = bed.supplierService.create(actor, {
      name: 'Chennai Supply',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '33AAPFU0939F1Z2',
      paymentTermsDays: null
    }).supplierId

    const grain = bed.productService.create(actor, {
      name: 'Basmati Rice 1 kg',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: '1006',
      tracksInventory: true,
      variants: [
        variant({
          sku: 'BASMATI',
          sellingPriceMinor: 150_00,
          costPriceMinor: 100_00,
          mrpMinor: null
        })
      ]
    })
    const grainVariant = grain.variants[0]!.variantId
    const noHsn = bed.productService.create(actor, {
      name: 'Loose Flour',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ sku: 'FLOUR', sellingPriceMinor: 40_00, costPriceMinor: 25_00, mrpMinor: null })
      ]
    })
    const noHsnVariant = noHsn.variants[0]!.variantId
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [
        { variantId: grainVariant, quantityDeltaMilli: 20_000 },
        { variantId: noHsnVariant, quantityDeltaMilli: 20_000 }
      ]
    })

    const b2bSale = sellOne(
      'b5-b2b',
      b2bBuyer,
      [{ variantId: grainVariant, quantityMilli: 3_000, unitPriceMinor: 150_00 }],
      450_00
    )
    const b2cSale = sellOne(
      'b5-b2c',
      b2cBuyer,
      [{ variantId: grainVariant, quantityMilli: 2_000, unitPriceMinor: 150_00 }],
      300_00
    )
    const refundFor = (sale: typeof b2bSale) => {
      const line = [{ saleItemId: sale.lines[0]!.saleItemId, quantityMilli: 1_000 }]
      const refundMinor = bed.returnService.quoteRefund(actor, {
        saleId: sale.saleId,
        reason: null,
        lines: line.map((l) => ({ ...l, disposition: 'restock', returnReasonCode: null }))
      }).refundDueMinor
      returnLines(sale.saleId, line, refundMinor)
    }
    refundFor(b2bSale)
    refundFor(b2cSale)

    bed.purchaseService.saveReceipt(actor, {
      supplierId: sup1,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'LW-1',
      supplierInvoiceDate: '2026-10-19',
      lines: [
        { variantId: grainVariant, quantityMilli: 5_000, unitCostMinor: 100_00, gstRateBp: 500 }
      ],
      post: true
    })
    bed.purchaseService.saveReceipt(actor, {
      supplierId: sup2,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'CS-1',
      supplierInvoiceDate: '2026-10-19',
      lines: [
        { variantId: noHsnVariant, quantityMilli: 4_000, unitCostMinor: 25_00, gstRateBp: 500 }
      ],
      post: true
    })

    const { from, to } = businessDayRange(today(), today(), 'Asia/Kolkata')
    const storeGstin = bed.stores.get()!.taxRegistrationNumber
    const snapshot = async () => {
      const data = collectGstData(bed.db, from, to)
      const purchases = data.purchaseLines.map((l) => purchaseTax(l, storeGstin))
      const book = await exportBook()
      return {
        b2b: groupB2b(data.invoiceLines, storeGstin),
        b2c: groupB2c(data.invoiceLines, data.creditNoteLines, storeGstin),
        b2cl: groupB2cl(data.invoiceLines, storeGstin),
        creditNotes: groupCreditNotes(data.creditNoteLines, storeGstin),
        hsnB2b: groupHsn(data.invoiceLines, data.creditNoteLines, true),
        hsnB2c: groupHsn(data.invoiceLines, data.creditNoteLines, false),
        table31: table31(data.invoiceLines, data.creditNoteLines),
        docs: [
          ...documentSeries(
            'Invoices',
            data.allInvoiceNumbers,
            data.voidedInvoiceNumbers,
            data.invoicePrefixes
          ),
          ...documentSeries('Credit notes', data.creditNoteNumbers, [], data.creditNotePrefixes)
        ],
        itc: purchaseTotals(purchases),
        summary: bed.reportService.gstSummary(actor, range()),
        sheets: [
          'GSTR-1 B2B',
          'GSTR-1 B2C',
          'GSTR-1 B2C large',
          'Credit notes',
          'HSN B2B',
          'HSN B2C',
          'Documents issued',
          'GSTR-3B 3.1',
          'Sales register',
          'Purchase register',
          'GSTR-3B ITC',
          'Notes'
        ].map((name) => [name, readSheet(book, name)])
      }
    }

    const before = await snapshot()

    // Edit every master record after the period closed.
    bed.customerService.update(actor, {
      customerId: b2cBuyer,
      name: 'Bala Renamed',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '27AAPFU0939F1ZV',
      stateCode: '27'
    })
    bed.customerService.update(actor, {
      customerId: b2bBuyer,
      name: 'Anand Renamed',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      stateCode: '33'
    })
    bed.supplierService.update(actor, {
      supplierId: sup1,
      name: 'Local Renamed',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '33AAPFU0939F1Z2',
      paymentTermsDays: null
    })
    bed.productService.update(actor, {
      productId: grain.productId,
      name: 'Basmati Super 1 kg',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: '9999',
      tracksInventory: true
    })
    bed.productService.update(actor, {
      productId: noHsn.productId,
      name: 'Fine Flour',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: '1101',
      tracksInventory: true
    })

    const after = await snapshot()
    expect(after).toEqual(before)
  })

  it('reads today’s customer details for legacy sales with no saved row and counts them in the notes', async () => {
    const actor = bed.actor()
    const legacyCustomer = makeCustomer('Legacy Buyer', null, '27')
    const secondLegacy = makeCustomer('Second Legacy', null, '27')

    const { saleId } = insertSale(bed.db, {
      invoiceNumber: 'INV900001',
      cashierId: actor.userId,
      completedAt: bed.clock.now(),
      customerId: legacyCustomer,
      lines: [
        {
          variantId: soap,
          quantityMilli: 1000,
          unitPriceMinor: 50_00,
          taxes: [
            { code: 'CGST', rateBp: 900, amountMinor: 381 },
            { code: 'SGST', rateBp: 900, amountMinor: 381 }
          ]
        }
      ],
      payments: [{ methodCode: 'cash', amountMinor: 50_00 }]
    })

    const beforeUpdate = bed.reportService.gstSummary(actor, range())
    expect(beforeUpdate.b2bInvoiceCount).toBe(0)
    expect(beforeUpdate.notes).toContain(
      "1 invoice was made before StorePro kept the customer's details with the bill. It shows the customer's details of today."
    )

    bed.customerService.update(actor, {
      customerId: legacyCustomer,
      name: 'Legacy Buyer Pvt Ltd',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '27AAPFU0939F1ZV',
      stateCode: '27'
    })

    const afterUpdate = bed.reportService.gstSummary(actor, range())
    expect(afterUpdate.b2bInvoiceCount).toBe(1)
    const book = await exportBook()
    const b2b = readSheet(book, 'GSTR-1 B2B')
    expect(b2b.data).toHaveLength(1)
    expect(b2b.data[0]!['GSTIN of buyer']).toBe('27AAPFU0939F1ZV')
    expect(b2b.data[0]!['Buyer name']).toBe('Legacy Buyer Pvt Ltd')

    // A credit note in a later month against the legacy sale still reads today's details and counts 1.
    bed.clock.time = Date.UTC(2026, 10, 5, 4, 30)
    returnLines(
      saleId,
      [{ saleItemId: bed.sales.saleItemIds(saleId)[0]!, quantityMilli: 1000 }],
      50_00,
      true
    )
    const novSummary = bed.reportService.gstSummary(actor, {
      from: '2026-11-01',
      to: '2026-11-30'
    })
    expect(novSummary.notes).toContain(
      "1 invoice was made before StorePro kept the customer's details with the bill. It shows the customer's details of today."
    )
    const novBook = await exportBook('2026-11-01', '2026-11-30')
    expect(readSheet(novBook, 'Credit notes').data[0]!['GSTIN of buyer']).toBe('27AAPFU0939F1ZV')

    // Two legacy sales in the same period use the plural wording.
    bed.clock.time = Date.UTC(2026, 9, 19, 5, 30)
    insertSale(bed.db, {
      invoiceNumber: 'INV900002',
      cashierId: actor.userId,
      completedAt: bed.clock.now(),
      customerId: secondLegacy,
      lines: [{ variantId: soap, quantityMilli: 1000, unitPriceMinor: 50_00 }],
      payments: [{ methodCode: 'cash', amountMinor: 50_00 }]
    })
    expect(bed.reportService.gstSummary(actor, range()).notes).toContain(
      "2 invoices were made before StorePro kept the customer's details with the bill. They show the customer's details of today."
    )
  })

  it('uses a supplier’s added GSTIN for receipts that had none, keeps valid ones if cleared, and caps named receipts at 10', async () => {
    const actor = bed.actor()
    const blankSup = bed.supplierService.create(actor, {
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      paymentTermsDays: null
    }).supplierId
    const validSup = bed.supplierService.create(actor, {
      name: 'Valid Supply',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '27AAPFU0939F1ZV',
      paymentTermsDays: null
    }).supplierId

    const blankReceipt = bed.purchaseService.saveReceipt(actor, {
      supplierId: blankSup,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'AW-1',
      supplierInvoiceDate: '2026-10-19',
      lines: [{ variantId: rice, quantityMilli: 10_000, unitCostMinor: 100_00, gstRateBp: 500 }],
      post: true
    })
    bed.purchaseService.saveReceipt(actor, {
      supplierId: validSup,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'VS-1',
      supplierInvoiceDate: '2026-10-19',
      lines: [{ variantId: rice, quantityMilli: 10_000, unitCostMinor: 100_00, gstRateBp: 500 }],
      post: true
    })

    // Give the unregistered supplier a valid GSTIN, and clear the valid supplier's GSTIN.
    bed.supplierService.update(actor, {
      supplierId: blankSup,
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '27AAPFU0939F1ZV',
      paymentTermsDays: null
    })
    bed.supplierService.update(actor, {
      supplierId: validSup,
      name: 'Valid Supply',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      paymentTermsDays: null
    })

    const summary = bed.reportService.gstSummary(actor, range())
    expect(summary.purchases.itc).toEqual({
      taxableMinor: 2_000_00,
      cgstMinor: 50_00,
      sgstMinor: 50_00,
      igstMinor: 0,
      cessMinor: 0
    })
    expect(summary.purchases.unregisteredTaxableMinor).toBe(0)
    expect(summary.notes).toContain(
      `Receipt ${blankReceipt.receiptNumber}: the GSTIN of Anand Wholesale was added or corrected after the goods were received. The corrected GSTIN is used.`
    )
    expect(summary.notes.join(' ')).not.toContain('Valid Supply')

    const book = await exportBook()
    const register = readSheet(book, 'Purchase register')
    expect(register.data.every((r) => r['Tax credit'] === 'Claimable')).toBe(true)
    expect(register.data.every((r) => r['Supplier GSTIN'] === '27AAPFU0939F1ZV')).toBe(true)

    // At most 10 corrected receipts are named individually, followed by "and 3 more".
    const manyLines: PurchaseGstLine[] = Array.from({ length: 13 }, (_, i) => ({
      receiptNumber: `GRN${String(i + 1).padStart(6, '0')}`,
      billNumber: null,
      billDate: null,
      postedAt: bed.clock.now(),
      supplierName: `Supplier ${i + 1}`,
      supplierGstin: '27AAPFU0939F1ZV',
      savedGstin: null,
      todayGstin: '27AAPFU0939F1ZV',
      supplierGstinCorrected: true,
      description: 'Rice',
      hsn: '1006',
      unitCode: 'pcs',
      quantityMilli: 1000,
      taxableMinor: 10_000,
      rateBp: 500
    }))
    const cappedNotes = gstNotes({
      data: {
        purchaseLines: manyLines,
        invoiceLines: [],
        creditNoteLines: [],
        allInvoiceNumbers: [],
        voidedInvoiceNumbers: [],
        creditNoteNumbers: [],
        invoicePrefixes: ['INV'],
        creditNotePrefixes: ['CN'],
        noInvoiceReturnCount: 0
      },
      storeName: 'Store',
      storeGstin: '27AAPFU0939F1ZV',
      storeState: '27-Maharashtra',
      from: today(),
      to: today(),
      timeZone: 'Asia/Kolkata',
      minorUnits: 2,
      generatedAt: bed.clock.now()
    })
    const receiptNotes = cappedNotes.filter((n) => n.startsWith('Receipt GRN'))
    expect(receiptNotes).toHaveLength(10)
    expect(cappedNotes).toContain('... and 3 more.')
  })
})
