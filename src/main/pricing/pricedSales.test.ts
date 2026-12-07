import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M10-11: a customer's price list prices their bill, and the sale remembers it. */
describe('customer price lists on the bill (M10-11)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let sugarId: number
  let cash: number
  let meena: number
  let wholesale: number

  const price = (extra = {}) => ({
    priceListId: wholesale,
    variantId: riceId,
    priceMinor: 290_00,
    minQuantityMilli: 0,
    validFrom: null,
    validTo: null,
    ...extra
  })
  const sell = (
    over: {
      customerId?: number | null
      quantityMilli?: number
      unitPriceMinor: number
      key?: string
    },
    variantId = riceId
  ) => {
    const quantityMilli = over.quantityMilli ?? 1000
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: over.key ?? `sale-${Math.random()}`,
      customerId: over.customerId === undefined ? meena : over.customerId,
      lines: [{ variantId, quantityMilli, unitPriceMinor: over.unitPriceMinor }],
      payments: [
        {
          paymentMethodId: cash,
          amountMinor: Math.round((over.unitPriceMinor * quantityMilli) / 1000)
        }
      ]
    })
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    const make = (name: string, sku: string, sellingPriceMinor: number, mrpMinor: number | null) =>
      bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: false,
        variants: [variant({ sku, sellingPriceMinor, mrpMinor })]
      }).variants[0]!.variantId
    riceId = make('Ponni Rice 5 kg', 'RICE', 320_00, 350_00)
    sugarId = make('Sugar 5 kg', 'SUGAR', 200_00, null)
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    meena = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    wholesale = bed.priceListService.create(actor, { name: 'Wholesale' }).priceListId
  })

  describe('giving a customer a list', () => {
    it('shows the list on the customer, and takes it away again', () => {
      const actor = bed.actor()
      const given = bed.priceListService.assign(actor, {
        customerId: meena,
        priceListId: wholesale
      })
      expect(given).toMatchObject({ priceListId: wholesale, priceListName: 'Wholesale' })
      expect(
        bed.priceListService.list(actor).find((l) => l.priceListId === wholesale)?.customerCount
      ).toBe(1)
      const cleared = bed.priceListService.assign(actor, { customerId: meena, priceListId: null })
      expect(cleared).toMatchObject({ priceListId: null, priceListName: null })
      expect(
        bed
          .audit()
          .filter((e) => e.action === 'customer.price_list_changed')
          .map((e) => e.details)
      ).toEqual([
        expect.stringContaining('"from":null,"to":"Wholesale"'),
        expect.stringContaining('"from":"Wholesale","to":null')
      ])
    })

    it('does not write an audit entry when nothing changes', () => {
      bed.priceListService.assign(bed.actor(), { customerId: meena, priceListId: null })
      expect(bed.audit().some((e) => e.action === 'customer.price_list_changed')).toBe(false)
    })

    it('refuses Standard, an archived list, an archived customer and a missing customer', async () => {
      const actor = bed.actor()
      expect(
        (
          await rejection(() =>
            bed.priceListService.assign(actor, { customerId: meena, priceListId: 1 })
          )
        ).code
      ).toBe('CONFLICT')
      const old = bed.priceListService.create(actor, { name: 'Old' }).priceListId
      bed.priceListService.setArchived(actor, { priceListId: old, archived: true })
      expect(
        (
          await rejection(() =>
            bed.priceListService.assign(actor, { customerId: meena, priceListId: old })
          )
        ).code
      ).toBe('CONFLICT')
      expect(
        (
          await rejection(() =>
            bed.priceListService.assign(actor, { customerId: 999, priceListId: wholesale })
          )
        ).code
      ).toBe('NOT_FOUND')
      bed.customerService.setActive(actor, { customerId: meena, active: false })
      expect(
        (
          await rejection(() =>
            bed.priceListService.assign(actor, { customerId: meena, priceListId: wholesale })
          )
        ).code
      ).toBe('CONFLICT')
    })

    it('needs price.manage', async () => {
      await bed.signInAs('cashier')
      expect(
        (
          await rejection(() =>
            bed.priceListService.assign(bed.actor(), { customerId: meena, priceListId: wholesale })
          )
        ).code
      ).toBe('FORBIDDEN')
    })
  })

  describe('prices never go over the MRP', () => {
    it('refuses a price over the MRP', async () => {
      const error = await rejection(() =>
        bed.priceListService.addItem(bed.actor(), price({ priceMinor: 351_00 }))
      )
      expect(error.message).toContain('MRP of ₹350.00')
      bed.priceListService.addItem(bed.actor(), price({ priceMinor: 350_00 }))
    })

    it('holds a bulk price down to the MRP and says how many', () => {
      const result = bed.priceListService.bulkSet(bed.actor(), {
        priceListId: wholesale,
        percentBp: 2000,
        categoryId: null,
        roundingMinor: 1
      })
      // Rice would be ₹384.00, over its ₹350.00 MRP. Sugar has no MRP.
      expect(result).toEqual({ added: 2, updated: 0, capped: 1 })
      const items = bed.priceListService.items(bed.actor(), { priceListId: wholesale }).items
      expect(items.find((i) => i.sku === 'RICE')?.priceMinor).toBe(350_00)
      expect(items.find((i) => i.sku === 'SUGAR')?.priceMinor).toBe(240_00)
    })

    it('flags it on an import row', () => {
      const result = bed.priceListImportService.preview(bed.actor(), {
        priceListId: wholesale,
        csvText: 'sku,price\nRICE,360'
      })
      expect(result.rows[0]?.issues[0]?.message).toContain('MRP of ₹350.00')
    })
  })

  describe('choosing the price for a line', () => {
    const resolve = (customerId: number | null, quantityMilli = 1000, variantId = riceId) =>
      bed.priceResolver.forLines(customerId, [{ variantId, quantityMilli }])[0]!

    it('uses the catalogue price for a walk-in and for a customer with no list', () => {
      bed.priceListService.addItem(bed.actor(), price())
      expect(resolve(null)).toMatchObject({
        unitPriceMinor: 320_00,
        source: 'catalogue',
        priceListName: null
      })
      expect(resolve(meena)).toMatchObject({ unitPriceMinor: 320_00, source: 'catalogue' })
    })

    it('uses the customer’s list, then Standard, then the catalogue', () => {
      const actor = bed.actor()
      bed.priceListService.assign(actor, { customerId: meena, priceListId: wholesale })
      bed.priceListService.addItem(actor, price())
      bed.priceListService.addItem(
        actor,
        price({ priceListId: 1, variantId: sugarId, priceMinor: 190_00 })
      )
      expect(resolve(meena)).toMatchObject({
        unitPriceMinor: 290_00,
        source: 'customer_list',
        priceListName: 'Wholesale'
      })
      expect(resolve(meena, 1000, sugarId)).toMatchObject({
        unitPriceMinor: 190_00,
        source: 'standard_list',
        priceListName: 'Standard'
      })
      expect(resolve(null, 1000, sugarId).unitPriceMinor).toBe(190_00)
    })

    it('tells the screen which quantity price applied', () => {
      const actor = bed.actor()
      bed.priceListService.addItem(
        actor,
        price({ priceListId: 1, priceMinor: 300_00, minQuantityMilli: 10_000 })
      )
      expect(resolve(null, 9_000).source).toBe('catalogue')
      expect(resolve(null, 10_000)).toMatchObject({
        unitPriceMinor: 300_00,
        source: 'standard_list',
        minQuantityMilli: 10_000
      })
    })

    it('starts a scheduled price on its first day, in the store’s time', () => {
      // The test store’s clock is 19 October 2026 (Asia/Kolkata).
      bed.priceListService.addItem(
        bed.actor(),
        price({ priceListId: 1, priceMinor: 330_00, validFrom: '2026-10-20' })
      )
      expect(resolve(null).source).toBe('catalogue')
      bed.priceListService.addItem(
        bed.actor(),
        price({
          priceListId: 1,
          priceMinor: 310_00,
          validFrom: '2026-10-19',
          validTo: '2026-10-19'
        })
      )
      expect(resolve(null).unitPriceMinor).toBe(310_00)
    })
  })

  describe('selling with a list', () => {
    beforeEach(() => {
      bed.priceListService.assign(bed.actor(), { customerId: meena, priceListId: wholesale })
      bed.priceListService.addItem(bed.actor(), price())
    })

    it('lets a cashier sell at the list price without an override, and keeps where it came from', async () => {
      await bed.signInAs('cashier')
      const sale = sell({ unitPriceMinor: 290_00 })
      expect(sale.priceListName).toBe('Wholesale')
      expect(sale.lines[0]).toMatchObject({
        unitPriceMinor: 290_00,
        priceSource: 'customer_list',
        priceListName: 'Wholesale'
      })
    })

    it('asks for an override when the price is anything else, even the catalogue price', async () => {
      await bed.signInAs('cashier')
      expect((await rejection(() => sell({ unitPriceMinor: 320_00 }))).details).toMatchObject({
        permission: 'price.override'
      })
      expect((await rejection(() => sell({ unitPriceMinor: 280_00 }))).details).toMatchObject({
        permission: 'price.override'
      })
    })

    it('records a typed-in price as manual', () => {
      // The owner may override.
      const sale = sell({ unitPriceMinor: 280_00 })
      expect(sale.lines[0]).toMatchObject({ priceSource: 'manual', priceListName: null })
      expect(sale.priceListName).toBe('Wholesale')
    })

    it('sells a walk-in at the catalogue price, with no list on the sale', async () => {
      await bed.signInAs('cashier')
      const sale = sell({ customerId: null, unitPriceMinor: 320_00 })
      expect(sale.priceListName).toBeNull()
      expect(sale.lines[0]).toMatchObject({ priceSource: 'catalogue', priceListName: null })
    })

    it('keeps the list the sale was made under when the customer is moved later', () => {
      const sale = sell({ unitPriceMinor: 290_00 })
      bed.priceListService.assign(bed.actor(), { customerId: meena, priceListId: null })
      bed.priceListService.setArchived(bed.actor(), { priceListId: wholesale, archived: true })
      expect(bed.salesService.get(bed.actor(), sale.saleId).priceListName).toBe('Wholesale')
      expect(bed.salesService.list(bed.actor(), {}).items[0]?.priceListName).toBe('Wholesale')
    })

    it('keeps the sold price when the list price changes afterwards', () => {
      const sale = sell({ unitPriceMinor: 290_00 })
      const item = bed.priceListService.items(bed.actor(), { priceListId: wholesale }).items[0]!
      bed.priceListService.updateItem(bed.actor(), {
        priceListItemId: item.priceListItemId,
        priceMinor: 300_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      expect(bed.salesService.get(bed.actor(), sale.saleId).lines[0]?.unitPriceMinor).toBe(290_00)
    })
  })
})
