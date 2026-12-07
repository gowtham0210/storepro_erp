import { beforeEach, describe, expect, it } from 'vitest'
import { calculateBill, type BillInput } from '@shared/pricing'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

/**
 * M10-16: the line calculation does not change when prices come from price lists, quantity
 * prices, scheduled prices and offers. Price resolution happens before `calculateBill`: the
 * bill is worked out from the resolved unit prices, and the saved sale, read back through the
 * database views, matches it to the minor unit.
 */
describe('bills priced from lists, quantity prices and offers (M10-16)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let cash: number
  let wholesaleCustomer: number
  const variantIds: number[] = []
  const rates = [
    { rateBp: 500, cessRateBp: 0 },
    { rateBp: 1800, cessRateBp: 0 }
  ]

  let seed = 29
  const random = (max: number): number => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31
    return seed % max
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    wholesaleCustomer = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    const wholesale = bed.priceListService.create(actor, { name: 'Wholesale' }).priceListId
    bed.priceListService.assign(actor, { customerId: wholesaleCustomer, priceListId: wholesale })
    const standard = 1
    const today = bed.priceResolver.today()

    variantIds.length = 0
    for (let index = 0; index < 6; index++) {
      const catalogue = 50_00 + random(450_00)
      const created = bed.productService.create(actor, {
        name: `Item ${index}`,
        categoryId: null,
        taxClassId: taxClassId(bed, index % 2 === 0 ? 'GST 5%' : 'GST 18%'),
        hsnCode: null,
        tracksInventory: false,
        variants: [
          variant({
            sku: `ITEM-${index}`,
            sellingPriceMinor: catalogue,
            mrpMinor: null,
            costPriceMinor: null,
            unitCode: 'kg'
          })
        ]
      })
      const variantId = created.variants[0]!.variantId
      variantIds.push(variantId)

      // A different mix of price rules for each item.
      if (index % 3 !== 0) {
        bed.priceListService.addItem(actor, {
          priceListId: wholesale,
          variantId,
          priceMinor: Math.floor(catalogue * 0.9),
          minQuantityMilli: 0,
          validFrom: null,
          validTo: null
        })
      }
      if (index % 2 === 0) {
        bed.priceListService.setQuantityPrices(actor, {
          priceListId: standard,
          variantId,
          slabs: [
            { minQuantityMilli: 3_000, priceMinor: Math.floor(catalogue * 0.95) },
            { minQuantityMilli: 10_000, priceMinor: Math.floor(catalogue * 0.85) }
          ]
        })
      }
      if (index === 1 || index === 4) {
        bed.priceListService.schedulePrice(actor, {
          priceListId: standard,
          variantId,
          priceMinor: Math.floor(catalogue * 1.05),
          minQuantityMilli: 0,
          from: today
        })
      }
      if (index === 2) {
        bed.offerService.create(actor, {
          name: 'Ten percent',
          kind: 'percent',
          value: 1000,
          productId: created.productId,
          categoryId: null,
          validFrom: today,
          validTo: today,
          canCombine: true
        })
        bed.offerService.create(actor, {
          name: 'Five off',
          kind: 'amount',
          value: 5_00,
          productId: created.productId,
          categoryId: null,
          validFrom: today,
          validTo: today,
          canCombine: true
        })
      }
      if (index === 3) {
        bed.offerService.create(actor, {
          name: 'Quarter off',
          kind: 'percent',
          value: 2500,
          productId: created.productId,
          categoryId: null,
          validFrom: today,
          validTo: today,
          canCombine: false
        })
      }
    }
  })

  it('totals the saved sale exactly as calculateBill does on the resolved prices', () => {
    const db = getDb()
    const actor = bed.actor()
    let offersSeen = 0
    let listPricesSeen = 0
    let slabsSeen = 0

    for (let n = 0; n < 60; n++) {
      const roundingMinor = n % 3 === 0 ? 100 : 1
      bed.pricingService.updatePolicy(actor, {
        roundingMinor,
        maxDiscountBp: 10_000,
        minMarginBp: 0
      })
      const customerId = n % 2 === 0 ? wholesaleCustomer : null

      // Distinct goods on each bill, in random quantities.
      const pool = [...variantIds].sort(() => random(3) - 1)
      const chosen = pool.slice(0, 1 + random(4))
      const wanted = chosen.map((variantId) => ({ variantId, quantityMilli: 1 + random(15_000) }))
      const resolved = bed.priceResolver.forLines(customerId, wanted)
      for (const price of resolved) {
        if (price.offers.length > 0) offersSeen++
        if (price.source === 'customer_list') listPricesSeen++
        if (price.minQuantityMilli > 0) slabsSeen++
        expect(price.unitPriceMinor).toBe(
          price.listUnitPriceMinor - price.offers.reduce((sum, o) => sum + o.savingMinor, 0)
        )
      }

      const lines = wanted.map((line, index) => ({
        variantId: line.variantId,
        quantityMilli: line.quantityMilli,
        unitPriceMinor: resolved[index]!.unitPriceMinor,
        discount: random(3) === 0 ? ({ kind: 'percent', bp: random(2000) } as const) : null
      }))
      const billDiscount = random(3) === 0 ? ({ kind: 'percent', bp: random(1000) } as const) : null

      // The same bill through the engine on its own.
      const rules = bed.pricingService.rules()
      const input: BillInput = {
        lines: lines.map((line) => ({
          quantityMilli: line.quantityMilli,
          unitPriceMinor: line.unitPriceMinor,
          tax: rates[variantIds.indexOf(line.variantId) % 2]!,
          discount: line.discount
        })),
        billDiscount
      }
      const bill = calculateBill(input, rules)

      const sale = bed.salesService.checkout(actor, {
        checkoutKey: `resolved-${n}`,
        customerId,
        lines,
        billDiscount,
        payments:
          bill.payableMinor > 0 ? [{ paymentMethodId: cash, amountMinor: bill.payableMinor }] : []
      })

      // Prices from the rules are never recorded as typed in.
      expect(sale.lines.every((line) => line.priceSource !== 'manual')).toBe(true)
      expect(sale).toMatchObject({
        grossMinor: bill.grossMinor,
        discountMinor: bill.discountMinor,
        taxableMinor: bill.taxableMinor,
        taxMinor: bill.taxMinor,
        roundOffMinor: bill.roundOffMinor,
        grandTotalMinor: bill.payableMinor
      })
      expect(
        db.get(
          `SELECT gross_minor, discount_minor, taxable_minor, tax_minor, grand_total_minor
             FROM v_sale_totals WHERE sale_id = ?`,
          [sale.saleId]
        )
      ).toEqual({
        gross_minor: bill.grossMinor,
        discount_minor: bill.discountMinor,
        taxable_minor: bill.taxableMinor,
        tax_minor: bill.taxMinor,
        grand_total_minor: bill.payableMinor
      })
    }

    // The run really did use every kind of rule.
    expect(offersSeen).toBeGreaterThan(5)
    expect(listPricesSeen).toBeGreaterThan(5)
    expect(slabsSeen).toBeGreaterThan(5)
  })
})
