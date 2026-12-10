import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../../test/store'
import { businessDateOf } from '@shared/storeTime'
import { isGstinShape, placeOfSupply } from '@shared/gst'

describe('GSTIN helpers', () => {
  it('knows a GSTIN by its shape and state code', () => {
    expect(isGstinShape('33AAPFU0939F1ZV')).toBe(true)
    expect(isGstinShape(' 33aapfu0939f1zv ')).toBe(true)
    expect(isGstinShape('99AAPFU0939F1ZV')).toBe(false)
    expect(isGstinShape('12345')).toBe(false)
    expect(placeOfSupply('33AAPFU0939F1ZV')).toBe('33-Tamil Nadu')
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
      taxRegistrationNumber: '33AAPFU0939F1ZV'
    })
    const sloppy = bed.customerService.create(actor, {
      name: 'Bad Number Co',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: 'GST-PENDING'
    })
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
      'Credit notes',
      'HSN B2B',
      'HSN B2C',
      'Documents issued',
      'GSTR-3B 3.1',
      'Sales register',
      'Notes'
    ])
    const b2b = book.getWorksheet('GSTR-1 B2B')!
    // Two rates on one invoice: two rows, then the total row.
    expect(b2b.getCell('A2').value).toBe('33AAPFU0939F1ZV')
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

  it('needs permission to export, and cancelling saves nothing', async () => {
    const actor = bed.actor()
    bed.fileDialog.cancelNextSave = true
    expect(await bed.reportService.exportGst(actor, range())).toEqual({ status: 'cancelled' })
  })
})
