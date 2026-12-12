import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

/** The store is in India (IST, UTC+5:30). */
const IST = (y: number, m: number, d: number, h: number, min = 0) =>
  Date.UTC(y, m - 1, d, h, min) - 330 * 60_000

describe('sales by hour', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let rice: number
  let cash: number

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    rice = bed.productService.create(actor, {
      name: 'Rice',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'RICE', sellingPriceMinor: 100_00, mrpMinor: null })]
    }).variants[0]!.variantId
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: rice, quantityDeltaMilli: 100_000 }]
    })
  })

  it('counts bills in the hour they were made at the store, with all 24 hours present', () => {
    const actor = bed.actor()
    const sell = (key: string, at: number, quantity: number) => {
      bed.clock.time = at
      return bed.salesService.checkout(actor, {
        checkoutKey: key,
        lines: [{ variantId: rice, quantityMilli: quantity, unitPriceMinor: 100_00 }],
        payments: [{ paymentMethodId: cash, amountMinor: 100_00 * (quantity / 1000) }]
      })
    }
    sell('a', IST(2026, 10, 19, 10, 5), 1000)
    sell('b', IST(2026, 10, 19, 10, 50), 2000)
    sell('c', IST(2026, 10, 19, 18, 0), 1000)
    sell('d', IST(2026, 10, 20, 0, 30), 1000) // the next store day: outside the period

    const report = bed.reportService.salesByHour(actor, { from: '2026-10-19', to: '2026-10-19' })
    expect(report.hours).toHaveLength(24)
    expect(report.hours[10]).toEqual({ hour: 10, billCount: 2, billedMinor: 300_00 })
    expect(report.hours[18]).toEqual({ hour: 18, billCount: 1, billedMinor: 100_00 })
    expect(report.hours.reduce((s, h) => s + h.billCount, 0)).toBe(3)
    expect(report.hours[0]?.billCount).toBe(0)
  })
})
