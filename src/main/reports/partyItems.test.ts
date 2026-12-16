import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCsvRows } from '@shared/csv'
import { multiplyByQuantity } from '@shared/money'
import { partyItemsReportSchema, reportExportSchema } from '@shared/schemas/reports'
import { TEST_STORE } from '@shared/test/stores'
import { insertCategory } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'
import { ReportRepository } from './reportRepository'
import { MAX_EXPORT_ROWS } from './reportService'

/** Store-local instant in Asia/Kolkata (UTC+5:30). */
const IST = (y: number, m: number, d: number, hh = 0, mm = 0): number =>
  Date.UTC(y, m - 1, d, hh, mm) - (5 * 60 + 30) * 60_000

describe('items by party report', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let cash: number
  let riceId: number
  let soapId: number
  let meenaId: number
  let raviId: number
  let keys = 0

  const createItem = (
    name: string,
    opts: {
      sku: string
      categoryId?: number | null
      unitCode?: string
      sellingPriceMinor?: number
      variantName?: string | null
    }
  ) =>
    bed.productService.create(bed.actor(), {
      name,
      categoryId: opts.categoryId ?? null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          variantName: opts.variantName ?? null,
          sku: opts.sku,
          unitCode: opts.unitCode ?? 'pcs',
          sellingPriceMinor: opts.sellingPriceMinor ?? 100_00,
          mrpMinor: null
        })
      ]
    }).variants[0]!.variantId

  const createCustomer = (name: string) =>
    bed.customerService.create(bed.actor(), {
      name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId

  const createSupplier = (name: string) =>
    bed.supplierService.create(bed.actor(), {
      name,
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId

  const sell = (
    at: number,
    lines: {
      variantId: number
      quantityMilli: number
      unitPriceMinor: number
      discount?: { kind: 'amount'; minor: number }
    }[],
    opts: {
      customerId?: number
      billDiscount?: { kind: 'amount'; minor: number }
      payMinor?: number
    } = {}
  ) => {
    bed.clock.time = at
    const payMinor =
      opts.payMinor ??
      lines.reduce(
        (sum, l) =>
          sum + multiplyByQuantity(l.unitPriceMinor, l.quantityMilli) - (l.discount?.minor ?? 0),
        0
      ) - (opts.billDiscount?.minor ?? 0)
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: `pi-${++keys}`,
      ...(opts.customerId !== undefined ? { customerId: opts.customerId } : {}),
      lines: lines.map((l) => ({
        variantId: l.variantId,
        quantityMilli: l.quantityMilli,
        unitPriceMinor: l.unitPriceMinor,
        ...(l.discount ? { discount: l.discount } : {})
      })),
      ...(opts.billDiscount ? { billDiscount: opts.billDiscount } : {}),
      payments: [{ paymentMethodId: cash, amountMinor: payMinor }]
    })
  }

  const returnOnInvoice = (
    at: number,
    saleId: number,
    lines: {
      saleItemId: number
      quantityMilli: number
      disposition?: 'restock' | 'quarantine' | 'write_off'
    }[]
  ) => {
    bed.clock.time = at
    const mapped = lines.map((l) => ({
      saleItemId: l.saleItemId,
      quantityMilli: l.quantityMilli,
      disposition: l.disposition ?? ('restock' as const)
    }))
    const { refundDueMinor } = bed.returnService.quoteRefund(bed.actor(), {
      saleId,
      reason: null,
      lines: mapped
    })
    return bed.returnService.create(bed.actor(), {
      saleId,
      reason: null,
      lines: mapped,
      refunds: [{ paymentMethodId: cash, amountMinor: refundDueMinor }]
    })
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: 500_00
    })
    const grocery = insertCategory(getDb(), 'Grocery')
    const toiletries = insertCategory(getDb(), 'Toiletries')
    riceId = createItem('Ponni Rice', {
      sku: 'RICE',
      categoryId: grocery,
      unitCode: 'kg',
      sellingPriceMinor: 100_00
    })
    soapId = createItem('Neem Soap', {
      sku: 'SOAP',
      categoryId: toiletries,
      unitCode: 'pcs',
      sellingPriceMinor: 50_00
    })
    bed.clock.time = IST(2026, 10, 1, 9)
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [
        { variantId: riceId, quantityDeltaMilli: 100_000 },
        { variantId: soapId, quantityDeltaMilli: 100_000 }
      ]
    })
    meenaId = createCustomer('Meena Stores')
    raviId = createCustomer('Ravi Traders')
  })

  it('lists what each customer and walk-in bought, ordered by amount then name', () => {
    sell(
      IST(2026, 10, 19, 10),
      [
        { variantId: riceId, quantityMilli: 5000, unitPriceMinor: 100_00 },
        { variantId: soapId, quantityMilli: 2000, unitPriceMinor: 50_00 }
      ],
      { customerId: meenaId }
    )
    sell(IST(2026, 10, 19, 11), [
      { variantId: riceId, quantityMilli: 1000, unitPriceMinor: 100_00 }
    ])

    const report = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      from: '2026-10-19',
      to: '2026-10-19'
    })
    expect(report).toEqual({
      side: 'sales',
      from: '2026-10-19',
      to: '2026-10-19',
      total: 3,
      totalAmountMinor: 70_000,
      items: [
        {
          partyId: meenaId,
          partyName: 'Meena Stores',
          variantId: riceId,
          itemName: 'Ponni Rice',
          sku: 'RICE',
          unitCode: 'kg',
          quantityMilli: 5000,
          amountMinor: 50_000
        },
        {
          partyId: meenaId,
          partyName: 'Meena Stores',
          variantId: soapId,
          itemName: 'Neem Soap',
          sku: 'SOAP',
          unitCode: 'pcs',
          quantityMilli: 2000,
          amountMinor: 10_000
        },
        {
          partyId: null,
          partyName: 'Walk-in customers',
          variantId: riceId,
          itemName: 'Ponni Rice',
          sku: 'RICE',
          unitCode: 'kg',
          quantityMilli: 1000,
          amountMinor: 10_000
        }
      ]
    })
  })

  it('counts invoice returns on the day of the return and omits zero rows', () => {
    const sale = sell(
      IST(2026, 10, 19, 10),
      [
        { variantId: riceId, quantityMilli: 5000, unitPriceMinor: 100_00 },
        { variantId: soapId, quantityMilli: 1000, unitPriceMinor: 50_00 }
      ],
      { customerId: meenaId }
    )
    // Return 2 rice and all 1 soap (write_off) in the same period.
    returnOnInvoice(IST(2026, 10, 19, 14), sale.saleId, [
      { saleItemId: sale.lines[0]!.saleItemId, quantityMilli: 2000, disposition: 'restock' },
      { saleItemId: sale.lines[1]!.saleItemId, quantityMilli: 1000, disposition: 'write_off' }
    ])
    // Return 1 more rice in a later period (quarantine).
    returnOnInvoice(IST(2026, 10, 22, 11), sale.saleId, [
      { saleItemId: sale.lines[0]!.saleItemId, quantityMilli: 1000, disposition: 'quarantine' }
    ])

    const first = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      from: '2026-10-19',
      to: '2026-10-19'
    })
    // Soap was bought and returned in full in the same period, so its 0/0 row is left out.
    expect(first.total).toBe(1)
    expect(first.totalAmountMinor).toBe(30_000)
    expect(first.items).toEqual([
      {
        partyId: meenaId,
        partyName: 'Meena Stores',
        variantId: riceId,
        itemName: 'Ponni Rice',
        sku: 'RICE',
        unitCode: 'kg',
        quantityMilli: 3000,
        amountMinor: 30_000
      }
    ])

    const later = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      from: '2026-10-22',
      to: '2026-10-22'
    })
    expect(later.total).toBe(1)
    expect(later.totalAmountMinor).toBe(-10_000)
    expect(later.items).toEqual([
      {
        partyId: meenaId,
        partyName: 'Meena Stores',
        variantId: riceId,
        itemName: 'Ponni Rice',
        sku: 'RICE',
        unitCode: 'kg',
        quantityMilli: -1000,
        amountMinor: -10_000
      }
    ])
  })

  it('reduces a customer row for a return without an invoice', () => {
    sell(
      IST(2026, 10, 19, 10),
      [{ variantId: soapId, quantityMilli: 2000, unitPriceMinor: 50_00 }],
      {
        customerId: meenaId
      }
    )
    bed.clock.time = IST(2026, 10, 19, 15)
    bed.returnService.createNoInvoice(bed.actor(), {
      customerId: meenaId,
      reason: 'Damaged pack',
      lines: [
        {
          variantId: soapId,
          quantityMilli: 1000,
          disposition: 'quarantine',
          creditMinor: 40_00
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 40_00 }]
    })

    const report = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      from: '2026-10-19',
      to: '2026-10-19'
    })
    expect(report.total).toBe(1)
    expect(report.totalAmountMinor).toBe(6000)
    expect(report.items[0]).toMatchObject({
      partyId: meenaId,
      partyName: 'Meena Stores',
      variantId: soapId,
      quantityMilli: 1000,
      amountMinor: 6000
    })
  })

  it('leaves voided bills out', () => {
    const gone = sell(
      IST(2026, 10, 19, 10),
      [{ variantId: riceId, quantityMilli: 2000, unitPriceMinor: 100_00 }],
      { customerId: meenaId }
    )
    bed.clock.time = IST(2026, 10, 19, 11)
    bed.salesService.voidSale(bed.actor(), { saleId: gone.saleId, reason: 'Wrong bill' })

    const report = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      from: '2026-10-19',
      to: '2026-10-19'
    })
    expect(report.items).toEqual([])
    expect(report.total).toBe(0)
    expect(report.totalAmountMinor).toBe(0)
  })

  it('matches salesBreakdown minus refundsBreakdown across discounts, bill discount, round-off and returns', () => {
    bed.pricingService.updatePolicy(bed.actor(), {
      roundingMinor: 100,
      maxDiscountBp: 5000,
      minMarginBp: 0
    })
    // Bill 1: line discount + bill discount + rounding.
    const s1 = sell(
      IST(2026, 10, 19, 10),
      [
        {
          variantId: riceId,
          quantityMilli: 2500,
          unitPriceMinor: 105_50,
          discount: { kind: 'amount', minor: 10_00 }
        },
        { variantId: soapId, quantityMilli: 3000, unitPriceMinor: 50_25 }
      ],
      {
        customerId: meenaId,
        billDiscount: { kind: 'amount', minor: 15_00 },
        payMinor: 390_00
      }
    )
    // Bill 2: walk-in, no discount, rounded down from 50.25 to 50.00.
    sell(
      IST(2026, 10, 19, 12),
      [{ variantId: soapId, quantityMilli: 1000, unitPriceMinor: 50_25 }],
      {
        payMinor: 50_00
      }
    )
    // Invoice return on s1.
    returnOnInvoice(IST(2026, 10, 19, 15), s1.saleId, [
      { saleItemId: s1.lines[0]!.saleItemId, quantityMilli: 1000, disposition: 'restock' }
    ])
    // Return without an invoice for Ravi (no sales for Ravi).
    bed.clock.time = IST(2026, 10, 19, 16)
    bed.returnService.createNoInvoice(bed.actor(), {
      customerId: raviId,
      reason: 'No bill',
      lines: [
        { variantId: soapId, quantityMilli: 1000, disposition: 'write_off', creditMinor: 45_00 }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 45_00 }]
    })

    const period = { from: '2026-10-19', to: '2026-10-19' }
    const report = bed.reportService.partyItems(bed.actor(), { side: 'sales', ...period })
    const catReport = bed.reportService.salesBy(bed.actor(), { by: 'category', ...period })
    const expectedTotal =
      catReport.rows.reduce((sum, r) => sum + r.billedMinor, 0) -
      catReport.rows.reduce((sum, r) => sum + r.refundsMinor, 0)

    expect(report.totalAmountMinor).toBe(expectedTotal)
    expect(report.items.reduce((sum, r) => sum + r.amountMinor, 0)).toBe(expectedTotal)
  })

  it('lists posted purchases by supplier and item, ignores drafts and supplier returns, and matches purchasesBySupplier', () => {
    const anandId = createSupplier('Anand Wholesale')
    const balajiId = createSupplier('Balaji Traders')

    const receive = (
      supplierId: number,
      at: number,
      lines: { variantId: number; quantityMilli: number; unitCostMinor: number }[],
      post = true
    ) => {
      bed.clock.time = at
      return bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines,
        post
      })
    }

    const r1 = receive(anandId, IST(2026, 10, 19, 10), [
      { variantId: riceId, quantityMilli: 10_000, unitCostMinor: 3000 },
      { variantId: soapId, quantityMilli: 4000, unitCostMinor: 2000 }
    ])
    receive(anandId, IST(2026, 10, 20, 11), [
      { variantId: riceId, quantityMilli: 3000, unitCostMinor: 4833 }
    ])
    receive(balajiId, IST(2026, 10, 20, 12), [
      { variantId: soapId, quantityMilli: 5000, unitCostMinor: 2200 }
    ])
    // Draft receipt: left out.
    receive(
      anandId,
      IST(2026, 10, 20, 13),
      [{ variantId: riceId, quantityMilli: 9000, unitCostMinor: 9000 }],
      false
    )
    // Outside the period: left out.
    receive(balajiId, IST(2026, 10, 25, 10), [
      { variantId: riceId, quantityMilli: 1000, unitCostMinor: 1000 }
    ])
    // Goods sent back to supplier: not taken off.
    const returnable = bed.supplierReturnService.listReturnable(bed.actor(), {
      supplierId: anandId,
      goodsReceiptId: r1.goodsReceiptId
    })
    bed.clock.time = IST(2026, 10, 20, 14)
    bed.supplierReturnService.recordReturn(bed.actor(), {
      requestKey: 'sr-1',
      supplierId: anandId,
      returnedOn: '2026-10-20',
      reason: 'Damaged',
      note: null,
      supplierReference: null,
      items: [{ goodsReceiptItemId: returnable[0]!.goodsReceiptItemId, quantityMilli: 2000 }]
    })

    const period = { from: '2026-10-19', to: '2026-10-20' }
    const report = bed.reportService.partyItems(bed.actor(), { side: 'purchases', ...period })
    const purchases = bed.reportService.purchases(bed.actor(), period)
    const supplierTotal = purchases.bySupplier.reduce((sum, r) => sum + r.totalMinor, 0)

    expect(report.totalAmountMinor).toBe(supplierTotal)
    expect(report.total).toBe(3)
    expect(report.items).toEqual([
      {
        partyId: anandId,
        partyName: 'Anand Wholesale',
        variantId: riceId,
        itemName: 'Ponni Rice',
        sku: 'RICE',
        unitCode: 'kg',
        quantityMilli: 13_000,
        amountMinor: 30_000 + 14_499
      },
      {
        partyId: balajiId,
        partyName: 'Balaji Traders',
        variantId: soapId,
        itemName: 'Neem Soap',
        sku: 'SOAP',
        unitCode: 'pcs',
        quantityMilli: 5000,
        amountMinor: 11_000
      },
      {
        partyId: anandId,
        partyName: 'Anand Wholesale',
        variantId: soapId,
        itemName: 'Neem Soap',
        sku: 'SOAP',
        unitCode: 'pcs',
        quantityMilli: 4000,
        amountMinor: 8000
      }
    ])
  })

  it('supports partySearch, itemSearch, paging with whole-filter totals, access control and exports', async () => {
    const percentCustomer = createCustomer('100% Fresh Mart')
    const anandId = createSupplier('Anand Wholesale')
    const period = { from: '2026-10-19', to: '2026-10-19' }

    sell(
      IST(2026, 10, 19, 10),
      [
        { variantId: riceId, quantityMilli: 5000, unitPriceMinor: 100_00 },
        { variantId: soapId, quantityMilli: 2000, unitPriceMinor: 50_00 }
      ],
      { customerId: meenaId }
    )
    sell(IST(2026, 10, 19, 11), [
      { variantId: riceId, quantityMilli: 1000, unitPriceMinor: 100_00 }
    ])

    bed.clock.time = IST(2026, 10, 19, 12)
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: anandId,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'AW-1',
      supplierInvoiceDate: null,
      lines: [{ variantId: riceId, quantityMilli: 4000, unitCostMinor: 7500 }],
      post: true
    })

    // partySearch: 'walk' finds walk-in, partial name finds Meena, '%' matches nothing until a name has '%'.
    const walk = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      ...period,
      partySearch: 'walk'
    })
    expect(walk.items.map((r) => r.partyName)).toEqual(['Walk-in customers'])
    expect(walk.total).toBe(1)
    expect(walk.totalAmountMinor).toBe(10_000)

    const partial = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      ...period,
      partySearch: 'eena'
    })
    expect(partial.items.map((r) => [r.partyName, r.itemName])).toEqual([
      ['Meena Stores', 'Ponni Rice'],
      ['Meena Stores', 'Neem Soap']
    ])
    expect(partial.totalAmountMinor).toBe(60_000)

    const literalPercentNone = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      ...period,
      partySearch: '%'
    })
    expect(literalPercentNone.items).toEqual([])
    expect(literalPercentNone.total).toBe(0)
    expect(literalPercentNone.totalAmountMinor).toBe(0)

    sell(
      IST(2026, 10, 19, 13),
      [{ variantId: soapId, quantityMilli: 1000, unitPriceMinor: 50_00 }],
      { customerId: percentCustomer }
    )
    const literalPercentMatch = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      ...period,
      partySearch: '%'
    })
    expect(literalPercentMatch.items.map((r) => r.partyName)).toEqual(['100% Fresh Mart'])
    expect(literalPercentMatch.totalAmountMinor).toBe(5000)

    // itemSearch: valid FTS query and unusable query.
    const riceOnly = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      ...period,
      itemSearch: 'rice'
    })
    expect(riceOnly.items.map((r) => [r.partyName, r.amountMinor])).toEqual([
      ['Meena Stores', 50_000],
      ['Walk-in customers', 10_000]
    ])
    expect(riceOnly.total).toBe(2)
    expect(riceOnly.totalAmountMinor).toBe(60_000)

    const unusable = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      ...period,
      itemSearch: '***'
    })
    expect(unusable).toEqual({
      side: 'sales',
      ...period,
      items: [],
      total: 0,
      totalAmountMinor: 0
    })

    // Paging: total and totalAmountMinor cover all 4 rows matching the filter.
    const page = bed.reportService.partyItems(bed.actor(), {
      side: 'sales',
      ...period,
      offset: 1,
      limit: 2
    })
    expect(page.total).toBe(4)
    expect(page.totalAmountMinor).toBe(75_000)
    expect(page.items.map((r) => [r.partyName, r.itemName])).toEqual([
      ['Meena Stores', 'Neem Soap'],
      ['Walk-in customers', 'Ponni Rice']
    ])

    // Schema checks.
    expect(
      partyItemsReportSchema.safeParse({ side: 'sales', from: '2026-10-20', to: '2026-10-19' })
        .success
    ).toBe(false)
    expect(partyItemsReportSchema.safeParse({ side: 'other', ...period }).success).toBe(false)
    expect(
      reportExportSchema.safeParse({ report: 'party-items', side: 'purchases', ...period }).success
    ).toBe(true)

    // Export CSV for both sides.
    const salesExport = await bed.reportService.exportReport(bed.actor(), {
      report: 'party-items',
      side: 'sales',
      ...period
    })
    expect(salesExport).toEqual({
      status: 'saved',
      fileName: 'items-by-customer_2026-10-19.csv',
      rows: 4
    })
    expect(parseCsvRows(bed.savedFiles.at(-1)!.content)).toEqual([
      ['Customer', 'Item', 'SKU', 'Unit', 'Quantity', 'Amount'],
      ['Meena Stores', 'Ponni Rice', 'RICE', 'kg', '5', '500.00'],
      ['Meena Stores', 'Neem Soap', 'SOAP', 'pcs', '2', '100.00'],
      ['Walk-in customers', 'Ponni Rice', 'RICE', 'kg', '1', '100.00'],
      ['100% Fresh Mart', 'Neem Soap', 'SOAP', 'pcs', '1', '50.00'],
      ['Total', '', '', '', '', '750.00']
    ])

    const purchasesExport = await bed.reportService.exportReport(bed.actor(), {
      report: 'party-items',
      side: 'purchases',
      ...period
    })
    expect(purchasesExport).toEqual({
      status: 'saved',
      fileName: 'items-by-supplier_2026-10-19.csv',
      rows: 1
    })
    expect(parseCsvRows(bed.savedFiles.at(-1)!.content)).toEqual([
      ['Supplier', 'Item', 'SKU', 'Unit', 'Quantity', 'Amount'],
      ['Anand Wholesale', 'Ponni Rice', 'RICE', 'kg', '4', '300.00'],
      ['Total', '', '', '', '', '300.00']
    ])

    // Refused above MAX_EXPORT_ROWS.
    vi.spyOn(ReportRepository.prototype, 'partyItems').mockReturnValueOnce({
      items: [],
      total: MAX_EXPORT_ROWS + 1,
      totalAmountMinor: 0
    })
    expect(
      await rejection(() =>
        bed.reportService.exportReport(bed.actor(), {
          report: 'party-items',
          side: 'sales',
          ...period
        })
      )
    ).toMatchObject({ code: 'VALIDATION_FAILED' })

    // Cashier is refused FORBIDDEN.
    await bed.signInAs('cashier')
    expect(
      await rejection(() => bed.reportService.partyItems(bed.actor(), { side: 'sales', ...period }))
    ).toMatchObject({ code: 'FORBIDDEN' })
  })
})

