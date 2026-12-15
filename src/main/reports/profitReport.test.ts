import { beforeEach, describe, expect, it } from 'vitest'
import { parseCsvRows } from '@shared/csv'
import { marginBp } from '@shared/reports'
import { reportExportSchema } from '@shared/schemas/reports'
import { insertCategory } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M19-12: the profit and margin report. Prices include 5% tax, so a ₹105.00 price is ₹100.00 of
 * sales before tax and ₹5.00 of tax, which keeps the figures easy to check by hand.
 */
describe('profit and margin report (M19-12)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let cash: number
  let rice: number
  let soap: number
  let loose: number
  let riceSale: ReturnType<typeof bed.salesService.checkout>

  const range = { from: '2026-10-19', to: '2026-10-19' }
  const report = () => bed.reportService.profit(bed.actor(), range)

  const product = (name: string, categoryId: number, priceMinor: number, cost: number | null) =>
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
          mrpMinor: null,
          costPriceMinor: cost
        })
      ]
    }).variants[0]!.variantId

  const sell = (variantId: number, quantity: number, priceMinor: number, key: string) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: key,
      lines: [{ variantId, quantityMilli: quantity * 1000, unitPriceMinor: priceMinor }],
      payments: [{ paymentMethodId: cash, amountMinor: quantity * priceMinor }]
    })

  const giveBack = (disposition: 'restock' | 'write_off') =>
    bed.returnService.create(bed.actor(), {
      saleId: riceSale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: riceSale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition,
          returnReasonCode: null
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 105_00 }]
    })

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
    rice = product('Ponni Rice', grocery, 105_00, 80_00)
    soap = product('Neem Soap', toiletries, 210_00, 150_00)
    loose = product('Loose Sugar', grocery, 105_00, null)

    riceSale = sell(rice, 4, 105_00, 'rice') // ₹400.00 before tax, cost ₹320.00
    sell(soap, 2, 210_00, 'soap') // ₹400.00 before tax, cost ₹300.00
    sell(loose, 1, 105_00, 'loose') // ₹100.00 before tax, no cost price
    const gone = sell(rice, 1, 105_00, 'gone')
    bed.salesService.voidSale(bed.actor(), { saleId: gone.saleId, reason: 'Wrong bill' })
    giveBack('restock') // takes off ₹100.00 of sales and ₹80.00 of cost
    giveBack('write_off') // takes off ₹100.00 of sales; the ₹80.00 cost stays
    bed.returnService.createNoInvoice(bed.actor(), {
      customerId: null,
      reason: 'No bill',
      lines: [
        {
          variantId: soap,
          quantityMilli: 1000,
          disposition: 'quarantine',
          creditMinor: 50_00,
          returnReasonCode: null
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 50_00 }]
    })
  })

  it('works out sales before tax, cost, profit and margin, leaving out voided bills', () => {
    expect(report().summary).toEqual({
      revenueMinor: 650_00,
      costedRevenueMinor: 600_00,
      uncostedRevenueMinor: 50_00,
      costMinor: 540_00,
      profitMinor: 60_00,
      marginBp: 1000
    })
  })

  it('keeps sales with no cost price out of profit and margin', () => {
    const grocery = report().byCategory.find((g) => g.label === 'Grocery')!
    // Rice: ₹400 - 2 returns = ₹200 costed, cost ₹240; sugar: ₹100 with no cost.
    expect(grocery).toMatchObject({
      revenueMinor: 300_00,
      costedRevenueMinor: 200_00,
      uncostedRevenueMinor: 100_00,
      costMinor: 240_00,
      profitMinor: -40_00
    })
    expect(grocery.marginBp).toBe(-2000)
  })

  it('groups by category and by item, most profit first', () => {
    const r = report()
    expect(r.byCategory.map((g) => [g.label, g.profitMinor])).toEqual([
      ['Toiletries', 100_00],
      ['Grocery', -40_00]
    ])
    expect(r.byProduct.map((g) => [g.label, g.profitMinor, g.marginBp])).toEqual([
      ['Neem Soap (NEEM)', 100_00, 2500],
      ['Loose Sugar (LOOS)', 0, null],
      ['Ponni Rice (PONN)', -40_00, -2000]
    ])
  })

  it('has a row for every day, and the days add up to the period', () => {
    const wide = bed.reportService.profit(bed.actor(), { from: '2026-10-17', to: '2026-10-19' })
    expect(wide.days.map((d) => d.key)).toEqual(['2026-10-17', '2026-10-18', '2026-10-19'])
    expect(wide.days[0]).toMatchObject({ revenueMinor: 0, profitMinor: 0, marginBp: null })
    expect(wide.days.reduce((sum, d) => sum + d.revenueMinor, 0)).toBe(wide.summary.revenueMinor)
    expect(wide.days.reduce((sum, d) => sum + d.profitMinor, 0)).toBe(wide.summary.profitMinor)
  })

  it('does not rewrite past profit when a cost price changes later', () => {
    const before = report().summary
    getDb().run('UPDATE product_variants SET cost_price_minor = ? WHERE variant_id = ?', [
      99_00,
      rice
    ])
    expect(report().summary).toEqual(before)
  })

  it('agrees with the sales report once tax and round-off are taken out', () => {
    const sales = bed.reportService.sales(bed.actor(), range).summary
    expect(report().summary.revenueMinor).toBe(
      sales.billedMinor -
        sales.roundOffMinor -
        sales.taxMinor -
        (sales.refundsMinor - sales.refundedTaxMinor)
    )
  })

  it('is closed to people without report.profit', async () => {
    await bed.signInAs('cashier')
    expect(await rejection(() => bed.reportService.profit(bed.actor(), range))).toMatchObject({
      code: 'FORBIDDEN'
    })
  })

  it('works out margin in basis points, rounding half up', () => {
    expect(marginBp(1, 3)).toBe(3333)
    expect(marginBp(2, 3)).toBe(6667)
    expect(marginBp(-1, 8)).toBe(-1250)
    expect(marginBp(5, 0)).toBeNull()
  })

  it('saves the report as CSV with the same totals', async () => {
    expect(reportExportSchema.safeParse({ report: 'profit', ...range }).success).toBe(true)
    const result = await bed.reportService.exportReport(bed.actor(), { report: 'profit', ...range })
    expect(result).toMatchObject({ status: 'saved', rows: 3 })
    const file = bed.savedFiles.at(-1)!
    expect(file.suggestedName).toBe('profit_2026-10-19.csv')
    const rows = parseCsvRows(file.content)
    expect(rows[0]).toEqual([
      'Date',
      'Sales before tax',
      'Cost of goods sold',
      'Profit',
      'Margin %',
      'Sales with no cost price'
    ])
    expect(rows).toContainEqual(['Total', '650.00', '540.00', '60.00', '10.00', '50.00'])
    expect(rows).toContainEqual(['Toiletries', '350.00', '300.00', '100.00', '25.00', '-50.00'])
  })
  it('works out what one bill earned from the cost recorded when it was sold (M11-22)', () => {
    // 4 rice at ₹105.00 with 5% tax included: ₹400.00 before tax, cost 4 × ₹80.00 = ₹320.00.
    expect(bed.reportService.saleProfit(bed.actor(), riceSale.saleId)).toEqual({
      revenueMinor: 400_00,
      costedRevenueMinor: 400_00,
      costMinor: 320_00,
      profitMinor: 80_00,
      uncostedLines: 0
    })
    const noCost = sell(loose, 1, 105_00, 'loose-2')
    expect(bed.reportService.saleProfit(bed.actor(), noCost.saleId)).toMatchObject({
      revenueMinor: 100_00,
      costedRevenueMinor: 0,
      profitMinor: 0,
      uncostedLines: 1
    })
  })

  it('shows the profit of each bill, a return against its own bill, and the least profit first (M19-23)', () => {
    const bills = report().byBill
    const rice = bills.find((b) => b.label === riceSale.invoiceNumber)!
    // 4 rice: ₹400.00 before tax, cost ₹320.00; the two returns take off ₹100.00 each of sales and
    // ₹80.00 of cost once (restock). Net: sales ₹200.00, cost ₹240.00.
    expect(rice.revenueMinor).toBe(200_00)
    expect(rice.costMinor).toBe(240_00)
    expect(rice.profitMinor).toBe(-40_00)
    expect(bills[0]!.label).toBe(riceSale.invoiceNumber)
    expect(bills.some((b) => b.label === 'Returns without an invoice')).toBe(true)
    // Bills add up to the whole period.
    expect(bills.reduce((n, b) => n + b.revenueMinor, 0)).toBe(report().summary.revenueMinor)
    expect(bills.reduce((n, b) => n + b.profitMinor, 0)).toBe(report().summary.profitMinor)
  })

  it('takes the expenses of the period off the profit, voided ones left out (M19-24)', async () => {
    const categories = bed.expenseService.listCategories(bed.actor())
    const rent = categories.find((c) => c.name === 'Rent')!.expenseCategoryId
    const power = categories.find((c) => c.name === 'Electricity')!.expenseCategoryId
    const add = (categoryId: number, date: string, amountMinor: number) =>
      bed.expenseService.record(bed.actor(), {
        expenseCategoryId: categoryId,
        expenseDate: date,
        amountMinor,
        paymentMethodId: cash,
        description: null
      })
    add(rent, '2026-10-19', 20_00)
    add(power, '2026-10-19', 5_00)
    add(rent, '2026-10-20', 999_00) // outside the period
    const gone = add(power, '2026-10-19', 70_00)
    bed.expenseService.setVoided(bed.actor(), { expenseId: gone.expenseId, voided: true })

    const pnl = bed.reportService.profitAndLoss(bed.actor(), range)
    const profit = report().summary

    expect(pnl.grossProfitMinor).toBe(profit.profitMinor)
    expect(pnl.salesMinor).toBe(profit.revenueMinor)
    expect(pnl.expensesMinor).toBe(25_00)
    expect(pnl.expenses.map((e) => [e.name, e.totalMinor])).toEqual([
      ['Rent', 20_00],
      ['Electricity', 5_00]
    ])
    expect(pnl.netProfitMinor).toBe(profit.profitMinor - 25_00)

    const result = await bed.reportService.exportReport(bed.actor(), {
      report: 'profit-and-loss',
      ...range
    })
    expect(result).toMatchObject({ status: 'saved' })
    const rows = parseCsvRows(bed.savedFiles.at(-1)!.content)
    expect(rows).toContainEqual(['Total expenses', '-25.00'])
    expect(rows.at(-1)).toEqual(['Net profit', ((profit.profitMinor - 25_00) / 100).toFixed(2)])
  })

  it('is closed to people without report.profit', async () => {
    await bed.signInAs('cashier')
    expect(
      await rejection(() => bed.reportService.profitAndLoss(bed.actor(), range))
    ).toMatchObject({
      code: 'FORBIDDEN'
    })
  })
})
