import { beforeEach, describe, expect, it } from 'vitest'
import type { SupplierListFilter } from '@shared/ipc/contract'
import { insertGoodsReceipt, insertProduct, insertTaxClass } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { setUpStore } from '../test/store'

describe('Supplier list: what is owed and overdue (M15-17)', () => {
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

  const bill = (supplierId: number, amountMinor: number, dueDate?: string): number =>
    insertGoodsReceipt(getDb(), {
      receiptNumber: `GRN-T${++receipts}`,
      supplierId,
      userId: bed.actor().userId,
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

  const list = (filter: SupplierListFilter = {}) =>
    bed.supplierService
      .list(bed.actor(), filter)
      .items.map((s) => [s.name, s.balanceMinor, s.overdueMinor])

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

    // Anand: one bill overdue and part-paid, one not yet due.
    const late = bill(ids.anand, 5_000_00, '2026-10-10')
    pay(ids.anand, 1_500_00, late)
    bill(ids.anand, 2_000_00, '2026-10-30')
    // Balaji: due today, so not overdue yet; and a bill with no due date.
    bill(ids.balaji, 800_00, '2026-10-19')
    bill(ids.balaji, 200_00)
    // Cauvery: paid in advance. Its overdue bill is fully paid.
    const paid = bill(ids.cauvery, 300_00, '2026-10-01')
    pay(ids.cauvery, 300_00, paid)
    pay(ids.cauvery, 700_00)
    // Durga: nothing yet.
  })

  it('shows each supplier’s balance and the amount overdue', () => {
    expect(list()).toEqual([
      ['Anand Wholesale', 5_500_00, 3_500_00],
      ['Cauvery Oils', -700_00, 0],
      ['Durga Agencies', 0, 0],
      ['Sri Balaji Traders', 1_000_00, 0]
    ])
  })

  it('filters to suppliers the store owes, or those with overdue bills', () => {
    expect(list({ dues: 'owed' }).map(([name]) => name)).toEqual([
      'Anand Wholesale',
      'Sri Balaji Traders'
    ])
    const overdue = bed.supplierService.list(bed.actor(), { dues: 'overdue' })
    expect(overdue.total).toBe(1)
    expect(overdue.items.map((s) => s.name)).toEqual(['Anand Wholesale'])

    // The filter works with search and paging.
    expect(list({ dues: 'owed', search: 'balaji' }).map(([name]) => name)).toEqual([
      'Sri Balaji Traders'
    ])
    const page = bed.supplierService.list(bed.actor(), { dues: 'owed', limit: 1, offset: 1 })
    expect([page.total, page.items.map((s) => s.name)]).toEqual([2, ['Sri Balaji Traders']])
  })

  it('counts a bill as overdue from the day after its due date', () => {
    bed.clock.time += 24 * 60 * 60 * 1000 // 2026-10-20
    expect(list({ dues: 'overdue' })).toEqual([
      ['Anand Wholesale', 5_500_00, 3_500_00],
      ['Sri Balaji Traders', 1_000_00, 800_00]
    ])
  })

  it('checks the filter at the channel', async () => {
    const ipc = createRealIpc(bed)
    expect(await ipc.send('suppliers:list', { dues: 'late' })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED' }
    })
    const page = await ipc.invoke('suppliers:list', { dues: 'overdue' })
    expect(page.items.map((s) => s.overdueMinor)).toEqual([3_500_00])
  })
})
