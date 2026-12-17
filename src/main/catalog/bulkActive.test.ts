import { bulkSetActiveSchema, productListFilterSchema } from '@shared/schemas/catalog'
import { describe, expect, it, vi } from 'vitest'
import { insertSale, insertVoid } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 86_400_000

describe('bulk archive and restore, and unsold items filter', () => {
  const getDb = useMigratedDb()

  async function store() {
    const bed = await setUpStore(getDb())
    const gst5 = taxClassId(bed, 'GST 5%')
    const staples = bed.catalogService.createCategory(bed.actor(), { name: 'Staples' })
    const personalCare = bed.catalogService.createCategory(bed.actor(), { name: 'Personal Care' })
    return {
      bed,
      gst5,
      staples: staples.categoryId,
      personalCare: personalCare.categoryId
    }
  }

  it('filters items not sold in N days with lastSoldAt, boundaries, voids, category and paging', async () => {
    const { bed, gst5, staples, personalCare } = await store()
    const now = bed.clock.time
    const make = (name: string, sku: string, categoryId: number | null) =>
      bed.productService.create(bed.actor(), {
        name,
        categoryId,
        taxClassId: gst5,
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku })]
      })

    bed.clock.time = now - 100 * DAY_MS
    const sold91 = make('Old Flour', 'FLOUR-91', staples)
    const neverSold = make('Rare Spice', 'SPICE-0', staples)
    const sold89 = make('Fresh Rice', 'RICE-89', staples)
    const sold90 = make('Exact Boundary', 'BOUND-90', staples)
    const voidedOnly = make('Voided Tea', 'TEA-VOID', personalCare)
    const sold95AndVoided5 = make('Old Soap', 'SOAP-95', personalCare)

    bed.clock.time = now - 10 * DAY_MS
    make('New Dal', 'DAL-NEW', staples)

    bed.clock.time = now

    const cashierId = bed.actor().userId
    const recordSale = (invoiceNumber: string, variantId: number, completedAt: number) =>
      insertSale(getDb(), {
        invoiceNumber,
        cashierId,
        completedAt,
        lines: [{ variantId, quantityMilli: 1000, unitPriceMinor: 4500 }],
        payments: [{ methodCode: 'cash', amountMinor: 4500 }]
      })

    const [v91] = sold91.variants
    const [v89] = sold89.variants
    const [v90] = sold90.variants
    const [vVoided] = voidedOnly.variants
    const [v95] = sold95AndVoided5.variants
    if (!v91 || !v89 || !v90 || !vVoided || !v95) throw new Error('missing variants')

    const sold91Time = now - 91 * DAY_MS
    const sold95Time = now - 95 * DAY_MS
    recordSale('INV-001', v91.variantId, sold91Time)
    recordSale('INV-002', v89.variantId, now - 89 * DAY_MS)
    recordSale('INV-003', v90.variantId, now - 90 * DAY_MS)
    const voidedSale = recordSale('INV-004', vVoided.variantId, now - 5 * DAY_MS)
    insertVoid(getDb(), voidedSale.saleId, cashierId, now - 4 * DAY_MS)

    recordSale('INV-005', v95.variantId, sold95Time)
    const voidedRecent = recordSale('INV-006', v95.variantId, now - 5 * DAY_MS)
    insertVoid(getDb(), voidedRecent.saleId, cashierId, now - 4 * DAY_MS)

    const allUnsold = bed.productService.list(bed.actor(), { notSoldDays: 90 })
    expect(allUnsold.total).toBe(4)
    expect(
      allUnsold.items.map((item) => ({
        name: item.productName,
        lastSoldAt: item.lastSoldAt,
        productActive: item.productActive,
        variantActive: item.variantActive
      }))
    ).toEqual([
      { name: 'Old Flour', lastSoldAt: sold91Time, productActive: true, variantActive: true },
      { name: 'Old Soap', lastSoldAt: sold95Time, productActive: true, variantActive: true },
      { name: 'Rare Spice', lastSoldAt: null, productActive: true, variantActive: true },
      { name: 'Voided Tea', lastSoldAt: null, productActive: true, variantActive: true }
    ])

    const page1 = bed.productService.list(bed.actor(), { notSoldDays: 90, limit: 2, offset: 0 })
    expect(page1.total).toBe(4)
    expect(page1.items.map((i) => i.productName)).toEqual(['Old Flour', 'Old Soap'])

    const page2 = bed.productService.list(bed.actor(), { notSoldDays: 90, limit: 2, offset: 2 })
    expect(page2.total).toBe(4)
    expect(page2.items.map((i) => i.productName)).toEqual(['Rare Spice', 'Voided Tea'])

    const byCategory = bed.productService.list(bed.actor(), {
      notSoldDays: 90,
      categoryId: staples
    })
    expect(byCategory.total).toBe(2)
    expect(byCategory.items.map((i) => i.productName)).toEqual(['Old Flour', 'Rare Spice'])
    expect(neverSold.variants[0]?.variantId).toBe(byCategory.items[1]?.variantId)

    const withoutFilter = bed.productService.list(bed.actor(), {})
    expect(withoutFilter.total).toBe(7)
    for (const item of withoutFilter.items) {
      expect('lastSoldAt' in item).toBe(false)
      expect(item.productActive).toBe(true)
      expect(item.variantActive).toBe(true)
    }
  })

  it('archives whole products when all active pack sizes are listed, else pack sizes', async () => {
    const { bed, gst5, staples } = await store()
    const dal = bed.productService.create(bed.actor(), {
      name: 'Toor Dal',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '500 g', sku: 'DAL-500', barcodes: ['8901000000011'] }),
        variant({ variantName: '1 kg', sku: 'DAL-1K', barcodes: ['8901000000028'] }),
        variant({ variantName: '5 kg', sku: 'DAL-5K', barcodes: ['8901000000035'] })
      ]
    })
    const tea = bed.productService.create(bed.actor(), {
      name: 'Old Tea',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '250 g', sku: 'TEA-250', barcodes: ['8901000000042'] }),
        variant({ variantName: '500 g', sku: 'TEA-500', barcodes: ['8901000000059'] })
      ]
    })
    const soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'SOAP-1', barcodes: ['8901000000066'] })]
    })
    const [dal500, dal1k, dal5k] = dal.variants
    const [tea250, tea500] = tea.variants
    const [soapOnly] = soap.variants
    if (!dal500 || !dal1k || !dal5k || !tea250 || !tea500 || !soapOnly) {
      throw new Error('missing variants')
    }

    bed.productService.setVariantActive(bed.actor(), { variantId: tea250.variantId, active: false })

    // Some pack sizes of Toor Dal -> variant.archived; all active of Old Tea -> product.archived.
    const auditBefore = bed.audit().length
    const first = bed.productService.bulkSetActive(bed.actor(), {
      variantIds: [dal500.variantId, dal1k.variantId, tea250.variantId, tea500.variantId],
      active: false
    })
    expect(first).toEqual({ changedItems: 3 })

    const dalAfter = bed.productService.get(bed.actor(), { productId: dal.productId })
    expect(dalAfter.active).toBe(true)
    expect(dalAfter.variants.map((v) => [v.variantId, v.active])).toEqual([
      [dal5k.variantId, true],
      [dal500.variantId, false],
      [dal1k.variantId, false]
    ])

    // Old Tea's product is archived; its pack sizes keep their own active state.
    const teaAfter = bed.productService.get(bed.actor(), { productId: tea.productId })
    expect(teaAfter.active).toBe(false)
    expect(teaAfter.variants.map((v) => [v.variantId, v.active])).toEqual([
      [tea500.variantId, true],
      [tea250.variantId, false]
    ])

    const entries = bed.audit().slice(auditBefore)
    expect(entries.map((e) => [e.action, e.entity_id, JSON.parse(e.details ?? '{}')])).toEqual([
      [
        'variant.archived',
        dal.productId,
        { item: 'Toor Dal 500 g', variantId: dal500.variantId, bulk: true }
      ],
      [
        'variant.archived',
        dal.productId,
        { item: 'Toor Dal 1 kg', variantId: dal1k.variantId, bulk: true }
      ],
      ['product.archived', tea.productId, { name: 'Old Tea', bulk: true }]
    ])

    // Archived items can no longer be found by barcode or search, and list exposes both flags.
    expect(bed.productService.findByBarcode(bed.actor(), { barcode: '8901000000011' })).toBeNull()
    expect(bed.productService.findByBarcode(bed.actor(), { barcode: '8901000000059' })).toBeNull()
    expect(bed.productService.search(bed.actor(), { query: 'Old Tea' })).toEqual([])
    expect(
      bed.productService
        .list(bed.actor(), { status: 'archived' })
        .items.map((i) => [i.sku, i.active, i.productActive, i.variantActive])
    ).toEqual([
      ['TEA-250', false, false, false],
      ['TEA-500', false, false, true],
      ['DAL-1K', false, true, false],
      ['DAL-500', false, true, false]
    ])

    // Archiving the last active pack size of a multi-variant product archives the product once.
    const auditBeforeSecond = bed.audit().length
    expect(
      bed.productService.bulkSetActive(bed.actor(), {
        variantIds: [dal5k.variantId, soapOnly.variantId, tea500.variantId],
        active: false
      })
    ).toEqual({ changedItems: 2 })
    expect(bed.productService.get(bed.actor(), { productId: dal.productId }).active).toBe(false)
    expect(bed.productService.get(bed.actor(), { productId: soap.productId }).active).toBe(false)
    expect(
      bed
        .audit()
        .slice(auditBeforeSecond)
        .map((e) => [e.action, e.entity_id, JSON.parse(e.details ?? '{}')])
    ).toEqual([
      ['product.archived', dal.productId, { name: 'Toor Dal', bulk: true }],
      ['product.archived', soap.productId, { name: 'Neem Soap', bulk: true }]
    ])

    // Already archived items are skipped and write nothing.
    const auditBeforeNoop = bed.audit().length
    expect(
      bed.productService.bulkSetActive(bed.actor(), {
        variantIds: [dal500.variantId, soapOnly.variantId, tea500.variantId],
        active: false
      })
    ).toEqual({ changedItems: 0 })
    expect(bed.audit().length).toBe(auditBeforeNoop)
  })

  it('restores archived products and pack sizes, keeping unlisted archived sizes', async () => {
    const { bed, gst5, staples } = await store()
    const dal = bed.productService.create(bed.actor(), {
      name: 'Toor Dal',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '500 g', sku: 'DAL-500' }),
        variant({ variantName: '1 kg', sku: 'DAL-1K' }),
        variant({ variantName: '5 kg', sku: 'DAL-5K' })
      ]
    })
    const soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '100 g', sku: 'SOAP-100' }),
        variant({ variantName: '200 g', sku: 'SOAP-200' })
      ]
    })
    const [dal500, dal1k, dal5k] = dal.variants
    const [soap100, soap200] = soap.variants
    if (!dal500 || !dal1k || !dal5k || !soap100 || !soap200) throw new Error('missing variants')

    // Toor Dal: 500 g archived on its own, then whole product archived.
    bed.productService.setVariantActive(bed.actor(), { variantId: dal500.variantId, active: false })
    bed.productService.setActive(bed.actor(), { productId: dal.productId, active: false })
    // Neem Soap: only 100 g archived on its own.
    bed.productService.setVariantActive(bed.actor(), {
      variantId: soap100.variantId,
      active: false
    })

    // Restoring 1 kg of archived Toor Dal brings back the product (and 5 kg), leaving 500 g archived.
    const auditBeforePartial = bed.audit().length
    expect(
      bed.productService.bulkSetActive(bed.actor(), {
        variantIds: [dal1k.variantId, dal5k.variantId, soap200.variantId],
        active: true
      })
    ).toEqual({ changedItems: 2 })

    const dalAfterPartial = bed.productService.get(bed.actor(), { productId: dal.productId })
    expect(dalAfterPartial.active).toBe(true)
    expect(dalAfterPartial.variants.map((v) => [v.variantId, v.active])).toEqual([
      [dal1k.variantId, true],
      [dal5k.variantId, true],
      [dal500.variantId, false]
    ])
    expect(
      bed
        .audit()
        .slice(auditBeforePartial)
        .map((e) => [e.action, e.entity_id, JSON.parse(e.details ?? '{}')])
    ).toEqual([['product.restored', dal.productId, { name: 'Toor Dal', bulk: true }]])

    // Archive Toor Dal again, then restore dal500 (product + variant) and soap100.
    bed.productService.setActive(bed.actor(), { productId: dal.productId, active: false })
    const auditBeforeBoth = bed.audit().length
    expect(
      bed.productService.bulkSetActive(bed.actor(), {
        variantIds: [dal500.variantId, soap100.variantId, soap200.variantId],
        active: true
      })
    ).toEqual({ changedItems: 2 })

    expect(bed.productService.get(bed.actor(), { productId: dal.productId }).active).toBe(true)
    expect(
      bed.productService
        .get(bed.actor(), { productId: dal.productId })
        .variants.every((v) => v.active)
    ).toBe(true)
    expect(
      bed.productService
        .get(bed.actor(), { productId: soap.productId })
        .variants.every((v) => v.active)
    ).toBe(true)
    expect(
      bed
        .audit()
        .slice(auditBeforeBoth)
        .map((e) => [e.action, e.entity_id, JSON.parse(e.details ?? '{}')])
    ).toEqual([
      ['product.restored', dal.productId, { name: 'Toor Dal', bulk: true }],
      [
        'variant.restored',
        dal.productId,
        { item: 'Toor Dal 500 g', variantId: dal500.variantId, bulk: true }
      ],
      [
        'variant.restored',
        soap.productId,
        { item: 'Neem Soap 100 g', variantId: soap100.variantId, bulk: true }
      ]
    ])
  })

  it('rejects unknown ids and code conflicts without changing other items', async () => {
    const { bed, gst5 } = await store()
    const dal = bed.productService.create(bed.actor(), {
      name: 'Toor Dal',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '500 g', sku: 'DAL-500', barcodes: ['8901000000011'] }),
        variant({ variantName: '1 kg', sku: 'DAL-1K' })
      ]
    })
    const soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'SOAP-1' })]
    })
    const [dal500, dal1k] = dal.variants
    const [soapOnly] = soap.variants
    if (!dal500 || !dal1k || !soapOnly) throw new Error('missing variants')

    const auditBefore = bed.audit().length
    const unknownErr = await rejection(() =>
      bed.productService.bulkSetActive(bed.actor(), {
        variantIds: [dal500.variantId, 999_999, soapOnly.variantId],
        active: false
      })
    )
    expect(unknownErr).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: '1 item has a problem. Nothing was changed.',
      details: [{ path: 'variantIds.1', message: 'That pack size no longer exists.' }]
    })
    expect(bed.productService.get(bed.actor(), { productId: dal.productId }).active).toBe(true)
    expect(bed.productService.get(bed.actor(), { productId: soap.productId }).active).toBe(true)
    expect(bed.audit().length).toBe(auditBefore)

    // Code conflict when restoring prefixes the message with the item's name and saves nothing.
    bed.productService.setVariantActive(bed.actor(), { variantId: dal500.variantId, active: false })
    bed.productService.setActive(bed.actor(), { productId: soap.productId, active: false })
    const auditBeforeConflict = bed.audit().length
    const spy = vi
      .spyOn(bed.products, 'barcodeOwner')
      .mockReturnValue({ variantId: soapOnly.variantId, name: 'Other Item' })
    try {
      const conflictErr = await rejection(() =>
        bed.productService.bulkSetActive(bed.actor(), {
          variantIds: [soapOnly.variantId, dal500.variantId],
          active: true
        })
      )
      expect(conflictErr).toMatchObject({
        code: 'VALIDATION_FAILED',
        message: '1 item has a problem. Nothing was changed.',
        details: [
          {
            path: 'variantIds.1',
            message: 'Toor Dal 500 g: The barcode 8901000000011 is already used by Other Item'
          }
        ]
      })
    } finally {
      spy.mockRestore()
    }
    expect(bed.productService.get(bed.actor(), { productId: soap.productId }).active).toBe(false)
    expect(
      bed.productService
        .get(bed.actor(), { productId: dal.productId })
        .variants.find((v) => v.variantId === dal500.variantId)?.active
    ).toBe(false)
    expect(bed.audit().length).toBe(auditBeforeConflict)
  })

  it('validates bulkSetActive and notSoldDays schemas and forbids cashiers', async () => {
    const { bed, gst5 } = await store()
    const soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'SOAP-1' })]
    })
    const soapOnly = soap.variants[0]
    if (!soapOnly) throw new Error('missing variant')

    expect(bulkSetActiveSchema.safeParse({ variantIds: [], active: false }).success).toBe(false)
    expect(
      bulkSetActiveSchema.safeParse({
        variantIds: Array.from({ length: 501 }, (_, i) => i + 1),
        active: false
      }).success
    ).toBe(false)
    expect(bulkSetActiveSchema.safeParse({ variantIds: [1, 2, 1], active: true }).success).toBe(
      false
    )
    expect(bulkSetActiveSchema.safeParse({ variantIds: [1, 2], active: true }).success).toBe(true)

    expect(productListFilterSchema.safeParse({ notSoldDays: 0 }).success).toBe(false)
    expect(productListFilterSchema.safeParse({ notSoldDays: 3651 }).success).toBe(false)
    expect(productListFilterSchema.safeParse({ notSoldDays: 1.5 }).success).toBe(false)
    expect(productListFilterSchema.safeParse({ notSoldDays: 1 }).success).toBe(true)
    expect(productListFilterSchema.safeParse({ notSoldDays: 3650 }).success).toBe(true)

    await bed.signInAs('cashier')
    expect(
      await rejection(() =>
        bed.productService.bulkSetActive(bed.actor(), {
          variantIds: [soapOnly.variantId],
          active: false
        })
      )
    ).toMatchObject({
      code: 'FORBIDDEN',
      details: { permission: 'product.manage' }
    })
  })
})
