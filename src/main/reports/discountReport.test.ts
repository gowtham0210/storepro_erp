import { beforeEach, describe, expect, it } from 'vitest'
import { parseCsvRows } from '@shared/csv'
import { reportExportSchema } from '@shared/schemas/reports'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M19-25: how much was given off, by customer and by item. Prices include 5% tax. */
describe('discount report (M19-25)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let cash: number
  let rice: number
  let soap: number
  let meena: number
  let keys = 0
  const range = { from: '2026-10-19', to: '2026-10-19' }
  const report = () => bed.reportService.discounts(bed.actor(), range)

  const product = (name: string, price: number) =>
    bed.productService.create(bed.actor(), {
      name,
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [
        variant({ sku: name.slice(0, 4).toUpperCase(), sellingPriceMinor: price, mrpMinor: null })
      ]
    }).variants[0]!.variantId

  const sell = (
    variantId: number,
    quantity: number,
    price: number,
    over: {
      customerId?: number
      discount?: { kind: 'amount'; minor: number }
      bill?: { kind: 'amount'; minor: number }
    } = {}
  ) => {
    const total = quantity * price - (over.discount?.minor ?? 0) - (over.bill?.minor ?? 0)
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: `d-${++keys}`,
      ...(over.customerId ? { customerId: over.customerId } : {}),
      lines: [
        {
          variantId,
          quantityMilli: quantity * 1000,
          unitPriceMinor: price,
          ...(over.discount ? { discount: over.discount } : {})
        }
      ],
      ...(over.bill ? { billDiscount: over.bill } : {}),
      payments: [{ paymentMethodId: cash, amountMinor: total }]
    })
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    rice = product('Ponni Rice', 100_00)
    soap = product('Neem Soap', 50_00)
    meena = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
  })

  it('adds up line discounts and bill discounts, by customer and by item', () => {
    sell(rice, 4, 100_00, { customerId: meena, discount: { kind: 'amount', minor: 20_00 } })
    sell(soap, 2, 50_00, { bill: { kind: 'amount', minor: 10_00 } })
    sell(soap, 1, 50_00)

    const r = report()
    expect(r.totals).toMatchObject({ billCount: 3, grossMinor: 550_00, discountMinor: 30_00 })
    expect(r.totals.discountBp).toBe(Math.round((30_00 * 10_000) / 550_00))
    expect(r.byCustomer.map((c) => [c.label, c.discountMinor])).toEqual([
      ['Meena Stores', 20_00],
      ['Walk-in', 10_00]
    ])
    expect(r.byItem.find((i) => i.label.startsWith('Ponni Rice'))).toMatchObject({
      billCount: 1,
      discountMinor: 20_00
    })
    expect(r.byItem.find((i) => i.label.startsWith('Neem Soap'))).toMatchObject({
      billCount: 2,
      discountMinor: 10_00
    })
  })

  it('leaves voided bills out', () => {
    const sale = sell(rice, 1, 100_00, { discount: { kind: 'amount', minor: 10_00 } })
    bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
    expect(report().totals).toMatchObject({ billCount: 0, discountMinor: 0, discountBp: null })
  })

  it('saves as CSV with every customer and item', async () => {
    sell(rice, 1, 100_00, { customerId: meena, discount: { kind: 'amount', minor: 5_00 } })
    expect(reportExportSchema.safeParse({ report: 'discounts', ...range }).success).toBe(true)
    const result = await bed.reportService.exportReport(bed.actor(), {
      report: 'discounts',
      ...range
    })
    expect(result).toMatchObject({ status: 'saved' })
    const file = bed.savedFiles.at(-1)!
    expect(file.suggestedName).toBe('discounts_2026-10-19.csv')
    const rows = parseCsvRows(file.content)
    expect(rows).toContainEqual(['Total', '1', '100.00', '5.00', '5.0'])
    expect(rows).toContainEqual(['Meena Stores', '1', '100.00', '5.00', '5.0'])
  })

  it('is closed to people who cannot view reports', async () => {
    await bed.signInAs('cashier')
    expect(await rejection(() => bed.reportService.discounts(bed.actor(), range))).toMatchObject({
      code: 'FORBIDDEN'
    })
  })
})
