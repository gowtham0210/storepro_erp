import { beforeEach, describe, expect, it } from 'vitest'
import type { CheckoutInput } from '@shared/ipc/contract'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

/**
 * M19-19: the device reports add up. After a long run of receiving, selling, returning, voiding,
 * exchanging and writing off, the devices in stock, sold, faulty and written off add up to every
 * device ever received, and the stock report equals the serial report.
 */
describe('Device reports reconcile (M19-19)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let tablet: number
  let cash: number
  let supplierId: number
  let meena: number
  let key = 0
  const PRICE = 10_000_00

  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const receive = (variantId: number, ...serials: string[]) =>
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId, quantityMilli: serials.length * 1000, unitCostMinor: 8_000_00 }],
      post: true,
      serials: {
        lines: [{ lineNumber: 1, entries: serials.map((serialPrimary) => ({ serialPrimary })) }]
      }
    })
  const sell = (variantId: number, serials: string[], extra: Partial<CheckoutInput> = {}) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      lines: [
        {
          variantId,
          quantityMilli: serials.length * 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: serials.map(unitId)
        }
      ],
      payments: [
        {
          paymentMethodId: cash,
          amountMinor: serials.length * PRICE,
          tenderedMinor: serials.length * PRICE
        }
      ],
      ...extra
    })
  const giveBack = (
    sale: ReturnType<typeof sell>,
    serial: string,
    condition: 'sealed' | 'faulty'
  ) =>
    bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: condition === 'faulty' ? 'quarantine' : 'restock',
          serials: [{ serialUnitId: unitId(serial), condition }]
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
    })
  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const actor = bed.actor()
    const make = (name: string, sku: string, months: number): number => {
      const created = bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [
          variant({
            sku,
            unitCode: 'pcs',
            sellingPriceMinor: PRICE,
            mrpMinor: PRICE,
            costPriceMinor: 8_000_00
          })
        ]
      })
      bed.serialService.setTracking(actor, {
        productId: created.productId,
        tracksSerials: true,
        warrantyMonths: months
      })
      return created.variants[0]!.variantId
    }
    phone = make('Phone X', 'PHONE-X', 12)
    tablet = make('Tablet Y', 'TAB-Y', 0)
    supplierId = bed.supplierService.create(actor, {
      name: 'Sri Balaji Traders',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
    meena = bed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: '+91 98765 43210',
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
  })

  const inStock = (status: 'IN_STOCK' | 'SOLD' | 'FAULTY' | 'WRITTEN_OFF' | 'all') =>
    bed.deviceReportService.inStock(bed.actor(), { status, limit: 500 })
  const today = (): string => new Date(bed.clock.now()).toISOString().slice(0, 10)
  const count = (sql: string): number => getDb().get<{ n: number }>(sql)!.n

  /** A messy month: every way a device can move. */
  const runTheShop = (): void => {
    receive(phone, 'P-01', 'P-02', 'P-03', 'P-04', 'P-05', 'P-06', 'P-07', 'P-08')
    receive(tablet, 'T-01', 'T-02', 'T-03')
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: 2000 }],
      serials: {
        lines: [{ variantId: phone, add: [{ serialPrimary: 'P-09' }, { serialPrimary: null }] }],
        placeholderReason: 'No list from the supplier'
      }
    })
    const first = sell(phone, ['P-01', 'P-02', 'P-03'], { customerId: meena })
    giveBack(first, 'P-01', 'sealed')
    giveBack(first, 'P-02', 'faulty')
    const voided = sell(phone, ['P-04'])
    bed.salesService.voidSale(bed.actor(), { saleId: voided.saleId, reason: 'Wrong bill' })
    sell(phone, ['P-04'])
    sell(tablet, ['T-01', 'T-02'])
    const pending = bed.deviceReportService.inStock(bed.actor(), { placeholdersOnly: true })
      .items[0]!.serialPrimary
    sell(phone, [pending], { serialReason: 'Customer waited' })
    // An exchange: P-05 goes out, P-01 (back in stock) takes its place.
    const sale = sell(phone, ['P-05'])
    bed.exchangeService.create(bed.actor(), {
      checkoutKey: 'ex-1',
      saleId: sale.saleId,
      reason: null,
      returnLines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'quarantine',
          serials: [{ serialUnitId: unitId('P-05'), condition: 'faulty' }]
        }
      ],
      replacementLines: [
        {
          variantId: phone,
          quantityMilli: 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: [unitId('P-01')]
        }
      ],
      settlement: []
    })
    // One device broken in the shop, written off.
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'damage',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: -1000 }],
      serials: { lines: [{ variantId: phone, remove: ['P-06'] }] }
    })
  }

  it('devices in stock, sold, faulty and written off add up to every device ever received', () => {
    runTheShop()
    const totals = inStock('all').totals
    const everReceived = count(
      `SELECT count(DISTINCT serial_unit_id) AS n FROM serial_events
       WHERE event_type IN ('RECEIVED', 'ADJUSTED_IN')`
    )
    expect(everReceived).toBe(13)
    expect(totals.inStock + totals.sold + totals.faulty + totals.writtenOff).toBe(everReceived)
    expect(count('SELECT count(*) AS n FROM serial_units')).toBe(everReceived)
    // Each list holds exactly the devices its total says.
    expect(inStock('IN_STOCK').total).toBe(totals.inStock)
    expect(inStock('SOLD').total).toBe(totals.sold)
    expect(inStock('FAULTY').total).toBe(totals.faulty)
    expect(inStock('WRITTEN_OFF').total).toBe(totals.writtenOff)
    expect(inStock('all').total).toBe(everReceived)
    // What actually happened, worked out by hand.
    expect(totals).toMatchObject({ inStock: 4, sold: 6, faulty: 2, writtenOff: 1 })
    expect(totals.placeholdersOpen).toBe(1)
  })

  it('the stock report equals the serial report for every tracked item', () => {
    runTheShop()
    const serialsBySku = new Map<string, number>()
    for (const row of inStock('IN_STOCK').items) {
      serialsBySku.set(row.sku, (serialsBySku.get(row.sku) ?? 0) + 1)
    }
    const stock = bed.reportService.stock(bed.actor(), { limit: 500 })
    for (const sku of ['PHONE-X', 'TAB-Y']) {
      const row = stock.items.find((r) => r.sku === sku)!
      expect(row.onHandMilli).toBe(1000 * (serialsBySku.get(sku) ?? 0))
    }
    expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  })

  it('the devices sold report matches the devices now sold plus those that came back', () => {
    runTheShop()
    const totals = inStock('all').totals
    const report = bed.deviceReportService.sold(bed.actor(), {
      from: today(),
      to: today(),
      limit: 500
    })
    // P-04's first sale was voided and is left out; every other sale of a device is listed.
    expect(report.totals.sold).toBe(report.total)
    expect(report.total).toBe(9)
    expect(report.totals.returned).toBe(3)
    expect(report.total - report.totals.returned).toBe(totals.sold)
    expect(report.byDay.reduce((n, d) => n + d.count, 0)).toBe(report.total)
    expect(report.byProduct.reduce((n, p) => n + p.count, 0)).toBe(report.total)
    // Every device on the sold report was sold on an invoice that exists and is not voided.
    for (const row of report.items) {
      const voids = getDb().get<{ n: number }>(
        'SELECT count(*) AS n FROM sale_voids WHERE sale_id = ?',
        [row.saleId]
      )
      expect(voids?.n).toBe(0)
    }
  })

  it('every faulty device is listed once, is not in stock, and cannot be sold', async () => {
    runTheShop()
    const faulty = inStock('FAULTY').items
    expect(faulty.map((r) => r.serialPrimary).sort()).toEqual(['P-02', 'P-05'])
    const inStockNames = new Set(inStock('IN_STOCK').items.map((r) => r.serialPrimary))
    for (const row of faulty) {
      expect(inStockNames.has(row.serialPrimary)).toBe(false)
      const match = bed.serialService.findForSale(bed.actor(), row.serialPrimary)[0]!
      expect(match.sellable).toBe(false)
    }
  })

  it('a receipt of devices shows on the report with the supplier, and the totals follow every step', () => {
    receive(phone, 'P-01', 'P-02')
    expect(inStock('all').totals).toMatchObject({ inStock: 2, sold: 0 })
    const sale = sell(phone, ['P-01'])
    expect(inStock('all').totals).toMatchObject({ inStock: 1, sold: 1 })
    giveBack(sale, 'P-01', 'faulty')
    expect(inStock('all').totals).toMatchObject({ inStock: 1, sold: 0, faulty: 1 })
    expect(inStock('all').items.every((r) => r.supplierName === 'Sri Balaji Traders')).toBe(true)
  })
})
