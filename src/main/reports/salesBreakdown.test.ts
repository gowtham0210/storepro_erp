import { beforeEach, describe, expect, it } from 'vitest'
import { parseCsvRows } from '@shared/csv'
import { reportExportSchema, salesBreakdownSchema } from '@shared/schemas/reports'
import { insertCategory } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M19-14: sales by cashier, by category and by customer. */
describe('sales by cashier, category and customer (M19-14)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let cash: number
  let onAccount: number
  let rice: number
  let soap: number
  let meena: number
  let ravi: number
  let riceSaleToMeena: ReturnType<typeof bed.salesService.checkout>
  let keys = 0
  let ownerName = ''

  const range = { from: '2026-10-19', to: '2026-10-19' }
  const by = (dimension: 'cashier' | 'category' | 'customer') =>
    bed.reportService.salesBy(bed.actor(), { by: dimension, ...range })

  const product = (name: string, categoryId: number | null, priceMinor: number) =>
    bed.productService.create(bed.actor(), {
      name,
      categoryId,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [
        variant({
          sku: name.slice(0, 4).toUpperCase(),
          sellingPriceMinor: priceMinor,
          mrpMinor: null
        })
      ]
    }).variants[0]!.variantId

  const customer = (name: string, allowCredit = false) => {
    const customerId = bed.customerService.create(bed.actor(), {
      name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    if (allowCredit) {
      bed.creditService.setCustomerCredit(bed.actor(), {
        customerId,
        allowCredit: true,
        creditLimitMinor: 50_000_00
      })
    }
    return customerId
  }

  const sell = (
    lines: { variantId: number; quantity: number; priceMinor: number }[],
    customerId: number | undefined,
    payments: { paymentMethodId: number; amountMinor: number }[]
  ) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${++keys}`,
      ...(customerId ? { customerId } : {}),
      lines: lines.map((l) => ({
        variantId: l.variantId,
        quantityMilli: l.quantity * 1000,
        unitPriceMinor: l.priceMinor
      })),
      payments
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: 500_00
    })
    // Whole-rupee rounding, so bills have round-off to account for.
    bed.pricingService.updatePolicy(bed.actor(), {
      roundingMinor: 100,
      maxDiscountBp: 1000,
      minMarginBp: 0
    })
    const grocery = insertCategory(getDb(), 'Grocery')
    const toiletries = insertCategory(getDb(), 'Toiletries')
    rice = product('Ponni Rice', grocery, 105_50)
    soap = product('Neem Soap', toiletries, 210_00)
    meena = customer('Meena Stores', true)
    ravi = customer('Ravi Traders')

    ownerName = getDb().get<{ display_name: string }>(
      'SELECT display_name FROM users WHERE user_id = ?',
      [bed.actor().userId]
    )!.display_name
    // The owner rings up three bills.
    riceSaleToMeena = sell([{ variantId: rice, quantity: 2, priceMinor: 105_50 }], meena, [
      { paymentMethodId: cash, amountMinor: 211_00 }
    ])
    sell([{ variantId: soap, quantity: 1, priceMinor: 210_00 }], undefined, [
      { paymentMethodId: cash, amountMinor: 210_00 }
    ])
    // A voided bill is left out everywhere.
    const gone = sell([{ variantId: rice, quantity: 1, priceMinor: 105_50 }], ravi, [
      { paymentMethodId: cash, amountMinor: 106_00 }
    ])
    bed.salesService.voidSale(bed.actor(), { saleId: gone.saleId, reason: 'Wrong bill' })
    // The owner takes one rice back from Meena's bill.
    bed.returnService.create(bed.actor(), {
      saleId: riceSaleToMeena.saleId,
      reason: null,
      lines: [
        {
          saleItemId: riceSaleToMeena.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock',
          returnReasonCode: null
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 105_50 }]
    })
    // A return with no bill, for Ravi, of soap.
    bed.returnService.createNoInvoice(bed.actor(), {
      customerId: ravi,
      reason: 'No bill',
      lines: [
        {
          variantId: soap,
          quantityMilli: 1000,
          disposition: 'restock',
          creditMinor: 50_00,
          returnReasonCode: null
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 50_00 }]
    })
    // A cashier rings up two more: one on account to Meena, one to a walk-in.
    await bed.signInAs('cashier')
    sell([{ variantId: soap, quantity: 1, priceMinor: 210_00 }], meena, [
      { paymentMethodId: onAccount, amountMinor: 210_00 }
    ])
    sell([{ variantId: rice, quantity: 1, priceMinor: 105_50 }], undefined, [
      { paymentMethodId: cash, amountMinor: 106_00 }
    ])
    await bed.signInAs('manager')
  })

  const sumOf = (rows: ReturnType<typeof by>['rows'], pick: (r: (typeof rows)[number]) => number) =>
    rows.reduce((total, r) => total + pick(r), 0)

  for (const dimension of ['cashier', 'category', 'customer'] as const) {
    it(`adds up to the sales report, by ${dimension}`, () => {
      const sales = bed.reportService.sales(bed.actor(), range).summary
      const report = by(dimension)
      expect(report.totals).toMatchObject({
        billCount: sales.billCount,
        grossMinor: sales.grossMinor,
        discountMinor: sales.discountMinor,
        taxMinor: sales.taxMinor,
        billedMinor: sales.billedMinor,
        refundsMinor: sales.refundsMinor,
        netSalesMinor: sales.netSalesMinor
      })
      // The rows plus any round-off that belongs to whole bills are the totals.
      expect(sumOf(report.rows, (r) => r.billedMinor) + report.unallocatedRoundOffMinor).toBe(
        sales.billedMinor
      )
      expect(sumOf(report.rows, (r) => r.refundsMinor)).toBe(sales.refundsMinor)
      expect(sumOf(report.rows, (r) => r.netSalesMinor) + report.unallocatedRoundOffMinor).toBe(
        sales.netSalesMinor
      )
      expect(sumOf(report.rows, (r) => r.discountMinor)).toBe(sales.discountMinor)
      expect(sumOf(report.rows, (r) => r.taxMinor)).toBe(sales.taxMinor)
    })
  }

  it('splits by cashier, giving a refund to the cashier who processed the return', () => {
    const report = by('cashier')
    expect(report.rows.map((r) => [r.label, r.billCount, r.billedMinor, r.refundsMinor])).toEqual([
      // Most net sales first. The owner billed ₹211 + ₹210 and took back ₹105.50 + ₹50.
      ['cashier', 2, 316_00, 0],
      [ownerName, 2, 421_00, 155_50]
    ])
    expect(report.rows.find((r) => r.label === 'cashier')?.soldOnCreditMinor).toBe(210_00)
    expect(report.unallocatedRoundOffMinor).toBe(0)
  })

  it('splits by category from the bill lines, with round-off on its own', () => {
    const report = by('category')
    expect(
      report.rows.map((r) => [r.label, r.billCount, r.refundsMinor, r.soldOnCreditMinor])
    ).toEqual([
      ['Toiletries', 2, 50_00, null],
      ['Grocery', 2, 105_50, null]
    ])
    // Rounding to the rupee added 50 paise to each of the two ₹211.00-style bills.
    expect(report.unallocatedRoundOffMinor).toBeGreaterThan(0)
    expect(report.totals.soldOnCreditMinor).toBeNull()
  })

  it('splits by customer, with walk-in customers and returns without a bill counted', () => {
    const report = by('customer')
    const row = (label: string) => report.rows.find((r) => r.label === label)!
    expect(row('Meena Stores')).toMatchObject({
      billCount: 2,
      billedMinor: 211_00 + 210_00,
      refundsMinor: 105_50,
      soldOnCreditMinor: 210_00
    })
    expect(row('Walk-in customers')).toMatchObject({ billCount: 2, refundsMinor: 0 })
    // Ravi has no bill left (the only one was voided), but was refunded for a return without one.
    expect(row('Ravi Traders')).toMatchObject({ billCount: 0, billedMinor: 0, refundsMinor: 50_00 })
    expect(row('Ravi Traders').netSalesMinor).toBe(-50_00)
  })

  it('is closed to people who cannot view reports', async () => {
    await bed.signInAs('cashier')
    expect(await rejection(() => by('cashier'))).toMatchObject({ code: 'FORBIDDEN' })
  })

  it('checks what to split by', () => {
    expect(salesBreakdownSchema.safeParse({ by: 'colour', ...range }).success).toBe(false)
    expect(
      reportExportSchema.safeParse({ report: 'sales-by', by: 'category', ...range }).success
    ).toBe(true)
  })

  it('saves each split as CSV with a Total row equal to the sales report', async () => {
    const sales = bed.reportService.sales(bed.actor(), range).summary
    const result = await bed.reportService.exportReport(bed.actor(), {
      report: 'sales-by',
      by: 'category',
      ...range
    })
    expect(result).toMatchObject({ status: 'saved', rows: 2 })
    const file = bed.savedFiles.at(-1)!
    expect(file.suggestedName).toBe('sales-by-category_2026-10-19.csv')
    const rows = parseCsvRows(file.content)
    expect(rows[0]?.[0]).toBe('Category')
    const total = rows.at(-1)!
    expect(total[0]).toBe('Total')
    expect(total[5]).toBe((sales.billedMinor / 100).toFixed(2))
    expect(total[7]).toBe((sales.netSalesMinor / 100).toFixed(2))
    expect(rows.some((r) => r[0] === 'Round-off (belongs to whole bills)')).toBe(true)
  })
})
