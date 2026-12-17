import { beforeEach, describe, expect, it } from 'vitest'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const CHENNAI_GSTIN = '33AAPFU0939F1Z2'

/** Phase C, M31-01, M31-02, M31-09: quotations, sale orders and delivery challans. */
describe('Sales documents (M31)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let rice: number
  let soap: number
  let anand: number
  let chennai: number
  let cash: number

  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const lines = (...pairs: [number, number][]) =>
    pairs.map(([variantId, quantityMilli]) => ({
      variantId,
      quantityMilli,
      unitPriceMinor: variantId === rice ? 320_00 : 50_00
    }))

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    const make = (name: string, sku: string, tax: string, price: number) =>
      bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, tax),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, sellingPriceMinor: price, mrpMinor: null })]
      }).variants[0]!.variantId
    rice = make('Ponni Rice 5 kg', 'RICE', 'GST 5%', 320_00)
    soap = make('Neem Soap', 'SOAP', 'GST 18%', 50_00)
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [
        { variantId: rice, quantityDeltaMilli: 50_000 },
        { variantId: soap, quantityDeltaMilli: 50_000 }
      ]
    })
    const customer = (name: string, taxRegistrationNumber: string | null) =>
      bed.customerService.create(actor, {
        name,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber
      }).customerId
    anand = customer('Anand Stores', null)
    chennai = customer('Chennai Traders', CHENNAI_GSTIN)
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
  })

  describe('a quotation (M31-02)', () => {
    it('is numbered, priced like a bill, and has no effect on stock, sales or money', () => {
      const stockBefore = [onHand(rice), onHand(soap)]
      const doc = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: anand,
        dueOn: null,
        notes: 'Delivery in 3 days',
        lines: lines([rice, 2_000], [soap, 3_000])
      })
      expect(doc).toMatchObject({
        kind: 'estimate',
        documentNumber: 'EST000001',
        status: 'open',
        customerName: 'Anand Stores',
        notes: 'Delivery in 3 days'
      })
      expect(doc.lines).toHaveLength(2)

      // It comes to exactly what the same goods would on a bill.
      const sale = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'same-goods',
        customerId: anand,
        lines: lines([rice, 2_000], [soap, 3_000]),
        payments: [{ paymentMethodId: cash, amountMinor: doc.grandTotalMinor }]
      })
      expect(doc.grandTotalMinor).toBe(sale.grandTotalMinor)
      expect(doc.taxMinor).toBe(sale.taxMinor)
      expect(doc.taxableMinor).toBe(sale.taxableMinor)
      expect(doc.taxSummary.map((t) => [t.code, t.rateBp])).toEqual(
        sale.taxSummary.map((t) => [t.code, t.rateBp])
      )

      // Nothing but the sale above moved: the quotation itself left stock and money alone.
      expect(onHand(rice)).toBe(stockBefore[0]! - 2_000)
      expect(count('sales')).toBe(1)
      expect(count('sale_payments')).toBe(1)
    })

    it('can be for someone who is not a customer, and numbers run on', () => {
      const first = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        lines: lines([soap, 1_000])
      })
      const second = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        lines: lines([soap, 1_000])
      })
      expect(first.customerId).toBeNull()
      expect([first.documentNumber, second.documentNumber]).toEqual(['EST000001', 'EST000002'])
    })

    it('carries IGST and the state for a buyer in another state, like a bill', () => {
      const doc = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: chennai,
        lines: lines([soap, 2_000])
      })
      expect(doc.taxSummary.map((t) => t.code)).toEqual(['IGST'])
      expect(doc.placeOfSupplyCode).toBe('33')
      const here = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: chennai,
        supply: 'intra',
        lines: lines([soap, 2_000])
      })
      expect(here.taxSummary.map((t) => t.code).sort()).toEqual(['CGST', 'SGST'])
      expect(here.placeOfSupplyCode).toBeNull()
    })

    it('keeps the delivery address: the customer’s own, or the one typed', () => {
      const withAddress = bed.customerService.create(bed.actor(), {
        name: 'Madurai Retail',
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null,
        shippingAddress: 'Godown 7, Madurai'
      }).customerId
      const own = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: withAddress,
        lines: lines([soap, 1_000])
      })
      expect(own.shippingAddress).toBe('Godown 7, Madurai')
      const typed = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: withAddress,
        shippingAddress: 'Shop 2, Anna Nagar',
        lines: lines([soap, 1_000])
      })
      expect(typed.shippingAddress).toBe('Shop 2, Anna Nagar')
    })

    it('can be changed while it is open: every line is replaced and the total follows', () => {
      const doc = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: anand,
        lines: lines([rice, 2_000])
      })
      const changed = bed.documentService.update(bed.actor(), {
        salesDocumentId: doc.salesDocumentId,
        customerId: anand,
        notes: 'Changed',
        lines: lines([soap, 4_000], [rice, 1_000])
      })
      expect(changed.documentNumber).toBe(doc.documentNumber)
      expect(changed.lines.map((l) => l.variantId)).toEqual([soap, rice])
      expect(changed.notes).toBe('Changed')
      expect(changed.grandTotalMinor).not.toBe(doc.grandTotalMinor)
      expect(count('sales_document_items')).toBe(2)
    })

    it('is cancelled with a reason, then cannot be changed or cancelled again', async () => {
      const doc = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        lines: lines([soap, 1_000])
      })
      const cancelled = bed.documentService.cancel(bed.actor(), {
        salesDocumentId: doc.salesDocumentId,
        reason: 'Customer went elsewhere'
      })
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        cancelReason: 'Customer went elsewhere'
      })
      const edit = await rejection(() =>
        bed.documentService.update(bed.actor(), {
          salesDocumentId: doc.salesDocumentId,
          lines: lines([soap, 2_000])
        })
      )
      expect(edit.code).toBe('CONFLICT')
      expect(edit.message).toMatch(/cancelled/)
      const again = await rejection(() =>
        bed.documentService.cancel(bed.actor(), {
          salesDocumentId: doc.salesDocumentId,
          reason: 'Again'
        })
      )
      expect(again.code).toBe('CONFLICT')
    })

    it('refuses a due date in the past, an inactive customer and an unknown item, and saves nothing', async () => {
      const past = await rejection(() =>
        bed.documentService.create(bed.actor(), {
          kind: 'estimate',
          dueOn: '2020-01-01',
          lines: lines([soap, 1_000])
        })
      )
      expect(past.code).toBe('VALIDATION_FAILED')
      bed.customerService.setActive(bed.actor(), { customerId: anand, active: false })
      const gone = await rejection(() =>
        bed.documentService.create(bed.actor(), {
          kind: 'estimate',
          customerId: anand,
          lines: lines([soap, 1_000])
        })
      )
      expect(gone.code).toBe('VALIDATION_FAILED')
      const unknown = await rejection(() =>
        bed.documentService.create(bed.actor(), {
          kind: 'estimate',
          lines: [{ variantId: 9999, quantityMilli: 1_000, unitPriceMinor: 100 }]
        })
      )
      expect(unknown.code).toBe('VALIDATION_FAILED')
      expect(count('sales_documents')).toBe(0)
      // A refused request does not use up a number.
      expect(
        bed.documentService.create(bed.actor(), { kind: 'estimate', lines: lines([soap, 1_000]) })
          .documentNumber
      ).toBe('EST000001')
    })

    it('writes an audit entry for each step', () => {
      const doc = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: anand,
        lines: lines([soap, 1_000])
      })
      bed.documentService.update(bed.actor(), {
        salesDocumentId: doc.salesDocumentId,
        customerId: anand,
        lines: lines([soap, 2_000])
      })
      bed.documentService.cancel(bed.actor(), {
        salesDocumentId: doc.salesDocumentId,
        reason: 'No longer needed'
      })
      const actions = bed
        .audit()
        .map((e) => e.action)
        .filter((a) => a.startsWith('estimate.'))
      expect(actions).toEqual(['estimate.created', 'estimate.updated', 'estimate.cancelled'])
      expect(
        JSON.stringify(bed.audit().find((e) => e.action === 'estimate.created')!.details)
      ).toMatch(/EST000001/)
    })
  })

  describe('orders and challans need a customer (M31-03, M31-04)', () => {
    it('refuses either without one, and numbers them SO and DC', async () => {
      for (const kind of ['sale_order', 'delivery_challan'] as const) {
        const refused = await rejection(() =>
          bed.documentService.create(bed.actor(), { kind, lines: lines([soap, 1_000]) })
        )
        expect(refused.code).toBe('VALIDATION_FAILED')
      }
      const order = bed.documentService.create(bed.actor(), {
        kind: 'sale_order',
        customerId: anand,
        dueOn: '2099-01-01',
        lines: lines([soap, 1_000])
      })
      const challan = bed.documentService.create(bed.actor(), {
        kind: 'delivery_challan',
        customerId: anand,
        lines: lines([soap, 1_000])
      })
      expect([order.documentNumber, challan.documentNumber]).toEqual(['SO000001', 'DC000001'])
    })
  })

  describe('changing the customer on an order with an advance', () => {
    let advKey = 0
    const balance = (customerId: number): number =>
      bed.creditService.getCreditStatus(bed.actor(), { customerId }).balanceMinor
    const advance = (salesDocumentId: number, amountMinor: number) =>
      bed.documentService.recordAdvance(bed.actor(), {
        salesDocumentId,
        requestKey: `adv-${++advKey}`,
        amountMinor,
        paymentMethodId: cash,
        reference: null,
        note: null
      })

    it('refuses changing the customer with an advance, while other edits with the same customer work', async () => {
      const order = bed.documentService.create(bed.actor(), {
        kind: 'sale_order',
        customerId: anand,
        lines: lines([soap, 2_000])
      })
      const taken = advance(order.salesDocumentId, 100_00)
      const receipt = taken.advances[0]!.receiptNumber

      const refused = await rejection(() =>
        bed.documentService.update(bed.actor(), {
          salesDocumentId: order.salesDocumentId,
          customerId: chennai,
          notes: 'Should not save',
          lines: lines([rice, 1_000])
        })
      )
      expect(refused.code).toBe('CONFLICT')
      expect(refused.message).toBe(
        `This sale order has an advance (${receipt}), so its customer can't be changed. Reverse the advance on the customer's account first.`
      )

      const unchanged = bed.documentService.get(bed.actor(), order.salesDocumentId)
      expect(unchanged.customerId).toBe(anand)
      expect(unchanged.notes).toBeNull()
      expect(unchanged.lines.map((l) => [l.variantId, l.quantityMilli])).toEqual([[soap, 2_000]])
      expect(unchanged.advanceMinor).toBe(100_00)
      expect(unchanged.advances).toHaveLength(1)
      expect(unchanged.advances[0]!.reversed).toBe(false)
      expect(balance(anand)).toBe(-100_00)
      expect(balance(chennai)).toBe(0)

      const edited = bed.documentService.update(bed.actor(), {
        salesDocumentId: order.salesDocumentId,
        customerId: anand,
        notes: 'Updated note',
        lines: lines([rice, 1_000])
      })
      expect(edited.customerId).toBe(anand)
      expect(edited.notes).toBe('Updated note')
      expect(edited.lines.map((l) => [l.variantId, l.quantityMilli])).toEqual([[rice, 1_000]])
      expect(edited.advanceMinor).toBe(100_00)
    })

    it('allows changing the customer after the advance is reversed, and a new advance belongs to the new customer', () => {
      const order = bed.documentService.create(bed.actor(), {
        kind: 'sale_order',
        customerId: anand,
        lines: lines([soap, 2_000])
      })
      const taken = advance(order.salesDocumentId, 100_00)
      bed.creditService.reverseRepayment(bed.actor(), {
        customerReceiptId: taken.advances[0]!.customerReceiptId,
        reason: 'Entered by mistake'
      })
      expect(balance(anand)).toBe(0)

      const moved = bed.documentService.update(bed.actor(), {
        salesDocumentId: order.salesDocumentId,
        customerId: chennai,
        lines: lines([soap, 2_000])
      })
      expect(moved.customerId).toBe(chennai)
      expect(moved.customerName).toBe('Chennai Traders')

      const next = advance(order.salesDocumentId, 50_00)
      expect(next.advanceMinor).toBe(50_00)
      expect(balance(anand)).toBe(0)
      expect(balance(chennai)).toBe(-50_00)
    })

    it('names only the advance left when one of two advances is reversed', async () => {
      const order = bed.documentService.create(bed.actor(), {
        kind: 'sale_order',
        customerId: anand,
        lines: lines([soap, 2_000])
      })
      const first = advance(order.salesDocumentId, 40_00).advances[0]!
      const second = advance(order.salesDocumentId, 60_00).advances[1]!

      const bothRefused = await rejection(() =>
        bed.documentService.update(bed.actor(), {
          salesDocumentId: order.salesDocumentId,
          customerId: chennai,
          lines: lines([soap, 2_000])
        })
      )
      expect(bothRefused.code).toBe('CONFLICT')
      expect(bothRefused.message).toBe(
        `This sale order has an advance (${first.receiptNumber}, ${second.receiptNumber}), so its customer can't be changed. Reverse the advance on the customer's account first.`
      )

      bed.creditService.reverseRepayment(bed.actor(), {
        customerReceiptId: first.customerReceiptId,
        reason: 'Entered by mistake'
      })

      const oneRefused = await rejection(() =>
        bed.documentService.update(bed.actor(), {
          salesDocumentId: order.salesDocumentId,
          customerId: chennai,
          lines: lines([soap, 2_000])
        })
      )
      expect(oneRefused.code).toBe('CONFLICT')
      expect(oneRefused.message).toBe(
        `This sale order has an advance (${second.receiptNumber}), so its customer can't be changed. Reverse the advance on the customer's account first.`
      )
      expect(oneRefused.message).not.toContain(first.receiptNumber)
      expect(bed.documentService.get(bed.actor(), order.salesDocumentId).customerId).toBe(anand)
      expect(balance(anand)).toBe(-60_00)
      expect(balance(chennai)).toBe(0)
    })
  })

  describe('lists (M31-07)', () => {
    it('filters by kind, status, customer, search, dates and overdue', () => {
      const make = (kind: 'estimate' | 'sale_order', customerId: number, dueOn?: string) =>
        bed.documentService.create(bed.actor(), {
          kind,
          customerId,
          ...(dueOn ? { dueOn } : {}),
          lines: lines([soap, 1_000])
        })
      const a = make('estimate', anand)
      make('estimate', chennai)
      make('sale_order', anand, '2099-01-01')
      bed.documentService.cancel(bed.actor(), { salesDocumentId: a.salesDocumentId, reason: 'x' })

      const list = (filter: Parameters<typeof bed.documentService.list>[1]) =>
        bed.documentService.list(bed.actor(), filter)
      expect(list({ kind: 'estimate' }).total).toBe(2)
      expect(list({ kind: 'sale_order' }).total).toBe(1)
      expect(
        list({ kind: 'estimate', status: 'cancelled' }).items.map((d) => d.documentNumber)
      ).toEqual(['EST000001'])
      expect(list({ kind: 'estimate', status: 'unfinished' }).total).toBe(1)
      expect(list({ kind: 'estimate', customerId: chennai }).total).toBe(1)
      expect(list({ kind: 'estimate', search: 'Anand' }).total).toBe(1)
      expect(list({ kind: 'estimate', search: 'EST000002' }).total).toBe(1)
      const today = new Date(bed.clock.now()).toISOString().slice(0, 10)
      expect(list({ kind: 'estimate', from: today, to: today }).total).toBe(2)
      expect(list({ kind: 'estimate', from: '2000-01-01', to: '2000-01-02' }).total).toBe(0)
      expect(list({ kind: 'sale_order', overdue: true }).total).toBe(0)
    })

    it('lists a due document as overdue only after its date', () => {
      const order = bed.documentService.create(bed.actor(), {
        kind: 'sale_order',
        customerId: anand,
        dueOn: '2099-01-01',
        lines: lines([soap, 1_000])
      })
      // Age the due date, as time would: the service refuses to save a date in the past.
      getDb().run('UPDATE sales_documents SET due_on = ? WHERE sales_document_id = ?', [
        '2020-01-01',
        order.salesDocumentId
      ])
      expect(
        bed.documentService.list(bed.actor(), { kind: 'sale_order', overdue: true }).total
      ).toBe(1)
    })
  })

  describe('who may do what (M31-09)', () => {
    it('lets a manager make all three, a cashier only quotations, and an inventory operator none', async () => {
      await bed.signInAs('manager')
      for (const kind of ['estimate', 'sale_order', 'delivery_challan'] as const) {
        expect(
          bed.documentService.create(bed.actor(), {
            kind,
            customerId: anand,
            lines: lines([soap, 1_000])
          }).kind
        ).toBe(kind)
      }
      await bed.signInAs('cashier')
      expect(
        bed.documentService.create(bed.actor(), { kind: 'estimate', lines: lines([soap, 1_000]) })
          .kind
      ).toBe('estimate')
      for (const kind of ['sale_order', 'delivery_challan'] as const) {
        const refused = await rejection(() =>
          bed.documentService.create(bed.actor(), {
            kind,
            customerId: anand,
            lines: lines([soap, 1_000])
          })
        )
        expect(refused.code).toBe('FORBIDDEN')
      }
      // A cashier cannot read, change or cancel an order either.
      const orderId = bed.documentService.list(
        await (async () => {
          await bed.signInAs('manager')
          return bed.actor()
        })(),
        { kind: 'sale_order' }
      ).items[0]!.salesDocumentId
      await bed.signInAs('cashier')
      expect((await rejection(() => bed.documentService.get(bed.actor(), orderId))).code).toBe(
        'FORBIDDEN'
      )
      expect(
        (
          await rejection(() =>
            bed.documentService.cancel(bed.actor(), { salesDocumentId: orderId, reason: 'x' })
          )
        ).code
      ).toBe('FORBIDDEN')
      await bed.signInAs('inventory_operator')
      expect(
        (await rejection(() => bed.documentService.list(bed.actor(), { kind: 'estimate' }))).code
      ).toBe('FORBIDDEN')
    })
  })

  it('leaves the database sound and the numbers of bills alone', () => {
    bed.documentService.create(bed.actor(), { kind: 'estimate', lines: lines([soap, 1_000]) })
    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'after-quote',
      lines: lines([soap, 1_000]),
      payments: [{ paymentMethodId: cash, amountMinor: 50_00 }]
    })
    expect(sale.invoiceNumber).toBe('INV000001')
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
    expect(getDb().all('PRAGMA foreign_key_check')).toEqual([])
  })
})

