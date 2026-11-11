import { beforeEach, describe, expect, it } from 'vitest'
import { creditRemindersSchema } from '@shared/schemas/reports'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000

describe('ReportService: the credit reminder list (M17-16)', () => {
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

  const reminders = (olderThanDays = 30) =>
    bed.reportService.creditReminders(bed.actor(), { olderThanDays })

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

    // Meena: ₹2,000 opening balance from go-live (2026-08-01), and ₹500 sold 45 days ago.
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId: meena,
      amountMinor: 2_000_00,
      asOfDate: '2026-08-01'
    })
    bed.clock.time -= 45 * DAY_MS
    sell(meena, 500_00)
    sell(ravi, 1_000_00)
    bed.clock.time += 45 * DAY_MS
    // Today: Meena buys ₹700 more and repays ₹1,000; Ravi repays in full; Anand buys today only.
    sell(meena, 700_00)
    repay(meena, 1_000_00)
    repay(ravi, 1_000_00)
    sell(anand, 300_00)
  })

  it('lists who has owed money for longer, most first, with what is recent left out', () => {
    const report = reminders()
    expect(report.asOf).toBe('2026-10-19')
    expect(report.items).toEqual([
      {
        customerId: meena,
        name: 'Meena Stores',
        phone: '9840012345',
        email: null,
        // Owes 2,000 + 500 + 700 - 1,000; the repayment settled the oldest money first.
        balanceMinor: 2_200_00,
        olderMinor: 1_500_00,
        lastRepaymentOn: '2026-10-19',
        lastSaleOnAccountOn: '2026-10-19'
      }
    ])
    expect([report.totalOwedMinor, report.totalOlderMinor]).toEqual([2_200_00, 1_500_00])
  })

  it('follows the number of days chosen', () => {
    expect(reminders(60).items.map((r) => [r.name, r.olderMinor])).toEqual([
      ['Meena Stores', 1_000_00]
    ])
    expect(reminders(100).items).toEqual([])
    expect(reminders(1).items.map((r) => r.name)).toEqual(['Meena Stores'])
  })

  it('saves the list as CSV', async () => {
    const result = await bed.reportService.exportReport(bed.actor(), {
      report: 'credit-reminders',
      olderThanDays: 30
    })
    expect(result).toMatchObject({ status: 'saved', rows: 1 })
    const file = bed.savedFiles.at(-1)!
    expect(file.suggestedName).toBe('credit-reminders_2026-10-19.csv')
    expect(file.content).toContain(
      'Customer,Phone,Email,Owes,Owed for more than 30 days,Last repayment,Last sale on account'
    )
    expect(file.content).toContain('Meena Stores,9840012345,,2200.00,1500.00,2026-10-19,2026-10-19')
  })

  it('checks the days, and who may see it', async () => {
    const result = creditRemindersSchema.safeParse({ olderThanDays: 0 })
    expect(result.success ? [] : result.error.issues.map((i) => i.message)).toEqual([
      'Enter at least 1 day'
    ])
    await bed.signInAs('cashier')
    expect((await rejection(() => reminders())).code).toBe('FORBIDDEN')
    await bed.signInAs('manager')
    expect(reminders().items).toHaveLength(1)
  })
})
