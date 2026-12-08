import { beforeEach, describe, expect, it } from 'vitest'
import type { CheckoutInput } from '@shared/ipc/contract'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M19-16 to M19-18: the device reports. Devices in stock (with a Faulty filter and placeholder
 * marks), warranties ending in 30, 60 or 90 days, and devices sold.
 */
describe('Device reports (M19-16 to M19-18)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let tablet: number
  let cash: number
  let supplierId: number
  let meena: number
  let key = 0
  const DAY = 24 * 60 * 60 * 1000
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
  const inStock = (filter: Parameters<typeof bed.deviceReportService.inStock>[1] = {}) =>
    bed.deviceReportService.inStock(bed.actor(), filter)
  const warranty = (withinDays: number) =>
    bed.deviceReportService.warranty(bed.actor(), { withinDays })
  const sold = (from: string, to: string, search?: string) =>
    bed.deviceReportService.sold(bed.actor(), { from, to, ...(search ? { search } : {}) })
  const today = (): string => new Date(bed.clock.now()).toISOString().slice(0, 10)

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

  describe('devices in stock (M19-16)', () => {
    it('lists devices in stock with the date received and the supplier, by product', () => {
      const posted = receive(phone, 'SN-002', 'SN-001')
      receive(tablet, 'TAB-1')
      const report = inStock()
      expect(report.items.map((r) => r.serialPrimary)).toEqual(['SN-001', 'SN-002', 'TAB-1'])
      expect(report.items[0]).toMatchObject({
        productName: 'Phone X',
        sku: 'PHONE-X',
        status: 'IN_STOCK',
        supplierName: 'Sri Balaji Traders',
        receiptNumber: posted.receiptNumber,
        isPlaceholder: false
      })
      expect(report.items[0]!.receivedAt).toBe(bed.clock.now())
      expect(report.total).toBe(3)
      expect(report.totals).toEqual({
        inStock: 3,
        faulty: 0,
        writtenOff: 0,
        sold: 0,
        placeholdersOpen: 0
      })
    })

    it('shows a device that came in by a stock adjustment with no supplier', () => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: 1000 }],
        serials: { lines: [{ variantId: phone, add: [{ serialPrimary: 'SN-009' }] }] }
      })
      const [row] = inStock().items
      expect(row).toMatchObject({
        serialPrimary: 'SN-009',
        supplierName: null,
        receiptNumber: null
      })
      expect(row!.receivedAt).toBe(bed.clock.now())
    })

    it('has a Faulty filter for devices returned and set aside, and keeps them out of stock', () => {
      receive(phone, 'SN-001', 'SN-002')
      giveBack(sell(phone, ['SN-001']), 'SN-001', 'faulty')
      expect(inStock().items.map((r) => r.serialPrimary)).toEqual(['SN-002'])
      const faulty = inStock({ status: 'FAULTY' })
      expect(faulty.items.map((r) => [r.serialPrimary, r.status])).toEqual([['SN-001', 'FAULTY']])
      expect(faulty.totals).toMatchObject({ inStock: 1, faulty: 1 })
      expect(inStock({ status: 'all' }).total).toBe(2)
    })

    it('counts every status whatever the filter, and agrees with the stock count', () => {
      receive(phone, 'SN-001', 'SN-002', 'SN-003')
      sell(phone, ['SN-003'])
      expect(inStock({ status: 'SOLD' }).items.map((r) => r.serialPrimary)).toEqual(['SN-003'])
      const { totals } = inStock({ status: 'SOLD' })
      expect(totals).toMatchObject({ inStock: 2, sold: 1 })
      expect(bed.inventory.findVariantStock(phone)?.onHandMilli).toBe(totals.inStock * 1000)
    })

    it('marks a device still on a placeholder number and can show only those', () => {
      receive(phone, 'SN-001')
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: 2000 }],
        serials: {
          lines: [{ variantId: phone, add: [{ serialPrimary: null }, { serialPrimary: null }] }],
          placeholderReason: 'No list from the supplier'
        }
      })
      const only = inStock({ placeholdersOnly: true })
      expect(only.items).toHaveLength(2)
      expect(
        only.items.every((r) => r.isPlaceholder && r.serialPrimary.startsWith('PENDING-'))
      ).toBe(true)
      expect(only.totals.placeholdersOpen).toBe(2)
      // A placeholder device that is sold still counts until it gets its real number.
      sell(phone, [only.items[0]!.serialPrimary], { serialReason: 'Customer waited' })
      expect(inStock().totals.placeholdersOpen).toBe(2)
      // Once the real number is given it is no longer a placeholder.
      bed.serialService.correctSerial(bed.actor(), {
        serialUnitId: only.items[1]!.serialUnitId,
        serialPrimary: 'SN-REAL-1'
      })
      expect(inStock().totals.placeholdersOpen).toBe(1)
    })

    it('searches by serial number, IMEI, product name or SKU, and escapes wildcards', () => {
      receive(phone, 'SN-001', 'SN-002')
      receive(tablet, 'TAB-1')
      expect(inStock({ search: 'sn-002' }).items).toHaveLength(1)
      expect(inStock({ search: 'tablet' }).items.map((r) => r.serialPrimary)).toEqual(['TAB-1'])
      expect(inStock({ search: 'PHONE-X' }).total).toBe(2)
      expect(inStock({ search: '%' }).total).toBe(0)
    })

    it('pages through the devices and says how many match', () => {
      receive(phone, 'SN-001', 'SN-002', 'SN-003')
      const page = inStock({ offset: 1, limit: 1 })
      expect(page.items.map((r) => r.serialPrimary)).toEqual(['SN-002'])
      expect(page.total).toBe(3)
    })
  })

  describe('warranties ending soon (M19-17)', () => {
    /** Move the clock to noon on the day a warranty ends, then back by `days`. */
    const daysBeforeEnd = (serial: string, days: number): void => {
      const endsOn = bed.serialService.lookup(bed.actor(), serial).devices[0]!.warranty!.endsOn!
      const [y, m, d] = endsOn.split('-').map(Number)
      bed.clock.time = Date.UTC(y!, m! - 1, d!, 6, 0) - days * DAY
    }

    it('lists warranties ending within 30, 60 or 90 days, soonest first, with counts', () => {
      receive(phone, 'SN-001', 'SN-002', 'SN-003')
      sell(phone, ['SN-001'], { customerId: meena })
      bed.clock.time += 10 * DAY
      sell(phone, ['SN-002'])
      bed.clock.time += 10 * DAY
      sell(phone, ['SN-003'])
      // 20 days before the first one ends: the first is in 30, the second in 30, the third in 60.
      daysBeforeEnd('SN-001', 20)
      const r30 = warranty(30)
      expect(r30.items.map((r) => r.serialPrimary)).toEqual(['SN-001', 'SN-002'])
      expect(r30.items[0]).toMatchObject({
        daysLeft: 20,
        customerName: 'Meena Stores',
        warrantyMonths: 12,
        productName: 'Phone X'
      })
      expect(r30.items[1]!.customerName).toBeNull()
      expect(r30.counts).toEqual({ within30: 2, within60: 3, within90: 3 })
      expect(warranty(60).items.map((r) => r.serialPrimary)).toEqual(['SN-001', 'SN-002', 'SN-003'])
      expect(warranty(90).items).toHaveLength(3)
    })

    it('counts the last day as covered and drops the warranty the day after', () => {
      receive(phone, 'SN-001')
      sell(phone, ['SN-001'])
      daysBeforeEnd('SN-001', 0)
      expect(warranty(30).items[0]).toMatchObject({ serialPrimary: 'SN-001', daysLeft: 0 })
      bed.clock.time += DAY
      expect(warranty(90).items).toEqual([])
    })

    it('leaves out warranties further than 90 days, sales with no warranty, and returned or voided devices', () => {
      receive(phone, 'SN-001', 'SN-002', 'SN-003', 'SN-004')
      receive(tablet, 'TAB-1')
      const far = sell(phone, ['SN-001'])
      sell(tablet, ['TAB-1'])
      const returned = sell(phone, ['SN-002'])
      giveBack(returned, 'SN-002', 'sealed')
      const voided = sell(phone, ['SN-003'])
      bed.salesService.voidSale(bed.actor(), { saleId: voided.saleId, reason: 'Wrong bill' })
      const near = sell(phone, ['SN-004'])
      expect(far.saleId).not.toBe(near.saleId)
      daysBeforeEnd('SN-004', 5)
      const report = warranty(90)
      expect(report.items.map((r) => r.serialPrimary)).toEqual(['SN-001', 'SN-004'])
      // Everything sold at once, so all end the same day: drop one far away.
      bed.clock.time -= 200 * DAY
      expect(warranty(90).items).toEqual([])
    })
  })

  describe('devices sold (M19-18)', () => {
    it('lists the devices sold in the period with buyer, invoice and warranty end', () => {
      receive(phone, 'SN-001', 'SN-002')
      receive(tablet, 'TAB-1')
      const first = sell(phone, ['SN-001'], { customerId: meena })
      sell(tablet, ['TAB-1'])
      const report = sold(today(), today())
      expect(report.total).toBe(2)
      const phoneRow = report.items.find((r) => r.serialPrimary === 'SN-001')!
      expect(phoneRow).toMatchObject({
        productName: 'Phone X',
        invoiceNumber: first.invoiceNumber,
        customerName: 'Meena Stores',
        customerPhone: '+91 98765 43210',
        returned: false,
        isPlaceholder: false
      })
      expect(phoneRow.warrantyEndsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(report.items.find((r) => r.serialPrimary === 'TAB-1')!.warrantyEndsOn).toBeNull()
      expect(report.totals).toEqual({ sold: 2, returned: 0, placeholders: 0 })
    })

    it('adds up by day and by product', () => {
      receive(phone, 'SN-001', 'SN-002', 'SN-003')
      receive(tablet, 'TAB-1')
      sell(phone, ['SN-001', 'SN-002'])
      sell(tablet, ['TAB-1'])
      const start = today()
      bed.clock.time += 2 * DAY
      sell(phone, ['SN-003'])
      const report = sold(start, today())
      expect(report.byDay).toEqual([
        { date: start, count: 3 },
        { date: today(), count: 1 }
      ])
      expect(report.byProduct).toEqual([
        { productName: 'Phone X', variantName: null, count: 3 },
        { productName: 'Tablet Y', variantName: null, count: 1 }
      ])
      expect(report.byDay.reduce((n, d) => n + d.count, 0)).toBe(report.total)
      expect(report.byProduct.reduce((n, p) => n + p.count, 0)).toBe(report.total)
    })

    it('leaves out a voided sale, marks a device that came back, and lists a resold device twice', () => {
      receive(phone, 'SN-001', 'SN-002')
      const voided = sell(phone, ['SN-001'])
      bed.salesService.voidSale(bed.actor(), { saleId: voided.saleId, reason: 'Wrong bill' })
      expect(sold(today(), today()).total).toBe(0)

      const first = sell(phone, ['SN-001'])
      giveBack(first, 'SN-001', 'sealed')
      const again = sell(phone, ['SN-001'])
      const report = sold(today(), today())
      expect(report.items.map((r) => [r.invoiceNumber, r.returned]).sort()).toEqual(
        [
          [first.invoiceNumber, true],
          [again.invoiceNumber, false]
        ].sort()
      )
      expect(report.totals).toEqual({ sold: 2, returned: 1, placeholders: 0 })
    })

    it('marks a device sold under a placeholder number', () => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: 1000 }],
        serials: {
          lines: [{ variantId: phone, add: [{ serialPrimary: null }] }],
          placeholderReason: 'No list from the supplier'
        }
      })
      const pending = inStock({ placeholdersOnly: true }).items[0]!.serialPrimary
      sell(phone, [pending], { serialReason: 'Customer waited' })
      const report = sold(today(), today())
      expect(report.items[0]).toMatchObject({ serialPrimary: pending, isPlaceholder: true })
      expect(report.totals.placeholders).toBe(1)
    })

    it('keeps to the period, by the store’s own days, and searches', () => {
      receive(phone, 'SN-001', 'SN-002')
      const sale = sell(phone, ['SN-001'], { customerId: meena })
      const day = today()
      bed.clock.time += 3 * DAY
      sell(phone, ['SN-002'])
      expect(sold(day, day).items.map((r) => r.serialPrimary)).toEqual(['SN-001'])
      expect(sold(day, today()).total).toBe(2)
      expect(sold(day, today(), 'meena').items.map((r) => r.serialPrimary)).toEqual(['SN-001'])
      expect(sold(day, today(), sale.invoiceNumber).total).toBe(1)
      expect(sold(day, today(), 'SN-002').total).toBe(1)
    })

    it('pages the list but totals the whole period', () => {
      receive(phone, 'SN-001', 'SN-002', 'SN-003')
      sell(phone, ['SN-001', 'SN-002', 'SN-003'])
      const page = bed.deviceReportService.sold(bed.actor(), {
        from: today(),
        to: today(),
        offset: 2,
        limit: 2
      })
      expect(page.items).toHaveLength(1)
      expect(page.total).toBe(3)
      expect(page.totals.sold).toBe(3)
    })
  })

  describe('saving as CSV', () => {
    it('writes each report, with the same figures as on screen, and audits it', async () => {
      receive(phone, 'SN-001', 'SN-002')
      sell(phone, ['SN-001'], { customerId: meena })
      const stock = await bed.reportService.exportReport(bed.actor(), {
        report: 'devices-in-stock'
      })
      expect(stock).toMatchObject({ status: 'saved', rows: 1 })
      const stockFile = bed.savedFiles.at(-1)!
      expect(stockFile.fileName).toMatch(/^devices-in-stock_\d{4}-\d{2}-\d{2}\.csv$/)
      expect(stockFile.content).toContain('Serial number')
      expect(stockFile.content).toContain('SN-002')
      expect(stockFile.content).toContain('Sri Balaji Traders')
      expect(stockFile.content).not.toContain('SN-001')

      const soldResult = await bed.reportService.exportReport(bed.actor(), {
        report: 'devices-sold',
        from: today(),
        to: today()
      })
      expect(soldResult).toMatchObject({ status: 'saved', rows: 1 })
      expect(bed.savedFiles.at(-1)!.content).toContain('Meena Stores')

      const warrantyResult = await bed.reportService.exportReport(bed.actor(), {
        report: 'warranty',
        withinDays: 90
      })
      expect(warrantyResult).toMatchObject({ status: 'saved', rows: 0 })
      expect(bed.savedFiles.at(-1)!.content).toContain('Warranty ends')

      const exported = bed
        .audit()
        .filter((e) => e.action === 'report.exported')
        .map((e) => JSON.parse(e.details as string).report)
      expect(exported).toEqual(['Devices in stock', 'Devices sold', 'Warranty'])
    })

    it('is refused while the module is off', async () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const error = await rejection(() =>
        bed.reportService.exportReport(bed.actor(), { report: 'devices-in-stock' })
      )
      expect(error.message).toMatch(/Electronics/)
      expect(bed.savedFiles).toHaveLength(0)
    })
  })

  describe('who may see them', () => {
    it('are refused while the module is off', async () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const error = await rejection(async () => inStock())
      expect(error.message).toMatch(/Electronics/)
      expect((await rejection(async () => warranty(30))).message).toMatch(/Electronics/)
      expect((await rejection(async () => sold(today(), today()))).message).toMatch(/Electronics/)
    })
  })
})
