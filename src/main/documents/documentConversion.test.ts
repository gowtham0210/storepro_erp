import { beforeEach, describe, expect, it } from 'vitest'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** Phase C, M31-03, M31-04, M31-05, M31-08: orders, challans and putting them on an invoice. */
describe('Orders, challans and invoices (M31)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let rice: number
  let soap: number
  let anand: number
  let meena: number
  let cash: number
  let keys = 0

  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const price = (variantId: number) => (variantId === rice ? 320_00 : 50_00)
  const lines = (...pairs: [number, number][]) =>
    pairs.map(([variantId, quantityMilli]) => ({
      variantId,
      quantityMilli,
      unitPriceMinor: price(variantId)
    }))
  const make = (
    kind: 'sale_order' | 'delivery_challan' | 'estimate',
    customerId: number,
    ...pairs: [number, number][]
  ) => bed.documentService.create(bed.actor(), { kind, customerId, lines: lines(...pairs) })
  const invoice = (
    customerId: number | null,
    ...parts: { variantId: number; quantityMilli: number; documentItemId?: number }[]
  ) => {
    const total = parts.reduce((s, p) => s + price(p.variantId) * (p.quantityMilli / 1000), 0)
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: `inv-${++keys}`,
      customerId,
      lines: parts.map((p) => ({ ...p, unitPriceMinor: price(p.variantId) })),
      payments: [{ paymentMethodId: cash, amountMinor: Math.round(total * 1.0) || 1 }]
    })
  }
  const itemOf = (doc: { salesDocumentId: number }, index = 0): number =>
    getDb().all<{ id: number }>(
      'SELECT sales_document_item_id AS id FROM sales_document_items WHERE sales_document_id = ? ORDER BY line_number',
      [doc.salesDocumentId]
    )[index]!.id
  const status = (id: number) => bed.documentService.get(bed.actor(), id)
  const stockMatchesMovements = (): void => {
    for (const v of [rice, soap]) {
      const fromMovements = getDb().get<{ n: number }>(
        'SELECT coalesce(sum(quantity_delta_milli), 0) AS n FROM v_inventory_movements WHERE variant_id = ?',
        [v]
      )!.n
      expect(onHand(v)).toBe(fromMovements)
    }
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const actor = bed.actor()
    const product = (name: string, sku: string, tax: string, cost: number) =>
      bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, tax),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, sellingPriceMinor: cost, mrpMinor: null })]
      }).variants[0]!.variantId
    rice = product('Ponni Rice 5 kg', 'RICE', 'GST 5%', 320_00)
    soap = product('Neem Soap', 'SOAP', 'GST 18%', 50_00)
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [
        { variantId: rice, quantityDeltaMilli: 20_000 },
        { variantId: soap, quantityDeltaMilli: 20_000 }
      ]
    })
    const customer = (name: string) =>
      bed.customerService.create(actor, {
        name,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).customerId
    anand = customer('Anand Stores')
    meena = customer('Meena Stores')
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
  })

  describe('a delivery challan takes the goods out of stock (M31-04)', () => {
    it('takes them out when it is made, and puts them back when it is cancelled', () => {
      const challan = make('delivery_challan', anand, [rice, 5_000])
      expect(onHand(rice)).toBe(15_000)
      const movement = getDb().get<{ movement_type: string; quantity_delta_milli: number }>(
        "SELECT movement_type, quantity_delta_milli FROM v_inventory_movements WHERE movement_type = 'challan'"
      )
      expect(movement).toEqual({ movement_type: 'challan', quantity_delta_milli: -5_000 })
      bed.documentService.cancel(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        reason: 'Goods came back'
      })
      expect(onHand(rice)).toBe(20_000)
      expect(
        getDb().get<{ n: number }>(
          "SELECT count(*) AS n FROM v_inventory_movements WHERE movement_type = 'challan_cancel'"
        )
      ).toEqual({ n: 1 })
      stockMatchesMovements()
    })

    it('refuses more than is in stock, and saves nothing', async () => {
      const refused = await rejection(() => make('delivery_challan', anand, [rice, 25_000]))
      expect(refused.code).toBe('CONFLICT')
      expect(refused.message).toMatch(/Not enough/)
      expect(onHand(rice)).toBe(20_000)
      expect(getDb().get('SELECT count(*) AS n FROM sales_documents')).toEqual({ n: 0 })
    })

    it('changes stock only by what a change adds or takes away', async () => {
      const challan = make('delivery_challan', anand, [rice, 5_000])
      bed.documentService.update(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        customerId: anand,
        lines: lines([rice, 8_000])
      })
      expect(onHand(rice)).toBe(12_000)
      bed.documentService.update(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        customerId: anand,
        lines: lines([rice, 2_000])
      })
      expect(onHand(rice)).toBe(18_000)
      // 18 are on the shelf and 2 are out, so changing to 21 needs 19 more than are there.
      const refused = await rejection(() =>
        bed.documentService.update(bed.actor(), {
          salesDocumentId: challan.salesDocumentId,
          customerId: anand,
          lines: lines([rice, 21_000])
        })
      )
      expect(refused.code).toBe('CONFLICT')
      expect(onHand(rice)).toBe(18_000)
      stockMatchesMovements()
    })

    it('is not a quotation or an order: those move nothing', () => {
      make('estimate', anand, [rice, 5_000])
      make('sale_order', anand, [rice, 5_000])
      expect(onHand(rice)).toBe(20_000)
    })
  })

  describe('an open sale order reserves stock without moving it (M31-03)', () => {
    it('shows what is promised, and less as it is invoiced', () => {
      const order = make('sale_order', anand, [rice, 6_000], [soap, 2_000])
      const reserved = (v: number) =>
        getDb().get<{ reserved_milli: number }>(
          'SELECT reserved_milli FROM v_reserved_stock WHERE variant_id = ?',
          [v]
        )?.reserved_milli
      expect(reserved(rice)).toBe(6_000)
      expect(onHand(rice)).toBe(20_000)
      invoice(anand, { variantId: rice, quantityMilli: 2_000, documentItemId: itemOf(order, 0) })
      expect(reserved(rice)).toBe(4_000)
      expect(reserved(soap)).toBe(2_000)
      bed.documentService.cancel(bed.actor(), {
        salesDocumentId: make('sale_order', meena, [soap, 1_000]).salesDocumentId,
        reason: 'x'
      })
      expect(reserved(soap)).toBe(2_000)
    })
  })

  describe('putting a challan on an invoice (M31-05)', () => {
    it('takes the goods out once: the invoice does not move the part that came from the challan', () => {
      const challan = make('delivery_challan', anand, [rice, 10_000])
      expect(onHand(rice)).toBe(10_000)
      const first = invoice(anand, {
        variantId: rice,
        quantityMilli: 4_000,
        documentItemId: itemOf(challan)
      })
      expect(onHand(rice)).toBe(10_000)
      expect(status(challan.salesDocumentId)).toMatchObject({ status: 'partial' })
      expect(status(challan.salesDocumentId).lines[0]!.invoicedMilli).toBe(4_000)
      expect(first.lines).toHaveLength(1)

      invoice(anand, { variantId: rice, quantityMilli: 6_000, documentItemId: itemOf(challan) })
      expect(onHand(rice)).toBe(10_000)
      expect(status(challan.salesDocumentId)).toMatchObject({ status: 'closed' })
      stockMatchesMovements()
    })

    it('refuses more than is left, another customer, a cancelled one and the same line twice', async () => {
      const challan = make('delivery_challan', anand, [rice, 3_000])
      const item = itemOf(challan)
      const refuse = async (customerId: number, ...parts: Parameters<typeof invoice>[1][]) =>
        rejection(() => invoice(customerId, ...parts))
      expect(
        (await refuse(anand, { variantId: rice, quantityMilli: 4_000, documentItemId: item }))
          .message
      ).toMatch(/Only 3 of this line/)
      expect(
        (await refuse(meena, { variantId: rice, quantityMilli: 1_000, documentItemId: item }))
          .message
      ).toMatch(/another customer/)
      expect(
        (await refuse(anand, { variantId: soap, quantityMilli: 1_000, documentItemId: item }))
          .message
      ).toMatch(/not on/)
      bed.documentService.cancel(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        reason: 'x'
      })
      expect(
        (await refuse(anand, { variantId: rice, quantityMilli: 1_000, documentItemId: item }))
          .message
      ).toMatch(/cancelled/)
      expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
      expect(getDb().get('SELECT count(*) AS n FROM document_links')).toEqual({ n: 0 })
    })

    it('cannot be changed or cancelled once any of it is on an invoice', async () => {
      const challan = make('delivery_challan', anand, [rice, 3_000])
      invoice(anand, { variantId: rice, quantityMilli: 1_000, documentItemId: itemOf(challan) })
      const edit = await rejection(() =>
        bed.documentService.update(bed.actor(), {
          salesDocumentId: challan.salesDocumentId,
          customerId: anand,
          lines: lines([rice, 2_000])
        })
      )
      expect(edit.code).toBe('CONFLICT')
      const cancel = await rejection(() =>
        bed.documentService.cancel(bed.actor(), {
          salesDocumentId: challan.salesDocumentId,
          reason: 'x'
        })
      )
      expect(cancel.code).toBe('CONFLICT')
    })

    it('reopens the challan when the invoice is voided, with the goods still out (M31-08)', () => {
      const challan = make('delivery_challan', anand, [rice, 10_000])
      const sale = invoice(anand, {
        variantId: rice,
        quantityMilli: 10_000,
        documentItemId: itemOf(challan)
      })
      expect(status(challan.salesDocumentId).status).toBe('closed')
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
      const reopened = status(challan.salesDocumentId)
      expect(reopened.status).toBe('open')
      expect(reopened.lines[0]!.invoicedMilli).toBe(0)
      expect(onHand(rice)).toBe(10_000)
      expect(bed.audit().filter((e) => e.action === 'delivery_challan.reopened')).toHaveLength(1)
      // It can be put on a new invoice.
      invoice(anand, { variantId: rice, quantityMilli: 10_000, documentItemId: itemOf(challan) })
      expect(status(challan.salesDocumentId).status).toBe('closed')
      stockMatchesMovements()
    })
  })

  describe('putting an order or a quotation on an invoice', () => {
    it('moves stock at the invoice, as a bill does, and reopens the order when the invoice is voided', () => {
      const order = make('sale_order', anand, [soap, 5_000])
      const sale = invoice(anand, {
        variantId: soap,
        quantityMilli: 5_000,
        documentItemId: itemOf(order)
      })
      expect(onHand(soap)).toBe(15_000)
      expect(status(order.salesDocumentId).status).toBe('closed')
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
      expect(onHand(soap)).toBe(20_000)
      expect(status(order.salesDocumentId).status).toBe('open')
      expect(bed.audit().filter((e) => e.action === 'sale_order.invoiced')).toHaveLength(1)
      expect(bed.audit().filter((e) => e.action === 'sale_order.reopened')).toHaveLength(1)
      stockMatchesMovements()
    })

    it('puts a quotation for someone who is not a customer on an invoice for anyone', () => {
      const quote = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        lines: lines([soap, 2_000])
      })
      invoice(meena, { variantId: soap, quantityMilli: 2_000, documentItemId: itemOf(quote) })
      expect(status(quote.salesDocumentId).status).toBe('closed')
    })

    it('can take fewer than the document and leave the rest open', () => {
      const order = make('sale_order', anand, [soap, 5_000])
      invoice(anand, { variantId: soap, quantityMilli: 2_000, documentItemId: itemOf(order) })
      expect(status(order.salesDocumentId)).toMatchObject({ status: 'partial' })
      expect(
        bed.documentService.list(bed.actor(), { kind: 'sale_order', status: 'unfinished' }).total
      ).toBe(1)
    })
  })

  it('lets a cashier invoice at the price agreed on the quotation, without a price override', async () => {
    await bed.signInAs('manager')
    const quote = bed.documentService.create(bed.actor(), {
      kind: 'estimate',
      customerId: anand,
      lines: [{ variantId: soap, quantityMilli: 2_000, unitPriceMinor: 40_00 }]
    })
    await bed.signInAs('cashier')
    const line = { variantId: soap, quantityMilli: 2_000, unitPriceMinor: 40_00 }
    // The same price typed by hand needs a manager's approval.
    const typed = await rejection(() =>
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'typed',
        customerId: anand,
        lines: [line],
        payments: [{ paymentMethodId: cash, amountMinor: 80_00 }]
      })
    )
    expect(typed.code).toBe('FORBIDDEN')
    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'from-quote',
      customerId: anand,
      lines: [{ ...line, documentItemId: itemOf(quote) }],
      payments: [{ paymentMethodId: cash, amountMinor: 80_00 }]
    })
    expect(sale.lines[0]!.unitPriceMinor).toBe(40_00)
    expect(status(quote.salesDocumentId).status).toBe('closed')
  })

  it('does not let a document line be linked to two bills beyond its quantity, even by two requests', async () => {
    const order = make('sale_order', anand, [soap, 3_000])
    const item = itemOf(order)
    invoice(anand, { variantId: soap, quantityMilli: 2_000, documentItemId: item })
    const second = await rejection(() =>
      invoice(anand, { variantId: soap, quantityMilli: 2_000, documentItemId: item })
    )
    expect(second.message).toMatch(/Only 1 of this line/)
    expect(() => getDb().run('DELETE FROM document_links')).toThrow(/immutable/)
  })
})