describe('items by party report (prices exclude tax)', () => {
  const getDb = useMigratedDb()

  it('adds tax on tax-exclusive invoice returns to match refundsBreakdown', async () => {
    const exclBed = await setUpStore(getDb(), { ...TEST_STORE, pricesIncludeTax: false })
    const exclCash = exclBed.paymentService
      .listMethods()
      .find((m) => m.kind === 'cash')!.paymentMethodId
    const itemId = exclBed.productService.create(exclBed.actor(), {
      name: 'Cooking Oil',
      categoryId: null,
      taxClassId: taxClassId(exclBed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sku: 'OIL', sellingPriceMinor: 10_000, mrpMinor: null })]
    }).variants[0]!.variantId
    const custId = exclBed.customerService.create(exclBed.actor(), {
      name: 'Kiran Mart',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId

    exclBed.clock.time = IST(2026, 10, 19, 10)
    // 2 units at 100.00 + 5% tax = 210.00 total.
    const sale = exclBed.salesService.checkout(exclBed.actor(), {
      checkoutKey: 'excl-1',
      customerId: custId,
      lines: [{ variantId: itemId, quantityMilli: 2000, unitPriceMinor: 10_000 }],
      payments: [{ paymentMethodId: exclCash, amountMinor: 21_000 }]
    })
    exclBed.clock.time = IST(2026, 10, 19, 12)
    const lines = [
      {
        saleItemId: sale.lines[0]!.saleItemId,
        quantityMilli: 1000,
        disposition: 'restock' as const
      }
    ]
    const { refundDueMinor } = exclBed.returnService.quoteRefund(exclBed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines
    })
    expect(refundDueMinor).toBe(10_500)
    exclBed.returnService.create(exclBed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines,
      refunds: [{ paymentMethodId: exclCash, amountMinor: refundDueMinor }]
    })

    const period = { from: '2026-10-19', to: '2026-10-19' }
    const report = exclBed.reportService.partyItems(exclBed.actor(), { side: 'sales', ...period })
    const catReport = exclBed.reportService.salesBy(exclBed.actor(), { by: 'category', ...period })
    const expected =
      catReport.rows.reduce((sum, r) => sum + r.billedMinor, 0) -
      catReport.rows.reduce((sum, r) => sum + r.refundsMinor, 0)
    expect(report.totalAmountMinor).toBe(10_500)
    expect(report.totalAmountMinor).toBe(expected)
  })
})
