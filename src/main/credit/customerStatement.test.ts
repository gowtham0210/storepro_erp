import { beforeEach, describe, expect, it } from 'vitest'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000

describe('CreditService: the customer account statement (M17-13)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let meena: number
  let cash: number
  let onAccount: number
  let keys = 0

  /** Soaps at ₹1.00, all on account. */
  const sell = (amountMinor: number) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${++keys}`,
      customerId: meena,
      lines: [{ variantId, quantityMilli: (amountMinor / 100) * 1_000, unitPriceMinor: 100 }],
      payments: [{ paymentMethodId: onAccount, amountMinor }]
    })

  const statement = (range: { from?: string; to?: string } = {}) =>
    bed.creditService.getStatement(bed.actor(), { customerId: meena, ...range })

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
    meena = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId: meena,
      allowCredit: true,
      creditLimitMinor: 10_000_00
    })
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId

    // The account, oldest first. The test clock starts at 2026-10-19.
    bed.clock.time -= 10 * DAY_MS // 2026-10-09
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId: meena,
      amountMinor: 250_00,
      asOfDate: '2026-10-01'
    })
    const first = sell(1_000_00)
    bed.clock.time += 3 * DAY_MS // 2026-10-12
    bed.returnService.create(bed.actor(), {
      saleId: first.saleId,
      reason: null,
      lines: [
        { saleItemId: first.lines[0]!.saleItemId, quantityMilli: 100_000, disposition: 'restock' }
      ],
      refunds: [{ paymentMethodId: onAccount, amountMinor: 100_00 }]
    })
    bed.clock.time += 3 * DAY_MS // 2026-10-15
    const wrong = bed.creditService.recordRepayment(bed.actor(), {
      requestKey: 'rcp-wrong',
      customerId: meena,
      amountMinor: 900_00,
      paymentMethodId: cash,
      receivedOn: '2026-10-15',
      reference: 'R-77',
      note: null
    }).receipt
    bed.clock.time += 60_000
    bed.creditService.reverseRepayment(bed.actor(), {
      customerReceiptId: wrong.customerReceiptId,
      reason: 'Wrong amount'
    })
    bed.clock.time += 60_000
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: 'rcp-right',
      customerId: meena,
      amountMinor: 500_00,
      paymentMethodId: cash,
      receivedOn: '2026-10-15',
      reference: null,
      note: 'Part payment'
    })
    bed.clock.time += 4 * DAY_MS // 2026-10-19
    const voided = sell(300_00)
    bed.clock.time += 60_000
    bed.salesService.voidSale(bed.actor(), { saleId: voided.saleId, reason: 'Wrong customer' })
  })

  it('lists every entry with the balance after it, ending at the account balance', () => {
    const result = statement()
    expect(result.closingBalanceMinor).toBe(customerBalance(getDb(), meena))
    expect(
      result.entries.map((e) => [
        e.date,
        e.kind,
        e.of,
        e.documentNumber,
        e.methodName,
        e.note,
        e.reversed,
        e.amountMinor,
        e.balanceMinor
      ])
    ).toEqual([
      ['2026-10-01', 'opening', 'opening', null, null, null, false, 250_00, 250_00],
      ['2026-10-09', 'sale', 'sale', 'INV000001', null, null, false, 1_000_00, 1_250_00],
      ['2026-10-12', 'refund', 'refund', 'CN000001', null, null, false, -100_00, 1_150_00],
      ['2026-10-15', 'repayment', 'repayment', 'RCP000001', 'Cash', null, true, -900_00, 250_00],
      [
        '2026-10-15',
        'reversal',
        'repayment',
        'RCP000001',
        null,
        'Wrong amount',
        false,
        900_00,
        1_150_00
      ],
      [
        '2026-10-15',
        'repayment',
        'repayment',
        'RCP000002',
        'Cash',
        'Part payment',
        false,
        -500_00,
        650_00
      ],
      ['2026-10-19', 'sale', 'sale', 'INV000002', null, null, false, 300_00, 950_00],
      ['2026-10-19', 'void', 'sale', 'INV000002', null, null, false, -300_00, 650_00]
    ])
    expect(result.totals).toEqual({
      soldMinor: 1_000_00,
      refundedMinor: 100_00,
      repaidMinor: 500_00,
      otherMinor: 250_00
    })
    // Lines lead back to what they came from.
    expect(result.entries[2]?.saleId).toBe(result.entries[1]?.saleId)
    expect(result.entries[4]?.customerReceiptId).toBe(result.entries[3]?.customerReceiptId)
  })

  it('brings the earlier balance forward for a date range', () => {
    const result = statement({ from: '2026-10-12', to: '2026-10-15' })
    expect(result.broughtForwardMinor).toBe(1_250_00)
    expect(result.entries.map((e) => e.documentNumber)).toEqual([
      'CN000001',
      'RCP000001',
      'RCP000001',
      'RCP000002'
    ])
    const { broughtForwardMinor: start, totals: t } = result
    expect(start + t.soldMinor - t.refundedMinor - t.repaidMinor + t.otherMinor).toBe(
      result.closingBalanceMinor
    )
    expect(statement({ from: '2026-10-16', to: '2026-10-18' })).toMatchObject({
      entries: [],
      broughtForwardMinor: 650_00,
      closingBalanceMinor: 650_00
    })
  })

  it('checks the range and who may see it', async () => {
    expect(
      (await rejection(() => statement({ from: '2026-10-15', to: '2026-10-10' }))).details
    ).toEqual([{ path: 'to', message: 'The end date is before the start date' }])
    await bed.signInAs('cashier')
    expect(statement().closingBalanceMinor).toBe(650_00)
    await bed.signInAs('inventory_operator')
    expect((await rejection(() => statement())).code).toBe('FORBIDDEN')
  })
})
