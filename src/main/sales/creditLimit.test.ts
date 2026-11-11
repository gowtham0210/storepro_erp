import { beforeEach, describe, expect, it } from 'vitest'
import { OWNER } from '../auth/test/testbed'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M17-08: the credit limit at checkout, and the balance and headroom shown on the bill. */
describe('SalesService: the credit limit at checkout (M17-08)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let meena: number
  let onAccount: number
  let keys = 0

  /** Puts `amountMinor` on Meena's account: soaps at ₹1.00 each, all on account. */
  const sell = (amountMinor: number, actor = bed.actor()) =>
    bed.salesService.checkout(actor, {
      checkoutKey: `sale-${++keys}`,
      customerId: meena,
      lines: [{ variantId, quantityMilli: (amountMinor / 100) * 1_000, unitPriceMinor: 100 }],
      payments: [{ paymentMethodId: onAccount, amountMinor }]
    })
  const status = () => bed.creditService.getCreditStatus(bed.actor(), { customerId: meena })
  const allow = (creditLimitMinor: number | null) =>
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId: meena,
      allowCredit: true,
      creditLimitMinor
    })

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
    allow(1_000_00)
    onAccount = bed.paymentService
      .listMethods({ includeCredit: true })
      .find((m) => m.kind === 'credit')!.paymentMethodId
  })

  it('shows what is owed and how much more is allowed', () => {
    expect(status()).toEqual({
      customerId: meena,
      allowCredit: true,
      limitMinor: 1_000_00,
      usesDefaultLimit: false,
      balanceMinor: 0,
      availableMinor: 1_000_00
    })
    sell(300_00)
    expect(status()).toMatchObject({ balanceMinor: 300_00, availableMinor: 700_00 })
  })

  it('allows a sale up to the limit, counting what is already owed', async () => {
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId: meena,
      amountMinor: 400_00,
      asOfDate: '2026-10-01'
    })
    await bed.signInAs('cashier')
    sell(600_00)
    expect(customerBalance(getDb(), meena)).toBe(1_000_00)
    expect(status().availableMinor).toBe(0)
  })

  it('stops a cashier going over the limit, and lets a manager approve it', async () => {
    sell(800_00)
    const ipc = createRealIpc(bed)
    await bed.signInAs('cashier')
    const request = {
      checkoutKey: 'over-1',
      customerId: meena,
      lines: [{ variantId, quantityMilli: 300_000, unitPriceMinor: 100 }],
      payments: [{ paymentMethodId: onAccount, amountMinor: 300_00 }]
    }
    const refused = await ipc.send('sales:checkout', request)
    expect(refused).toMatchObject({
      ok: false,
      error: {
        code: 'FORBIDDEN',
        message:
          'This takes Meena Stores to ₹1,100.00, over their credit limit of ₹1,000.00. A manager must approve.',
        details: { permission: 'credit.override', overridable: true }
      }
    })
    expect(customerBalance(getDb(), meena)).toBe(800_00)

    const approval = await ipc.invoke('auth:approve-override', {
      permission: 'credit.override',
      username: OWNER.username,
      password: OWNER.password
    })
    await ipc.invoke('sales:checkout', { ...request, overrideId: approval.overrideId })
    expect(customerBalance(getDb(), meena)).toBe(1_100_00)
    const entry = bed.audit().findLast((e) => e.action === 'sale.created')
    expect(entry?.approved_by_user_id).toBe(1)
    expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
      onAccount: '₹300.00',
      creditLimit: '₹1,000.00',
      balanceAfter: '₹1,100.00'
    })
    // Over the limit, nothing more is available, never a negative amount.
    expect(status()).toMatchObject({ balanceMinor: 1_100_00, availableMinor: 0 })
  })

  it('lets a manager go over the limit directly, and records the limit', () => {
    sell(1_500_00)
    expect(customerBalance(getDb(), meena)).toBe(1_500_00)
    expect(
      JSON.parse(bed.audit().findLast((e) => e.action === 'sale.created')?.details ?? '{}')
    ).toMatchObject({ creditLimit: '₹1,000.00', balanceAfter: '₹1,500.00' })
  })

  it('uses the store default limit when the customer has none of their own', async () => {
    bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: 500_00, overdueDays: 30 })
    allow(null)
    expect(status()).toMatchObject({ limitMinor: 500_00, usesDefaultLimit: true })
    await bed.signInAs('cashier')
    sell(500_00)
    expect((await rejection(() => sell(100))).code).toBe('FORBIDDEN')
  })

  it('counts credit held for the customer as room to spend', async () => {
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId: meena,
      amountMinor: -200_00,
      asOfDate: '2026-10-01'
    })
    expect(status()).toMatchObject({ balanceMinor: -200_00, availableMinor: 1_200_00 })
    await bed.signInAs('cashier')
    sell(1_200_00)
    expect(customerBalance(getDb(), meena)).toBe(1_000_00)
  })

  it('refuses a customer allowed credit with no limit at all', async () => {
    // Only possible if the data were changed outside the app; the check still holds.
    getDb().run('UPDATE customers SET credit_limit_minor = NULL WHERE customer_id = ?', [meena])
    const refused = await rejection(() => sell(100_00))
    expect(refused.details).toEqual([
      {
        path: 'payments.0.paymentMethodId',
        message: 'Meena Stores has no credit limit. Set one in Customers first.'
      }
    ])
  })
})
