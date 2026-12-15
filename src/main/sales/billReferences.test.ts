import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { checkoutSchema } from '@shared/schemas/sales'
import { setUpStore, taxClassId, variant } from '../test/store'

/** Phase E, M11-18 and M11-19: the buyer's order number and date, and details typed for one bill. */
describe('Order number and custom details on a bill (M11-18, M11-19)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let cash: number
  let keys = 0

  const sell = (references?: unknown) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `r-${++keys}`,
      ...(references === undefined ? {} : { references }),
      lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: 100_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 100_00, tenderedMinor: 100_00 }]
    } as never)
  const page = (saleId: number): string =>
    bed.printingService.previewInvoiceA4(bed.actor(), { saleId }).html

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100_00, mrpMinor: 100_00 })]
    }).variants[0]!.variantId
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    bed.printingService.setInvoicePrinterConfig(bed.actor(), {
      enabled: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
  })

  it('has nothing extra on a bill with no details', () => {
    const sale = sell()
    expect(bed.salesService.get(bed.actor(), sale.saleId)?.references ?? null).toBeNull()
    expect(page(sale.saleId)).not.toContain('Order no.')
  })

  it('keeps the order number, date and details, and prints them on the A4 invoice', () => {
    const sale = sell({
      poNumber: 'PO-7781',
      poDate: '2026-12-10',
      custom: [{ label: 'Vehicle no.', value: 'TN 59 AB 1234' }]
    })

    expect(bed.salesService.get(bed.actor(), sale.saleId)?.references).toEqual({
      poNumber: 'PO-7781',
      poDate: '2026-12-10',
      custom: [{ label: 'Vehicle no.', value: 'TN 59 AB 1234' }]
    })
    const html = page(sale.saleId)
    expect(html).toContain('Order no.')
    expect(html).toContain('PO-7781')
    expect(html).toContain('10 Dec 2026')
    expect(html).toContain('Vehicle no.')
    expect(html).toContain('TN 59 AB 1234')
  })

  it('prints a note typed on one line under that item, on the A4 invoice and the receipt (M11-15)', () => {
    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'note-1',
      lines: [
        { variantId, quantityMilli: 1_000, unitPriceMinor: 100_00, note: '  Gift wrapped  ' }
      ],
      payments: [{ paymentMethodId: cash, amountMinor: 100_00, tenderedMinor: 100_00 }]
    })

    expect(bed.salesService.get(bed.actor(), sale.saleId).lines[0]!.note).toBe('Gift wrapped')
    expect(page(sale.saleId)).toContain('Gift wrapped')
    const receipt = bed.printingService.previewReceipt(bed.actor(), { saleId: sale.saleId })
    expect(receipt.lines.join('\n')).toContain('Gift wrapped')
    const plain = sell()
    expect(bed.salesService.get(bed.actor(), plain.saleId).lines[0]!.note ?? null).toBeNull()
  })

  it('prints the due date on a credit bill of a customer with payment terms (M11-17)', () => {
    const customerId = bed.customerService.create(bed.actor(), {
      name: 'Net Fifteen',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      paymentTermsDays: 15
    }).customerId
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId,
      allowCredit: true,
      creditLimitMinor: 10_000_00
    })
    const onAccount = bed.paymentService
      .listMethods({ includeCredit: true })
      .find((m) => m.kind === 'credit')!
    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'terms-1',
      customerId,
      lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: 100_00 }],
      payments: [{ paymentMethodId: onAccount.paymentMethodId, amountMinor: 100_00 }]
    })
    expect(page(sale.saleId)).toContain('Due date')
    // A bill paid in cash has no due date.
    expect(page(sell().saleId)).not.toContain('Due date')
  })

  it('refuses more than four details and a badly written date', () => {
    const base = {
      checkoutKey: 'k',
      lines: [{ variantId: 1, quantityMilli: 1000, unitPriceMinor: 100 }],
      payments: []
    }
    const five = Array.from({ length: 5 }, (_, i) => ({ label: `L${i}`, value: 'x' }))
    expect(
      checkoutSchema.safeParse({
        ...base,
        references: { poNumber: null, poDate: null, custom: five }
      }).success
    ).toBe(false)
    expect(
      checkoutSchema.safeParse({
        ...base,
        references: { poNumber: null, poDate: '10/12/2026', custom: [] }
      }).success
    ).toBe(false)
    expect(
      checkoutSchema.safeParse({
        ...base,
        references: { poNumber: 'A', poDate: '2026-12-10', custom: [] }
      }).success
    ).toBe(true)
  })
})

describe('Last prices to a customer (M11-20)', () => {
  const getDb = useMigratedDb()

  it('gives the last five prices of an item to a customer, newest first, without voided bills', async () => {
    const bed = await setUpStore(getDb())
    const variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100_00, mrpMinor: null })]
    }).variants[0]!.variantId
    const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    const customer = (name: string) =>
      bed.customerService.create(bed.actor(), {
        name,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).customerId
    const meena = customer('Meena')
    const other = customer('Other')
    const sell = (customerId: number, price: number, key: string) =>
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: key,
        customerId,
        lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: price }],
        payments: [{ paymentMethodId: cash, amountMinor: price, tenderedMinor: price }]
      })
    const sales = [90, 91, 92, 93, 94, 95, 96].map((p, i) => sell(meena, p * 100, `m-${i}`))
    sell(other, 50_00, 'o-1')
    bed.salesService.voidSale(bed.actor(), { saleId: sales[6]!.saleId, reason: 'Wrong bill' })

    const prices = bed.salesService.lastPrices(bed.actor(), meena, variantId)

    expect(prices.map((p) => p.unitPriceMinor)).toEqual([95_00, 94_00, 93_00, 92_00, 91_00])
    expect(prices[0]!.invoiceNumber).toBe(sales[5]!.invoiceNumber)
    expect(bed.salesService.lastPrices(bed.actor(), customer('New'), variantId)).toEqual([])
  })
})
