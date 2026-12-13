import { beforeEach, describe, expect, it } from 'vitest'
import { TEST_STORE } from '@shared/test/stores'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

// The store is in Maharashtra (27). The buyers are in Tamil Nadu (33) and Maharashtra.
const CHENNAI_GSTIN = '33AAPFU0939F1Z2'
const MUMBAI_GSTIN = '27AAPFU0939F1ZV'

/** GST phase C, step 2: a sale carries CGST + SGST, or IGST when it is delivered to another state. */
describe('Inter-state sales (GST phase C, step 2)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let cash: number
  let chennai: number
  let mumbai: number
  let walkIn: number
  let keys = 0

  const addCustomer = (name: string, taxRegistrationNumber: string | null): number =>
    bed.customerService.create(bed.actor(), {
      name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber
    }).customerId

  /** 10 soaps at ₹100.00 each, GST 18%, tax included: a ₹1,000.00 bill. */
  const sell = (customerId: number | null, supply?: 'intra' | 'inter' | null) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `s-${++keys}`,
      customerId,
      ...(supply === undefined ? {} : { supply }),
      lines: [{ variantId, quantityMilli: 10_000, unitPriceMinor: 100_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 1_000_00, tenderedMinor: 1_000_00 }]
    })
  const codes = (sale: ReturnType<typeof sell>): string[] =>
    sale.taxSummary.map((row) => row.code).sort()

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
    chennai = addCustomer('Chennai Traders', CHENNAI_GSTIN)
    mumbai = addCustomer('Mumbai Traders', MUMBAI_GSTIN)
    walkIn = addCustomer('Walk In', null)
  })

  it('charges IGST at the full rate to a buyer with a GSTIN in another state', () => {
    const sale = sell(chennai)
    expect(codes(sale)).toEqual(['IGST'])
    expect(sale.taxSummary[0]!.rateBp).toBe(1800)
    expect(sale.placeOfSupplyCode).toBe('33')
    // The shelf price does not move: only the tax lines change.
    expect(sale.grandTotalMinor).toBe(1_000_00)
    expect(sale.taxableMinor + sale.taxMinor).toBe(1_000_00)
  })

  it('keeps CGST and SGST for a buyer in the store’s state, or with no GSTIN, or no customer', () => {
    for (const customerId of [mumbai, walkIn, null]) {
      const sale = sell(customerId)
      expect(codes(sale)).toEqual(['CGST', 'SGST'])
      expect(sale.placeOfSupplyCode).toBeNull()
    }
  })

  it('has the same total and the same taxable value either way', () => {
    const inter = sell(chennai)
    const intra = sell(chennai, 'intra')
    expect(codes(intra)).toEqual(['CGST', 'SGST'])
    expect(intra.placeOfSupplyCode).toBeNull()
    expect(inter.grandTotalMinor).toBe(intra.grandTotalMinor)
    expect(inter.taxableMinor).toBe(intra.taxableMinor)
    expect(inter.taxMinor).toBe(intra.taxMinor)
  })

  it('uses the customer’s state when the cashier says the goods are delivered, for a buyer with no GSTIN', () => {
    const buyer = bed.customerService.create(bed.actor(), {
      name: 'Madurai Retail',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      stateCode: '33'
    }).customerId
    // At the counter the goods are collected here, so a state alone does not change the tax.
    expect(codes(sell(buyer))).toEqual(['CGST', 'SGST'])
    const delivered = sell(buyer, 'inter')
    expect(codes(delivered)).toEqual(['IGST'])
    expect(delivered.placeOfSupplyCode).toBe('33')
  })

  it('previews the tax for the till screen, the same way the checkout decides', () => {
    const preview = (customerId: number | null, supply?: 'intra' | 'inter' | null) =>
      bed.salesService.previewSupply(bed.actor(), { customerId, supply })
    expect(preview(null)).toEqual({
      supply: 'intra',
      placeOfSupplyName: null,
      canChoose: false,
      otherStateName: null
    })
    expect(preview(mumbai).canChoose).toBe(false)
    expect(preview(chennai)).toEqual({
      supply: 'inter',
      placeOfSupplyName: '33 Tamil Nadu',
      canChoose: true,
      otherStateName: '33 Tamil Nadu'
    })
    expect(preview(chennai, 'intra')).toMatchObject({
      supply: 'intra',
      placeOfSupplyName: null,
      canChoose: true
    })
    // A choice that cannot be used falls back to the default: the checkout is what refuses it.
    expect(preview(mumbai, 'inter').supply).toBe('intra')
    expect(preview(walkIn, 'inter').supply).toBe('intra')
  })

  it('previews no choice for a store that does not charge GST', () => {
    bed.storeService.update(bed.actor(), { ...TEST_STORE, taxRegistrationNumber: null })
    expect(bed.salesService.previewSupply(bed.actor(), { customerId: chennai })).toEqual({
      supply: 'intra',
      placeOfSupplyName: null,
      canChoose: false,
      otherStateName: null
    })
  })

  it('refuses IGST when there is no buyer in another state, and saves nothing', async () => {
    const refused = await rejection(() => sell(mumbai, 'inter'))
    expect(refused.code).toBe('VALIDATION_FAILED')
    expect(JSON.stringify(refused.details ?? {})).toMatch(/another state/)
    const noBuyer = await rejection(() => sell(null, 'inter'))
    expect(noBuyer.code).toBe('VALIDATION_FAILED')
    // Nothing was saved by the refused bills.
    expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
  })

  it('keeps the place of supply on the sale after the customer changes', () => {
    const sale = sell(chennai)
    bed.customerService.update(bed.actor(), {
      customerId: chennai,
      name: 'Chennai Traders',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: MUMBAI_GSTIN
    })
    expect(bed.salesService.get(bed.actor(), sale.saleId).placeOfSupplyCode).toBe('33')
    expect(codes(bed.salesService.get(bed.actor(), sale.saleId))).toEqual(['IGST'])
  })

  it('writes IGST and the place of supply on the audit entry, and what the cashier chose', () => {
    const sale = sell(chennai)
    sell(chennai, 'intra')
    const entries = getDb().all<{ details: string }>(
      "SELECT details FROM audit_logs WHERE action = 'sale.created' ORDER BY audit_log_id"
    )
    expect(entries[0]!.details).toMatch(/IGST/)
    expect(entries[0]!.details).toMatch(/33 Tamil Nadu/)
    expect(entries[0]!.details).not.toMatch(/supplyChosenByCashier/)
    expect(entries[1]!.details).toMatch(/supplyChosenByCashier/)
    expect(sale.invoiceNumber).toBeTruthy()
  })

  it('follows the sale on a return: the credit has IGST too', () => {
    const sale = sell(chennai)
    const result = bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        { saleItemId: sale.lines[0]!.saleItemId, quantityMilli: 2_000, disposition: 'restock' }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 200_00 }]
    })
    const rows = getDb().all<{ tax_component_code: string }>(
      `SELECT DISTINCT tax_component_code FROM sale_return_item_taxes WHERE sale_return_item_id IN
         (SELECT sale_return_item_id FROM sale_return_items WHERE sale_return_id = ?)`,
      [result.saleReturnId]
    )
    expect(rows.map((r) => r.tax_component_code)).toEqual(['IGST'])
  })

  it('prices an exchange the same way: the replacement bill has IGST and the difference is exact', () => {
    const sale = sell(chennai)
    const exchange = bed.exchangeService.create(bed.actor(), {
      checkoutKey: 'ex-1',
      saleId: sale.saleId,
      reason: null,
      returnLines: [
        { saleItemId: sale.lines[0]!.saleItemId, quantityMilli: 2_000, disposition: 'restock' }
      ],
      replacementLines: [{ variantId, quantityMilli: 3_000, unitPriceMinor: 100_00 }],
      settlement: [{ paymentMethodId: cash, amountMinor: 100_00, tenderedMinor: 100_00 }]
    })
    const replacement = exchange.sale
    expect(codes(replacement)).toEqual(['IGST'])
    expect(replacement.placeOfSupplyCode).toBe('33')
  })

  it('prints the state and the tax that agree: IGST with Tamil Nadu, CGST and SGST with Maharashtra', () => {
    bed.printingService.setInvoicePrinterConfig(bed.actor(), {
      enabled: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    const inter = sell(chennai)
    const intra = sell(chennai, 'intra')
    const interPage = bed.printingService.previewInvoiceA4(bed.actor(), { saleId: inter.saleId })
    expect(interPage.html).toContain('Tamil Nadu (33)')
    expect(interPage.html).toContain('IGST')
    expect(interPage.html).not.toContain('SGST')
    const intraPage = bed.printingService.previewInvoiceA4(bed.actor(), { saleId: intra.saleId })
    expect(intraPage.html).toContain('Maharashtra (27)')
    expect(intraPage.html).toContain('SGST')
    expect(intraPage.html).not.toContain('IGST')

    // The credit note follows the invoice it is against.
    const back = bed.returnService.create(bed.actor(), {
      saleId: inter.saleId,
      reason: null,
      lines: [
        { saleItemId: inter.lines[0]!.saleItemId, quantityMilli: 1_000, disposition: 'restock' }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 100_00 }]
    })
    const note = bed.returnService.previewCreditNoteA4(bed.actor(), {
      saleReturnId: back.saleReturnId
    })
    expect(note.html).toContain('Tamil Nadu (33)')
    expect(note.html).toContain('IGST')
    expect(note.html).not.toContain('SGST')
  })

  it('keeps the delivery address on the sale: the customer’s own, or the one typed on the bill (Phase B)', () => {
    bed.printingService.setInvoicePrinterConfig(bed.actor(), {
      enabled: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    const buyer = bed.customerService.create(bed.actor(), {
      name: 'Madurai Retail',
      phone: null,
      email: null,
      address: '4 Market Road, Madurai',
      taxRegistrationNumber: null,
      shippingAddress: 'Godown 7, Mattuthavani, Madurai'
    }).customerId
    const page = (saleId: number) =>
      bed.printingService.previewInvoiceA4(bed.actor(), { saleId }).html
    const line = (extra: { shippingAddress?: string | null }) =>
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: `ship-${++keys}`,
        customerId: buyer,
        ...extra,
        lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: 100_00 }],
        payments: [{ paymentMethodId: cash, amountMinor: 100_00, tenderedMinor: 100_00 }]
      })
    // Left out: the customer's saved delivery address.
    expect(page(line({}).saleId)).toContain('Godown 7, Mattuthavani, Madurai')
    // Typed on this bill: that one.
    const typed = line({ shippingAddress: 'Shop 2, Anna Nagar, Madurai' })
    expect(page(typed.saleId)).toContain('Shop 2, Anna Nagar, Madurai')
    expect(page(typed.saleId)).not.toContain('Godown 7')
    // None: no Ship to block.
    expect(page(line({ shippingAddress: null }).saleId)).not.toContain('Ship to')
    // The sale keeps it even if the customer's address changes afterwards.
    const kept = line({})
    bed.customerService.update(bed.actor(), {
      customerId: buyer,
      name: 'Madurai Retail',
      phone: null,
      email: null,
      address: '4 Market Road, Madurai',
      taxRegistrationNumber: null,
      shippingAddress: 'Somewhere else'
    })
    expect(page(kept.saleId)).toContain('Godown 7, Mattuthavani, Madurai')
    // A delivery address equal to the billing address is not printed twice.
    const same = bed.customerService.create(bed.actor(), {
      name: 'Same Place',
      phone: null,
      email: null,
      address: '9 Same Street',
      taxRegistrationNumber: null,
      shippingAddress: '9 Same Street'
    }).customerId
    const plain = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'ship-same',
      customerId: same,
      lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: 100_00 }],
      payments: [{ paymentMethodId: cash, amountMinor: 100_00, tenderedMinor: 100_00 }]
    })
    expect(page(plain.saleId)).not.toContain('Ship to')
  })

  it('charges no GST at all for a store that is not registered, and refuses IGST there', async () => {
    bed.storeService.update(bed.actor(), { ...TEST_STORE, taxRegistrationNumber: null })
    const sale = sell(chennai)
    expect(sale.taxSummary).toEqual([])
    expect(sale.placeOfSupplyCode).toBeNull()
    const refused = await rejection(() => sell(chennai, 'inter'))
    expect(refused.code).toBe('VALIDATION_FAILED')
    expect(JSON.stringify(refused.details ?? {})).toMatch(/GST stores only/)
  })

  it('leaves the database sound', () => {
    sell(chennai)
    sell(mumbai)
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  })
})
