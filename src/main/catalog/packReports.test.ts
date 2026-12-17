import { describe, expect, it } from 'vitest'
import { multiplyByQuantity } from '@shared/money'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 86_400_000
/** Store-local instant in Asia/Kolkata (UTC+5:30). */
const IST = (y: number, m: number, d: number, hh = 0, mm = 0): number =>
  Date.UTC(y, m - 1, d, hh, mm) - (5 * 60 + 30) * 60_000

describe('Pack reports and not-sold filter (Task 3.9)', () => {
  const getDb = useMigratedDb()

  async function setup() {
    const bed = await setUpStore(getDb())
    const gst5 = taxClassId(bed, 'GST 5%')
    const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    let seq = 0

    const createPackProduct = (
      opts: {
        name?: string
        categoryId?: number | null
        tracksInventory?: boolean
        pieceCost?: number | null
        boxCost?: number | null
        pieceReorder?: number | null
      } = {}
    ) =>
      bed.productService.create(bed.actor(), {
        name: opts.name ?? 'Biscuits',
        categoryId: opts.categoryId ?? null,
        taxClassId: gst5,
        hsnCode: null,
        tracksInventory: opts.tracksInventory ?? true,
        variants: [
          variant({
            variantName: 'Piece',
            unitCode: 'pcs',
            sellingPriceMinor: 1000,
            mrpMinor: 1000,
            costPriceMinor: opts.pieceCost === undefined ? 800 : opts.pieceCost,
            reorderLevelMilli: opts.pieceReorder === undefined ? null : opts.pieceReorder
          }),
          variant({
            variantName: 'Box',
            unitCode: 'box',
            sellingPriceMinor: 11_000,
            mrpMinor: 12_000,
            costPriceMinor: opts.boxCost === undefined ? 9600 : opts.boxCost
          })
        ]
      })

    const addStock = (items: { variantId: number; quantityDeltaMilli: number }[]) =>
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items
      })

    const sell = (at: number, variantId: number, quantityMilli: number, unitPriceMinor: number) => {
      bed.clock.time = at
      const total = multiplyByQuantity(unitPriceMinor, quantityMilli)
      return bed.salesService.checkout(bed.actor(), {
        checkoutKey: `pack-rep-${++seq}`,
        lines: [{ variantId, quantityMilli, unitPriceMinor }],
        payments: [{ paymentMethodId: cash, amountMinor: total }]
      })
    }

    return { bed, gst5, createPackProduct, addStock, sell }
  }

  it('excludes smaller pack sold only by the box yesterday and keeps lastSoldAt', async () => {
    const { bed, createPackProduct, addStock, sell } = await setup()
    const createdAt = IST(2026, 10, 19, 10)
    bed.clock.time = createdAt
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')

    addStock([{ variantId: piece.variantId, quantityDeltaMilli: 60_000 }])
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    const today = createdAt + 100 * DAY_MS
    const yesterday = today - DAY_MS
    sell(yesterday, box.variantId, 1000, 11_000)

    bed.clock.time = today
    const unsoldToday = bed.productService.list(bed.actor(), { notSoldDays: 90 })
    expect(unsoldToday.items.some((i) => i.variantId === piece.variantId)).toBe(false)
    expect(unsoldToday.items.some((i) => i.variantId === box.variantId)).toBe(false)

    // Move the clock past 90 days after yesterday's box sale to inspect lastSoldAt.
    bed.clock.time = yesterday + 91 * DAY_MS
    const unsoldLater = bed.productService.list(bed.actor(), { notSoldDays: 90 })
    const pieceRow = unsoldLater.items.find((i) => i.variantId === piece.variantId)
    expect(pieceRow?.lastSoldAt).toBe(yesterday)
  })

  it('counts pre-link and unlinked box sales, ignores voided ones, and lists unsold box', async () => {
    const { bed, createPackProduct, addStock, sell } = await setup()
    const createdAt = IST(2026, 10, 19, 10)
    bed.clock.time = createdAt

    const preLinked = createPackProduct({ name: 'PreLink' })
    const [prePiece, preBox] = preLinked.variants
    if (!prePiece || !preBox) throw new Error('missing preLinked variants')

    const unlinked = createPackProduct({ name: 'UnlinkedLater' })
    const [unPiece, unBox] = unlinked.variants
    if (!unPiece || !unBox) throw new Error('missing unlinked variants')

    const voidedProd = createPackProduct({ name: 'VoidedBox' })
    const [voidPiece, voidBox] = voidedProd.variants
    if (!voidPiece || !voidBox) throw new Error('missing voided variants')

    const pieceOnly = createPackProduct({ name: 'PieceSoldOnly' })
    const [onlyPiece, unsoldBox] = pieceOnly.variants
    if (!onlyPiece || !unsoldBox) throw new Error('missing pieceOnly variants')

    addStock([
      { variantId: preBox.variantId, quantityDeltaMilli: 5000 },
      { variantId: unPiece.variantId, quantityDeltaMilli: 60_000 },
      { variantId: voidPiece.variantId, quantityDeltaMilli: 60_000 },
      { variantId: onlyPiece.variantId, quantityDeltaMilli: 60_000 }
    ])
    bed.packLinkService.link(bed.actor(), {
      variantId: unBox.variantId,
      stockVariantId: unPiece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: voidBox.variantId,
      stockVariantId: voidPiece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: unsoldBox.variantId,
      stockVariantId: onlyPiece.variantId,
      factorMilli: 12_000
    })

    const today = createdAt + 100 * DAY_MS
    const yesterday = today - DAY_MS

    // 1. Box sold before linking.
    sell(yesterday, preBox.variantId, 1000, 11_000)
    bed.clock.time = today
    bed.packLinkService.link(bed.actor(), {
      variantId: preBox.variantId,
      stockVariantId: prePiece.variantId,
      factorMilli: 12_000
    })

    // 2. Box sold while linked, then unlinked.
    sell(yesterday, unBox.variantId, 1000, 11_000)
    bed.clock.time = today
    bed.packLinkService.unlink(bed.actor(), { variantId: unBox.variantId })

    // 3. Box sold and voided.
    const voidSale = sell(yesterday, voidBox.variantId, 1000, 11_000)
    bed.clock.time = today
    bed.salesService.voidSale(bed.actor(), { saleId: voidSale.saleId, reason: 'Mistake' })

    // 4. Only the smaller pack is sold; larger pack remains unsold.
    sell(yesterday, onlyPiece.variantId, 1000, 1000)

    bed.clock.time = today
    const unsold = bed.productService.list(bed.actor(), { notSoldDays: 90 })
    const ids = new Set(unsold.items.map((i) => i.variantId))

    expect(ids.has(prePiece.variantId)).toBe(false)
    expect(ids.has(unPiece.variantId)).toBe(false)
    expect(ids.has(voidPiece.variantId)).toBe(true)
    expect(unsold.items.find((i) => i.variantId === voidPiece.variantId)?.lastSoldAt).toBeNull()
    expect(ids.has(onlyPiece.variantId)).toBe(false)
    expect(ids.has(unsoldBox.variantId)).toBe(true)
    expect(unsold.items.find((i) => i.variantId === unsoldBox.variantId)?.lastSoldAt).toBeNull()

    // Move clock past 90 days to confirm pre-link and unlinked dates are both preserved.
    bed.clock.time = yesterday + 91 * DAY_MS
    const later = bed.productService.list(bed.actor(), { notSoldDays: 90 })
    expect(later.items.find((i) => i.variantId === prePiece.variantId)?.lastSoldAt).toBe(yesterday)
    expect(later.items.find((i) => i.variantId === unPiece.variantId)?.lastSoldAt).toBe(yesterday)
  })

  it('fills packStock in product list for linked tracked packs and leaves it off others', async () => {
    const { bed, createPackProduct, addStock } = await setup()
    const tracked = createPackProduct({ name: 'Wafers', pieceReorder: 10_000 })
    const [piece, box] = tracked.variants
    if (!piece || !box) throw new Error('missing tracked variants')

    const untracked = createPackProduct({ name: 'Carry Bag', tracksInventory: false })
    const [uPiece, uBox] = untracked.variants
    if (!uPiece || !uBox) throw new Error('missing untracked variants')

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    addStock([{ variantId: piece.variantId, quantityDeltaMilli: 79_000 }])

    const list = bed.productService.list(bed.actor(), {})
    const pieceRow = list.items.find((i) => i.variantId === piece.variantId)
    const boxRow = list.items.find((i) => i.variantId === box.variantId)
    const uBoxRow = list.items.find((i) => i.variantId === uBox.variantId)

    expect(pieceRow?.onHandMilli).toBe(79_000)
    expect(pieceRow?.packStock).toBeUndefined()
    expect(boxRow?.onHandMilli).toBe(6000)
    expect(boxRow?.packStock).toEqual({
      stockVariantId: piece.variantId,
      stockName: 'Piece',
      stockUnitCode: 'pcs',
      factorMilli: 12_000,
      stockOnHandMilli: 79_000,
      stockReorderLevelMilli: 10_000
    })
    expect(uBoxRow?.onHandMilli).toBeNull()
    expect(uBoxRow?.packStock).toBeUndefined()
  })

  it('keeps stock value and category totals accurate when packs are linked', async () => {
    const { bed, gst5, createPackProduct, addStock } = await setup()
    const snacks = bed.catalogService.createCategory(bed.actor(), { name: 'Snacks' }).categoryId
    const drinks = bed.catalogService.createCategory(bed.actor(), { name: 'Drinks' }).categoryId

    const biscuits = createPackProduct({
      name: 'Biscuits',
      categoryId: snacks,
      pieceCost: 800,
      boxCost: 9600,
      pieceReorder: 10_000
    })
    const [piece, box] = biscuits.variants
    if (!piece || !box) throw new Error('missing variants')

    const soda = bed.productService.create(bed.actor(), {
      name: 'Soda',
      categoryId: drinks,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'SODA-1', costPriceMinor: 2000 })]
    }).variants[0]!

    addStock([
      { variantId: box.variantId, quantityDeltaMilli: 3000 },
      { variantId: piece.variantId, quantityDeltaMilli: 7000 },
      { variantId: soda.variantId, quantityDeltaMilli: 5000 }
    ])

    const before = bed.reportService.stock(bed.actor(), {})
    // Biscuits: 3*9600 + 7*800 = 34_400; Soda: 5*2000 = 10_000 -> total 44_400.
    expect(before.totals.valueMinor).toBe(44_400)
    expect(before.totals.itemCount).toBe(3)

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    const after = bed.reportService.stock(bed.actor(), {})
    expect(after.items.some((i) => i.variantId === box.variantId)).toBe(false)
    expect(after.totals).toEqual({
      itemCount: 2,
      lowCount: 0,
      outCount: 0,
      valueMinor: 44_400,
      itemsWithoutCost: 0
    })
    expect(after.byCategory).toEqual([
      {
        categoryId: snacks,
        label: 'Snacks',
        itemCount: 1,
        lowCount: 0,
        outCount: 0,
        valueMinor: 34_400,
        itemsWithoutCost: 0
      },
      {
        categoryId: drinks,
        label: 'Drinks',
        itemCount: 1,
        lowCount: 0,
        outCount: 0,
        valueMinor: 10_000,
        itemsWithoutCost: 0
      }
    ])
  })

  it('shows linked pack in stock detail before link, omits after, and matches summary', async () => {
    const { bed, createPackProduct, addStock, sell } = await setup()
    bed.clock.time = IST(2026, 10, 18, 9)
    const biscuits = createPackProduct({ name: 'Biscuits', pieceCost: 800, boxCost: 9600 })
    const [piece, box] = biscuits.variants
    if (!piece || !box) throw new Error('missing variants')

    addStock([
      { variantId: box.variantId, quantityDeltaMilli: 5000 },
      { variantId: piece.variantId, quantityDeltaMilli: 10_000 }
    ])

    // Day 2: link the box to pieces.
    bed.clock.time = IST(2026, 10, 19, 10)
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    // Day 3: sell 1 box (movements go onto piece).
    sell(IST(2026, 10, 20, 11), box.variantId, 1000, 11_000)

    const beforeLink = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-18',
      to: '2026-10-18'
    })
    expect(beforeLink.items.map((i) => [i.variantId, i.inMilli, i.closingMilli])).toEqual([
      [box.variantId, 5000, 5000],
      [piece.variantId, 10_000, 10_000]
    ])
    expect(beforeLink.totals.itemCount).toBe(2)

    const linkDay = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-19',
      to: '2026-10-19'
    })
    expect(linkDay.items.find((i) => i.variantId === box.variantId)).toMatchObject({
      openingMilli: 5000,
      inMilli: 0,
      outMilli: 5000,
      closingMilli: 0
    })

    const afterLink = bed.reportService.stockDetail(bed.actor(), {
      from: '2026-10-20',
      to: '2026-10-20'
    })
    expect(afterLink.items.map((i) => i.variantId)).toEqual([piece.variantId])
    expect(afterLink.items[0]).toMatchObject({
      openingMilli: 70_000,
      inMilli: 0,
      outMilli: 12_000,
      closingMilli: 58_000,
      closingValueMinor: 58 * 800
    })
    expect(afterLink.totals).toEqual({
      itemCount: 1,
      closingValueMinor: 58 * 800,
      itemsWithoutCost: 0
    })

    const summary = bed.reportService.stock(bed.actor(), {})
    expect(afterLink.totals.closingValueMinor).toBe(summary.totals.valueMinor)
  })
})
