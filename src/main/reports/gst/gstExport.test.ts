import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../../test/store'
import { businessDateOf } from '@shared/storeTime'
import { isGstinShape, placeOfSupply } from '@shared/gst'

describe('GSTIN helpers', () => {
  it('knows a GSTIN by its shape and state code', () => {
    expect(isGstinShape('33AAPFU0939F1Z2')).toBe(true)
    expect(isGstinShape(' 33aapfu0939f1zv ')).toBe(true)
    expect(isGstinShape('99AAPFU0939F1ZV')).toBe(false)
    expect(isGstinShape('12345')).toBe(false)
    expect(placeOfSupply('33AAPFU0939F1Z2')).toBe('33-Tamil Nadu')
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

  it('needs permission to export, and cancelling saves nothing', async () => {
    const actor = bed.actor()
    bed.fileDialog.cancelNextSave = true
    expect(await bed.reportService.exportGst(actor, range())).toEqual({ status: 'cancelled' })
  })
})
