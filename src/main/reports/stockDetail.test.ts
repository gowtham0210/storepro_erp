import { beforeEach, describe, expect, it } from 'vitest'
import { parseCsvRows } from '@shared/csv'
import { multiplyByQuantity } from '@shared/money'
import { reportExportSchema, stockDetailReportSchema } from '@shared/schemas/reports'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** Store-local instant in Asia/Kolkata (UTC+5:30). */
const IST = (y: number, m: number, d: number, hh = 0, mm = 0): number =>
  Date.UTC(y, m - 1, d, hh, mm) - (5 * 60 + 30) * 60_000

describe('stock detail report', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let cash: number
  let supplierId: number
  let keys = 0

  const createItem = (
    name: string,
    opts: {
      sku?: string
      categoryId?: number | null
      unitCode?: string
      costPriceMinor?: number | null
      sellingPriceMinor?: number
      tracksInventory?: boolean
    } = {}
  ) => {
    const selling = opts.sellingPriceMinor ?? 5000
    return bed.productService.create(bed.actor(), {
      name,
      categoryId: opts.categoryId ?? null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: opts.tracksInventory ?? true,
      variants: [
        variant({
          sku: opts.sku ?? name.slice(0, 6).toUpperCase().replace(/\s+/g, '-'),
          unitCode: opts.unitCode ?? 'pcs',
          sellingPriceMinor: selling,
          mrpMinor: selling + 500,
          costPriceMinor: opts.costPriceMinor === undefined ? 4000 : opts.costPriceMinor
        })
      ]
    })
  }

  const sell = (at: number, variantId: number, quantityMilli: number, price = 5000) => {
    bed.clock.time = at
    const total = multiplyByQuantity(price, quantityMilli)
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sd-${++keys}`,
      lines: [{ variantId, quantityMilli, unitPriceMinor: price }],
      payments: [{ paymentMethodId: cash, amountMinor: total }]
    })
  }

  const adjust = (
    at: number,
    variantId: number,
    deltaMilli: number,
    reasonCode: 'opening_stock' | 'count_correction' | 'damage' = 'opening_stock'
  ) => {
    bed.clock.time = at
    return bed.inventoryService.adjust(bed.actor(), {
      reasonCode,
      notes: null,
      items: [{ variantId, quantityDeltaMilli: deltaMilli }]
    })
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    supplierId = bed.supplierService.create(bed.actor(), {
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
  })

  it('computes opening, in, out, closing and current-cost closing value for a period', () => {
    const itemId = createItem('Ponni Rice', { sku: 'RICE', costPriceMinor: 4000 }).variants[0]!
      .variantId

    // Day before period: opening_stock +10.
    adjust(IST(2026, 10, 18, 10), itemId, 10_000, 'opening_stock')

    // In period (2026-10-19 to 2026-10-20):
    // 1. Goods receipt 5 without updating cost (cost stays 40.00).
    bed.clock.time = IST(2026, 10, 19, 10)
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'AW-101',
      supplierInvoiceDate: null,
      lines: [{ variantId: itemId, quantityMilli: 5000, unitCostMinor: 4500 }],
      post: true,
      updateCosts: false
    })
    // 2. Sale 3, then void that sale on the same day.
    const voided = sell(IST(2026, 10, 19, 11), itemId, 3000)
    bed.clock.time = IST(2026, 10, 19, 12)
    bed.salesService.voidSale(bed.actor(), { saleId: voided.saleId, reason: 'Wrong bill' })
    // 3. Sale 4 and adjustment -1 (damage).
    sell(IST(2026, 10, 20, 10), itemId, 4000)
    adjust(IST(2026, 10, 20, 11), itemId, -1000, 'damage')

    // Day after period: adjustment +2 (must not affect the period).
    adjust(IST(2026, 10, 21, 10), itemId, 2000, 'count_correction')

    const report = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-19',
      to: '2026-10-20'
    })
    expect(report.items).toHaveLength(1)
    expect(report.items[0]).toMatchObject({
      variantId: itemId,
      name: 'Ponni Rice',
      sku: 'RICE',
      unitCode: 'pcs',
      categoryName: null,
      openingMilli: 10_000,
      inMilli: 8_000,
      outMilli: 8_000,
      closingMilli: 10_000,
      costPriceMinor: 4000,
      closingValueMinor: 40_000
    })
    expect(report.totals).toEqual({
      itemCount: 1,
      closingValueMinor: 40_000,
      itemsWithoutCost: 0
    })
  })

  it('matches v_stock_on_hand for every tracked item when the period ends today', () => {
    const a = createItem('Toor Dal', { sku: 'DAL', unitCode: 'kg', costPriceMinor: 12_000 })
      .variants[0]!.variantId
    const b = createItem('Neem Soap', { sku: 'SOAP', costPriceMinor: 2500 }).variants[0]!.variantId
    const c = createItem('Idle Item', { sku: 'IDLE', costPriceMinor: 1000 }).variants[0]!.variantId

    adjust(IST(2026, 10, 18, 9), a, 7500, 'opening_stock')
    adjust(IST(2026, 10, 19, 9), b, 10_000, 'opening_stock')
    sell(IST(2026, 10, 20, 11), b, 4000)
    adjust(IST(2026, 10, 20, 14), a, -2500, 'damage')

    bed.clock.time = IST(2026, 10, 20, 18)
    const report = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-19',
      to: '2026-10-20'
    })
    const onHand = bed.db.all<{ variant_id: number; on_hand_milli: number }>(
      'SELECT variant_id, on_hand_milli FROM v_stock_on_hand ORDER BY variant_id'
    )
    expect(onHand.map((r) => r.variant_id)).toEqual([a, b, c])
    for (const row of onHand) {
      const found = report.items.find((i) => i.variantId === row.variant_id)
      expect(found?.closingMilli).toBe(row.on_hand_milli)
    }
  })

  it('matches closing stock of one period with opening stock of the next', () => {
    const a = createItem('Item A', { sku: 'ITEM-A' }).variants[0]!.variantId
    const b = createItem('Item B', { sku: 'ITEM-B' }).variants[0]!.variantId

    adjust(IST(2026, 10, 18, 10), a, 12_000, 'opening_stock')
    sell(IST(2026, 10, 19, 10), a, 5000)
    adjust(IST(2026, 10, 19, 12), b, 8_000, 'opening_stock')
    sell(IST(2026, 10, 20, 10), b, 3000)
    adjust(IST(2026, 10, 21, 10), a, 4_000, 'count_correction')

    const first = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-18',
      to: '2026-10-19'
    })
    const second = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-20',
      to: '2026-10-21'
    })

    for (const row of first.items) {
      const next = second.items.find((i) => i.variantId === row.variantId)
      expect(next?.openingMilli).toBe(row.closingMilli)
    }
  })

  it('assigns exact store midnight to the starting day and 1 ms earlier to the day before', () => {
    const id = createItem('Sugar', { sku: 'SUGAR' }).variants[0]!.variantId
    const midnight = IST(2026, 10, 20, 0, 0)

    adjust(midnight - 1, id, 3000, 'opening_stock')
    adjust(midnight, id, 5000, 'count_correction')

    const dayBefore = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-19',
      to: '2026-10-19'
    })
    expect(dayBefore.items[0]).toMatchObject({
      openingMilli: 0,
      inMilli: 3000,
      outMilli: 0,
      closingMilli: 3000
    })

    const dayStarting = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-20',
      to: '2026-10-20'
    })
    expect(dayStarting.items[0]).toMatchObject({
      openingMilli: 3000,
      inMilli: 5000,
      outMilli: 0,
      closingMilli: 8000
    })
  })

  it('supports filters, paging, archived items, missing cost and untracked exclusion', () => {
    const grains = bed.catalogService.createCategory(bed.actor(), { name: 'Grains' }).categoryId
    const soaps = bed.catalogService.createCategory(bed.actor(), { name: 'Soaps' }).categoryId

    const rice = createItem('Basmati Rice', {
      sku: 'RICE-1',
      categoryId: grains,
      costPriceMinor: 5000
    }).variants[0]!.variantId
    const soap = createItem('Neem Soap', {
      sku: 'SOAP-1',
      categoryId: soaps,
      costPriceMinor: 2000
    }).variants[0]!.variantId
    const noCost = createItem('Loose Pepper', {
      sku: 'PEPPER',
      categoryId: grains,
      costPriceMinor: null
    }).variants[0]!.variantId
    const archivedWithStock = createItem('Old Tea', {
      sku: 'OLD-TEA',
      categoryId: grains,
      costPriceMinor: 3000
    })
    const archivedEmpty = createItem('Empty Archived', {
      sku: 'EMPTY-ARCH',
      categoryId: grains,
      costPriceMinor: 1000
    })
    createItem('Carrier Bag', {
      sku: 'BAG',
      categoryId: soaps,
      costPriceMinor: 500,
      tracksInventory: false
    })

    adjust(IST(2026, 10, 18, 10), rice, 10_000, 'opening_stock')
    adjust(IST(2026, 10, 18, 10), soap, 5_000, 'opening_stock')
    adjust(IST(2026, 10, 18, 10), noCost, 3_000, 'opening_stock')
    const archivedVariantId = archivedWithStock.variants[0]!.variantId
    adjust(IST(2026, 10, 18, 10), archivedVariantId, 4_000, 'opening_stock')

    bed.productService.setActive(bed.actor(), {
      productId: archivedWithStock.productId,
      active: false
    })
    bed.productService.setActive(bed.actor(), {
      productId: archivedEmpty.productId,
      active: false
    })

    // Only rice moves in the period.
    sell(IST(2026, 10, 19, 11), rice, 2000)

    const range = { from: '2026-10-19', to: '2026-10-19' }
    const all = bed.reportService.stockDetail(bed.actor(), range)

    // Untracked and zero-movement archived items are left out; archived with stock stays.
    expect(all.items.map((i) => i.sku)).toEqual(['RICE-1', 'PEPPER', 'SOAP-1', 'OLD-TEA'])
    expect(all.items.some((i) => i.sku === 'BAG')).toBe(false)
    expect(all.items.some((i) => i.sku === 'EMPTY-ARCH')).toBe(false)

    // Item without cost has closingValueMinor null and increments itemsWithoutCost.
    const pepperRow = all.items.find((i) => i.sku === 'PEPPER')!
    expect(pepperRow.closingMilli).toBe(3000)
    expect(pepperRow.closingValueMinor).toBeNull()

    // Total value: rice (8*5000) + soap (5*2000) + old tea (4*3000) = 62000.
    expect(all.totals).toEqual({
      itemCount: 4,
      closingValueMinor: 62_000,
      itemsWithoutCost: 1
    })

    // Search filter.
    const searched = bed.reportService.stockDetail(bed.actor(), { ...range, search: 'rice' })
    expect(searched.items.map((i) => i.sku)).toEqual(['RICE-1'])
    expect(bed.reportService.stockDetail(bed.actor(), { ...range, search: '***' })).toMatchObject({
      items: [],
      totals: { itemCount: 0, closingValueMinor: 0, itemsWithoutCost: 0 }
    })

    // Category filter.
    const byCat = bed.reportService.stockDetail(bed.actor(), { ...range, categoryId: soaps })
    expect(byCat.items.map((i) => i.sku)).toEqual(['SOAP-1'])

    // movedOnly filter.
    const moved = bed.reportService.stockDetail(bed.actor(), { ...range, movedOnly: true })
    expect(moved.items.map((i) => i.sku)).toEqual(['RICE-1'])
    expect(moved.totals).toEqual({ itemCount: 1, closingValueMinor: 40_000, itemsWithoutCost: 0 })

    // Paging: totals still cover all matching items across all pages.
    const page = bed.reportService.stockDetail(bed.actor(), { ...range, limit: 1, offset: 1 })
    expect(page.items.map((i) => i.sku)).toEqual(['PEPPER'])
    expect(page.totals).toEqual(all.totals)
  })

  it('refuses users without report.view', async () => {
    await bed.signInAs('cashier')
    const range = { from: '2026-10-19', to: '2026-10-19' }
    expect(await rejection(() => bed.reportService.stockDetail(bed.actor(), range))).toMatchObject({
      code: 'FORBIDDEN'
    })
    expect(
      stockDetailReportSchema.safeParse({ from: '2026-10-20', to: '2026-10-19' }).success
    ).toBe(false)
  })

  it('exports CSV rows with the same figures as the report', async () => {
    const grains = bed.catalogService.createCategory(bed.actor(), { name: 'Grains' }).categoryId
    const rice = createItem('Ponni Rice', {
      sku: 'RICE',
      categoryId: grains,
      unitCode: 'kg',
      costPriceMinor: 4833
    }).variants[0]!.variantId
    const salt = createItem('Sea Salt', {
      sku: 'SALT',
      categoryId: null,
      costPriceMinor: null
    }).variants[0]!.variantId

    adjust(IST(2026, 10, 18, 10), rice, 5000, 'opening_stock')
    adjust(IST(2026, 10, 18, 10), salt, 2000, 'opening_stock')
    sell(IST(2026, 10, 19, 11), rice, 2500)

    const range = { from: '2026-10-19', to: '2026-10-20' }
    expect(reportExportSchema.safeParse({ report: 'stock-detail', ...range }).success).toBe(true)

    const report = bed.reportService.stockDetail(bed.actor(), range)
    const exported = await bed.reportService.exportReport(bed.actor(), {
      report: 'stock-detail',
      ...range
    })
    expect(exported).toEqual({
      status: 'saved',
      fileName: 'stock-detail_2026-10-19_to_2026-10-20.csv',
      rows: 2
    })

    const file = bed.savedFiles.at(-1)!
    const rows = parseCsvRows(file.content)
    expect(rows).toEqual([
      [
        'Item',
        'SKU',
        'Category',
        'Unit',
        'Opening',
        'In',
        'Out',
        'Closing',
        'Cost each',
        'Closing value'
      ],
      ['Ponni Rice', 'RICE', 'Grains', 'kg', '5', '0', '2.5', '2.5', '48.33', '120.83'],
      ['Sea Salt', 'SALT', '', 'pcs', '2', '0', '0', '2', '', ''],
      ['Total', '', '', '', '', '', '', '', '', '120.83']
    ])

    const dec = (minor: number) => (minor / 100).toFixed(2)
    expect(rows.at(-1)?.[9]).toBe(dec(report.totals.closingValueMinor))
  })
})
