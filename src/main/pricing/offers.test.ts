import { beforeEach, describe, expect, it } from 'vitest'
import type { OfferInput } from '@shared/ipc/contract'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M10-14: date-limited offers on a product or a category. */
describe('offers (M10-14)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let riceProductId: number
  let sugarId: number
  let groceryId: number
  let cash: number
  let meena: number

  // The test store's day is 19 October 2026.
  const offer = (over: Partial<OfferInput> = {}): OfferInput => ({
    name: 'Diwali',
    kind: 'percent',
    value: 1000,
    productId: riceProductId,
    categoryId: null,
    validFrom: '2026-10-15',
    validTo: '2026-10-25',
    canCombine: false,
    ...over
  })
  const offers = () => bed.offerService
  const priceOf = (variantId = riceId, customerId: number | null = null, qty = 1000) =>
    bed.priceResolver.forLines(customerId, [{ variantId, quantityMilli: qty }])[0]!
  const sell = (unitPriceMinor: number, extra: Record<string, unknown> = {}) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${Math.random()}`,
      customerId: null,
      lines: [{ variantId: riceId, quantityMilli: 1000, unitPriceMinor }],
      payments: [{ paymentMethodId: cash, amountMinor: unitPriceMinor }],
      ...extra
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    groceryId = bed.catalogService.createCategory(actor, { name: 'Grocery' }).categoryId
    const make = (name: string, sku: string, price: number) => {
      const created = bed.productService.create(actor, {
        name,
        categoryId: groceryId,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: false,
        variants: [variant({ sku, sellingPriceMinor: price, mrpMinor: null })]
      })
      return { variantId: created.variants[0]!.variantId, productId: created.productId }
    }
    const rice = make('Ponni Rice 5 kg', 'RICE', 320_00)
    riceId = rice.variantId
    riceProductId = rice.productId
    sugarId = make('Sugar 5 kg', 'SUGAR', 200_00).variantId
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    meena = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
  })

  describe('managing offers', () => {
    it('adds an offer for a product, and says where it stands today', () => {
      const created = offers().create(bed.actor(), offer())
      expect(created).toMatchObject({
        name: 'Diwali',
        kind: 'percent',
        value: 1000,
        productName: 'Ponni Rice 5 kg',
        categoryName: null,
        state: 'active',
        archived: false
      })
      const later = offers().create(
        bed.actor(),
        offer({ name: 'Pongal', validFrom: '2026-12-01', validTo: '2026-12-05' })
      )
      expect(later.state).toBe('upcoming')
    })

    it('adds an offer for a whole category', () => {
      const created = offers().create(
        bed.actor(),
        offer({ productId: null, categoryId: groceryId })
      )
      expect(created).toMatchObject({ productName: null, categoryName: 'Grocery' })
    })

    it('refuses a name already used, a missing product, and an offer that is over', async () => {
      offers().create(bed.actor(), offer())
      expect(
        (await rejection(() => offers().create(bed.actor(), offer({ name: 'diwali' })))).message
      ).toMatch(/already an offer/)
      expect(
        (await rejection(() => offers().create(bed.actor(), offer({ name: 'X', productId: 9999 }))))
          .code
      ).toBe('NOT_FOUND')
      expect(
        (
          await rejection(() =>
            offers().create(
              bed.actor(),
              offer({ name: 'Old', validFrom: '2026-09-01', validTo: '2026-09-30' })
            )
          )
        ).message
      ).toMatch(/already passed/)
    })

    it('changes an offer, with the old and new wording in the audit log', () => {
      const created = offers().create(bed.actor(), offer())
      const changed = offers().update(bed.actor(), {
        ...offer({ value: 1200 }),
        offerId: created.offerId
      })
      expect(changed.value).toBe(1200)
      const entry = bed.audit().findLast((e) => e.action === 'offer.updated')!
      expect(entry.details).toContain('10% off')
      expect(entry.details).toContain('12% off')
    })

    it('archives and restores an offer', () => {
      const created = offers().create(bed.actor(), offer())
      expect(
        offers().setArchived(bed.actor(), { offerId: created.offerId, archived: true }).state
      ).toBe('archived')
      expect(offers().list(bed.actor(), {})).toEqual([])
      expect(offers().list(bed.actor(), { includeArchived: true })).toHaveLength(1)
      expect(priceOf().offers).toEqual([])
      expect(
        offers().setArchived(bed.actor(), { offerId: created.offerId, archived: false }).state
      ).toBe('active')
    })

    it('needs price.manage', async () => {
      await bed.signInAs('cashier')
      expect((await rejection(() => offers().create(bed.actor(), offer()))).code).toBe('FORBIDDEN')
      expect((await rejection(() => offers().list(bed.actor(), {}))).code).toBe('FORBIDDEN')
    })
  })

  describe('which price a line gets', () => {
    it('takes a percentage off the price of the product, on the days of the offer only', () => {
      offers().create(bed.actor(), offer())
      expect(priceOf()).toMatchObject({
        unitPriceMinor: 288_00,
        listUnitPriceMinor: 320_00,
        offers: [{ name: 'Diwali', savingMinor: 32_00 }]
      })
      expect(priceOf(sugarId).offers).toEqual([])
      offers().create(
        bed.actor(),
        offer({ name: 'Later', productId: sugarId, validFrom: '2026-10-20', validTo: '2026-10-22' })
      )
      expect(priceOf(sugarId).unitPriceMinor).toBe(200_00)
    })

    it('takes an amount off each unit, for every product in a category', () => {
      offers().create(
        bed.actor(),
        offer({ kind: 'amount', value: 5_00, productId: null, categoryId: groceryId })
      )
      expect(priceOf(riceId).unitPriceMinor).toBe(315_00)
      expect(priceOf(sugarId).unitPriceMinor).toBe(195_00)
    })

    it('works on the price the lists give, so a customer’s list price gets the offer too', () => {
      const actor = bed.actor()
      const wholesale = bed.priceListService.create(actor, { name: 'Wholesale' }).priceListId
      bed.priceListService.addItem(actor, {
        priceListId: wholesale,
        variantId: riceId,
        priceMinor: 300_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      bed.priceListService.assign(actor, { customerId: meena, priceListId: wholesale })
      offers().create(actor, offer())
      expect(priceOf(riceId, meena)).toMatchObject({
        unitPriceMinor: 270_00,
        listUnitPriceMinor: 300_00,
        source: 'customer_list'
      })
    })

    it('does not stack: the better offer wins, unless the offers can combine', () => {
      const actor = bed.actor()
      offers().create(actor, offer({ name: 'Ten', value: 1000 }))
      offers().create(actor, offer({ name: 'Five off', kind: 'amount', value: 5_00 }))
      expect(priceOf().offers.map((o) => o.name)).toEqual(['Ten'])
      expect(priceOf().unitPriceMinor).toBe(288_00)

      offers().create(actor, offer({ name: 'Festival', value: 500, canCombine: true }))
      offers().create(
        actor,
        offer({ name: 'Loyalty', kind: 'amount', value: 20_00, canCombine: true })
      )
      // 5% (16.00) + 20.00 = 36.00, more than the best single offer (32.00).
      expect(priceOf().offers.map((o) => o.name)).toEqual(['Loyalty', 'Festival'])
      expect(priceOf().unitPriceMinor).toBe(284_00)
    })
  })

  describe('selling with an offer', () => {
    beforeEach(() => {
      offers().create(bed.actor(), offer())
    })

    it('lets a cashier sell at the offer price without an override, and keeps the offer on the line', async () => {
      await bed.signInAs('cashier')
      const sale = sell(288_00)
      expect(sale.lines[0]).toMatchObject({
        unitPriceMinor: 288_00,
        priceSource: 'catalogue',
        offerName: 'Diwali',
        offerSavingMinor: 32_00
      })
    })

    it('asks for an override for the full price, or any other price', async () => {
      await bed.signInAs('cashier')
      expect((await rejection(() => sell(320_00))).details).toMatchObject({
        permission: 'price.override'
      })
      expect((await rejection(() => sell(280_00))).details).toMatchObject({
        permission: 'price.override'
      })
    })

    it('records a typed price as manual, with no offer on the line', () => {
      const sale = sell(280_00)
      expect(sale.lines[0]).toMatchObject({
        priceSource: 'manual',
        offerName: null,
        offerSavingMinor: 0
      })
    })

    it('still limits a cashier’s discount on top of the offer price', async () => {
      bed.pricingService.updatePolicy(bed.actor(), {
        roundingMinor: 1,
        maxDiscountBp: 500,
        minMarginBp: 0
      })
      await bed.signInAs('cashier')
      const withinLimit = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'within',
        customerId: null,
        lines: [{ variantId: riceId, quantityMilli: 1000, unitPriceMinor: 288_00 }],
        billDiscount: { kind: 'percent', bp: 500 },
        payments: [{ paymentMethodId: cash, amountMinor: 273_60 }]
      })
      expect(withinLimit.grandTotalMinor).toBe(273_60)
      expect(withinLimit.lines[0]?.offerName).toBe('Diwali')
      const over = await rejection(() =>
        bed.salesService.checkout(bed.actor(), {
          checkoutKey: 'over',
          customerId: null,
          lines: [{ variantId: riceId, quantityMilli: 1000, unitPriceMinor: 288_00 }],
          billDiscount: { kind: 'percent', bp: 1000 },
          payments: [{ paymentMethodId: cash, amountMinor: 259_20 }]
        })
      )
      expect(over.details).toMatchObject({ permission: 'discount.override' })
    })

    it('keeps the offer on an invoice after the offer is renamed or archived', () => {
      const sale = sell(288_00)
      const [only] = offers().list(bed.actor(), {})
      offers().update(bed.actor(), { ...offer({ name: 'Renamed' }), offerId: only!.offerId })
      offers().setArchived(bed.actor(), { offerId: only!.offerId, archived: true })
      expect(bed.salesService.get(bed.actor(), sale.saleId).lines[0]).toMatchObject({
        unitPriceMinor: 288_00,
        offerName: 'Diwali',
        offerSavingMinor: 32_00
      })
    })

    it('sells at the full price when the offer is not on', () => {
      const [only] = offers().list(bed.actor(), {})
      offers().setArchived(bed.actor(), { offerId: only!.offerId, archived: true })
      const sale = sell(320_00)
      expect(sale.lines[0]).toMatchObject({ offerName: null, offerSavingMinor: 0 })
    })
  })
})
