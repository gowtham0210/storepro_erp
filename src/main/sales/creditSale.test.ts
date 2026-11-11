import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckoutPaymentInput } from '@shared/ipc/contract'
import type { Actor } from '../auth/access'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M17-07: pay on credit at the counter. */
describe('SalesService: a sale on credit (M17-07)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let meena: number
  let walkInOnly: number
  let cash: number
  let upi: number
  let onAccount: number
  let keys = 0

  /** A ₹1,000.00 bill: 10 soaps at ₹100.00, tax included. */
  const checkout = (
    payments: CheckoutPaymentInput[],
    customerId: number | null = meena,
    actor: Actor = bed.actor(),
    checkoutKey = `sale-${++keys}`
  ) =>
    bed.salesService.checkout(actor, {
      checkoutKey,
      customerId,
      lines: [{ variantId, quantityMilli: 10_000, unitPriceMinor: 100_00 }],
      payments
    })

  const addCustomer = (name: string): number =>
    bed.customerService.create(bed.actor(), {
      name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100_00, mrpMinor: 100_00 })]
    }).variants[0]!.variantId
    meena = addCustomer('Meena Stores')
    walkInOnly = addCustomer('Cash Only')
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId: meena,
      allowCredit: true,
      creditLimitMinor: 5_000_00
    })
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    const id = (kind: string) => methods.find((m) => m.kind === kind)!.paymentMethodId
    cash = id('cash')
    upi = id('upi')
    onAccount = id('credit')
  })

  it('puts the unpaid part of a split bill on the customer’s account, once', () => {
    const sale = checkout([
      { paymentMethodId: cash, amountMinor: 600_00, tenderedMinor: 700_00 },
      { paymentMethodId: onAccount, amountMinor: 400_00 }
    ])
    expect(sale.grandTotalMinor).toBe(1_000_00)
    expect(sale.payments.map((p) => [p.methodName, p.kind, p.amountMinor, p.changeMinor])).toEqual([
      ['Cash', 'cash', 600_00, 100_00],
      ['On account', 'credit', 400_00, 0]
    ])
    expect(customerBalance(getDb(), meena)).toBe(400_00)
    expect(
      getDb().get(
        'SELECT charged_minor, outstanding_minor, payment_status FROM v_customer_invoices WHERE sale_id = ?',
        [sale.saleId]
      )
    ).toEqual({ charged_minor: 400_00, outstanding_minor: 400_00, payment_status: 'unpaid' })

    const entry = bed.audit().findLast((e) => e.action === 'sale.created')
    expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
      invoiceNumber: sale.invoiceNumber,
      onAccount: '₹400.00',
      customer: 'Meena Stores'
    })
  })

  it('can put the whole bill on account, and a repeated checkout records it once', () => {
    const first = checkout(
      [{ paymentMethodId: onAccount, amountMinor: 1_000_00 }],
      meena,
      bed.actor(),
      'same'
    )
    const again = checkout(
      [{ paymentMethodId: onAccount, amountMinor: 1_000_00 }],
      meena,
      bed.actor(),
      'same'
    )
    expect(again.saleId).toBe(first.saleId)
    expect(customerBalance(getDb(), meena)).toBe(1_000_00)
  })

  it('needs a customer, one who is allowed credit', async () => {
    const onAccountOnly = [{ paymentMethodId: onAccount, amountMinor: 1_000_00 }]
    expect((await rejection(() => checkout(onAccountOnly, null))).details).toEqual([
      {
        path: 'payments.0.paymentMethodId',
        message: 'Choose the customer this goes on account for'
      }
    ])
    expect((await rejection(() => checkout(onAccountOnly, walkInOnly))).details).toEqual([
      { path: 'payments.0.paymentMethodId', message: 'Cash Only is not allowed to buy on credit' }
    ])
    expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
  })

  it('takes the amount on account in one line', async () => {
    const twice = await rejection(() =>
      checkout([
        { paymentMethodId: onAccount, amountMinor: 500_00 },
        { paymentMethodId: onAccount, amountMinor: 500_00 }
      ])
    )
    expect(twice.details).toEqual([
      { path: 'payments', message: 'Put the amount on account in one line' }
    ])
  })

  it('needs the credit.sell permission', async () => {
    const actor = bed.actor()
    const without: Actor = {
      ...actor,
      permissions: new Set([...actor.permissions].filter((p) => p !== 'credit.sell'))
    }
    const refused = await rejection(() =>
      checkout([{ paymentMethodId: onAccount, amountMinor: 1_000_00 }], meena, without)
    )
    expect(refused.code).toBe('FORBIDDEN')
    // Cash still works for them.
    expect(
      checkout([{ paymentMethodId: cash, amountMinor: 1_000_00 }], meena, without).saleId
    ).toBeGreaterThan(0)
  })

  it('lets a cashier sell on credit', async () => {
    const ipc = createRealIpc(bed)
    await bed.signInAs('cashier')
    const sale = await ipc.invoke('sales:checkout', {
      checkoutKey: 'counter-1',
      customerId: meena,
      lines: [{ variantId, quantityMilli: 10_000, unitPriceMinor: 100_00 }],
      payments: [
        { paymentMethodId: upi, amountMinor: 250_00, reference: 'UPI-1' },
        { paymentMethodId: onAccount, amountMinor: 750_00 }
      ]
    })
    expect(sale.invoiceNumber).toBeTruthy()
    expect(customerBalance(getDb(), meena)).toBe(750_00)
  })

  it('saves nothing when the audit entry cannot be written', () => {
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => checkout([{ paymentMethodId: onAccount, amountMinor: 1_000_00 }])).toThrow(
      'disk full'
    )
    expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
    expect(customerBalance(getDb(), meena)).toBe(0)
  })

  it('comes off the account when the sale is voided', () => {
    const sale = checkout([{ paymentMethodId: onAccount, amountMinor: 1_000_00 }])
    bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong customer' })
    expect(customerBalance(getDb(), meena)).toBe(0)
  })

  it('is billed and sold, but never counted as money collected', () => {
    checkout([
      { paymentMethodId: cash, amountMinor: 600_00 },
      { paymentMethodId: onAccount, amountMinor: 400_00 }
    ])
    const today = '2026-10-19'
    const { summary } = bed.reportService.sales(bed.actor(), { from: today, to: today })
    expect(summary.billedMinor).toBe(1_000_00)
    expect(summary.collectedMinor).toBe(600_00)
    expect(summary.soldOnCreditMinor).toBe(400_00)
    expect(summary.payments.map((p) => p.kind)).toEqual(['cash'])
  })
})
