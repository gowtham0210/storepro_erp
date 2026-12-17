import { beforeEach, describe, expect, it } from 'vitest'
import type { Testbed } from '../auth/test/testbed'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

describe('Pack costs (Task 3.4)', () => {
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
      variants?: Parameters<typeof variant>[0][]
    } = {}
  ) {
    return bed.productService.create(bed.actor(), {
      name: overrides.name ?? 'Biscuits',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: (
        overrides.variants ?? [
          {
            variantName: 'Piece',
            unitCode: 'pcs',
            sellingPriceMinor: 1000,
            mrpMinor: 1000,
            costPriceMinor: null
          },
          {
            variantName: 'Box',
            unitCode: 'box',
            sellingPriceMinor: 11_000,
            mrpMinor: 12_000,
            costPriceMinor: null
          }
        ]
      ).map((v) => variant(v))
    })
  }

  function createThreePackProduct() {
    return createPackProduct({
      variants: [
        {
          variantName: 'Piece',
          unitCode: 'pcs',
          sellingPriceMinor: 1000,
          mrpMinor: 1000,
          costPriceMinor: 10_000
        },
        {
          variantName: 'Box',
          unitCode: 'box',
          sellingPriceMinor: 11_000,
          mrpMinor: 12_000,
          costPriceMinor: 120_000
        },
        {
          variantName: 'Carton',
          unitCode: 'box',
          sellingPriceMinor: 21_000,
          mrpMinor: 24_000,
          costPriceMinor: 240_000
        }
      ]
    })
  }

  function costOf(productId: number, variantId: number): number | null {
    const found = bed.productService
      .get(bed.actor(), { productId })
      .variants.find((v) => v.variantId === variantId)
    if (!found) throw new Error(`missing variant ${variantId}`)
    return found.costPriceMinor
  }

  function createSupplier(name = 'ABC Distributors') {
    return bed.supplierService.create(bed.actor(), {
      name,
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    })
  }

  function cashMethodId(): number {
    const method = bed.payments.listMethods({ activeOnly: true }).find((m) => m.kind === 'cash')
    if (!method) throw new Error('missing cash payment method')
    return method.paymentMethodId
  }

  it('rounds half up with exact integer math, clears null, picks source, and writes only real changes', () => {
    const product = createThreePackProduct()
    const [piece, box, carton] = product.variants
    if (!piece || !box || !carton) throw new Error('missing variants')

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: carton.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 24_000
    })

    // Unlinked item returns [] immediately with no writes.
    const unlinked = createPackProduct({
      name: 'Salt',
      variants: [{ variantName: null, unitCode: 'pcs', costPriceMinor: 1000 }]
    })
    const solo = unlinked.variants[0]!
    expect(
      getDb().transaction(() => bed.packLinkService.syncCosts(new Map([[solo.variantId, 1500]])))
    ).toEqual([])

    // 1 Box = 12 pcs: box 100000 -> piece 8333, carton 200000.
    const fromBox = getDb().transaction(() =>
      bed.packLinkService.syncCosts(new Map([[box.variantId, 100_000]]))
    )
    expect(fromBox).toEqual([
      {
        variantId: piece.variantId,
        productId: product.productId,
        item: 'Biscuits Piece',
        from: 10_000,
        to: 8333
      },
      {
        variantId: carton.variantId,
        productId: product.productId,
        item: 'Biscuits Carton',
        from: 240_000,
        to: 200_000
      }
    ])
    expect(costOf(product.productId, piece.variantId)).toBe(8333)
    expect(costOf(product.productId, carton.variantId)).toBe(200_000)

    // Syncing again with the same cost writes nothing.
    expect(
      getDb().transaction(() => bed.packLinkService.syncCosts(new Map([[box.variantId, 100_000]])))
    ).toEqual([])

    // 1 Box = 12 pcs: piece 8333 -> box 99996 (carton becomes 199992).
    const fromPiece = getDb().transaction(() =>
      bed.packLinkService.syncCosts(new Map([[piece.variantId, 8333]]))
    )
    expect(fromPiece).toEqual([
      {
        variantId: box.variantId,
        productId: product.productId,
        item: 'Biscuits Box',
        // syncCosts writes only the followers: the box itself is saved by its caller.
        from: 120_000,
        to: 99_996
      },
      {
        variantId: carton.variantId,
        productId: product.productId,
        item: 'Biscuits Carton',
        from: 200_000,
        to: 199_992
      }
    ])

    // Source priority: smaller pack wins even if given before a larger pack.
    const bothPieceAndBox = getDb().transaction(() =>
      bed.packLinkService.syncCosts(
        new Map([
          [piece.variantId, 10_000],
          [box.variantId, 150_000]
        ])
      )
    )
    expect(bothPieceAndBox).toEqual([
      {
        variantId: carton.variantId,
        productId: product.productId,
        item: 'Biscuits Carton',
        from: 199_992,
        to: 240_000
      }
    ])
    expect(costOf(product.productId, box.variantId)).toBe(99_996)

    // Without the smaller pack, the last given pack wins (Box then Carton -> Piece follows Carton).
    const lastGivenWins = getDb().transaction(() =>
      bed.packLinkService.syncCosts(
        new Map([
          [box.variantId, 120_000],
          [carton.variantId, 300_000]
        ])
      )
    )
    expect(lastGivenWins).toEqual([
      {
        variantId: piece.variantId,
        productId: product.productId,
        item: 'Biscuits Piece',
        from: 8333,
        to: 12_500
      }
    ])

    // Clearing cost (null) clears followers too.
    const cleared = getDb().transaction(() =>
      bed.packLinkService.syncCosts(new Map([[box.variantId, null]]))
    )
    expect(cleared).toHaveLength(2)
    expect(costOf(product.productId, piece.variantId)).toBeNull()
    expect(costOf(product.productId, carton.variantId)).toBeNull()

    // Half-up rounding and fractional smaller pack: 1 Pack = 0.25 kg, pack 101 -> kg 404; 1 Pack = 2 pcs, pack 101 -> piece 51.
    const pair = createPackProduct({
      name: 'Soap',
      variants: [
        { variantName: 'Piece', unitCode: 'pcs', costPriceMinor: null },
        { variantName: 'Twin', unitCode: 'pack', costPriceMinor: 101 }
      ]
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: pair.variants[1]!.variantId,
      stockVariantId: pair.variants[0]!.variantId,
      factorMilli: 2000
    })
    expect(costOf(pair.productId, pair.variants[0]!.variantId)).toBe(51)

    const spice = createPackProduct({
      name: 'Turmeric',
      variants: [
        { variantName: 'Loose', unitCode: 'kg', costPriceMinor: null },
        { variantName: '250 g', unitCode: 'pack', costPriceMinor: 101 }
      ]
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: spice.variants[1]!.variantId,
      stockVariantId: spice.variants[0]!.variantId,
      factorMilli: 250
    })
    expect(costOf(spice.productId, spice.variants[0]!.variantId)).toBe(404)
  })

  it('syncs costs on new links and rate changes with readable audit details', () => {
    // New link: only larger has cost -> smaller gets it.
    const p1 = createPackProduct({
      name: 'Tea',
      variants: [
        { variantName: 'Piece', unitCode: 'pcs', costPriceMinor: null },
        { variantName: 'Box', unitCode: 'box', costPriceMinor: 120_000 }
      ]
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: p1.variants[1]!.variantId,
      stockVariantId: p1.variants[0]!.variantId,
      factorMilli: 12_000
    })
    expect(costOf(p1.productId, p1.variants[0]!.variantId)).toBe(10_000)
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toMatchObject({
      costPricesUpdated: [{ item: 'Tea Piece', from: null, to: '₹100.00' }]
    })

    // New link: only smaller has cost -> larger gets it.
    const p2 = createPackProduct({
      name: 'Coffee',
      variants: [
        { variantName: 'Piece', unitCode: 'pcs', costPriceMinor: 10_000 },
        { variantName: 'Box', unitCode: 'box', costPriceMinor: null }
      ]
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: p2.variants[1]!.variantId,
      stockVariantId: p2.variants[0]!.variantId,
      factorMilli: 12_000
    })
    expect(costOf(p2.productId, p2.variants[1]!.variantId)).toBe(120_000)
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toMatchObject({
      costPricesUpdated: [{ item: 'Coffee Box', from: null, to: '₹1,200.00' }]
    })

    // New link: both have costs -> no change; neither has cost -> no change.
    const p3 = createPackProduct({
      name: 'Cocoa',
      variants: [
        { variantName: 'Piece', unitCode: 'pcs', costPriceMinor: 9000 },
        { variantName: 'Box', unitCode: 'box', costPriceMinor: 120_000 }
      ]
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: p3.variants[1]!.variantId,
      stockVariantId: p3.variants[0]!.variantId,
      factorMilli: 12_000
    })
    expect(costOf(p3.productId, p3.variants[0]!.variantId)).toBe(9000)
    expect(costOf(p3.productId, p3.variants[1]!.variantId)).toBe(120_000)
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}').costPricesUpdated).toBeUndefined()

    const p4 = createPackProduct({ name: 'Sugar' })
    bed.packLinkService.link(bed.actor(), {
      variantId: p4.variants[1]!.variantId,
      stockVariantId: p4.variants[0]!.variantId,
      factorMilli: 10_000
    })
    expect(costOf(p4.productId, p4.variants[0]!.variantId)).toBeNull()
    expect(costOf(p4.productId, p4.variants[1]!.variantId)).toBeNull()
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}').costPricesUpdated).toBeUndefined()

    // Rate change: larger keeps cost and smaller (and other packs) follow.
    const p5 = createThreePackProduct()
    const [p5Piece, p5Box, p5Carton] = p5.variants
    if (!p5Piece || !p5Box || !p5Carton) throw new Error('missing variants')
    bed.packLinkService.link(bed.actor(), {
      variantId: p5Box.variantId,
      stockVariantId: p5Piece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: p5Carton.variantId,
      stockVariantId: p5Piece.variantId,
      factorMilli: 24_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: p5Box.variantId,
      stockVariantId: p5Piece.variantId,
      factorMilli: 10_000
    })
    expect(costOf(p5.productId, p5Box.variantId)).toBe(120_000)
    expect(costOf(p5.productId, p5Piece.variantId)).toBe(12_000)
    expect(costOf(p5.productId, p5Carton.variantId)).toBe(288_000)
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toMatchObject({
      costPricesUpdated: [
        { item: 'Biscuits Piece', from: '₹100.00', to: '₹120.00' },
        { item: 'Biscuits Carton', from: '₹2,400.00', to: '₹2,880.00' }
      ]
    })

    // Rate change when larger pack has no cost: larger pack follows smaller one.
    const p6 = createPackProduct({
      name: 'Soda',
      variants: [
        { variantName: 'Can', unitCode: 'pcs', costPriceMinor: 4000 },
        { variantName: 'Tray', unitCode: 'box', costPriceMinor: 48_000 }
      ]
    })
    const [can, tray] = p6.variants
    if (!can || !tray) throw new Error('missing variants')
    bed.packLinkService.link(bed.actor(), {
      variantId: tray.variantId,
      stockVariantId: can.variantId,
      factorMilli: 12_000
    })
    // Clear tray alone in bulk, keeping can at 4000.
    bed.productService.bulkUpdate(bed.actor(), {
      items: [
        { variantId: tray.variantId, costPriceMinor: null },
        { variantId: can.variantId, costPriceMinor: 4000 }
      ]
    })
    expect(costOf(p6.productId, tray.variantId)).toBeNull()
    bed.packLinkService.link(bed.actor(), {
      variantId: tray.variantId,
      stockVariantId: can.variantId,
      factorMilli: 10_000
    })
    expect(costOf(p6.productId, tray.variantId)).toBe(40_000)
    expect(JSON.parse(bed.audit().at(-1)?.details ?? '{}')).toMatchObject({
      costPricesUpdated: [{ item: 'Soda Tray', from: null, to: '₹400.00' }]
    })
  })

  it('updates followers and audits product.price_changed on updateVariant, skipping price-only edits and unlinked items', () => {
    const product = createThreePackProduct()
    const [piece, box, carton] = product.variants
    if (!piece || !box || !carton) throw new Error('missing variants')
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: carton.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 24_000
    })

    // Unlinked product keeps one audit entry.
    const unlinked = createPackProduct({
      name: 'Flour',
      variants: [{ variantName: null, unitCode: 'kg', costPriceMinor: 4000 }]
    })
    const flour = unlinked.variants[0]!
    const auditBeforeUnlinked = bed.audit().length
    bed.productService.updateVariant(bed.actor(), {
      variantId: flour.variantId,
      ...variant({ sku: flour.sku, unitCode: 'kg', costPriceMinor: 4500 })
    })
    expect(
      bed
        .audit()
        .slice(auditBeforeUnlinked)
        .map((a) => a.action)
    ).toEqual(['product.price_changed'])

    // Update box cost -> piece & carton follow with their own product.price_changed entries.
    const auditBeforeBox = bed.audit().length
    bed.productService.updateVariant(bed.actor(), {
      variantId: box.variantId,
      ...variant({
        variantName: box.variantName,
        sku: box.sku,
        unitCode: box.unitCode,
        sellingPriceMinor: box.sellingPriceMinor,
        mrpMinor: box.mrpMinor,
        costPriceMinor: 150_000
      })
    })
    expect(costOf(product.productId, piece.variantId)).toBe(12_500)
    expect(costOf(product.productId, carton.variantId)).toBe(300_000)

    const newAudits = bed.audit().slice(auditBeforeBox)
    expect(newAudits.map((a) => a.action)).toEqual([
      'product.price_changed',
      'product.price_changed',
      'product.price_changed'
    ])
    expect(JSON.parse(newAudits[1]?.details ?? '{}')).toEqual({
      item: 'Biscuits Piece',
      variantId: piece.variantId,
      changes: { costPrice: { from: '₹100.00', to: '₹125.00' } },
      because: 'Linked to Biscuits Box'
    })
    expect(JSON.parse(newAudits[2]?.details ?? '{}')).toEqual({
      item: 'Biscuits Carton',
      variantId: carton.variantId,
      changes: { costPrice: { from: '₹2,400.00', to: '₹3,000.00' } },
      because: 'Linked to Biscuits Box'
    })

    // Out-of-sync pair: selling-price-only change does not touch followers.
    const outOfSync = createPackProduct({
      name: 'Oil',
      variants: [
        { variantName: 'Bottle', unitCode: 'pcs', costPriceMinor: 9000 },
        { variantName: 'Case', unitCode: 'box', costPriceMinor: 120_000 }
      ]
    })
    const [bottle, casePack] = outOfSync.variants
    if (!bottle || !casePack) throw new Error('missing variants')
    bed.packLinkService.link(bed.actor(), {
      variantId: casePack.variantId,
      stockVariantId: bottle.variantId,
      factorMilli: 12_000
    })
    const auditBeforePriceOnly = bed.audit().length
    bed.productService.updateVariant(bed.actor(), {
      variantId: casePack.variantId,
      ...variant({
        variantName: casePack.variantName,
        sku: casePack.sku,
        unitCode: casePack.unitCode,
        sellingPriceMinor: 13_500,
        mrpMinor: 15_000,
        costPriceMinor: 120_000
      })
    })
    expect(costOf(outOfSync.productId, bottle.variantId)).toBe(9000)
    expect(
      bed
        .audit()
        .slice(auditBeforePriceOnly)
        .map((a) => a.action)
    ).toEqual(['product.price_changed'])

    // Clearing cost in updateVariant clears followers too.
    bed.productService.updateVariant(bed.actor(), {
      variantId: box.variantId,
      ...variant({
        variantName: box.variantName,
        sku: box.sku,
        unitCode: box.unitCode,
        sellingPriceMinor: box.sellingPriceMinor,
        mrpMinor: box.mrpMinor,
        costPriceMinor: null
      })
    })
    expect(costOf(product.productId, piece.variantId)).toBeNull()
    expect(costOf(product.productId, carton.variantId)).toBeNull()
  })

  it('syncs bulkUpdate once at the end, excludes followers from changedVariants, keeps both when given, and skips price-only changes', () => {
    const product = createThreePackProduct()
    const [piece, box, carton] = product.variants
    if (!piece || !box || !carton) throw new Error('missing variants')
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: carton.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 24_000
    })

    // Update box only -> piece and carton follow, updatedItems counts only box (1).
    const auditBefore = bed.audit().length
    const res1 = bed.productService.bulkUpdate(bed.actor(), {
      items: [{ variantId: box.variantId, costPriceMinor: 150_000 }]
    })
    expect(res1).toEqual({ updatedItems: 1 })
    expect(costOf(product.productId, piece.variantId)).toBe(12_500)
    expect(costOf(product.productId, carton.variantId)).toBe(300_000)

    const followerAudits = bed.audit().slice(auditBefore + 1)
    expect(followerAudits).toHaveLength(2)
    expect(JSON.parse(followerAudits[0]?.details ?? '{}')).toEqual({
      item: 'Biscuits Piece',
      variantId: piece.variantId,
      changes: { costPrice: { from: '₹100.00', to: '₹125.00' } },
      because: 'Linked to Biscuits Box',
      bulk: true
    })
    expect(JSON.parse(followerAudits[1]?.details ?? '{}')).toMatchObject({
      item: 'Biscuits Carton',
      because: 'Linked to Biscuits Box',
      bulk: true
    })

    // Bulk with both box and piece given (piece unchanged at 12500) keeps both; carton follows piece.
    const res2 = bed.productService.bulkUpdate(bed.actor(), {
      items: [
        { variantId: box.variantId, costPriceMinor: 180_000 },
        { variantId: piece.variantId, costPriceMinor: 12_500 }
      ]
    })
    expect(res2).toEqual({ updatedItems: 1 })
    expect(costOf(product.productId, box.variantId)).toBe(180_000)
    expect(costOf(product.productId, piece.variantId)).toBe(12_500)
    expect(costOf(product.productId, carton.variantId)).toBe(300_000)

    // Bulk price-only change does not touch followers.
    const auditBeforePriceOnly = bed.audit().length
    const res3 = bed.productService.bulkUpdate(bed.actor(), {
      items: [{ variantId: box.variantId, sellingPriceMinor: 10_900, costPriceMinor: 180_000 }]
    })
    expect(res3).toEqual({ updatedItems: 1 })
    expect(costOf(product.productId, piece.variantId)).toBe(12_500)
    expect(bed.audit().slice(auditBeforePriceOnly)).toHaveLength(1)
  })

  it('updates linked costs on receipt posting, keeps both when both received, skips when updateCosts is off, and records box unit_cost_minor on sale', () => {
    const product = createThreePackProduct()
    const [piece, box, carton] = product.variants
    if (!piece || !box || !carton) throw new Error('missing variants')
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: carton.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 24_000
    })
    const supplier = createSupplier()

    // Receipt without updateCosts changes nothing.
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: true,
      updateCosts: false,
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitCostMinor: 150_000 }]
    })
    expect(costOf(product.productId, box.variantId)).toBe(120_000)
    expect(costOf(product.productId, piece.variantId)).toBe(10_000)
    expect(costOf(product.productId, carton.variantId)).toBe(240_000)

    // Receipt of a box with updateCosts updates box, piece, and carton, and appends followers to costPricesUpdated.
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: true,
      updateCosts: true,
      lines: [{ variantId: box.variantId, quantityMilli: 5000, unitCostMinor: 150_000 }]
    })
    expect(costOf(product.productId, box.variantId)).toBe(150_000)
    expect(costOf(product.productId, piece.variantId)).toBe(12_500)
    expect(costOf(product.productId, carton.variantId)).toBe(300_000)

    const postedAudit = bed.audit().findLast((e) => e.action === 'goods_receipt.posted')
    expect(JSON.parse(postedAudit?.details ?? '{}').costPricesUpdated).toEqual([
      { item: 'Biscuits Box', from: '₹1,200.00', to: '₹1,500.00' },
      { item: 'Biscuits Piece', from: '₹100.00', to: '₹125.00' },
      { item: 'Biscuits Carton', from: '₹2,400.00', to: '₹3,000.00' }
    ])

    // Receipt with both box and piece keeps both; carton follows piece.
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: true,
      updateCosts: true,
      lines: [
        { variantId: box.variantId, quantityMilli: 1000, unitCostMinor: 160_000 },
        { variantId: piece.variantId, quantityMilli: 1000, unitCostMinor: 13_000 }
      ]
    })
    expect(costOf(product.productId, box.variantId)).toBe(160_000)
    expect(costOf(product.productId, piece.variantId)).toBe(13_000)
    expect(costOf(product.productId, carton.variantId)).toBe(312_000)

    // Duplicate lines for the same item: last line wins.
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: true,
      updateCosts: true,
      lines: [
        { variantId: box.variantId, quantityMilli: 1000, unitCostMinor: 170_000 },
        { variantId: box.variantId, quantityMilli: 1000, unitCostMinor: 180_000 }
      ]
    })
    expect(costOf(product.productId, box.variantId)).toBe(180_000)
    expect(costOf(product.productId, piece.variantId)).toBe(15_000)
    expect(costOf(product.productId, carton.variantId)).toBe(360_000)

    // A sale of 1 box after receiving has unit_cost_minor = the box cost (180_000).
    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'box-cost-sale-1',
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashMethodId(), amountMinor: 11_000 }]
    })
    const row = getDb().get<{ unit_cost_minor: number | null }>(
      'SELECT unit_cost_minor FROM sale_items WHERE sale_id = ?',
      [sale.saleId]
    )
    expect(row?.unit_cost_minor).toBe(180_000)
    expect(checkIntegrity(getDb(), 'full')).toMatchObject({ ok: true, consistencyViolations: [] })
  })

  it('saves nothing when a follower cost would exceed 1_000_000_000 across link, updateVariant, bulkUpdate and receipt', async () => {
    const product = createPackProduct({
      name: 'Saffron',
      variants: [
        { variantName: 'Piece', unitCode: 'pcs', costPriceMinor: 100_000_000 },
        { variantName: 'Box', unitCode: 'box', costPriceMinor: null }
      ]
    })
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')

    // Link would push Box to 1_200_000_000 -> rejected and link is not saved.
    const linkErr = await rejection(() =>
      bed.packLinkService.link(bed.actor(), {
        variantId: box.variantId,
        stockVariantId: piece.variantId,
        factorMilli: 12_000
      })
    )
    expect(linkErr).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path: 'costPriceMinor', message: 'That cost is too large for Saffron Box.' }]
    })
    expect(bed.packLinks.find(box.variantId)).toBeNull()

    // Link with valid small costs, then try pushing follower over limit in updateVariant, bulkUpdate, and receipt.
    bed.productService.updateVariant(bed.actor(), {
      variantId: piece.variantId,
      ...variant({
        variantName: 'Piece',
        sku: piece.sku,
        unitCode: 'pcs',
        costPriceMinor: 1000
      })
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    expect(costOf(product.productId, box.variantId)).toBe(12_000)

    const updateErr = await rejection(() =>
      bed.productService.updateVariant(bed.actor(), {
        variantId: piece.variantId,
        ...variant({
          variantName: 'Piece',
          sku: piece.sku,
          unitCode: 'pcs',
          sellingPriceMinor: 4000,
          costPriceMinor: 100_000_000
        })
      })
    )
    expect(updateErr).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path: 'costPriceMinor', message: 'That cost is too large for Saffron Box.' }]
    })
    expect(costOf(product.productId, piece.variantId)).toBe(1000)
    expect(costOf(product.productId, box.variantId)).toBe(12_000)
    expect(
      bed.productService
        .get(bed.actor(), { productId: product.productId })
        .variants.find((v) => v.variantId === piece.variantId)?.sellingPriceMinor
    ).toBe(4500)

    const bulkErr = await rejection(() =>
      bed.productService.bulkUpdate(bed.actor(), {
        items: [
          { variantId: piece.variantId, sellingPriceMinor: 4000, costPriceMinor: 100_000_000 }
        ]
      })
    )
    expect(bulkErr).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path: 'costPriceMinor', message: 'That cost is too large for Saffron Box.' }]
    })
    expect(costOf(product.productId, piece.variantId)).toBe(1000)
    expect(costOf(product.productId, box.variantId)).toBe(12_000)
    expect(
      bed.productService
        .get(bed.actor(), { productId: product.productId })
        .variants.find((v) => v.variantId === piece.variantId)?.sellingPriceMinor
    ).toBe(4500)

    const supplier = createSupplier()
    const receiptErr = await rejection(() =>
      bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId: supplier.supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        post: true,
        updateCosts: true,
        lines: [{ variantId: piece.variantId, quantityMilli: 2000, unitCostMinor: 100_000_000 }]
      })
    )
    expect(receiptErr).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path: 'costPriceMinor', message: 'That cost is too large for Saffron Box.' }]
    })
    expect(costOf(product.productId, piece.variantId)).toBe(1000)
    expect(costOf(product.productId, box.variantId)).toBe(12_000)
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(0)
    expect(bed.purchaseService.listReceipts(bed.actor()).total).toBe(0)
  })
})
