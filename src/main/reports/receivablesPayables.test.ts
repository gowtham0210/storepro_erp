import { beforeEach, describe, expect, it } from 'vitest'
import { insertGoodsReceipt, insertProduct, insertTaxClass } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000

describe('ReportService: money owed to the store (M19-10)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let onAccount: number
  let cash: number
  let keys = 0

  const addCustomer = (name: string, phone: string | null = null): number => {
    const customerId = bed.customerService.create(bed.actor(), {
      name,
      phone,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId,
      allowCredit: true,
      creditLimitMinor: 50_000_00
    })
    return customerId
  }

  const sell = (customerId: number, amountMinor: number) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${++keys}`,
      customerId,
      lines: [{ variantId, quantityMilli: (amountMinor / 100) * 1_000, unitPriceMinor: 100 }],
      payments: [{ paymentMethodId: onAccount, amountMinor }]
    })

  const repay = (customerId: number, amountMinor: number) =>
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: `rcp-${++keys}`,
      customerId,
      amountMinor,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: null,
      note: null
    })

  let meena: number
  let ravi: number
  let anand: number

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100, mrpMinor: 100 })]
    }).variants[0]!.variantId
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    meena = addCustomer('Meena Stores', '9840012345')
    ravi = addCustomer('Ravi Kumar')
    anand = addCustomer('Anand Traders')

    // Meena: ₹2,000 opening balance (80 days ago), ₹500 sold 45 days ago, ₹700 today,
    // and a ₹1,000 repayment today.
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId: meena,
      amountMinor: 2_000_00,
      asOfDate: '2026-08-01'
    })
    bed.clock.time -= 45 * DAY_MS
    sell(meena, 500_00)
    sell(ravi, 1_000_00)
    bed.clock.time += 45 * DAY_MS
    sell(meena, 700_00)
    repay(meena, 1_000_00)
    repay(ravi, 1_000_00)
    sell(anand, 300_00)
  })

  it('lists who owes, largest first, with each balance split by age', () => {
    const report = bed.reportService.receivables(bed.actor())
    expect(report.asOf).toBe('2026-10-19')
    expect(report.items.map((r) => [r.name, r.balanceMinor])).toEqual([
      ['Meena Stores', 2_200_00],
      ['Anand Traders', 300_00]
    ])
    // The repayment settled Meena's oldest money (the opening balance) first.
    expect(report.items[0]).toMatchObject({
      customerId: meena,
      phone: '9840012345',
      ageing: { days0to30: 700_00, days31to60: 500_00, days61to90: 1_000_00, over90: 0 },
      lastRepaymentOn: '2026-10-19'
    })
    expect(report.items[1]?.ageing).toEqual({
      days0to30: 300_00,
      days31to60: 0,
      days61to90: 0,
      over90: 0
    })
    expect(report.items[1]?.lastRepaymentOn).toBeNull()
  })

  it('leaves out a customer who has paid in full, and adds up to the total owed', () => {
    const report = bed.reportService.receivables(bed.actor())
    expect(report.items.map((r) => r.customerId)).not.toContain(ravi)
    expect(report.totalOwedMinor).toBe(2_500_00)
    expect(report.ageing).toEqual({
      days0to30: 1_000_00,
      days31to60: 500_00,
      days61to90: 1_000_00,
      over90: 0
    })
    for (const row of report.items) {
      expect(
        row.ageing.days0to30 + row.ageing.days31to60 + row.ageing.days61to90 + row.ageing.over90
      ).toBe(row.balanceMinor)
    }
  })

  it('shows money paid ahead on its own, not taken off what is owed', () => {
    repay(ravi, 400_00)
    const report = bed.reportService.receivables(bed.actor())
    expect(report.advancesMinor).toBe(400_00)
    expect(report.totalOwedMinor).toBe(2_500_00)
  })

  it('moves money into an older group as days pass', () => {
    bed.clock.time += 20 * DAY_MS
    const report = bed.reportService.receivables(bed.actor())
    // Today's ₹700 + ₹300 are now 20 days old; the ₹500 is 65 days; the opening balance 100.
    expect(report.ageing).toEqual({
      days0to30: 1_000_00,
      days31to60: 0,
      days61to90: 500_00,
      over90: 1_000_00
    })
  })

  it('is for people who can view reports and customers', async () => {
    await bed.signInAs('cashier')
    expect(await rejection(() => bed.reportService.receivables(bed.actor()))).toMatchObject({
      code: 'FORBIDDEN'
    })
  })

  it('saves the list as CSV, with the same totals', async () => {
    const result = await bed.reportService.exportReport(bed.actor(), { report: 'receivables' })
    expect(result).toMatchObject({ status: 'saved', rows: 2 })
    const file = bed.savedFiles.at(-1)!
    expect(file.suggestedName).toBe('receivables_2026-10-19.csv')
    expect(file.content).toContain(
      'Customer,Phone,Owes,0–30 days,31–60 days,61–90 days,Over 90 days,Last repayment'
    )
    expect(file.content).toContain(
      'Meena Stores,9840012345,2200.00,700.00,500.00,1000.00,0.00,2026-10-19'
    )
    expect(file.content).toContain('Total,,2500.00,1000.00,500.00,1000.00,0.00,')
  })
})

describe('ReportService: money the store owes (M19-11)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let receipts = 0
  const ids: Record<string, number> = {}

  const addSupplier = (name: string): number =>
    bed.supplierService.create(bed.actor(), {
      name,
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId

  const bill = (supplierId: number, amountMinor: number, daysAgo: number, dueDate?: string) =>
    insertGoodsReceipt(getDb(), {
      receiptNumber: `GRN-T${++receipts}`,
      supplierId,
      userId: bed.actor().userId,
      postedAt: bed.clock.time - daysAgo * DAY_MS,
      ...(dueDate ? { paymentDueDate: dueDate } : {}),
      lines: [{ variantId, quantityMilli: 1_000, unitCostMinor: amountMinor }]
    })

  const pay = (supplierId: number, amountMinor: number, billId?: number) =>
    bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: `key-${supplierId}-${amountMinor}`,
      supplierId,
      amountMinor,
      method: 'cash',
      paidOn: '2026-10-19',
      reference: null,
      note: null,
      ...(billId ? { allocations: [{ goodsReceiptId: billId, amountMinor }] } : {})
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = insertProduct(getDb(), {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(getDb(), 'Test 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    // The test clock is 2026-10-19.
    ids.anand = addSupplier('Anand Wholesale')
    ids.balaji = addSupplier('Sri Balaji Traders')
    ids.cauvery = addSupplier('Cauvery Oils')
    ids.durga = addSupplier('Durga Agencies')

    // Anand: a 40-day-old bill, overdue and part-paid; a new bill not due until the 30th.
    const late = bill(ids.anand, 5_000_00, 40, '2026-10-10')
    pay(ids.anand, 1_500_00, late)
    bill(ids.anand, 2_000_00, 2, '2026-10-30')
    // Balaji: due today and a bill due in 5 days, so both are due this week; a bill with no date.
    bill(ids.balaji, 800_00, 10, '2026-10-19')
    bill(ids.balaji, 600_00, 3, '2026-10-24')
    bill(ids.balaji, 200_00, 1)
    // Cauvery: paid ahead.
    const paid = bill(ids.cauvery, 300_00, 60, '2026-10-01')
    pay(ids.cauvery, 300_00, paid)
    pay(ids.cauvery, 700_00)
  })

  it('shows each supplier’s balance, split by age, with overdue and due this week', () => {
    const report = bed.reportService.payables(bed.actor())
    expect(report.asOf).toBe('2026-10-19')
    expect(report.weekEnd).toBe('2026-10-25')
    expect(
      report.items.map((r) => [r.name, r.balanceMinor, r.overdueMinor, r.dueThisWeekMinor])
    ).toEqual([
      ['Anand Wholesale', 5_500_00, 3_500_00, 0],
      ['Sri Balaji Traders', 1_600_00, 0, 1_400_00]
    ])
    expect(report.items[0]?.ageing).toEqual({
      days0to30: 2_000_00,
      days31to60: 3_500_00,
      days61to90: 0,
      over90: 0
    })
  })

  it('adds up, and keeps money paid ahead on its own', () => {
    const report = bed.reportService.payables(bed.actor())
    expect(report.totalOwedMinor).toBe(7_100_00)
    expect(report.overdueMinor).toBe(3_500_00)
    expect(report.dueThisWeekMinor).toBe(1_400_00)
    expect(report.advancesMinor).toBe(700_00)
    expect(report.ageing).toEqual({
      days0to30: 2_000_00 + 1_600_00,
      days31to60: 3_500_00,
      days61to90: 0,
      over90: 0
    })
  })

  it('never shows more overdue than the account owes', () => {
    // A payment not set against a bill still reduces what is owed.
    pay(ids.anand!, 4_000_00)
    const anand = bed.reportService
      .payables(bed.actor())
      .items.find((r) => r.name === 'Anand Wholesale')
    expect(anand?.balanceMinor).toBe(1_500_00)
    expect(anand?.overdueMinor).toBe(1_500_00)
    expect(anand?.dueThisWeekMinor).toBe(0)
  })

  it('is for people who can view reports and suppliers', async () => {
    await bed.signInAs('cashier')
    expect(await rejection(() => bed.reportService.payables(bed.actor()))).toMatchObject({
      code: 'FORBIDDEN'
    })
  })

  it('saves the list as CSV, with the same totals', async () => {
    const result = await bed.reportService.exportReport(bed.actor(), { report: 'payables' })
    expect(result).toMatchObject({ status: 'saved', rows: 2 })
    const file = bed.savedFiles.at(-1)!
    expect(file.suggestedName).toBe('payables_2026-10-19.csv')
    expect(file.content).toContain(
      'Supplier,We owe,0–30 days,31–60 days,61–90 days,Over 90 days,Overdue,Due this week'
    )
    expect(file.content).toContain('Anand Wholesale,5500.00,2000.00,3500.00,0.00,0.00,3500.00,0.00')
    expect(file.content).toContain('Total,7100.00,3600.00,3500.00,0.00,0.00,3500.00,1400.00')
  })
})
