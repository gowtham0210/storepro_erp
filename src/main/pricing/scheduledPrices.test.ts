import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M10-12 and M10-13: quantity prices, scheduled price changes and the price history. */
describe('quantity prices and scheduled prices (M10-12, M10-13)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  const STANDARD = 1

  const lists = () => bed.priceListService
  const slabs = (...pairs: [number, number][]) =>
    pairs.map(([qty, price]) => ({ minQuantityMilli: qty * 1000, priceMinor: price }))
  const setSlabs = (list: number, ...pairs: [number, number][]) =>
    lists().setQuantityPrices(bed.actor(), {
      priceListId: list,
      variantId: riceId,
      slabs: slabs(...pairs)
    })
  const schedule = (extra = {}) =>
    lists().schedulePrice(bed.actor(), {
      priceListId: STANDARD,
      variantId: riceId,
      priceMinor: 335_00,
      minQuantityMilli: 0,
      from: '2026-11-01',
      ...extra
    })
  const priceFor = (quantity: number, day?: string) => {
    void day
    return bed.priceResolver.forLines(null, [
      { variantId: riceId, quantityMilli: quantity * 1000 }
    ])[0]!
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    riceId = bed.productService.create(bed.actor(), {
      name: 'Ponni Rice 5 kg',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sku: 'RICE', sellingPriceMinor: 320_00, mrpMinor: 350_00 })]
    }).variants[0]!.variantId
  })

  describe('quantity prices', () => {
    it('gives a bigger quantity a lower price, and says which step applied', () => {
      setSlabs(STANDARD, [10, 300_00], [50, 280_00])
      expect(priceFor(1)).toMatchObject({ unitPriceMinor: 320_00, source: 'catalogue' })
      expect(priceFor(9.5)).toMatchObject({ unitPriceMinor: 320_00 })
      expect(priceFor(10)).toMatchObject({
        unitPriceMinor: 300_00,
        source: 'standard_list',
        minQuantityMilli: 10_000
      })
      expect(priceFor(49)).toMatchObject({ unitPriceMinor: 300_00 })
      expect(priceFor(50)).toMatchObject({ unitPriceMinor: 280_00, minQuantityMilli: 50_000 })
    })

    it('replaces the earlier steps, and keeps the removed ones in the history', () => {
      setSlabs(STANDARD, [10, 300_00], [50, 280_00])
      const after = setSlabs(STANDARD, [10, 295_00], [100, 270_00])
      expect(after.map((r) => [r.minQuantityMilli, r.priceMinor])).toEqual([
        [10_000, 295_00],
        [100_000, 270_00]
      ])
      const history = lists().history(bed.actor(), { variantId: riceId })
      const removed = history.filter((h) => h.state === 'removed')
      expect(removed.map((h) => h.minQuantityMilli)).toEqual([50_000])
      expect(priceFor(60)).toMatchObject({ unitPriceMinor: 295_00 })
    })

    it('can take every step away', () => {
      setSlabs(STANDARD, [10, 300_00])
      expect(setSlabs(STANDARD)).toEqual([])
      expect(priceFor(10)).toMatchObject({ source: 'catalogue' })
    })

    it('does not touch the plain price or prices with days', () => {
      lists().addItem(bed.actor(), {
        priceListId: STANDARD,
        variantId: riceId,
        priceMinor: 310_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      lists().addItem(bed.actor(), {
        priceListId: STANDARD,
        variantId: riceId,
        priceMinor: 305_00,
        minQuantityMilli: 5_000,
        validFrom: '2026-10-01',
        validTo: '2026-10-31'
      })
      setSlabs(STANDARD, [10, 300_00])
      const active = lists()
        .items(bed.actor(), { priceListId: STANDARD })
        .items.map((i) => [i.minQuantityMilli, i.priceMinor])
      expect(active).toEqual([
        [0, 310_00],
        [5_000, 305_00],
        [10_000, 300_00]
      ])
    })

    it('refuses a bigger quantity that costs more, or two steps at one quantity', async () => {
      expect((await rejection(() => setSlabs(STANDARD, [10, 330_00]))).message).toMatch(
        /bigger quantity must not cost more/
      )
      expect(
        (await rejection(() => setSlabs(STANDARD, [10, 300_00], [50, 310_00]))).message
      ).toMatch(/bigger quantity must not cost more/)
      expect(
        (await rejection(() => setSlabs(STANDARD, [10, 300_00], [10, 290_00]))).message
      ).toMatch(/same quantity/)
    })

    it('compares with the list’s own plain price when it has one', async () => {
      lists().addItem(bed.actor(), {
        priceListId: STANDARD,
        variantId: riceId,
        priceMinor: 300_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      // 310 is under the catalogue price but over this list's own price.
      expect((await rejection(() => setSlabs(STANDARD, [10, 310_00]))).message).toMatch(
        /must not cost more/
      )
    })

    it('refuses a price over the MRP and needs price.manage', async () => {
      lists().addItem(bed.actor(), {
        priceListId: STANDARD,
        variantId: riceId,
        priceMinor: 350_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      expect((await rejection(() => setSlabs(STANDARD, [10, 360_00]))).message).toMatch(/MRP/)
      await bed.signInAs('cashier')
      expect((await rejection(() => setSlabs(STANDARD, [10, 300_00]))).code).toBe('FORBIDDEN')
    })

    it('writes one audit entry, and none when nothing changed', () => {
      const before = () => bed.audit().filter((e) => e.action === 'price_list.quantity_prices_set')
      setSlabs(STANDARD, [10, 300_00])
      setSlabs(STANDARD, [10, 300_00])
      expect(before()).toHaveLength(1)
      expect(JSON.parse(before()[0]!.details ?? '{}')).toMatchObject({
        list: 'Standard',
        item: 'Ponni Rice 5 kg',
        changes: { quantityPrices: { from: 'none', to: '10+ ₹300.00' } }
      })
    })
  })

  describe('scheduled prices', () => {
    it('starts a new price on a later day and leaves today alone', () => {
      const created = schedule()
      expect(created).toMatchObject({ priceMinor: 335_00, validFrom: '2026-11-01', validTo: null })
      // The test store's day is 19 October 2026, before the change.
      expect(priceFor(1)).toMatchObject({ unitPriceMinor: 320_00, source: 'catalogue' })
    })

    it('ends the price in force the day before, so it stays in the history', () => {
      lists().addItem(bed.actor(), {
        priceListId: STANDARD,
        variantId: riceId,
        priceMinor: 320_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      schedule()
      const history = lists().history(bed.actor(), { variantId: riceId })
      expect(history.map((h) => [h.priceMinor, h.validFrom, h.validTo, h.state])).toEqual([
        [320_00, null, '2026-10-31', 'current'],
        [335_00, '2026-11-01', null, 'upcoming']
      ])
      expect(priceFor(1)).toMatchObject({ unitPriceMinor: 320_00, source: 'standard_list' })
    })

    it('can schedule a second change, and ends the new one before a later one starts', () => {
      schedule({ from: '2026-12-01', priceMinor: 340_00 })
      const middle = schedule({ from: '2026-11-01', priceMinor: 335_00 })
      expect(middle).toMatchObject({ validFrom: '2026-11-01', validTo: '2026-11-30' })
    })

    it('refuses a day that has passed, a day with a price already, and a price over the MRP', async () => {
      expect((await rejection(() => schedule({ from: '2026-10-18' }))).message).toMatch(/passed/)
      schedule()
      expect((await rejection(() => schedule())).message).toMatch(/already starts/)
      expect(
        (await rejection(() => schedule({ from: '2026-11-05', priceMinor: 360_00 }))).message
      ).toMatch(/MRP/)
    })

    it('can start today', () => {
      expect(schedule({ from: '2026-10-19', priceMinor: 330_00 })).toMatchObject({
        validFrom: '2026-10-19'
      })
      expect(priceFor(1)).toMatchObject({ unitPriceMinor: 330_00, source: 'standard_list' })
    })

    it('records an audit entry that says what it replaced', () => {
      lists().addItem(bed.actor(), {
        priceListId: STANDARD,
        variantId: riceId,
        priceMinor: 320_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      schedule()
      const entry = bed.audit().find((e) => e.action === 'price_list.price_scheduled')!
      expect(JSON.parse(entry.details ?? '{}')).toMatchObject({
        list: 'Standard',
        item: 'Ponni Rice 5 kg',
        price: '₹335.00, from 2026-11-01',
        ended: '₹320.00'
      })
    })

    it('needs price.manage', async () => {
      await bed.signInAs('cashier')
      expect((await rejection(() => schedule())).code).toBe('FORBIDDEN')
      expect(
        (await rejection(() => lists().history(bed.actor(), { variantId: riceId }))).code
      ).toBe('FORBIDDEN')
    })
  })

  describe('sales keep the price they were made at', () => {
    it('keeps the old price on a sale after the price changes', () => {
      const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
      const sale = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'before-change',
        customerId: null,
        lines: [{ variantId: riceId, quantityMilli: 1000, unitPriceMinor: 320_00 }],
        payments: [{ paymentMethodId: cash, amountMinor: 320_00 }]
      })
      schedule({ from: '2026-10-19', priceMinor: 335_00 })
      const again = bed.salesService.get(bed.actor(), sale.saleId)
      expect(again.lines[0]!.unitPriceMinor).toBe(320_00)
    })
  })
})
