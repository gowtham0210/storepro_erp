import { beforeEach, describe, expect, it } from 'vitest'
import type { CustomerListFilter } from '@shared/ipc/contract'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000

describe('Customers list: what is owed and overdue (M17-14)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let onAccount: number
  let cash: number
  let keys = 0
  const ids: Record<string, number> = {}

  const addCustomer = (name: string, allowCredit = true): number => {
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
        creditLimitMinor: 10_000_00
      })
    }
    return customerId
  }

  const sell = (customerId: number, amountMinor: number) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${++keys}`,
      customerId,
      lines: [{ variantId, quantityMilli: (amountMinor / 100) * 1_000, unitPriceMinor: 100 }],
      payments: [{ paymentMethodId: onAccount, amountMinor }]
    }).saleId

  const repay = (customerId: number, amountMinor: number, saleId?: number) =>
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: `rcp-${++keys}`,
      customerId,
      amountMinor,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: null,
      note: null,
      ...(saleId ? { allocations: [{ saleId, amountMinor }] } : {})
    })

  const list = (filter: CustomerListFilter = {}) =>
    bed.customerService
      .list(bed.actor(), filter)
      .items.map((c) => [c.name, c.balanceMinor, c.overdueMinor])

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
    ids.anand = addCustomer('Anand Traders')
    ids.meena = addCustomer('Meena Stores')
    ids.ravi = addCustomer('Ravi Kumar')
    ids.walkIn = addCustomer('Walk-in Regular', false)

    // 40 days ago (2026-09-09): Meena's old invoice, part-paid; Anand's paid in full.
    bed.clock.time -= 40 * DAY_MS
    const old = sell(ids.meena, 1_000_00)
    const anandOld = sell(ids.anand, 300_00)
    bed.clock.time += 40 * DAY_MS
    repay(ids.meena, 400_00, old)
    repay(ids.anand, 300_00, anandOld)
    // Today: a recent invoice for Meena, and Ravi paid in advance.
    sell(ids.meena, 500_00)
    repay(ids.ravi, 200_00)
  })

  it('shows what each customer owes and how much is overdue', () => {
    expect(list()).toEqual([
      ['Anand Traders', 0, 0],
      ['Meena Stores', 1_100_00, 600_00],
      ['Ravi Kumar', -200_00, 0],
      ['Walk-in Regular', 0, 0]
    ])
  })

  it('filters to customers who owe money, or those with overdue invoices', () => {
    expect(list({ dues: 'owes' }).map(([name]) => name)).toEqual(['Meena Stores'])
    expect(list({ dues: 'overdue' }).map(([name]) => name)).toEqual(['Meena Stores'])
    expect(bed.customerService.list(bed.actor(), { dues: 'owes', search: 'ravi' }).total).toBe(0)
  })

  it('follows the store’s overdue days', () => {
    bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: null, overdueDays: 45 })
    expect(list({ dues: 'overdue' })).toEqual([])
    bed.clock.time += 6 * DAY_MS
    expect(list({ dues: 'overdue' })).toEqual([['Meena Stores', 1_100_00, 600_00]])
  })

  it('checks the filter at the channel', async () => {
    const ipc = createRealIpc(bed)
    expect(await ipc.send('customers:list', { dues: 'late' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' }
    })
    const page = await ipc.invoke('customers:list', { dues: 'owes' })
    expect(page.items.map((c) => c.balanceMinor)).toEqual([1_100_00])
  })
})