describe('Printing documents on A4 (M31)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let soap: number
  let anand: number

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sku: 'SOAP', sellingPriceMinor: 50_00, mrpMinor: null })]
    }).variants[0]!.variantId
    anand = bed.customerService.create(bed.actor(), {
      name: 'Anand Stores',
      phone: null,
      email: null,
      address: '4 Market Road',
      taxRegistrationNumber: null
    }).customerId
  })

  const quote = () =>
    bed.documentService.create(bed.actor(), {
      kind: 'estimate',
      customerId: anand,
      lines: [{ variantId: soap, quantityMilli: 2_000, unitPriceMinor: 50_00 }]
    })
  const switchOn = () =>
    bed.printingService.setInvoicePrinterConfig(bed.actor(), {
      enabled: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })

  it('previews the page, with the customer and the lines, when A4 is on', () => {
    switchOn()
    const doc = quote()
    const preview = bed.documentService.previewA4(bed.actor(), doc.salesDocumentId)
    expect(preview.documentNumber).toBe('EST000001')
    expect(preview.html).toContain('QUOTATION')
    expect(preview.html).toContain('Anand Stores')
    expect(preview.html).toContain('4 Market Road')
    expect(preview.html).toContain('Neem Soap')
    expect(preview.document.payments).toEqual([])
  })

  it('refuses while A4 is off, with the plain message', async () => {
    const doc = quote()
    const refused = await rejection(() =>
      bed.documentService.printA4(bed.actor(), { salesDocumentId: doc.salesDocumentId, pdf: true })
    )
    expect(refused.message).toMatch(/A4 invoices are switched off/)
  })

  it('needs the permission of the document: a cashier can print a quotation but not an order', async () => {
    switchOn()
    await bed.signInAs('manager')
    const order = bed.documentService.create(bed.actor(), {
      kind: 'sale_order',
      customerId: anand,
      lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 50_00 }]
    })
    const doc = quote()
    await bed.signInAs('cashier')
    expect(bed.documentService.previewA4(bed.actor(), doc.salesDocumentId).html).toContain(
      'QUOTATION'
    )
    const refused = await rejection(() =>
      Promise.resolve().then(() =>
        bed.documentService.previewA4(bed.actor(), order.salesDocumentId)
      )
    )
    expect(refused.code).toBe('FORBIDDEN')
  })
})
