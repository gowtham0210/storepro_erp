import { TEST_STORE } from '@shared/test/stores'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '../auth/access'
import type { Testbed } from '../auth/test/testbed'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

describe('PackLinkService', () => {
  const getDb = useMigratedDb()
  let bed: Testbed
  let gst5: number

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    gst5 = taxClassId(bed, 'GST 5%')
  })

  function createPackProduct(
    overrides: {
      name?: string
      tracksInventory?: boolean
      variants?: Parameters<typeof variant>[0][]
    } = {}
  ) {
    return bed.productService.create(bed.actor(), {
      name: overrides.name ?? 'Biscuits',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: overrides.tracksInventory ?? true,
      variants: (
        overrides.variants ?? [
          { variantName: 'Piece', unitCode: 'pcs', sellingPriceMinor: 1000, mrpMinor: 1000 },
          { variantName: 'Box', unitCode: 'box', sellingPriceMinor: 11_000, mrpMinor: 12_000 }
        ]
      ).map((v) => variant(v))
    })
  }

  function addStock(items: { variantId: number; quantityDeltaMilli: number }[]) {
    return bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: 'Test stock',
      items
    })
  }

  it('links a box to pieces, moves own stock in one adjustment, and writes audit entries', () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')

    addStock([
      { variantId: box.variantId, quantityDeltaMilli: 5000 },
      { variantId: piece.variantId, quantityDeltaMilli: 7000 }
    ])

    const auditCountBefore = bed.audit().length
    const linked = bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    expect(linked.variants.find((v) => v.variantId === box.variantId)?.packLink).toEqual({
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    expect(linked.variants.find((v) => v.variantId === piece.variantId)?.packLink).toBeNull()
    expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(67_000)

    const adjustments = bed.inventoryService.listAdjustments(bed.actor()).items
    expect(adjustments).toHaveLength(2)
    const moveAdjustment = adjustments[0]
    expect(moveAdjustment).toMatchObject({
      reasonCode: 'other',
      notes: 'Linked: 5 box (Biscuits Box) is now 60 pcs (Biscuits Piece)'
    })
    expect(moveAdjustment?.items.map((i) => [i.variantId, i.quantityDeltaMilli])).toEqual([
      [box.variantId, -5000],
      [piece.variantId, 60_000]
    ])

    const newAudits = bed.audit().slice(auditCountBefore)
    expect(newAudits.map((a) => a.action)).toEqual(['stock.adjusted', 'pack.linked'])
    expect(JSON.parse(newAudits[0]?.details ?? '{}')).toMatchObject({
      adjustmentNumber: moveAdjustment?.adjustmentNumber,
      reason: 'Other',
      notes: 'Linked: 5 box (Biscuits Box) is now 60 pcs (Biscuits Piece)',
      itemCount: 2
    })
    expect(JSON.parse(newAudits[1]?.details ?? '{}')).toEqual({
      item: 'Biscuits Box',
      smallerPack: 'Biscuits Piece',
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      rate: '1 box = 12 pcs'
    })
    expect(checkIntegrity(getDb(), 'full')).toMatchObject({ ok: true, consistencyViolations: [] })
  })

  it('moves negative own stock the same way when linking', () => {
    bed.storeService.update(bed.actor(), { ...TEST_STORE, allowNegativeStock: true })
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')

    addStock([
      { variantId: box.variantId, quantityDeltaMilli: -2000 },
      { variantId: piece.variantId, quantityDeltaMilli: 30_000 }
    ])

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(6_000)

    const moveAdjustment = bed.inventoryService.listAdjustments(bed.actor()).items[0]
    expect(moveAdjustment?.notes).toBe(
      'Linked: -2 box (Biscuits Box) is now -24 pcs (Biscuits Piece)'
    )
    expect(moveAdjustment?.items.map((i) => [i.variantId, i.quantityDeltaMilli])).toEqual([
      [box.variantId, 2000],
      [piece.variantId, -24_000]
    ])
    expect(checkIntegrity(getDb(), 'full')).toMatchObject({ ok: true, consistencyViolations: [] })
  })

  it('needs no stock.adjust permission when own stock is zero, and refuses when own stock is non-zero', async () => {
    const product = createPackProduct({
      variants: [
        { variantName: 'Piece', unitCode: 'pcs', sellingPriceMinor: 1000, mrpMinor: 1000 },
        { variantName: 'Box', unitCode: 'box', sellingPriceMinor: 11_000, mrpMinor: 12_000 },
        { variantName: 'Carton', unitCode: 'box', sellingPriceMinor: 50_000, mrpMinor: 60_000 }
      ]
    })
    const [piece, box, carton] = product.variants
    if (!piece || !box || !carton) throw new Error('missing variants')

    addStock([{ variantId: carton.variantId, quantityDeltaMilli: 2000 }])

    const noAdjustActor: Actor = {
      ...bed.actor(),
      permissions: new Set(['product.manage'])
    }

    // Zero own stock: no adjustment and no stock.adjust needed.
    const adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.packLinkService.link(noAdjustActor, {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    expect(bed.packLinks.find(box.variantId)).toEqual({
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    expect(bed.inventoryService.listAdjustments(bed.actor()).total).toBe(adjBefore)

    // Non-zero own stock without stock.adjust: FORBIDDEN and nothing saved.
    const auditBefore = bed.audit().length
    const error = await rejection(() =>
      bed.packLinkService.link(noAdjustActor, {
        variantId: carton.variantId,
        stockVariantId: piece.variantId,
        factorMilli: 24_000
      })
    )
    expect(error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'stock.adjust' } })
    expect(bed.packLinks.find(carton.variantId)).toBeNull()
    expect(bed.packLinks.ownStockMilli(carton.variantId)).toBe(2000)
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(0)
    expect(bed.inventoryService.listAdjustments(bed.actor()).total).toBe(adjBefore)
    expect(bed.audit().length).toBe(auditBefore)
  })

  it('handles maximum-length product and pack names when moving stock and auditing', () => {
    const longProduct = 'P'.repeat(120)
    const longPiece = 'S'.repeat(40)
    const longBox = 'L'.repeat(40)
    const product = createPackProduct({
      name: longProduct,
      variants: [
        { variantName: longPiece, unitCode: 'pcs', sellingPriceMinor: 1000, mrpMinor: 1000 },
        { variantName: longBox, unitCode: 'box', sellingPriceMinor: 11_000, mrpMinor: 12_000 }
      ]
    })
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')

    addStock([{ variantId: box.variantId, quantityDeltaMilli: 3000 }])
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 10_000
    })

    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(30_000)
    expect(bed.audit().at(-1)?.action).toBe('pack.linked')
  })

  it('changes rate without moving stock, audits before/after, and ignores a no-op save', () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')

    addStock([{ variantId: box.variantId, quantityDeltaMilli: 5000 }])
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    const adjCount = bed.inventoryService.listAdjustments(bed.actor()).total
    const auditBeforeChange = bed.audit().length
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 10_000
    })

    expect(bed.packLinks.find(box.variantId)?.factorMilli).toBe(10_000)
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(60_000)
    expect(bed.inventoryService.listAdjustments(bed.actor()).total).toBe(adjCount)
    expect(bed.audit().slice(auditBeforeChange)).toHaveLength(1)
    expect(bed.audit().at(-1)?.action).toBe('pack.rate_changed')
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toEqual({
      // The box keeps its cost, so the piece follows the new rate (rule 10).
      costPricesUpdated: [{ item: 'Biscuits Piece', from: '₹38.00', to: '₹3.80' }],
      item: 'Biscuits Box',
      smallerPack: 'Biscuits Piece',
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      changes: {
        rate: { from: '1 box = 12 pcs', to: '1 box = 10 pcs' }
      }
    })

    // Same rate again: no write, no audit.
    const auditBeforeNoop = bed.audit().length
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 10_000
    })
    expect(bed.audit().length).toBe(auditBeforeNoop)
  })

  it('enforces all rules in checks 1 to 3 and allows fractional smaller packs', async () => {
    const product = createPackProduct({
      variants: [
        { variantName: 'Piece', unitCode: 'pcs', sellingPriceMinor: 1000, mrpMinor: 1000 },
        { variantName: 'Box', unitCode: 'box', sellingPriceMinor: 11_000, mrpMinor: 12_000 },
        { variantName: 'Carton', unitCode: 'box', sellingPriceMinor: 50_000, mrpMinor: 60_000 },
        { variantName: 'OtherPiece', unitCode: 'pcs', sellingPriceMinor: 1200, mrpMinor: 1200 },
        { variantName: 'Bag', unitCode: 'kg', sellingPriceMinor: 5000, mrpMinor: 5000 }
      ]
    })
    const [piece, box, carton, otherPiece, bag] = product.variants
    if (!piece || !box || !carton || !otherPiece || !bag) throw new Error('missing variants')

    const otherProduct = createPackProduct({ name: 'Wafers' })
    const [otherProductPiece] = otherProduct.variants
    if (!otherProductPiece) throw new Error('missing other variant')

    // Different product
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: box.variantId,
          stockVariantId: otherProductPiece.variantId,
          factorMilli: 12_000
        })
      )
    ).toMatchObject({ code: 'CONFLICT', details: [{ path: 'stockVariantId' }] })

    // Link to itself
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: box.variantId,
          stockVariantId: box.variantId,
          factorMilli: 12_000
        })
      )
    ).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'stockVariantId' }] })

    // Archived larger or smaller pack
    bed.productService.setVariantActive(bed.actor(), { variantId: carton.variantId, active: false })
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: carton.variantId,
          stockVariantId: piece.variantId,
          factorMilli: 12_000
        })
      )
    ).toMatchObject({ code: 'CONFLICT', details: [{ path: 'variantId' }] })
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: box.variantId,
          stockVariantId: carton.variantId,
          factorMilli: 12_000
        })
      )
    ).toMatchObject({ code: 'CONFLICT', details: [{ path: 'stockVariantId' }] })
    bed.productService.setVariantActive(bed.actor(), { variantId: carton.variantId, active: true })

    // Not tracked
    const untracked = createPackProduct({ name: 'Service Pack', tracksInventory: false })
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: untracked.variants[1]!.variantId,
          stockVariantId: untracked.variants[0]!.variantId,
          factorMilli: 10_000
        })
      )
    ).toMatchObject({ code: 'CONFLICT', details: [{ path: 'variantId' }] })

    // Tracks serial numbers
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const phone = createPackProduct({ name: 'Phone' })
    bed.serialService.setTracking(bed.actor(), {
      productId: phone.productId,
      tracksSerials: true,
      warrantyMonths: 12
    })
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: phone.variants[1]!.variantId,
          stockVariantId: phone.variants[0]!.variantId,
          factorMilli: 5000
        })
      )
    ).toMatchObject({
      code: 'CONFLICT',
      details: [{ path: 'variantId', message: 'Items with serial numbers cannot be linked.' }]
    })

    // Fractional larger unit refused
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: bag.variantId,
          stockVariantId: piece.variantId,
          factorMilli: 5000
        })
      )
    ).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [
        {
          path: 'variantId',
          message: 'Boxes are sold in whole numbers. Choose a unit such as Box or Pack.'
        }
      ]
    })

    // Whole smaller pack: 2.5 pcs and 1 pc refused
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: box.variantId,
          stockVariantId: piece.variantId,
          factorMilli: 2500
        })
      )
    ).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'factorMilli' }] })
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: box.variantId,
          stockVariantId: piece.variantId,
          factorMilli: 1000
        })
      )
    ).toMatchObject({ code: 'VALIDATION_FAILED', details: [{ path: 'factorMilli' }] })

    // Link box -> piece, then test different stockVariantId and two-level rules in both directions
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: box.variantId,
          stockVariantId: otherPiece.variantId,
          factorMilli: 12_000
        })
      )
    ).toMatchObject({
      code: 'CONFLICT',
      message: 'Remove the link first, then link it again.'
    })

    // Two levels: carton -> box (stockVariantId already linked)
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: carton.variantId,
          stockVariantId: box.variantId,
          factorMilli: 10_000
        })
      )
    ).toMatchObject({ code: 'CONFLICT', details: [{ path: 'stockVariantId' }] })

    // Two levels: piece -> otherPiece (variantId already has packs linked to it)
    expect(
      await rejection(() =>
        bed.packLinkService.link(bed.actor(), {
          variantId: piece.variantId,
          stockVariantId: otherPiece.variantId,
          factorMilli: 2000
        })
      )
    ).toMatchObject({ code: 'CONFLICT', details: [{ path: 'variantId' }] })

    // 1 pack = 0.25 kg allowed
    const spice = createPackProduct({
      name: 'Turmeric',
      variants: [
        { variantName: 'Loose', unitCode: 'kg', sellingPriceMinor: 20_000, mrpMinor: 20_000 },
        { variantName: '250 g', unitCode: 'pack', sellingPriceMinor: 5500, mrpMinor: 6000 }
      ]
    })
    const [looseKg, smallPack] = spice.variants
    if (!looseKg || !smallPack) throw new Error('missing spice variants')
    addStock([{ variantId: smallPack.variantId, quantityDeltaMilli: 4000 }])
    bed.packLinkService.link(bed.actor(), {
      variantId: smallPack.variantId,
      stockVariantId: looseKg.variantId,
      factorMilli: 250
    })
    expect(bed.packLinks.ownStockMilli(smallPack.variantId)).toBe(0)
    expect(bed.packLinks.ownStockMilli(looseKg.variantId)).toBe(1000)
    expect(bed.audit().at(-1)?.action).toBe('pack.linked')
  })

  it('unlinks leaving stock on the smaller pack, allows re-linking, and keeps integrity', async () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')

    expect(
      await rejection(() => bed.packLinkService.unlink(bed.actor(), { variantId: box.variantId }))
    ).toMatchObject({ code: 'NOT_FOUND' })

    addStock([{ variantId: box.variantId, quantityDeltaMilli: 5000 }])
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    const unlinked = bed.packLinkService.unlink(bed.actor(), { variantId: box.variantId })
    expect(unlinked.variants.find((v) => v.variantId === box.variantId)?.packLink).toBeNull()
    expect(bed.packLinks.find(box.variantId)).toBeNull()
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(60_000)
    expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
    expect(bed.audit().at(-1)?.action).toBe('pack.unlinked')
    expect(checkIntegrity(getDb(), 'full')).toMatchObject({ ok: true, consistencyViolations: [] })

    // Can be linked again after unlinking.
    const relinked = bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 10_000
    })
    expect(relinked.variants.find((v) => v.variantId === box.variantId)?.packLink).toEqual({
      stockVariantId: piece.variantId,
      factorMilli: 10_000
    })
    expect(checkIntegrity(getDb(), 'full')).toMatchObject({ ok: true, consistencyViolations: [] })
  })

  it('enforces guards across productService and serial tracking, and exposes packLink on products:get', async () => {
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })

    const product = createPackProduct({
      variants: [
        { variantName: 'Piece', unitCode: 'pcs', sellingPriceMinor: 1000, mrpMinor: 1000 },
        { variantName: 'Box', unitCode: 'box', sellingPriceMinor: 11_000, mrpMinor: 12_000 },
        { variantName: 'Tray', unitCode: 'box', sellingPriceMinor: 20_000, mrpMinor: 24_000 }
      ]
    })
    const [piece, box, tray] = product.variants
    if (!piece || !box || !tray) throw new Error('missing variants')

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    // products.get returns packLink
    const fetched = bed.productService.get(bed.actor(), { productId: product.productId })
    expect(fetched.variants.find((v) => v.variantId === box.variantId)?.packLink).toEqual({
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    expect(fetched.variants.find((v) => v.variantId === piece.variantId)?.packLink).toBeNull()

    // Archiving smaller pack alone is refused
    expect(
      await rejection(() =>
        bed.productService.setVariantActive(bed.actor(), {
          variantId: piece.variantId,
          active: false
        })
      )
    ).toMatchObject({
      code: 'CONFLICT',
      message: 'Box is linked to this pack size. Remove the link first.'
    })

    // Bulk archive of smaller pack alone is refused; archiving both works
    expect(
      await rejection(() =>
        bed.productService.bulkSetActive(bed.actor(), {
          variantIds: [piece.variantId],
          active: false
        })
      )
    ).toMatchObject({
      code: 'CONFLICT',
      message: 'Box is linked to this pack size. Remove the link first.'
    })
    expect(
      bed.productService.bulkSetActive(bed.actor(), {
        variantIds: [piece.variantId, box.variantId],
        active: false
      })
    ).toEqual({ changedItems: 2 })

    // Restoring box while piece is archived is refused
    expect(
      await rejection(() =>
        bed.productService.setVariantActive(bed.actor(), {
          variantId: box.variantId,
          active: true
        })
      )
    ).toMatchObject({ code: 'CONFLICT', message: 'Restore Piece first.' })

    // Restoring both in one bulk call succeeds
    expect(
      bed.productService.bulkSetActive(bed.actor(), {
        variantIds: [box.variantId, piece.variantId],
        active: true
      })
    ).toEqual({ changedItems: 2 })

    // Changing unitCode on either side of a link is refused
    expect(
      await rejection(() =>
        bed.productService.updateVariant(bed.actor(), {
          variantId: box.variantId,
          ...variant({ variantName: 'Box', sku: box.sku, unitCode: 'pcs' })
        })
      )
    ).toMatchObject({ details: [{ path: 'unitCode', message: 'Remove the pack link first.' }] })
    expect(
      await rejection(() =>
        bed.productService.updateVariant(bed.actor(), {
          variantId: piece.variantId,
          ...variant({ variantName: 'Piece', sku: piece.sku, unitCode: 'box' })
        })
      )
    ).toMatchObject({ details: [{ path: 'unitCode', message: 'Remove the pack link first.' }] })

    // Turning tracksInventory off while linked is refused
    expect(
      await rejection(() =>
        bed.productService.update(bed.actor(), {
          productId: product.productId,
          name: product.name,
          categoryId: null,
          taxClassId: gst5,
          hsnCode: null,
          tracksInventory: false
        })
      )
    ).toMatchObject({
      details: [{ path: 'tracksInventory', message: 'Remove the pack links first.' }]
    })

    // Switching serial tracking on is refused on both paths while links exist
    expect(bed.serialService.getSettings(bed.actor(), product.productId).cannotEnableReason).toBe(
      'Remove the pack links first.'
    )
    expect(
      await rejection(() =>
        bed.serialService.setTracking(bed.actor(), {
          productId: product.productId,
          tracksSerials: true,
          warrantyMonths: 12
        })
      )
    ).toMatchObject({ code: 'CONFLICT', message: 'Remove the pack links first.' })
    expect(
      await rejection(() =>
        bed.serialStockService.enableTracking(bed.actor(), {
          productId: product.productId,
          warrantyMonths: 12,
          lines: []
        })
      )
    ).toMatchObject({ code: 'CONFLICT', message: 'Remove the pack links first.' })

    // Archiving the whole product works even while linked
    const archivedProduct = bed.productService.setActive(bed.actor(), {
      productId: product.productId,
      active: false
    })
    expect(archivedProduct.active).toBe(false)
    bed.productService.setActive(bed.actor(), { productId: product.productId, active: true })

    // Archiving every active variant via bulkSetActive archives the whole product even while linked
    expect(
      bed.productService.bulkSetActive(bed.actor(), {
        variantIds: [piece.variantId, box.variantId, tray.variantId],
        active: false
      })
    ).toEqual({ changedItems: 3 })
    expect(bed.productService.get(bed.actor(), { productId: product.productId }).active).toBe(false)
  })
})
