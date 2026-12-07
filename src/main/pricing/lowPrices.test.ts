import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M10-15: warnings for prices and offers under the cost or the store's minimum margin. */
describe('prices under the cost (M10-15)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let riceProductId: number
  let noCostId: number
  const STANDARD = 1

  // Rice costs ₹250.00 before tax and sells at ₹320.00 with 5% tax inside (₹304.76 before tax).
  const add = (priceMinor: number, extra = {}) =>
    bed.priceListService.addItem(bed.actor(), {
      priceListId: STANDARD,
      variantId: riceId,
      priceMinor,
      minQuantityMilli: 0,
      validFrom: null,
      validTo: null,
      ...extra
    })
  const lowPriceOf = async (run: () => unknown) => {
    const error = await rejection(run)
    expect(error.code).toBe('CONFLICT')
    return error as { message: string; details: { lowPrice: Record<string, unknown> } }
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const make = (name: string, sku: string, cost: number | null) =>
      bed.productService.create(bed.actor(), {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: false,
        variants: [
          variant({ sku, sellingPriceMinor: 320_00, mrpMinor: 400_00, costPriceMinor: cost })
        ]
      })
    const rice = make('Ponni Rice 5 kg', 'RICE', 250_00)
    riceId = rice.variants[0]!.variantId
    riceProductId = rice.productId
    noCostId = make('Loose Salt', 'SALT', null).variants[0]!.variantId
  })

  describe('a price in a list', () => {
    it('warns when the price before tax is under the cost, and saves nothing', async () => {
      // ₹260.00 with 5% tax inside is ₹247.62 before tax: under the ₹250.00 cost.
      const warning = await lowPriceOf(() => add(260_00))
      expect(warning.message).toBe(
        'Ponni Rice 5 kg would sell at ₹260.00, which is below its cost of ₹250.00.'
      )
      expect(warning.details.lowPrice).toMatchObject({ belowCost: 1, belowMargin: 0 })
      expect(bed.priceListService.items(bed.actor(), { priceListId: STANDARD }).total).toBe(0)
    })

    it('saves it when the person says they have seen the warning, and notes that in the audit log', () => {
      add(260_00, { acknowledgeLowPrice: true })
      expect(bed.priceListService.items(bed.actor(), { priceListId: STANDARD }).total).toBe(1)
      const entry = bed.audit().findLast((e) => e.action === 'price_list.item_added')!
      expect(entry.details).toContain('lowPriceAccepted')
    })

    it('does not warn for a price over the cost, or for goods with no cost entered', () => {
      add(300_00)
      bed.priceListService.addItem(bed.actor(), {
        priceListId: STANDARD,
        variantId: noCostId,
        priceMinor: 1_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      expect(bed.priceListService.items(bed.actor(), { priceListId: STANDARD }).total).toBe(2)
    })

    it('warns about a price that is under the store’s minimum margin', async () => {
      bed.pricingService.updatePolicy(bed.actor(), {
        roundingMinor: 1,
        maxDiscountBp: 1000,
        minMarginBp: 2000
      })
      // ₹300.00 is ₹285.71 before tax, a margin of 12.5%: over the cost, under 20%.
      const warning = await lowPriceOf(() => add(300_00))
      expect(warning.message).toBe(
        'Ponni Rice 5 kg would sell at ₹300.00, which leaves a margin of 12.5%, under the store’s minimum of 20%.'
      )
      expect(warning.details.lowPrice).toMatchObject({ belowCost: 0, belowMargin: 1 })
      expect(() => add(340_00)).not.toThrow()
    })

    it('warns when a price is changed to one that is too low', async () => {
      const item = add(320_00)
      await lowPriceOf(() =>
        bed.priceListService.updateItem(bed.actor(), {
          priceListItemId: item.priceListItemId,
          priceMinor: 250_00,
          minQuantityMilli: 0,
          validFrom: null,
          validTo: null
        })
      )
    })

    it('warns about a scheduled price and a quantity price', async () => {
      await lowPriceOf(() =>
        bed.priceListService.schedulePrice(bed.actor(), {
          priceListId: STANDARD,
          variantId: riceId,
          priceMinor: 250_00,
          minQuantityMilli: 0,
          from: '2026-11-01'
        })
      )
      await lowPriceOf(() =>
        bed.priceListService.setQuantityPrices(bed.actor(), {
          priceListId: STANDARD,
          variantId: riceId,
          slabs: [{ minQuantityMilli: 10_000, priceMinor: 250_00 }]
        })
      )
      bed.priceListService.setQuantityPrices(bed.actor(), {
        priceListId: STANDARD,
        variantId: riceId,
        slabs: [{ minQuantityMilli: 10_000, priceMinor: 250_00 }],
        acknowledgeLowPrice: true
      })
    })

    it('counts the prices when many are set at once, and saves none until they are accepted', async () => {
      const list = bed.priceListService.create(bed.actor(), { name: 'Cheap' }).priceListId
      const warning = await lowPriceOf(() =>
        bed.priceListService.bulkSet(bed.actor(), {
          priceListId: list,
          percentBp: -2500,
          categoryId: null,
          roundingMinor: 1
        })
      )
      expect(warning.details.lowPrice).toMatchObject({ belowCost: 1 })
      expect(bed.priceListService.items(bed.actor(), { priceListId: list }).total).toBe(0)
      const result = bed.priceListService.bulkSet(bed.actor(), {
        priceListId: list,
        percentBp: -2500,
        categoryId: null,
        roundingMinor: 1,
        acknowledgeLowPrice: true
      })
      expect(result.added).toBe(2)
    })

    it('warns about a CSV import and saves none of it until accepted', async () => {
      const csv = 'sku,price\nRICE,250\n'
      await lowPriceOf(() =>
        bed.priceListImportService.commit(bed.actor(), { priceListId: STANDARD, csvText: csv })
      )
      expect(bed.priceListService.items(bed.actor(), { priceListId: STANDARD }).total).toBe(0)
      expect(
        bed.priceListImportService.commit(bed.actor(), {
          priceListId: STANDARD,
          csvText: csv,
          acknowledgeLowPrice: true
        })
      ).toEqual({ added: 1, updated: 0 })
    })
  })

  describe('an offer', () => {
    const offer = (extra = {}) => ({
      name: 'Clearance',
      kind: 'percent' as const,
      value: 2500,
      productId: riceProductId,
      categoryId: null,
      validFrom: '2026-10-19',
      validTo: '2026-10-25',
      canCombine: false,
      ...extra
    })

    it('warns when the offer takes the price under the cost', async () => {
      // 25% off ₹320.00 is ₹240.00, which is ₹228.57 before tax.
      const warning = await lowPriceOf(() => bed.offerService.create(bed.actor(), offer()))
      expect(warning.message).toContain('Ponni Rice 5 kg would sell at ₹240.00')
      expect(bed.offerService.list(bed.actor(), {})).toEqual([])
    })

    it('saves it once accepted, with a note in the audit log', () => {
      bed.offerService.create(bed.actor(), offer({ acknowledgeLowPrice: true }))
      expect(bed.offerService.list(bed.actor(), {})).toHaveLength(1)
      const entry = bed.audit().findLast((e) => e.action === 'offer.created')!
      expect(entry.details).toContain('lowPriceAccepted')
    })

    it('does not warn for an offer that stays over the cost', () => {
      bed.offerService.create(bed.actor(), offer({ value: 500 }))
      expect(bed.offerService.list(bed.actor(), {})).toHaveLength(1)
    })
  })
})
