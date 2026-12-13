import { beforeEach, describe, expect, it } from 'vitest'
import type { CheckoutInput, GoodsReceiptInput } from '@shared/ipc/contract'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M25-10: stock always equals the devices in stock, however stock moves (docs/electronics.md
 * §6.2). Every flow either names its devices or is refused with nothing saved. Switching the
 * module off changes nothing for billing.
 */
describe('Stock and devices stay together (M25-10)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let phone: number
  let tablet: number
  let cable: number
  let cash: number
  let key = 0

  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const parity = () => getDb().all('SELECT * FROM v_serial_stock_parity')
  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const statusOf = (serial: string): string | undefined =>
    bed.serialService.find(bed.actor(), serial)[0]?.status
  const inStock = (): number =>
    getDb().get<{ n: number }>(
      `SELECT count(*) AS n FROM v_serial_status WHERE status = 'IN_STOCK'`
    )!.n
  const healthy = (): void => {
    expect(parity()).toEqual([])
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  }

  const sn = (...values: string[]) => values.map((serialPrimary) => ({ serialPrimary }))
  const receive = (variantId: number, ...serials: string[]) => {
    const input: GoodsReceiptInput = {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId, quantityMilli: serials.length * 1000, unitCostMinor: 8_000_00 }],
      post: true,
      serials: { lines: [{ lineNumber: 1, entries: sn(...serials) }] }
    }
    return bed.purchaseService.saveReceipt(bed.actor(), input)
  }
  const sell = (
    variantId: number,
    quantity: number,
    serials?: string[],
    extra: Partial<CheckoutInput> = {}
  ) => {
    const price = variantId === cable ? 100_00 : 10_000_00
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      lines: [
        {
          variantId,
          quantityMilli: quantity * 1000,
          unitPriceMinor: price,
          ...(serials ? { serialUnitIds: serials.map(unitId) } : {})
        }
      ],
      payments: [
        { paymentMethodId: cash, amountMinor: quantity * price, tenderedMinor: quantity * price }
      ],
      ...extra
    })
  }
  const adjust = (
    variantId: number,
    deltaUnits: number,
    serials?: { add?: string[]; remove?: string[] }
  ) =>
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: deltaUnits > 0 ? 'opening_stock' : 'damage',
      notes: null,
      items: [{ variantId, quantityDeltaMilli: deltaUnits * 1000 }],
      ...(serials
        ? {
            serials: {
              lines: [
                {
                  variantId,
                  ...(serials.add ? { add: sn(...serials.add) } : {}),
                  ...(serials.remove ? { remove: serials.remove } : {})
                }
              ]
            }
          }
        : {})
    })

  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const actor = bed.actor()
    const gst = taxClassId(bed, 'GST 18%')
    const product = (name: string, sku: string, price: number, tracks: boolean): number => {
      const created = bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: gst,
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, unitCode: 'pcs', sellingPriceMinor: price, mrpMinor: price })]
      })
      if (tracks) {
        bed.serialService.setTracking(actor, {
          productId: created.productId,
          tracksSerials: true,
          warrantyMonths: 12
        })
      }
      return created.variants[0]!.variantId
    }
    phone = product('Phone X', 'PHONE-X', 10_000_00, true)
    tablet = product('Tablet Y', 'TABLET-Y', 10_000_00, true)
    cable = product('USB Cable', 'CABLE', 100_00, false)
    supplierId = bed.supplierService.create(actor, {
      name: 'Sri Balaji Traders',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
  })

  describe('after every way stock can move', () => {
    it('receive, sell, void, adjust out, adjust in and count', () => {
      receive(phone, 'P-1', 'P-2', 'P-3', 'P-4')
      expect(onHand(phone)).toBe(4000)
      expect(inStock()).toBe(4)
      healthy()

      const sale = sell(phone, 2, ['P-1', 'P-2'])
      expect(onHand(phone)).toBe(2000)
      expect(inStock()).toBe(2)
      healthy()

      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
      expect(onHand(phone)).toBe(4000)
      expect(statusOf('P-1')).toBe('IN_STOCK')
      healthy()

      adjust(phone, -1, { remove: ['P-3'] })
      expect(statusOf('P-3')).toBe('WRITTEN_OFF')
      healthy()

      adjust(phone, 2, { add: ['P-5', 'P-6'] })
      expect(onHand(phone)).toBe(5000)
      expect(inStock()).toBe(5)
      healthy()

      bed.inventoryService.reconcile(bed.actor(), {
        notes: null,
        items: [{ variantId: phone, countedMilli: 4000 }],
        serials: { lines: [{ variantId: phone, remove: ['P-6'] }] }
      })
      expect(onHand(phone)).toBe(4000)
      expect(inStock()).toBe(4)
      healthy()
    })

    it('a mixed bill of devices and plain goods, and a plain product beside a tracked one', () => {
      receive(tablet, 'T-1', 'T-2')
      adjust(cable, 5)
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'mixed',
        lines: [
          {
            variantId: tablet,
            quantityMilli: 1000,
            unitPriceMinor: 10_000_00,
            serialUnitIds: [unitId('T-2')]
          },
          { variantId: cable, quantityMilli: 2000, unitPriceMinor: 100_00 }
        ],
        payments: [{ paymentMethodId: cash, amountMinor: 10_200_00, tenderedMinor: 10_200_00 }]
      })
      expect(onHand(tablet)).toBe(1000)
      expect(onHand(cable)).toBe(3000)
      healthy()
    })

    it('switching tracking on for stock already on the shelf, and the CSV import', () => {
      const plain = bed.productService.create(bed.actor(), {
        name: 'Watch',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [
          variant({
            sku: 'WATCH',
            unitCode: 'pcs',
            sellingPriceMinor: 5_000_00,
            mrpMinor: 5_000_00
          })
        ]
      })
      const watch = plain.variants[0]!.variantId
      adjust(watch, 3)
      bed.serialStockService.enableTracking(bed.actor(), {
        productId: plain.productId,
        warrantyMonths: 6,
        lines: [{ variantId: watch, entries: sn('W-1', 'W-2', 'W-3') }]
      })
      expect(onHand(watch)).toBe(3000)
      healthy()

      bed.serialStockService.commitImport(bed.actor(), {
        csv: 'sku,serial_primary\nPHONE-X,CSV-1\nPHONE-X,CSV-2\nTABLET-Y,CSV-3\n'
      })
      expect(onHand(phone)).toBe(2000)
      expect(onHand(tablet)).toBe(1000)
      healthy()
    })
  })

  describe('a serial is never in stock and sold at once', () => {
    it('has one status per device, and the database refuses a second sale', () => {
      receive(phone, 'P-1', 'P-2')
      const sale = sell(phone, 1, ['P-1'])
      const statuses = getDb().all<{ serial_unit_id: number; status: string }>(
        'SELECT serial_unit_id, status FROM v_serial_status'
      )
      expect(statuses).toHaveLength(2)
      expect(statuses.filter((s) => s.status === 'IN_STOCK')).toHaveLength(1)

      const saleItemId = getDb().get<{ id: number }>(
        `SELECT sale_item_id AS id FROM sale_items WHERE sale_id = ${sale.saleId}`
      )!.id
      expect(() =>
        getDb().run(
          `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, sale_item_id)
           VALUES (${unitId('P-1')}, 'SOLD', 1, 1, ${saleItemId})`
        )
      ).toThrow()
    })

    it('a device sold on one held bill cannot be sold again from another', async () => {
      receive(phone, 'P-1', 'P-2')
      const hold = (id: string) =>
        bed.salesService.holdBill(bed.actor(), {
          label: id,
          customerId: null,
          items: [
            {
              variantId: phone,
              quantityMilli: 1000,
              serialUnitIds: [unitId('P-1')]
            }
          ]
        })
      hold('A')
      hold('B')
      sell(phone, 1, ['P-1'])
      const error = await rejection(() => sell(phone, 1, ['P-1']))
      expect(error.code).toBe('VALIDATION_FAILED')
      expect(onHand(phone)).toBe(1000)
      healthy()
    })
  })

  describe('returns without a serial number are refused', () => {
    it('a return on an invoice, and an exchange, that name no device change nothing', async () => {
      receive(phone, 'P-1', 'P-2')
      const sale = sell(phone, 1, ['P-1'])
      const line = sale.lines[0]!
      const before = { sold: count('sale_returns'), stock: onHand(phone) }

      const refused = await rejection(() =>
        bed.returnService.create(bed.actor(), {
          saleId: sale.saleId,
          reason: null,
          lines: [{ saleItemId: line.saleItemId, quantityMilli: 1000, disposition: 'restock' }],
          refunds: [{ paymentMethodId: cash, amountMinor: line.totalMinor }]
        })
      )
      expect(refused.code).toBe('VALIDATION_FAILED')
      expect(refused.message).toMatch(/Choose the device coming back/)

      const exchange = await rejection(() =>
        bed.exchangeService.create(bed.actor(), {
          checkoutKey: 'ex-1',
          saleId: sale.saleId,
          reason: null,
          returnLines: [
            { saleItemId: line.saleItemId, quantityMilli: 1000, disposition: 'restock' }
          ],
          replacementLines: [{ variantId: cable, quantityMilli: 1000, unitPriceMinor: 100_00 }],
          settlement: [{ paymentMethodId: cash, amountMinor: line.totalMinor - 100_00 }]
        })
      )
      expect(exchange.code).toBe('VALIDATION_FAILED')
      expect({ sold: count('sale_returns'), stock: onHand(phone) }).toEqual(before)
      expect(statusOf('P-1')).toBe('SOLD')
      healthy()
    })

    it('a return without an invoice is refused', async () => {
      receive(phone, 'P-1')
      const refused = await rejection(() =>
        bed.returnService.createNoInvoice(bed.actor(), {
          customerId: null,
          reason: 'Lost the bill',
          lines: [
            { variantId: phone, quantityMilli: 1000, disposition: 'restock', creditMinor: 1_000_00 }
          ],
          refunds: [{ paymentMethodId: cash, amountMinor: 1_000_00 }]
        })
      )
      expect(refused.code).toBe('CONFLICT')
      expect(refused.message).toMatch(/without an invoice/)
      expect(count('no_invoice_returns')).toBe(0)
      expect(onHand(phone)).toBe(1000)
      healthy()
    })

    it('goods still go back normally for a product with no serial numbers', () => {
      adjust(cable, 5)
      const sale = sell(cable, 2)
      const line = sale.lines[0]!
      bed.returnService.create(bed.actor(), {
        saleId: sale.saleId,
        reason: null,
        lines: [{ saleItemId: line.saleItemId, quantityMilli: 1000, disposition: 'restock' }],
        refunds: [{ paymentMethodId: cash, amountMinor: 100_00 }]
      })
      expect(onHand(cable)).toBe(4000)
      healthy()
    })
  })

  describe('supplier returns', () => {
    const lastLine = (): number =>
      getDb().get<{ id: number }>(
        'SELECT max(goods_receipt_item_id) AS id FROM goods_receipt_items'
      )!.id
    const sendBack = (goodsReceiptItemId: number) =>
      bed.supplierReturnService.recordReturn(bed.actor(), {
        requestKey: `sr-${++key}`,
        supplierId,
        returnedOn: '2026-10-18',
        reason: 'Faulty',
        note: null,
        supplierReference: null,
        items: [{ goodsReceiptItemId, quantityMilli: 1000 }]
      })

    it('are refused for a tracked product that names no devices, with nothing saved (M15-20)', async () => {
      receive(phone, 'P-1', 'P-2')
      const refused = await rejection(() => sendBack(lastLine()))
      expect(refused.code).toBe('VALIDATION_FAILED')
      expect(`${refused.message} ${JSON.stringify(refused.details)}`).toMatch(
        /Choose the device going back: 0 chosen/
      )
      expect(count('supplier_credit_notes')).toBe(0)
      expect(onHand(phone)).toBe(2000)
      healthy()
    })

    it('still work for a product with no serial numbers', () => {
      bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines: [{ variantId: cable, quantityMilli: 5000, unitCostMinor: 60_00 }],
        post: true
      })
      sendBack(lastLine())
      expect(onHand(cable)).toBe(4000)
      healthy()
    })

    it('a note made before the product tracked serials cannot be reversed into stock', async () => {
      const plain = bed.productService.create(bed.actor(), {
        name: 'Speaker',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [
          variant({
            sku: 'SPEAKER',
            unitCode: 'pcs',
            sellingPriceMinor: 2_000_00,
            mrpMinor: 2_000_00
          })
        ]
      })
      const speaker = plain.variants[0]!.variantId
      bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines: [{ variantId: speaker, quantityMilli: 3000, unitCostMinor: 1_000_00 }],
        post: true
      })
      const note = sendBack(lastLine())
      adjust(speaker, -2)
      bed.serialService.setTracking(bed.actor(), {
        productId: plain.productId,
        tracksSerials: true,
        warrantyMonths: 12
      })
      const refused = await rejection(() =>
        bed.supplierReturnService.reverse(bed.actor(), {
          supplierCreditNoteId: note.creditNote.supplierCreditNoteId,
          reason: 'Entered by mistake'
        })
      )
      expect(refused.code).toBe('CONFLICT')
      expect(onHand(speaker)).toBe(0)
      healthy()
    })
  })

  describe('a failed save leaves nothing behind', () => {
    const failAudit = (): void => {
      getDb().run(
        `CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit down'); END`
      )
    }

    it('receiving, adjusting, selling and voiding', () => {
      receive(phone, 'P-1', 'P-2', 'P-3')
      const sale = sell(phone, 1, ['P-1'])
      const snapshot = () => ({
        stock: onHand(phone),
        units: count('serial_units'),
        events: count('serial_events'),
        receipts: count('goods_receipts'),
        adjustments: count('stock_adjustments'),
        sales: count('sales'),
        voids: count('sale_voids')
      })
      const before = snapshot()
      failAudit()
      expect(() => receive(phone, 'P-9')).toThrow('audit down')
      expect(() => adjust(phone, 1, { add: ['P-8'] })).toThrow('audit down')
      expect(() => adjust(phone, -1, { remove: ['P-2'] })).toThrow('audit down')
      expect(() => sell(phone, 1, ['P-2'])).toThrow('audit down')
      expect(() =>
        bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Test' })
      ).toThrow('audit down')
      expect(snapshot()).toEqual(before)
      expect(parity()).toEqual([])
    })
  })

  describe('permissions', () => {
    it('a cashier can sell devices, but cannot void a sale without approval', async () => {
      receive(phone, 'P-1', 'P-2')
      await bed.signInAs('cashier')
      const sale = sell(phone, 1, ['P-1'])
      const voided = await rejection(() =>
        bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Test' })
      )
      expect(voided.code).toBe('FORBIDDEN')
      expect(statusOf('P-1')).toBe('SOLD')
      expect(statusOf('P-2')).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(1000)
      healthy()
    })
  })

  describe('a store with the module off', () => {
    it('bills a product that used to track serials exactly as before, and the tables stay as they were', () => {
      receive(phone, 'P-1', 'P-2')
      const events = count('serial_events')
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const sale = sell(phone, 1)
      expect(onHand(phone)).toBe(1000)
      expect(count('serial_events')).toBe(events)
      expect(sale.lines[0]).not.toHaveProperty('serials')
      bed.returnService.create(bed.actor(), {
        saleId: sale.saleId,
        reason: null,
        lines: [
          { saleItemId: sale.lines[0]!.saleItemId, quantityMilli: 1000, disposition: 'restock' }
        ],
        refunds: [{ paymentMethodId: cash, amountMinor: sale.lines[0]!.totalMinor }]
      })
      expect(onHand(phone)).toBe(2000)
      expect(count('serial_events')).toBe(events)
    })
  })
})
