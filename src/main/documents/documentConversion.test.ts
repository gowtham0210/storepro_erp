import { multiplyByQuantity } from '@shared/money'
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
      lines: parts.map(({ documentItemId, ...p }) => ({
        ...p,
        ...(documentItemId === undefined
          ? {}
          : { documentItems: [{ documentItemId, quantityMilli: p.quantityMilli }] }),
        unitPriceMinor: price(p.variantId)
      })),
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

    it('is shown on the stock list, and goes down as the order is invoiced or cancelled', () => {
      const reservedOf = (v: number) =>
        bed.inventoryService.list(bed.actor(), { limit: 100 }).items.find((i) => i.variantId === v)
          ?.reservedMilli
      expect(reservedOf(rice)).toBe(0)
      const order = make('sale_order', anand, [rice, 6_000])
      expect(reservedOf(rice)).toBe(6_000)
      // It is still on the shelf: reserving moves nothing.
      expect(onHand(rice)).toBe(20_000)
      invoice(anand, { variantId: rice, quantityMilli: 2_000, documentItemId: itemOf(order) })
      expect(reservedOf(rice)).toBe(4_000)
      const other = make('sale_order', meena, [rice, 3_000])
      expect(reservedOf(rice)).toBe(7_000)
      bed.documentService.cancel(bed.actor(), {
        salesDocumentId: other.salesDocumentId,
        reason: 'x'
      })
      expect(reservedOf(rice)).toBe(4_000)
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
      lines: [
        { ...line, documentItems: [{ documentItemId: itemOf(quote), quantityMilli: 2_000 }] }
      ],
      payments: [{ paymentMethodId: cash, amountMinor: 80_00 }]
    })
    expect(sale.lines[0]!.unitPriceMinor).toBe(40_00)
    expect(status(quote.salesDocumentId).status).toBe('closed')
  })

  describe('one bill from several documents of a customer (M31-06)', () => {
    const bill = (
      customerId: number,
      quantityMilli: number,
      parts: { documentItemId: number; quantityMilli: number }[],
      unitPriceMinor = 50_00
    ) =>
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: `bulk-${++keys}`,
        customerId,
        lines: [{ variantId: soap, quantityMilli, unitPriceMinor, documentItems: parts }],
        payments: [
          {
            paymentMethodId: cash,
            amountMinor: Math.round((unitPriceMinor * quantityMilli) / 1000)
          }
        ]
      })

    it('puts the same item of two orders on one line, and closes both', () => {
      const one = make('sale_order', anand, [soap, 2_000])
      const two = make('sale_order', anand, [soap, 3_000])
      const sale = bill(anand, 5_000, [
        { documentItemId: itemOf(one), quantityMilli: 2_000 },
        { documentItemId: itemOf(two), quantityMilli: 3_000 }
      ])
      expect(sale.lines).toHaveLength(1)
      expect(status(one.salesDocumentId).status).toBe('closed')
      expect(status(two.salesDocumentId).status).toBe('closed')
      expect(getDb().get('SELECT count(*) AS n FROM document_links')).toEqual({ n: 2 })
      expect(onHand(soap)).toBe(15_000)
      // Voiding the one invoice reopens both.
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
      expect(status(one.salesDocumentId).status).toBe('open')
      expect(status(two.salesDocumentId).status).toBe('open')
      expect(onHand(soap)).toBe(20_000)
      stockMatchesMovements()
    })

    it('takes a challan and an order together: the challan’s goods were already out', () => {
      const challan = make('delivery_challan', anand, [soap, 4_000])
      const order = make('sale_order', anand, [soap, 6_000])
      expect(onHand(soap)).toBe(16_000)
      bill(anand, 10_000, [
        { documentItemId: itemOf(challan), quantityMilli: 4_000 },
        { documentItemId: itemOf(order), quantityMilli: 6_000 }
      ])
      // 4 left on the challan, 6 on the invoice: 10 out in all, never 14.
      expect(onHand(soap)).toBe(10_000)
      stockMatchesMovements()
    })

    it('refuses more from the documents than is on the bill line, another customer’s, and one line twice', async () => {
      const one = make('sale_order', anand, [soap, 3_000])
      const two = make('sale_order', meena, [soap, 3_000])
      const refuse = (fn: () => unknown) => rejection(fn)
      expect(
        (
          await refuse(() =>
            bill(anand, 2_000, [{ documentItemId: itemOf(one), quantityMilli: 3_000 }])
          )
        ).message
      ).toMatch(/More is put on invoices/)
      expect(
        (
          await refuse(() =>
            bill(anand, 6_000, [
              { documentItemId: itemOf(one), quantityMilli: 3_000 },
              { documentItemId: itemOf(two), quantityMilli: 3_000 }
            ])
          )
        ).message
      ).toMatch(/another customer/)
      expect(
        (
          await refuse(() =>
            bill(anand, 2_000, [
              { documentItemId: itemOf(one), quantityMilli: 1_000 },
              { documentItemId: itemOf(one), quantityMilli: 1_000 }
            ])
          )
        ).message
      ).toMatch(/twice/)
      expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
    })

    it('takes any of the agreed prices without a price override, and a different one needs approval', async () => {
      await bed.signInAs('manager')
      const cheap = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: anand,
        lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 40_00 }]
      })
      const dear = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: anand,
        lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 45_00 }]
      })
      await bed.signInAs('cashier')
      const parts = [
        { documentItemId: itemOf(cheap), quantityMilli: 1_000 },
        { documentItemId: itemOf(dear), quantityMilli: 1_000 }
      ]
      const other = await rejection(() => bill(anand, 2_000, parts, 42_00))
      expect(other.code).toBe('FORBIDDEN')
      const sale = bill(anand, 2_000, parts, 45_00)
      expect(sale.lines[0]!.unitPriceMinor).toBe(45_00)
    })
  })

  describe('links between documents and invoices (M31-07)', () => {
    it('shows the invoices a document is on, and the documents an invoice came from', () => {
      const order = make('sale_order', anand, [soap, 5_000])
      const challan = make('delivery_challan', anand, [soap, 2_000])
      const first = invoice(anand, {
        variantId: soap,
        quantityMilli: 3_000,
        documentItemId: itemOf(order)
      })
      const second = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'both',
        customerId: anand,
        lines: [
          {
            variantId: soap,
            quantityMilli: 4_000,
            unitPriceMinor: 50_00,
            documentItems: [
              { documentItemId: itemOf(order), quantityMilli: 2_000 },
              { documentItemId: itemOf(challan), quantityMilli: 2_000 }
            ]
          }
        ],
        payments: [{ paymentMethodId: cash, amountMinor: 200_00 }]
      })
      const shown = status(order.salesDocumentId)
      expect(shown.invoices.map((i) => [i.invoiceNumber, i.quantityMilli, i.voided])).toEqual([
        [first.invoiceNumber, 3_000, false],
        [second.invoiceNumber, 2_000, false]
      ])
      expect(bed.documentService.linksOfSale(bed.actor(), second.saleId)).toEqual([
        { salesDocumentId: order.salesDocumentId, kind: 'sale_order', documentNumber: 'SO000001' },
        {
          salesDocumentId: challan.salesDocumentId,
          kind: 'delivery_challan',
          documentNumber: 'DC000001'
        }
      ])
      expect(bed.documentService.linksOfSale(bed.actor(), first.saleId)).toHaveLength(1)
    })

    it('marks a voided invoice, which no longer counts', () => {
      const order = make('sale_order', anand, [soap, 2_000])
      const sale = invoice(anand, {
        variantId: soap,
        quantityMilli: 2_000,
        documentItemId: itemOf(order)
      })
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
      const shown = status(order.salesDocumentId)
      expect(shown.invoices).toHaveLength(1)
      expect(shown.invoices[0]!.voided).toBe(true)
      expect(shown.lines[0]!.invoicedMilli).toBe(0)
    })

    it('shows a plain invoice no documents, and a person only the kinds they may manage', async () => {
      const plain = invoice(anand, { variantId: soap, quantityMilli: 1_000 })
      expect(bed.documentService.linksOfSale(bed.actor(), plain.saleId)).toEqual([])
      const order = make('sale_order', anand, [soap, 1_000])
      const sale = invoice(anand, {
        variantId: soap,
        quantityMilli: 1_000,
        documentItemId: itemOf(order)
      })
      await bed.signInAs('cashier')
      expect(bed.documentService.linksOfSale(bed.actor(), sale.saleId)).toEqual([])
    })
  })

  describe('the open orders and challans report (M19-22)', () => {
    it('lists what is open, how late, and what is pending item by item against stock', () => {
      const order = make('sale_order', anand, [soap, 8_000], [rice, 2_000])
      const second = make('sale_order', meena, [soap, 15_000])
      const challan = make('delivery_challan', anand, [rice, 3_000])
      const done = make('sale_order', meena, [rice, 1_000])
      invoice(meena, { variantId: rice, quantityMilli: 1_000, documentItemId: itemOf(done) })
      invoice(anand, { variantId: soap, quantityMilli: 3_000, documentItemId: itemOf(order, 0) })
      // Age one due date, as time would.
      getDb().run('UPDATE sales_documents SET due_on = ? WHERE sales_document_id = ?', [
        '2020-01-01',
        second.salesDocumentId
      ])

      const report = bed.documentService.openReport(bed.actor())
      // The fully invoiced order is gone.
      expect(report.items.map((r) => r.documentNumber).sort()).toEqual(
        [order.documentNumber, second.documentNumber, challan.documentNumber].sort()
      )
      expect(report.counts).toEqual({ open: 2, partial: 1, overdue: 1 })
      const late = report.items.find((r) => r.documentNumber === second.documentNumber)!
      expect(late.daysOverdue).toBeGreaterThan(2000)
      expect(late.customerName).toBe('Meena Stores')
      expect(report.items.find((r) => r.documentNumber === order.documentNumber)).toMatchObject({
        status: 'partial',
        pendingLines: 2
      })

      const soapRow = report.pending.find((r) => r.variantId === soap)!
      // 5 left on the first order and 15 on the second: 20 promised, 20 on the shelf.
      expect(soapRow).toMatchObject({
        orderedPendingMilli: 20_000,
        challanPendingMilli: 0,
        onHandMilli: 17_000 // 20 less the 3 invoiced
      })
      expect(soapRow.shortMilli).toBe(3_000)
      const riceRow = report.pending.find((r) => r.variantId === rice)!
      expect(riceRow).toMatchObject({ orderedPendingMilli: 2_000, challanPendingMilli: 3_000 })
      expect(riceRow.shortMilli).toBe(0)
    })

    it('needs report.view, and saves as a CSV', async () => {
      make('sale_order', anand, [soap, 2_000])
      const result = await bed.reportService.exportReport(bed.actor(), { report: 'open-documents' })
      expect(result.status).toBe('saved')
      const file = bed.savedFiles.at(-1)!
      expect(file.fileName).toMatch(/^open-orders-and-challans_\d{4}-\d{2}-\d{2}\.csv$/)
      expect(file.content).toContain('SO000001')
      expect(file.content).toContain('Neem Soap')
      await bed.signInAs('cashier')
      expect((await rejection(() => bed.documentService.openReport(bed.actor()))).code).toBe(
        'FORBIDDEN'
      )
    })
  })

  describe('an advance on a sale order (M31-03)', () => {
    let upi: number
    let onAccount: number
    const balance = (customerId: number): number =>
      bed.creditService.getCreditStatus(bed.actor(), { customerId }).balanceMinor
    const advance = (salesDocumentId: number, amountMinor: number, key = `adv-${++keys}`) =>
      bed.documentService.recordAdvance(bed.actor(), {
        salesDocumentId,
        requestKey: key,
        amountMinor,
        paymentMethodId: cash,
        reference: null,
        note: null
      })
    beforeEach(() => {
      const methods = bed.paymentService.listMethods({ includeCredit: true })
      upi = methods.find((m) => m.kind === 'upi')!.paymentMethodId
      onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    })

    it('is kept on the customer’s account and shown on the order, once, even if the form is sent twice', () => {
      const order = make('sale_order', anand, [soap, 4_000])
      const first = advance(order.salesDocumentId, 100_00, 'same-form')
      expect(first.advanceMinor).toBe(100_00)
      expect(first.advances).toHaveLength(1)
      expect(first.advances[0]).toMatchObject({ amountMinor: 100_00, reversed: false })
      advance(order.salesDocumentId, 100_00, 'same-form')
      expect(status(order.salesDocumentId).advances).toHaveLength(1)
      expect(balance(anand)).toBe(-100_00)
      expect(
        bed.documentService.list(bed.actor(), { kind: 'sale_order' }).items[0]!.advanceMinor
      ).toBe(100_00)
      expect(bed.audit().filter((e) => e.action === 'sale_order.advance_recorded')).toHaveLength(1)
      void upi
    })

    it('is taken on a sale order only, while it is open', async () => {
      const quote = make('estimate', anand, [soap, 1_000])
      expect((await rejection(() => advance(quote.salesDocumentId, 10_00))).code).toBe('CONFLICT')
      const order = make('sale_order', anand, [soap, 1_000])
      bed.documentService.cancel(bed.actor(), {
        salesDocumentId: order.salesDocumentId,
        reason: 'x'
      })
      expect((await rejection(() => advance(order.salesDocumentId, 10_00))).message).toMatch(
        /cancelled/
      )
      const done = make('sale_order', anand, [soap, 1_000])
      invoice(anand, { variantId: soap, quantityMilli: 1_000, documentItemId: itemOf(done) })
      expect((await rejection(() => advance(done.salesDocumentId, 10_00))).message).toMatch(
        /fully invoiced/
      )
      expect(balance(anand)).toBe(0)
    })

    it('stops counting when the repayment is reversed', () => {
      const order = make('sale_order', anand, [soap, 4_000])
      const taken = advance(order.salesDocumentId, 100_00)
      bed.creditService.reverseRepayment(bed.actor(), {
        customerReceiptId: taken.advances[0]!.customerReceiptId,
        reason: 'Entered by mistake'
      })
      const after = status(order.salesDocumentId)
      expect(after.advanceMinor).toBe(0)
      expect(after.advances[0]!.reversed).toBe(true)
      expect(balance(anand)).toBe(0)
    })

    it('is spent by paying the invoice on account, even for a customer who may not buy on credit', async () => {
      const order = make('sale_order', anand, [soap, 4_000]) // ₹200 + 18% = ₹236
      advance(order.salesDocumentId, 100_00)
      const payable = status(order.salesDocumentId).grandTotalMinor
      const sale = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'with-advance',
        customerId: anand,
        lines: [
          {
            variantId: soap,
            quantityMilli: 4_000,
            unitPriceMinor: 50_00,
            documentItems: [{ documentItemId: itemOf(order), quantityMilli: 4_000 }]
          }
        ],
        payments: [
          { paymentMethodId: onAccount, amountMinor: 100_00 },
          { paymentMethodId: cash, amountMinor: payable - 100_00 }
        ]
      })
      expect(sale.payments.map((p) => p.kind).sort()).toEqual(['cash', 'credit'])
      expect(balance(anand)).toBe(0)
      expect(status(order.salesDocumentId).status).toBe('closed')
    })

    it('does not let a customer spend more than they hold, and without an advance it still needs credit', async () => {
      const order = make('sale_order', anand, [soap, 4_000])
      const total = status(order.salesDocumentId).grandTotalMinor
      const pay = (onAccountMinor: number) =>
        rejection(() =>
          bed.salesService.checkout(bed.actor(), {
            checkoutKey: `try-${++keys}`,
            customerId: anand,
            lines: [{ variantId: soap, quantityMilli: 4_000, unitPriceMinor: 50_00 }],
            payments: [
              { paymentMethodId: onAccount, amountMinor: onAccountMinor },
              { paymentMethodId: cash, amountMinor: total - onAccountMinor }
            ]
          })
        )
      expect((await pay(50_00)).message).toMatch(/not allowed to buy on credit/)
      advance(order.salesDocumentId, 50_00)
      // 50 held, 80 asked: the extra 30 is credit, which this customer may not have.
      expect((await pay(80_00)).message).toMatch(/not allowed to buy on credit/)
      expect(balance(anand)).toBe(-50_00)
      expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
    })

    it('needs order.manage and credit.collect', async () => {
      const order = make('sale_order', anand, [soap, 1_000])
      await bed.signInAs('cashier')
      expect((await rejection(() => advance(order.salesDocumentId, 10_00))).code).toBe('FORBIDDEN')
    })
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

  describe('editing a document reopened by voiding its invoice (A5)', () => {
    let tea: number

    beforeEach(() => {
      const actor = bed.actor()
      tea = bed.productService.create(actor, {
        name: 'Assam Tea',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku: 'TEA', sellingPriceMinor: 105_00, mrpMinor: null })]
      }).variants[0]!.variantId
      bed.inventoryService.adjust(actor, {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: tea, quantityDeltaMilli: 20_000 }]
      })
    })

    const billDoc = (
      customerId: number | null,
      items: {
        variantId: number
        quantityMilli: number
        unitPriceMinor: number
        documentItemId: number
      }[],
      payments?: { paymentMethodId: number; amountMinor: number }[]
    ) => {
      const total = items.reduce(
        (sum, item) => sum + multiplyByQuantity(item.unitPriceMinor, item.quantityMilli),
        0
      )
      return bed.salesService.checkout(bed.actor(), {
        checkoutKey: `a5-${++keys}`,
        customerId,
        lines: items.map((item) => ({
          variantId: item.variantId,
          quantityMilli: item.quantityMilli,
          unitPriceMinor: item.unitPriceMinor,
          documentItems: [
            { documentItemId: item.documentItemId, quantityMilli: item.quantityMilli }
          ]
        })),
        payments: payments ?? [{ paymentMethodId: cash, amountMinor: total }]
      })
    }

    const fkClean = () => {
      expect(getDb().all('PRAGMA foreign_key_check')).toEqual([])
      expect(checkIntegrity(getDb(), 'full')).toMatchObject({
        ok: true,
        foreignKeyViolations: [],
        consistencyViolations: []
      })
    }

    it.each(['estimate', 'sale_order', 'delivery_challan'] as const)(
      'allows editing and re-invoicing a reopened %s',
      (kind) => {
        const doc = bed.documentService.create(bed.actor(), {
          kind,
          customerId: anand,
          lines: [
            { variantId: rice, quantityMilli: 2_000, unitPriceMinor: 210_00 },
            { variantId: soap, quantityMilli: 2_000, unitPriceMinor: 59_00 }
          ]
        })
        expect(doc.status).toBe('open')
        expect(doc.grandTotalMinor).toBe(538_00)
        expect(doc.taxableMinor).toBe(500_00)
        expect(doc.taxMinor).toBe(38_00)
        expect(doc.lines.map((l) => l.invoicedMilli)).toEqual([0, 0])
        expect(doc.lines[0]!.taxes).toEqual([
          { code: 'CGST', rateBp: 250, amountMinor: 10_00 },
          { code: 'SGST', rateBp: 250, amountMinor: 10_00 }
        ])
        expect(doc.lines[1]!.taxes).toEqual([
          { code: 'CGST', rateBp: 900, amountMinor: 9_00 },
          { code: 'SGST', rateBp: 900, amountMinor: 9_00 }
        ])
        expect(doc.invoices).toEqual([])
        const expectStock = (r: number, s: number, t: number) => {
          expect([onHand(rice), onHand(soap), onHand(tea)]).toEqual([r, s, t])
        }
        if (kind === 'delivery_challan') expectStock(18_000, 18_000, 20_000)
        else expectStock(20_000, 20_000, 20_000)
        fkClean()

        const inv1 = billDoc(anand, [
          {
            variantId: rice,
            quantityMilli: 2_000,
            unitPriceMinor: 210_00,
            documentItemId: doc.lines[0]!.documentItemId
          },
          {
            variantId: soap,
            quantityMilli: 2_000,
            unitPriceMinor: 59_00,
            documentItemId: doc.lines[1]!.documentItemId
          }
        ])
        const afterInv1 = status(doc.salesDocumentId)
        expect(afterInv1.status).toBe('closed')
        expect(afterInv1.grandTotalMinor).toBe(538_00)
        expect(afterInv1.taxableMinor).toBe(500_00)
        expect(afterInv1.taxMinor).toBe(38_00)
        expect(afterInv1.lines.map((l) => l.invoicedMilli)).toEqual([2_000, 2_000])
        expect(afterInv1.invoices).toMatchObject([
          { invoiceNumber: inv1.invoiceNumber, voided: false, quantityMilli: 4_000 }
        ])
        expectStock(18_000, 18_000, 20_000)
        fkClean()

        bed.salesService.voidSale(bed.actor(), { saleId: inv1.saleId, reason: 'Wrong bill' })
        const afterVoid = status(doc.salesDocumentId)
        expect(afterVoid.status).toBe('open')
        expect(afterVoid.grandTotalMinor).toBe(538_00)
        expect(afterVoid.taxableMinor).toBe(500_00)
        expect(afterVoid.taxMinor).toBe(38_00)
        expect(afterVoid.lines.map((l) => l.invoicedMilli)).toEqual([0, 0])
        expect(afterVoid.invoices).toMatchObject([
          { invoiceNumber: inv1.invoiceNumber, voided: true, quantityMilli: 4_000 }
        ])
        if (kind === 'delivery_challan') expectStock(18_000, 18_000, 20_000)
        else expectStock(20_000, 20_000, 20_000)
        fkClean()

        const edited = bed.documentService.update(bed.actor(), {
          salesDocumentId: doc.salesDocumentId,
          customerId: anand,
          lines: [
            { variantId: soap, quantityMilli: 2_000, unitPriceMinor: 59_00 },
            { variantId: tea, quantityMilli: 4_000, unitPriceMinor: 105_00 },
            { variantId: rice, quantityMilli: 3_000, unitPriceMinor: 105_00 }
          ]
        })
        expect(edited.status).toBe('open')
        expect(edited.lines.map((l) => [l.lineNumber, l.variantId])).toEqual([
          [1, soap],
          [2, tea],
          [3, rice]
        ])
        expect(edited.lines[0]!.documentItemId).toBe(doc.lines[1]!.documentItemId)
        expect(edited.lines[2]!.documentItemId).toBe(doc.lines[0]!.documentItemId)
        expect(edited.lines.map((l) => l.invoicedMilli)).toEqual([0, 0, 0])
        expect(edited.grandTotalMinor).toBe(853_00)
        expect(edited.taxableMinor).toBe(800_00)
        expect(edited.taxMinor).toBe(53_00)
        expect(edited.lines[0]!.taxes).toEqual([
          { code: 'CGST', rateBp: 900, amountMinor: 9_00 },
          { code: 'SGST', rateBp: 900, amountMinor: 9_00 }
        ])
        expect(edited.lines[1]!.taxes).toEqual([
          { code: 'CGST', rateBp: 250, amountMinor: 10_00 },
          { code: 'SGST', rateBp: 250, amountMinor: 10_00 }
        ])
        expect(edited.lines[2]!.taxes).toEqual([
          { code: 'CGST', rateBp: 250, amountMinor: 7_50 },
          { code: 'SGST', rateBp: 250, amountMinor: 7_50 }
        ])
        expect(edited.taxSummary).toHaveLength(4)
        expect(edited.taxSummary).toEqual(
          expect.arrayContaining([
            { code: 'CGST', rateBp: 900, taxableMinor: 100_00, amountMinor: 9_00 },
            { code: 'SGST', rateBp: 900, taxableMinor: 100_00, amountMinor: 9_00 },
            { code: 'CGST', rateBp: 250, taxableMinor: 700_00, amountMinor: 17_50 },
            { code: 'SGST', rateBp: 250, taxableMinor: 700_00, amountMinor: 17_50 }
          ])
        )
        expect(edited.invoices).toMatchObject([
          { invoiceNumber: inv1.invoiceNumber, voided: true, quantityMilli: 4_000 }
        ])
        if (kind === 'delivery_challan') expectStock(17_000, 18_000, 16_000)
        else expectStock(20_000, 20_000, 20_000)
        fkClean()

        const inv2 = billDoc(anand, [
          {
            variantId: soap,
            quantityMilli: 2_000,
            unitPriceMinor: 59_00,
            documentItemId: edited.lines[0]!.documentItemId
          },
          {
            variantId: tea,
            quantityMilli: 4_000,
            unitPriceMinor: 105_00,
            documentItemId: edited.lines[1]!.documentItemId
          },
          {
            variantId: rice,
            quantityMilli: 3_000,
            unitPriceMinor: 105_00,
            documentItemId: edited.lines[2]!.documentItemId
          }
        ])
        const afterInv2 = status(doc.salesDocumentId)
        expect(afterInv2.status).toBe('closed')
        expect(afterInv2.grandTotalMinor).toBe(853_00)
        expect(afterInv2.taxableMinor).toBe(800_00)
        expect(afterInv2.taxMinor).toBe(53_00)
        expect(afterInv2.lines.map((l) => l.invoicedMilli)).toEqual([2_000, 4_000, 3_000])
        expect(afterInv2.invoices).toMatchObject([
          { invoiceNumber: inv1.invoiceNumber, voided: true, quantityMilli: 4_000 },
          { invoiceNumber: inv2.invoiceNumber, voided: false, quantityMilli: 9_000 }
        ])
        expectStock(17_000, 18_000, 16_000)
        if (kind === 'delivery_challan') {
          expect(
            getDb().get<{ n: number }>(
              "SELECT count(*) AS n FROM v_inventory_movements WHERE movement_type = 'sale'"
            )
          ).toEqual({ n: 0 })
        }
        fkClean()
      }
    )

    it('lets a part-invoiced document be voided and edited below the voided invoice quantity', () => {
      const challan = bed.documentService.create(bed.actor(), {
        kind: 'delivery_challan',
        customerId: anand,
        lines: [{ variantId: rice, quantityMilli: 5_000, unitPriceMinor: 210_00 }]
      })
      expect(onHand(rice)).toBe(15_000)

      const inv1 = billDoc(anand, [
        {
          variantId: rice,
          quantityMilli: 4_000,
          unitPriceMinor: 210_00,
          documentItemId: challan.lines[0]!.documentItemId
        }
      ])
      expect(status(challan.salesDocumentId).status).toBe('partial')
      expect(status(challan.salesDocumentId).lines[0]!.invoicedMilli).toBe(4_000)

      bed.salesService.voidSale(bed.actor(), { saleId: inv1.saleId, reason: 'Void part bill' })
      expect(status(challan.salesDocumentId).status).toBe('open')
      expect(status(challan.salesDocumentId).lines[0]!.invoicedMilli).toBe(0)
      expect(onHand(rice)).toBe(15_000)

      const edited = bed.documentService.update(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        customerId: anand,
        lines: [{ variantId: rice, quantityMilli: 2_000, unitPriceMinor: 210_00 }]
      })
      expect(edited.lines[0]!.quantityMilli).toBe(2_000)
      expect(edited.lines[0]!.invoicedMilli).toBe(0)
      expect(edited.grandTotalMinor).toBe(420_00)
      expect(edited.taxableMinor).toBe(400_00)
      expect(edited.taxMinor).toBe(20_00)
      expect(onHand(rice)).toBe(18_000)
      fkClean()

      const inv2 = billDoc(anand, [
        {
          variantId: rice,
          quantityMilli: 2_000,
          unitPriceMinor: 210_00,
          documentItemId: edited.lines[0]!.documentItemId
        }
      ])
      const done = status(challan.salesDocumentId)
      expect(done.status).toBe('closed')
      expect(done.lines[0]!.invoicedMilli).toBe(2_000)
      expect(done.invoices).toMatchObject([
        { invoiceNumber: inv1.invoiceNumber, voided: true, quantityMilli: 4_000 },
        { invoiceNumber: inv2.invoiceNumber, voided: false, quantityMilli: 2_000 }
      ])
      expect(onHand(rice)).toBe(18_000)
      fkClean()
    })

    it('refuses removing a linked item with the clear message and changes nothing', async () => {
      const quote = bed.documentService.create(bed.actor(), {
        kind: 'estimate',
        customerId: anand,
        lines: [
          { variantId: rice, quantityMilli: 2_000, unitPriceMinor: 210_00 },
          { variantId: soap, quantityMilli: 2_000, unitPriceMinor: 59_00 }
        ]
      })
      const inv1 = billDoc(anand, [
        {
          variantId: rice,
          quantityMilli: 2_000,
          unitPriceMinor: 210_00,
          documentItemId: quote.lines[0]!.documentItemId
        }
      ])
      bed.salesService.voidSale(bed.actor(), { saleId: inv1.saleId, reason: 'Cancel' })

      const refused = await rejection(() =>
        bed.documentService.update(bed.actor(), {
          salesDocumentId: quote.salesDocumentId,
          customerId: anand,
          lines: [{ variantId: soap, quantityMilli: 2_000, unitPriceMinor: 59_00 }]
        })
      )
      expect(refused.code).toBe('CONFLICT')
      expect(refused.message).toBe(
        `Ponni Rice 5 kg was on invoice ${inv1.invoiceNumber}, which was cancelled, so it can't be taken off this quotation. Change its quantity, or cancel this quotation and make a new one.`
      )
      const unchanged = status(quote.salesDocumentId)
      expect(unchanged.lines).toHaveLength(2)
      expect(unchanged.grandTotalMinor).toBe(538_00)
      fkClean()

      // Multiple voided invoices are joined with ", " and use the real document label.
      const order = bed.documentService.create(bed.actor(), {
        kind: 'sale_order',
        customerId: anand,
        lines: [{ variantId: rice, quantityMilli: 2_000, unitPriceMinor: 210_00 }]
      })
      const s1 = billDoc(anand, [
        {
          variantId: rice,
          quantityMilli: 1_000,
          unitPriceMinor: 210_00,
          documentItemId: order.lines[0]!.documentItemId
        }
      ])
      bed.salesService.voidSale(bed.actor(), { saleId: s1.saleId, reason: 'First' })
      const s2 = billDoc(anand, [
        {
          variantId: rice,
          quantityMilli: 1_000,
          unitPriceMinor: 210_00,
          documentItemId: order.lines[0]!.documentItemId
        }
      ])
      bed.salesService.voidSale(bed.actor(), { saleId: s2.saleId, reason: 'Second' })

      const multiRefused = await rejection(() =>
        bed.documentService.update(bed.actor(), {
          salesDocumentId: order.salesDocumentId,
          customerId: anand,
          lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 59_00 }]
        })
      )
      expect(multiRefused.code).toBe('CONFLICT')
      expect(multiRefused.message).toBe(
        `Ponni Rice 5 kg was on invoice ${s1.invoiceNumber}, ${s2.invoiceNumber}, which was cancelled, so it can't be taken off this sale order. Change its quantity, or cancel this sale order and make a new one.`
      )
      expect(status(order.salesDocumentId).lines.map((l) => l.variantId)).toEqual([rice])
      fkClean()
    })

    it('lets a reopened document be edited twice, and lets an uninvoiced added item be removed', () => {
      const challan = bed.documentService.create(bed.actor(), {
        kind: 'delivery_challan',
        customerId: anand,
        lines: [{ variantId: rice, quantityMilli: 2_000, unitPriceMinor: 210_00 }]
      })
      const inv1 = billDoc(anand, [
        {
          variantId: rice,
          quantityMilli: 2_000,
          unitPriceMinor: 210_00,
          documentItemId: challan.lines[0]!.documentItemId
        }
      ])
      bed.salesService.voidSale(bed.actor(), { saleId: inv1.saleId, reason: 'Wrong bill' })

      const firstEdit = bed.documentService.update(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        customerId: anand,
        lines: [
          { variantId: rice, quantityMilli: 3_000, unitPriceMinor: 105_00 },
          { variantId: soap, quantityMilli: 2_000, unitPriceMinor: 59_00 }
        ]
      })
      expect(firstEdit.grandTotalMinor).toBe(433_00)
      expect(onHand(rice)).toBe(17_000)
      expect(onHand(soap)).toBe(18_000)
      fkClean()

      const secondEdit = bed.documentService.update(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        customerId: anand,
        lines: [{ variantId: rice, quantityMilli: 4_000, unitPriceMinor: 105_00 }]
      })
      expect(secondEdit.lines).toHaveLength(1)
      expect(secondEdit.lines[0]!.documentItemId).toBe(challan.lines[0]!.documentItemId)
      expect(secondEdit.grandTotalMinor).toBe(420_00)
      expect(secondEdit.taxableMinor).toBe(400_00)
      expect(secondEdit.taxMinor).toBe(20_00)
      expect(onHand(rice)).toBe(16_000)
      expect(onHand(soap)).toBe(20_000)
      fkClean()

      const inv2 = billDoc(anand, [
        {
          variantId: rice,
          quantityMilli: 4_000,
          unitPriceMinor: 105_00,
          documentItemId: secondEdit.lines[0]!.documentItemId
        }
      ])
      const done = status(challan.salesDocumentId)
      expect(done.status).toBe('closed')
      expect(done.invoices).toMatchObject([
        { invoiceNumber: inv1.invoiceNumber, voided: true, quantityMilli: 2_000 },
        { invoiceNumber: inv2.invoiceNumber, voided: false, quantityMilli: 4_000 }
      ])
      expect(onHand(rice)).toBe(16_000)
      fkClean()
    })

    it('keeps correct stock on a challan for a pack linked to a smaller pack', () => {
      const biscuits = bed.productService.create(bed.actor(), {
        name: 'Biscuits',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [
          variant({
            variantName: 'Piece',
            unitCode: 'pcs',
            sellingPriceMinor: 10_00,
            mrpMinor: 10_00,
            costPriceMinor: 8_00
          }),
          variant({
            variantName: 'Box',
            unitCode: 'box',
            sellingPriceMinor: 105_00,
            mrpMinor: 120_00,
            costPriceMinor: 96_00
          })
        ]
      })
      const [piece, box] = biscuits.variants
      if (!piece || !box) throw new Error('missing variants')
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: piece.variantId, quantityDeltaMilli: 60_000 }]
      })
      bed.packLinkService.link(bed.actor(), {
        variantId: box.variantId,
        stockVariantId: piece.variantId,
        factorMilli: 12_000
      })

      const challan = bed.documentService.create(bed.actor(), {
        kind: 'delivery_challan',
        customerId: anand,
        lines: [
          { variantId: box.variantId, quantityMilli: 2_000, unitPriceMinor: 105_00 },
          { variantId: soap, quantityMilli: 1_000, unitPriceMinor: 59_00 }
        ]
      })
      expect(onHand(piece.variantId)).toBe(36_000)
      expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
      expect(onHand(soap)).toBe(19_000)

      const inv1 = billDoc(anand, [
        {
          variantId: box.variantId,
          quantityMilli: 2_000,
          unitPriceMinor: 105_00,
          documentItemId: challan.lines[0]!.documentItemId
        },
        {
          variantId: soap,
          quantityMilli: 1_000,
          unitPriceMinor: 59_00,
          documentItemId: challan.lines[1]!.documentItemId
        }
      ])
      expect(onHand(piece.variantId)).toBe(36_000)

      bed.salesService.voidSale(bed.actor(), { saleId: inv1.saleId, reason: 'Wrong bill' })
      expect(onHand(piece.variantId)).toBe(36_000)

      const editedUp = bed.documentService.update(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        customerId: anand,
        lines: [
          { variantId: soap, quantityMilli: 1_000, unitPriceMinor: 59_00 },
          { variantId: box.variantId, quantityMilli: 3_000, unitPriceMinor: 105_00 }
        ]
      })
      expect(onHand(piece.variantId)).toBe(24_000)
      expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
      expect(editedUp.grandTotalMinor).toBe(374_00)
      fkClean()

      const editedDown = bed.documentService.update(bed.actor(), {
        salesDocumentId: challan.salesDocumentId,
        customerId: anand,
        lines: [
          { variantId: soap, quantityMilli: 1_000, unitPriceMinor: 59_00 },
          { variantId: box.variantId, quantityMilli: 1_000, unitPriceMinor: 105_00 }
        ]
      })
      expect(onHand(piece.variantId)).toBe(48_000)
      expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
      expect(editedDown.grandTotalMinor).toBe(164_00)
      fkClean()

      const inv2 = billDoc(anand, [
        {
          variantId: soap,
          quantityMilli: 1_000,
          unitPriceMinor: 59_00,
          documentItemId: editedDown.lines[0]!.documentItemId
        },
        {
          variantId: box.variantId,
          quantityMilli: 1_000,
          unitPriceMinor: 105_00,
          documentItemId: editedDown.lines[1]!.documentItemId
        }
      ])
      const done = status(challan.salesDocumentId)
      expect(done.status).toBe('closed')
      expect(done.invoices).toMatchObject([
        { invoiceNumber: inv1.invoiceNumber, voided: true, quantityMilli: 3_000 },
        { invoiceNumber: inv2.invoiceNumber, voided: false, quantityMilli: 2_000 }
      ])
      expect(onHand(piece.variantId)).toBe(48_000)
      expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
      fkClean()
    })

    it('keeps the advance on a sale order through voiding, editing and re-invoicing', () => {
      const onAccount = bed.paymentService
        .listMethods({ includeCredit: true })
        .find((m) => m.kind === 'credit')!.paymentMethodId
      const order = bed.documentService.create(bed.actor(), {
        kind: 'sale_order',
        customerId: anand,
        lines: [
          { variantId: rice, quantityMilli: 2_000, unitPriceMinor: 210_00 },
          { variantId: soap, quantityMilli: 2_000, unitPriceMinor: 59_00 }
        ]
      })
      const withAdv = bed.documentService.recordAdvance(bed.actor(), {
        salesDocumentId: order.salesDocumentId,
        requestKey: 'adv-a5',
        amountMinor: 200_00,
        paymentMethodId: cash,
        reference: null,
        note: null
      })
      expect(withAdv.advanceMinor).toBe(200_00)
      expect(withAdv.advances).toHaveLength(1)

      const inv1 = billDoc(
        anand,
        [
          {
            variantId: rice,
            quantityMilli: 2_000,
            unitPriceMinor: 210_00,
            documentItemId: order.lines[0]!.documentItemId
          },
          {
            variantId: soap,
            quantityMilli: 2_000,
            unitPriceMinor: 59_00,
            documentItemId: order.lines[1]!.documentItemId
          }
        ],
        [
          { paymentMethodId: onAccount, amountMinor: 200_00 },
          { paymentMethodId: cash, amountMinor: 338_00 }
        ]
      )
      bed.salesService.voidSale(bed.actor(), { saleId: inv1.saleId, reason: 'Wrong bill' })

      const afterVoid = status(order.salesDocumentId)
      expect(afterVoid.status).toBe('open')
      expect(afterVoid.advanceMinor).toBe(200_00)
      expect(afterVoid.advances).toMatchObject([{ amountMinor: 200_00, reversed: false }])

      const edited = bed.documentService.update(bed.actor(), {
        salesDocumentId: order.salesDocumentId,
        customerId: anand,
        lines: [
          { variantId: soap, quantityMilli: 2_000, unitPriceMinor: 59_00 },
          { variantId: tea, quantityMilli: 4_000, unitPriceMinor: 105_00 },
          { variantId: rice, quantityMilli: 3_000, unitPriceMinor: 105_00 }
        ]
      })
      expect(edited.advanceMinor).toBe(200_00)
      expect(edited.advances).toMatchObject([{ amountMinor: 200_00, reversed: false }])
      expect(edited.grandTotalMinor).toBe(853_00)
      expect(edited.lines.map((l) => l.invoicedMilli)).toEqual([0, 0, 0])
      fkClean()

      const inv2 = billDoc(
        anand,
        [
          {
            variantId: soap,
            quantityMilli: 2_000,
            unitPriceMinor: 59_00,
            documentItemId: edited.lines[0]!.documentItemId
          },
          {
            variantId: tea,
            quantityMilli: 4_000,
            unitPriceMinor: 105_00,
            documentItemId: edited.lines[1]!.documentItemId
          },
          {
            variantId: rice,
            quantityMilli: 3_000,
            unitPriceMinor: 105_00,
            documentItemId: edited.lines[2]!.documentItemId
          }
        ],
        [
          { paymentMethodId: onAccount, amountMinor: 200_00 },
          { paymentMethodId: cash, amountMinor: 653_00 }
        ]
      )
      const done = status(order.salesDocumentId)
      expect(done.status).toBe('closed')
      expect(done.advanceMinor).toBe(200_00)
      expect(done.advances).toMatchObject([{ amountMinor: 200_00, reversed: false }])
      expect(done.invoices).toMatchObject([
        { invoiceNumber: inv1.invoiceNumber, voided: true, quantityMilli: 4_000 },
        { invoiceNumber: inv2.invoiceNumber, voided: false, quantityMilli: 9_000 }
      ])
      expect(
        bed.creditService.getCreditStatus(bed.actor(), { customerId: anand }).balanceMinor
      ).toBe(0)
      fkClean()
    })
  })
})
