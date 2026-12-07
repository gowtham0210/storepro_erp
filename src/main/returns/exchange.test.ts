import { beforeEach, describe, expect, it } from 'vitest'
import type { ExchangeInput } from '@shared/ipc/contract'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M16-13: return and replacement bill in one step. */
describe('exchange in one step (M16-13)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let riceId: number
  let dalId: number
  let sugarId: number
  let cash: number
  let upi: number
  let onAccount: number
  let sale: ReturnType<typeof bed.salesService.checkout>
  let keys = 0

  const stock = (variantId: number) => bed.inventory.findVariantStock(variantId)?.onHandMilli
  const salesSummary = () =>
    bed.reportService.sales(bed.actor(), { from: '2026-10-19', to: '2026-10-19' }).summary

  /** One rice (₹320.00) comes back for the replacement given. */
  const swap = (
    replacementVariantId: number,
    unitPriceMinor: number,
    settlement: ExchangeInput['settlement'],
    extra: Partial<ExchangeInput> = {}
  ): ExchangeInput => ({
    checkoutKey: `exchange-${++keys}`,
    saleId: sale.saleId,
    reason: 'Wrong size',
    returnLines: [
      { saleItemId: sale.lines[0]!.saleItemId, quantityMilli: 1000, disposition: 'restock' }
    ],
    replacementLines: [{ variantId: replacementVariantId, quantityMilli: 1000, unitPriceMinor }],
    settlement,
    ...extra
  })
  const exchange = (input: ExchangeInput) => bed.exchangeService.create(bed.actor(), input)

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
    dalId = make('Toor Dal 1 kg', 'DAL', 150_00)
    sugarId = make('Sugar 5 kg', 'SUGAR', 500_00)
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    upi = methods.find((m) => m.kind === 'upi')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [riceId, dalId, sugarId].map((variantId) => ({
        variantId,
        quantityDeltaMilli: 10_000
      }))
    })
    bed.returnService.setPolicy(actor, {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: null
    })
    sale = bed.salesService.checkout(actor, {
      checkoutKey: 'original',
      lines: [{ variantId: riceId, quantityMilli: 2000, unitPriceMinor: 320_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 640_00 }]
    })
  })

  it('refunds the difference once when the new goods cost less', () => {
    const made = exchange(swap(dalId, 150_00, [{ paymentMethodId: cash, amountMinor: 170_00 }]))
    expect(made.differenceMinor).toBe(-170_00)
    expect(made.returned.returnNumber).toBe('CN000001')
    expect(made.sale.invoiceNumber).toBe('INV000002')
    // Each document stands on its own: ₹320.00 returned, ₹150.00 billed.
    expect(made.returned.refundDueMinor).toBe(320_00)
    expect(made.sale.grandTotalMinor).toBe(150_00)
    // Stock: the rice is back on the shelf, the dal is out.
    expect(stock(riceId)).toBe(9000)
    expect(stock(dalId)).toBe(9000)
    // Both are in the audit log, with the link.
    const entry = bed.audit().findLast((e) => e.action === 'exchange.created')
    expect(JSON.parse(entry!.details ?? '{}')).toMatchObject({
      returnNumber: 'CN000001',
      invoiceNumber: 'INV000002',
      goodsReturned: '₹320.00',
      newBill: '₹150.00',
      refunded: '₹170.00'
    })
    // Either document finds the other.
    expect(bed.exchangeService.find(bed.actor(), { saleId: made.sale.saleId })).toMatchObject({
      returnNumber: 'CN000001'
    })
    expect(
      bed.exchangeService.find(bed.actor(), { saleReturnId: made.returned.saleReturnId })
    ).toMatchObject({ invoiceNumber: 'INV000002' })
    expect(checkIntegrity(getDb(), 'quick').ok).toBe(true)
  })

  it('takes the difference once when the new goods cost more, and the till nets to it', () => {
    const before = salesSummary()
    const made = exchange(swap(sugarId, 500_00, [{ paymentMethodId: upi, amountMinor: 180_00 }]))
    expect(made.differenceMinor).toBe(180_00)
    expect(made.sale.grandTotalMinor).toBe(500_00)
    expect(made.returned.refundDueMinor).toBe(320_00)
    // The new bill is paid ₹180.00 by UPI, plus the ₹320.00 the goods cover, booked in UPI
    // too; that part comes straight back as the refund. Net, only ₹180.00 of UPI moves.
    expect(made.sale.payments.map((p) => [p.methodName, p.amountMinor])).toEqual([['UPI', 500_00]])
    expect(made.returned.refunds.map((r) => [r.methodName, r.amountMinor])).toEqual([
      ['UPI', 320_00]
    ])
    const after = salesSummary()
    expect(after.paidBackMinor - before.paidBackMinor).toBe(320_00)
    expect(after.refundsMinor - before.refundsMinor).toBe(320_00)
  })

  it('needs no payment when the two come to the same amount', async () => {
    const made = exchange(swap(riceId, 320_00, []))
    expect(made.differenceMinor).toBe(0)
    expect(made.sale.payments.map((p) => [p.methodName, p.amountMinor])).toEqual([['Cash', 320_00]])
    expect(made.returned.refunds.map((r) => [r.methodName, r.amountMinor])).toEqual([
      ['Cash', 320_00]
    ])
    const refused = await rejection(() =>
      exchange(swap(riceId, 320_00, [{ paymentMethodId: cash, amountMinor: 10_00 }]))
    )
    expect(refused.message).toBeTruthy()
  })

  it('refuses a payment that is not the difference, saving nothing', async () => {
    const refused = await rejection(() =>
      exchange(swap(sugarId, 500_00, [{ paymentMethodId: cash, amountMinor: 100_00 }]))
    )
    expect(refused.details).toEqual([
      expect.objectContaining({
        path: 'settlement',
        message: expect.stringContaining('The customer pays ₹180.00')
      })
    ])
    expect(getDb().get('SELECT count(*) AS n FROM sale_returns')).toEqual({ n: 0 })
    expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 1 })
  })

  it('saves both or neither: a bill that fails undoes the return', async () => {
    // Only ₹1 of the replacement is entered as priced above its MRP: the bill is refused.
    const refused = await rejection(() =>
      exchange(
        swap(dalId, 150_00, [{ paymentMethodId: cash, amountMinor: 170_00 }], {
          replacementLines: [{ variantId: 9999, quantityMilli: 1000, unitPriceMinor: 150_00 }]
        })
      )
    )
    expect(refused.code).toBe('VALIDATION_FAILED')
    expect(getDb().get('SELECT count(*) AS n FROM sale_returns')).toEqual({ n: 0 })
    expect(getDb().get('SELECT count(*) AS n FROM exchanges')).toEqual({ n: 0 })
    expect(stock(riceId)).toBe(8000)
  })

  it('is safe to repeat: the same key returns the exchange already made', () => {
    const input = swap(dalId, 150_00, [{ paymentMethodId: cash, amountMinor: 170_00 }])
    const first = exchange(input)
    const second = exchange(input)
    expect(second.exchangeId).toBe(first.exchangeId)
    expect(getDb().get('SELECT count(*) AS n FROM sale_returns')).toEqual({ n: 1 })
    expect(stock(riceId)).toBe(9000)
  })

  it('refuses an exchange on a credit invoice that still owes the goods, saving nothing (M30-15)', async () => {
    const actor = bed.actor()
    const meena = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    bed.creditService.setCustomerCredit(actor, {
      customerId: meena,
      allowCredit: true,
      creditLimitMinor: 50_000_00
    })
    const owed = bed.salesService.checkout(actor, {
      checkoutKey: 'on-credit',
      customerId: meena,
      lines: [{ variantId: riceId, quantityMilli: 2000, unitPriceMinor: 320_00 }],
      payments: [{ paymentMethodId: onAccount, amountMinor: 640_00 }]
    })
    const refused = await rejection(() =>
      exchange({
        ...swap(dalId, 150_00, [{ paymentMethodId: cash, amountMinor: 170_00 }]),
        saleId: owed.saleId,
        returnLines: [
          { saleItemId: owed.lines[0]!.saleItemId, quantityMilli: 1000, disposition: 'restock' }
        ]
      })
    )
    expect(refused.message).toContain('must first go back on Meena Stores’s account')
    expect(getDb().get('SELECT count(*) AS n FROM sale_returns')).toEqual({ n: 0 })
    expect(getDb().get('SELECT count(*) AS n FROM exchanges')).toEqual({ n: 0 })
    expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 2 })
  })

  it('keeps the return rules: a non-returnable product is refused', async () => {
    const actor = bed.actor()
    const paneer = bed.productService.create(actor, {
      name: 'Fresh Paneer',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: true,
      returnable: false,
      variants: [variant({ sku: 'PANEER', sellingPriceMinor: 90_00, mrpMinor: null })]
    }).variants[0]!.variantId
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: paneer, quantityDeltaMilli: 5000 }]
    })
    const bought = bed.salesService.checkout(actor, {
      checkoutKey: 'paneer',
      lines: [{ variantId: paneer, quantityMilli: 1000, unitPriceMinor: 90_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 90_00 }]
    })
    const refused = await rejection(() =>
      exchange({
        ...swap(dalId, 150_00, [{ paymentMethodId: cash, amountMinor: 60_00 }]),
        saleId: bought.saleId,
        returnLines: [
          { saleItemId: bought.lines[0]!.saleItemId, quantityMilli: 1000, disposition: 'restock' }
        ]
      })
    )
    expect(refused.message).toBeTruthy()
    expect(getDb().get('SELECT count(*) AS n FROM exchanges')).toEqual({ n: 0 })
  })

  it('can settle the difference on the customer’s account', () => {
    const meena = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    // A refund (cheaper replacement) paid as store credit.
    const credited = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'meena-sale',
      customerId: meena,
      lines: [{ variantId: riceId, quantityMilli: 1000, unitPriceMinor: 320_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 320_00 }]
    })
    const made = exchange({
      ...swap(dalId, 150_00, [{ paymentMethodId: onAccount, amountMinor: 170_00 }]),
      saleId: credited.saleId,
      returnLines: [
        { saleItemId: credited.lines[0]!.saleItemId, quantityMilli: 1000, disposition: 'restock' }
      ]
    })
    expect(made.sale.customerName).toBe('Meena Stores')
    expect(made.returned.refunds.map((r) => [r.kind, r.amountMinor])).toEqual([
      ['credit', 170_00],
      ['cash', 150_00]
    ])
  })
})
