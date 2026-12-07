import { beforeEach, describe, expect, it } from 'vitest'
import { customerBalance } from '../db/dev/builders'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

/**
 * M16-16: the returns work as a whole. Each part has its own tests; these
 * check they agree with each other and with the till and the ledgers.
 */
describe('returns, exchanges and reports agree (M16-16)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let sugarId: number
  let dalId: number
  let cash: number
  let onAccount: number
  let meena: number
  let sale: ReturnType<typeof bed.salesService.checkout>

  const range = { from: '2026-10-19', to: '2026-10-19' }
  const sales = () => bed.reportService.sales(bed.actor(), range).summary
  const stock = (variantId: number) => bed.inventory.findVariantStock(variantId)?.onHandMilli

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    const make = (name: string, sku: string, price: number) =>
      bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, sellingPriceMinor: price, mrpMinor: null })]
      }).variants[0]!.variantId
    riceId = make('Ponni Rice 5 kg', 'RICE', 320_00)
    sugarId = make('Sugar 5 kg', 'SUGAR', 500_00)
    dalId = make('Toor Dal 1 kg', 'DAL', 150_00)
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    meena = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [riceId, sugarId, dalId].map((variantId) => ({
        variantId,
        quantityDeltaMilli: 10_000
      }))
    })
    bed.returnService.setPolicy(actor, {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: 500_00
    })
    sale = bed.salesService.checkout(actor, {
      checkoutKey: 'sale',
      customerId: meena,
      lines: [{ variantId: riceId, quantityMilli: 3000, unitPriceMinor: 320_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 960_00 }]
    })
  })

  const exchange = (
    replacement: { variantId: number; unitPriceMinor: number },
    settlement: { paymentMethodId: number; amountMinor: number }[]
  ) =>
    bed.exchangeService.create(bed.actor(), {
      checkoutKey: `exchange-${replacement.variantId}-${settlement.length}`,
      saleId: sale.saleId,
      reason: null,
      returnLines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'write_off',
          returnReasonCode: 'damaged'
        }
      ],
      replacementLines: [
        {
          variantId: replacement.variantId,
          quantityMilli: 1000,
          unitPriceMinor: replacement.unitPriceMinor
        }
      ],
      settlement
    })

  it('moves only the difference through the till when goods are exchanged', () => {
    const before = sales()
    exchange({ variantId: sugarId, unitPriceMinor: 500_00 }, [
      { paymentMethodId: cash, amountMinor: 180_00 }
    ])
    const after = sales()
    // Net money collected rose by the difference alone, however each document is booked.
    expect(after.netCollectedMinor - before.netCollectedMinor).toBe(180_00)
    // The shelf: damaged rice is written off (not restocked), sugar is out.
    expect(stock(riceId)).toBe(7000)
    expect(stock(sugarId)).toBe(9000)
    expect(checkIntegrity(getDb(), 'quick').ok).toBe(true)
  })

  it('moves a refund through the till as the difference alone too', () => {
    const before = sales()
    exchange({ variantId: dalId, unitPriceMinor: 150_00 }, [
      { paymentMethodId: cash, amountMinor: 170_00 }
    ])
    expect(sales().netCollectedMinor - before.netCollectedMinor).toBe(-170_00)
  })

  it('puts a refund as store credit on the account and leaves the till alone', () => {
    const before = sales()
    exchange({ variantId: dalId, unitPriceMinor: 150_00 }, [
      { paymentMethodId: onAccount, amountMinor: 170_00 }
    ])
    // The customer is owed ₹170.00 less on the day: credit held in their favour.
    expect(customerBalance(getDb(), meena)).toBe(-170_00)
    // The part booked in cash nets out, so the till is untouched.
    expect(sales().netCollectedMinor - before.netCollectedMinor).toBe(0)
  })

  it('counts the exchange on the returns report, with its reason, and the numbers add up', () => {
    exchange({ variantId: sugarId, unitPriceMinor: 500_00 }, [
      { paymentMethodId: cash, amountMinor: 180_00 }
    ])
    const report = bed.reportService.returns(bed.actor(), range)
    expect(report.summary).toMatchObject({
      returnCount: 1,
      refundedMinor: 320_00,
      writtenOffMinor: 320_00
    })
    expect(report.byReason[0]).toMatchObject({ label: 'Damaged', returnCount: 1 })
    expect(report.summary.refundedMinor).toBe(sales().refundsMinor)
    // Every line on the report adds up to the figure at the top.
    const all = bed.reportService.returns(bed.actor(), { ...range, limit: 500 })
    expect(all.lines.reduce((sum, l) => sum + l.valueMinor, 0)).toBe(report.summary.refundedMinor)
  })
})
