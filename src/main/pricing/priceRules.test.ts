import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M10-17: which price wins, what holds and reprints keep, and what the limits still cover. */
describe('price rules together (M10-17)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let cash: number
  let meena: number
  let wholesale: number
  const STANDARD = 1

  // The test store's day is 19 October 2026. Rice is ₹320.00 in the catalogue.
  const rule = (priceListId: number, extra = {}) => ({
    priceListId,
    variantId: riceId,
    priceMinor: 300_00,
    minQuantityMilli: 0,
    validFrom: null,
    validTo: null,
    ...extra
  })
  const add = (priceListId: number, extra = {}) =>
    bed.priceListService.addItem(bed.actor(), rule(priceListId, extra))
  const priceOf = (customerId: number | null, quantity = 1) =>
    bed.priceResolver.forLines(customerId, [
      { variantId: riceId, quantityMilli: quantity * 1000 }
    ])[0]!.unitPriceMinor

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    riceId = bed.productService.create(actor, {
      name: 'Ponni Rice 5 kg',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [
        variant({ sku: 'RICE', sellingPriceMinor: 320_00, mrpMinor: null, costPriceMinor: null })
      ]
    }).variants[0]!.variantId
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    meena = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    wholesale = bed.priceListService.create(actor, { name: 'Wholesale' }).priceListId
    bed.priceListService.assign(actor, { customerId: meena, priceListId: wholesale })
  })

  describe('which price wins', () => {
    it('goes customer list, then Standard, then the catalogue price', () => {
      expect(priceOf(meena)).toBe(320_00)
      add(STANDARD, { priceMinor: 310_00 })
      expect(priceOf(meena)).toBe(310_00)
      expect(priceOf(null)).toBe(310_00)
      add(wholesale, { priceMinor: 290_00 })
      expect(priceOf(meena)).toBe(290_00)
      expect(priceOf(null)).toBe(310_00)
    })

    it('keeps the customer’s list first even when a Standard quantity price is lower', () => {
      add(wholesale, { priceMinor: 300_00 })
      add(STANDARD, { priceMinor: 250_00, minQuantityMilli: 10_000 })
      expect(priceOf(meena, 20)).toBe(300_00)
      expect(priceOf(null, 20)).toBe(250_00)
    })

    it('inside a list the biggest quantity step wins, then the latest start day', () => {
      add(STANDARD, { priceMinor: 310_00 })
      add(STANDARD, { priceMinor: 300_00, minQuantityMilli: 5_000 })
      add(STANDARD, { priceMinor: 280_00, minQuantityMilli: 20_000 })
      expect(priceOf(null, 1)).toBe(310_00)
      expect(priceOf(null, 5)).toBe(300_00)
      expect(priceOf(null, 25)).toBe(280_00)

      // A price that has started beats an older plain price for the same quantity.
      add(STANDARD, { priceMinor: 305_00, validFrom: '2026-10-19' })
      add(STANDARD, { priceMinor: 307_00, validFrom: '2026-10-01' })
      expect(priceOf(null, 1)).toBe(305_00)
    })

    it('ignores a price that has not started or has ended', () => {
      add(STANDARD, { priceMinor: 250_00, validFrom: '2026-10-20' })
      add(STANDARD, { priceMinor: 260_00, validFrom: '2026-10-01', validTo: '2026-10-18' })
      expect(priceOf(null)).toBe(320_00)
    })

    it('takes an offer off whichever price won', () => {
      add(wholesale, { priceMinor: 300_00 })
      bed.offerService.create(bed.actor(), {
        name: 'Ten percent',
        kind: 'percent',
        value: 1000,
        productId: bed.productService.list(bed.actor(), {}).items[0]!.productId,
        categoryId: null,
        validFrom: '2026-10-19',
        validTo: '2026-10-19',
        canCombine: false
      })
      expect(priceOf(meena)).toBe(270_00)
      expect(priceOf(null)).toBe(288_00)
    })
  })

  describe('held bills', () => {
    const hold = (customerId: number | null, unitPriceOverrideMinor: number | null) =>
      bed.salesService.holdBill(bed.actor(), {
        label: null,
        customerId,
        items: [{ variantId: riceId, quantityMilli: 1000, unitPriceOverrideMinor }]
      }).heldBillId
    const payHeld = (heldBillId: number, customerId: number | null, unitPriceMinor: number) =>
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: `held-${Math.random()}`,
        customerId,
        heldBillId,
        lines: [{ variantId: riceId, quantityMilli: 1000, unitPriceMinor }],
        payments: [{ paymentMethodId: cash, amountMinor: unitPriceMinor }]
      })

    it('keeps the price a bill was held at, even after the list price changes', async () => {
      const item = add(wholesale, { priceMinor: 290_00 })
      await bed.signInAs('cashier')
      const heldId = hold(meena, 290_00)
      await bed.signInAs('administrator')
      bed.priceListService.updateItem(bed.actor(), {
        priceListItemId: item.priceListItemId,
        priceMinor: 310_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      await bed.signInAs('cashier')
      // The list price is now ₹310.00, but the held ₹290.00 is paid without an override.
      const sale = payHeld(heldId, meena, 290_00)
      expect(sale.lines[0]).toMatchObject({ unitPriceMinor: 290_00, priceSource: null })
      // A new bill at ₹290.00 is no longer the list price.
      expect(
        (await rejection(() => payHeld(hold(meena, null), meena, 290_00))).details
      ).toMatchObject({
        permission: 'price.override'
      })
    })

    it('keeps an offer price after the offer ends', async () => {
      const productId = bed.productService.list(bed.actor(), {}).items[0]!.productId
      const offer = bed.offerService.create(bed.actor(), {
        name: 'Ten percent',
        kind: 'percent',
        value: 1000,
        productId,
        categoryId: null,
        validFrom: '2026-10-19',
        validTo: '2026-10-25',
        canCombine: false
      })
      await bed.signInAs('cashier')
      const heldId = hold(null, 288_00)
      await bed.signInAs('administrator')
      bed.offerService.setArchived(bed.actor(), { offerId: offer.offerId, archived: true })
      await bed.signInAs('cashier')
      expect(payHeld(heldId, null, 288_00).lines[0]?.unitPriceMinor).toBe(288_00)
    })

    it('does not let a cashier hold a hand-typed price to avoid the override', async () => {
      await bed.signInAs('cashier')
      const heldId = hold(null, 100_00)
      expect((await rejection(() => payHeld(heldId, null, 100_00))).details).toMatchObject({
        permission: 'price.override'
      })
    })

    it('only keeps the held price for the line it was held for', async () => {
      add(STANDARD, { priceMinor: 300_00 })
      await bed.signInAs('cashier')
      const heldId = hold(null, 300_00)
      await bed.signInAs('administrator')
      const other = bed.priceListService.items(bed.actor(), { priceListId: STANDARD }).items[0]!
      bed.priceListService.updateItem(bed.actor(), {
        priceListItemId: other.priceListItemId,
        priceMinor: 305_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      await bed.signInAs('cashier')
      expect((await rejection(() => payHeld(heldId, null, 250_00))).details).toMatchObject({
        permission: 'price.override'
      })
    })
  })

  describe('invoices', () => {
    it('reprint at the price sold, whatever the lists and offers say later', () => {
      const item = add(wholesale, { priceMinor: 290_00 })
      const sale = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'reprint',
        customerId: meena,
        lines: [{ variantId: riceId, quantityMilli: 2000, unitPriceMinor: 290_00 }],
        payments: [{ paymentMethodId: cash, amountMinor: 580_00 }]
      })
      bed.priceListService.updateItem(bed.actor(), {
        priceListItemId: item.priceListItemId,
        priceMinor: 350_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      bed.priceListService.assign(bed.actor(), { customerId: meena, priceListId: null })
      bed.priceListService.setArchived(bed.actor(), { priceListId: wholesale, archived: true })
      const again = bed.salesService.get(bed.actor(), sale.saleId)
      expect(again).toMatchObject({ grandTotalMinor: 580_00, priceListName: 'Wholesale' })
      expect(again.lines[0]).toMatchObject({ unitPriceMinor: 290_00, priceSource: 'customer_list' })
    })
  })
})
