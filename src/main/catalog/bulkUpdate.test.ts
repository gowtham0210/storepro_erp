import { bulkUpdateSchema } from '@shared/schemas/catalog'
import { describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

describe('bulk changes', () => {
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

  it('lists active items with every bulk field', async () => {
    const { bed, gst5, staples } = await store()
    const dal = bed.productService.create(bed.actor(), {
      name: 'Toor Dal',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: '0713',
      tracksInventory: true,
      variants: [
        variant({
          variantName: '1 kg',
          sku: 'DAL-1KG',
          unitCode: 'kg',
          sellingPriceMinor: 12000,
          mrpMinor: 13500,
          costPriceMinor: 9500,
          reorderLevelMilli: 5000,
          location: 'Rack A1'
        })
      ]
    })
    const soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: false,
      variants: [
        variant({
          variantName: null,
          sku: 'SOAP-1',
          unitCode: 'pcs',
          sellingPriceMinor: 4500,
          mrpMinor: null,
          costPriceMinor: null,
          reorderLevelMilli: null
        })
      ]
    })

    const page = bed.productService.listBulk(bed.actor(), {})
    expect(page).toEqual({
      total: 2,
      items: [
        {
          variantId: soap.variants[0]?.variantId,
          productId: soap.productId,
          name: 'Neem Soap',
          sku: 'SOAP-1',
          unitCode: 'pcs',
          allowsFraction: false,
          categoryId: null,
          categoryName: null,
          packSizeCount: 1,
          sellingPriceMinor: 4500,
          mrpMinor: null,
          costPriceMinor: null,
          reorderLevelMilli: null,
          location: null,
          tracksInventory: false
        },
        {
          variantId: dal.variants[0]?.variantId,
          productId: dal.productId,
          name: 'Toor Dal 1 kg',
          sku: 'DAL-1KG',
          unitCode: 'kg',
          allowsFraction: true,
          categoryId: staples,
          categoryName: 'Staples',
          packSizeCount: 1,
          sellingPriceMinor: 12000,
          mrpMinor: 13500,
          costPriceMinor: 9500,
          reorderLevelMilli: 5000,
          location: 'Rack A1',
          tracksInventory: true
        }
      ]
    })
  })

  it('counts active pack sizes only in packSizeCount and leaves archived items out', async () => {
    const { bed, gst5, staples } = await store()
    const rice = bed.productService.create(bed.actor(), {
      name: 'Basmati Rice',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '500 g', sku: 'RICE-500' }),
        variant({ variantName: '1 kg', sku: 'RICE-1K' }),
        variant({ variantName: '5 kg', sku: 'RICE-5K' })
      ]
    })
    const archivedProduct = bed.productService.create(bed.actor(), {
      name: 'Old Sugar',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'SUGAR-OLD' })]
    })
    const [small, medium, large] = rice.variants
    if (!small || !medium || !large) throw new Error('missing variants')

    expect(
      bed.productService.listBulk(bed.actor(), {}).items.map((item) => item.packSizeCount)
    ).toEqual([3, 3, 3, 1])

    bed.productService.setVariantActive(bed.actor(), { variantId: medium.variantId, active: false })
    bed.productService.setActive(bed.actor(), {
      productId: archivedProduct.productId,
      active: false
    })

    const afterArchive = bed.productService.listBulk(bed.actor(), {})
    expect(afterArchive.total).toBe(2)
    expect(afterArchive.items.map((item) => [item.variantId, item.packSizeCount])).toEqual([
      [large.variantId, 2],
      [small.variantId, 2]
    ])
  })

  it('filters by search and category, and pages with total in products:list order', async () => {
    const { bed, gst5, staples, personalCare } = await store()
    const make = (name: string, sku: string, categoryId: number | null, barcodes: string[] = []) =>
      bed.productService.create(bed.actor(), {
        name,
        categoryId,
        taxClassId: gst5,
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, barcodes })]
      })

    make('Sona Masoori Rice', 'RICE-SONA', staples, ['8901000000035'])
    make('Basmati Rice', 'RICE-BAS', staples)
    make('Bathing Soap', 'SOAP-1', personalCare)
    make('Loose Salt', 'SALT-1', null)

    const names = (filter: Parameters<typeof bed.productService.listBulk>[1]) =>
      bed.productService.listBulk(bed.actor(), filter).items.map((item) => item.name)

    expect(names({})).toEqual(['Basmati Rice', 'Bathing Soap', 'Loose Salt', 'Sona Masoori Rice'])
    expect(names({ search: 'rice' })).toEqual(['Basmati Rice', 'Sona Masoori Rice'])
    expect(names({ search: 'RICE-SONA' })).toEqual(['Sona Masoori Rice'])
    expect(names({ search: '890100' })).toEqual(['Sona Masoori Rice'])
    expect(names({ search: '"*:-' })).toEqual([])
    expect(names({ categoryId: staples })).toEqual(['Basmati Rice', 'Sona Masoori Rice'])
    expect(names({ categoryId: personalCare })).toEqual(['Bathing Soap'])

    const page1 = bed.productService.listBulk(bed.actor(), { limit: 2, offset: 0 })
    expect(page1.total).toBe(4)
    expect(page1.items.map((item) => item.name)).toEqual(['Basmati Rice', 'Bathing Soap'])

    const page2 = bed.productService.listBulk(bed.actor(), { limit: 2, offset: 2 })
    expect(page2.total).toBe(4)
    expect(page2.items.map((item) => item.name)).toEqual(['Loose Salt', 'Sona Masoori Rice'])
  })

  it('forbids a cashier from listing items for bulk changes', async () => {
    const { bed } = await store()
    await bed.signInAs('cashier')
    expect(await rejection(() => bed.productService.listBulk(bed.actor(), {}))).toMatchObject({
      code: 'FORBIDDEN',
      details: { permission: 'product.manage' }
    })

    await bed.signInAs('inventory_operator')
    expect(bed.productService.listBulk(bed.actor(), {})).toEqual({ items: [], total: 0 })
  })

  it('loads bulkRows by variantId across 500-id chunks without filtering archived items', async () => {
    const { bed, gst5, staples } = await store()
    const dal = bed.productService.create(bed.actor(), {
      name: 'Toor Dal',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '500 g', sku: 'DAL-500', location: 'Shelf B2' }),
        variant({ variantName: '1 kg', sku: 'DAL-1K', unitCode: 'kg' })
      ]
    })
    const archivedProd = bed.productService.create(bed.actor(), {
      name: 'Archived Tea',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sku: 'TEA-OLD' })]
    })
    const [dalSmall, dalLarge] = dal.variants
    const [teaOnly] = archivedProd.variants
    if (!dalSmall || !dalLarge || !teaOnly) throw new Error('missing variants')

    bed.productService.setVariantActive(bed.actor(), {
      variantId: dalSmall.variantId,
      active: false
    })
    bed.productService.setActive(bed.actor(), { productId: archivedProd.productId, active: false })

    expect(bed.products.bulkRows([])).toEqual(new Map())

    // Span more than 500 ids so both chunks are exercised.
    const fillerIds = Array.from({ length: 500 }, (_, index) => 10_000 + index)
    const rows = bed.products.bulkRows([
      dalSmall.variantId,
      ...fillerIds,
      dalLarge.variantId,
      teaOnly.variantId
    ])

    expect(rows.size).toBe(3)
    expect(rows.get(dalSmall.variantId)).toEqual({
      variantId: dalSmall.variantId,
      productId: dal.productId,
      name: 'Toor Dal 500 g',
      variantName: '500 g',
      productName: 'Toor Dal',
      sku: 'DAL-500',
      unitCode: 'pcs',
      allowsFraction: false,
      categoryId: staples,
      categoryName: 'Staples',
      packSizeCount: 1,
      sellingPriceMinor: 4500,
      mrpMinor: 5000,
      costPriceMinor: 3800,
      reorderLevelMilli: null,
      location: 'Shelf B2',
      tracksInventory: true,
      active: false
    })
    expect(rows.get(dalLarge.variantId)).toMatchObject({
      name: 'Toor Dal 1 kg',
      variantName: '1 kg',
      productName: 'Toor Dal',
      allowsFraction: true,
      packSizeCount: 1,
      active: true
    })
    expect(rows.get(teaOnly.variantId)).toMatchObject({
      name: 'Archived Tea',
      variantName: null,
      productName: 'Archived Tea',
      packSizeCount: 1,
      tracksInventory: false,
      active: false
    })
  })

  it('updates several fields on several items, audits with bulk: true, and skips unchanged rows', async () => {
    const { bed, gst5, staples, personalCare } = await store()
    const dal = bed.productService.create(bed.actor(), {
      name: 'Toor Dal',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          variantName: '1 kg',
          sku: 'DAL-1KG',
          unitCode: 'kg',
          sellingPriceMinor: 12000,
          mrpMinor: 13500,
          costPriceMinor: 9500,
          reorderLevelMilli: 5000,
          location: 'Rack A1'
        })
      ]
    })
    const soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          sku: 'SOAP-1',
          unitCode: 'pcs',
          sellingPriceMinor: 4500,
          mrpMinor: 5000,
          costPriceMinor: 3800,
          reorderLevelMilli: null,
          location: null
        })
      ]
    })
    const dalVar = dal.variants[0]
    const soapVar = soap.variants[0]
    if (!dalVar || !soapVar) throw new Error('missing variants')

    const auditBefore = bed.audit().length
    const res = bed.productService.bulkUpdate(bed.actor(), {
      items: [
        {
          variantId: dalVar.variantId,
          sellingPriceMinor: 12500,
          costPriceMinor: 9800,
          reorderLevelMilli: 7500,
          location: 'Shelf B2',
          categoryId: personalCare
        },
        {
          variantId: soapVar.variantId,
          sellingPriceMinor: 4500,
          mrpMinor: 5000
        }
      ]
    })
    expect(res).toEqual({ updatedItems: 1 })

    const updatedDal = bed.productService.get(bed.actor(), { productId: dal.productId })
    expect(updatedDal.categoryId).toBe(personalCare)
    expect(updatedDal.variants[0]).toMatchObject({
      sellingPriceMinor: 12500,
      mrpMinor: 13500,
      costPriceMinor: 9800,
      reorderLevelMilli: 7500,
      location: 'Shelf B2'
    })

    const newEntries = bed.audit().slice(auditBefore)
    expect(newEntries.map((e) => [e.action, e.entity_id])).toEqual([
      ['product.updated', dal.productId],
      ['product.price_changed', dal.productId],
      ['product.updated', dal.productId]
    ])
    expect(JSON.parse(newEntries[0]?.details ?? '{}')).toEqual({
      name: 'Toor Dal',
      changes: { category: { from: 'Staples', to: 'Personal Care' } },
      bulk: true
    })
    expect(JSON.parse(newEntries[1]?.details ?? '{}')).toEqual({
      item: 'Toor Dal 1 kg',
      variantId: dalVar.variantId,
      changes: {
        sellingPrice: { from: '₹120.00', to: '₹125.00' },
        costPrice: { from: '₹95.00', to: '₹98.00' }
      },
      bulk: true
    })
    expect(JSON.parse(newEntries[2]?.details ?? '{}')).toEqual({
      item: 'Toor Dal 1 kg',
      variantId: dalVar.variantId,
      changes: {
        reorderLevel: { from: '5 kg', to: '7.5 kg' },
        location: { from: 'Rack A1', to: 'Shelf B2' }
      },
      bulk: true
    })

    // A completely unchanged row writes nothing and returns 0.
    const auditAfter = bed.audit().length
    expect(
      bed.productService.bulkUpdate(bed.actor(), {
        items: [
          {
            variantId: dalVar.variantId,
            sellingPriceMinor: 12500,
            categoryId: personalCare
          }
        ]
      })
    ).toEqual({ updatedItems: 0 })
    expect(bed.audit().length).toBe(auditAfter)
  })

  it('clears nullable fields with null and keeps omitted fields', async () => {
    const { bed, gst5, staples } = await store()
    const brand = bed.catalogService.createField(bed.actor(), { name: 'Brand' })
    const item = bed.productService.create(bed.actor(), {
      name: 'Filter Coffee',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: '0901',
      tracksInventory: true,
      returnable: false,
      customValues: [{ productFieldId: brand.productFieldId, value: 'Cothas' }],
      variants: [
        variant({
          variantName: '200 g',
          sku: 'COF-200',
          unitCode: 'pcs',
          sellingPriceMinor: 15000,
          mrpMinor: 16500,
          costPriceMinor: 12000,
          reorderLevelMilli: 10_000,
          location: 'Rack C4',
          barcodes: ['8901000000111', '8901000000222']
        }),
        variant({
          variantName: '500 g',
          sku: 'COF-500',
          unitCode: 'pcs',
          sellingPriceMinor: 35000,
          mrpMinor: 38000,
          costPriceMinor: 28000,
          reorderLevelMilli: 5000,
          location: 'Rack C5',
          barcodes: ['8901000000333']
        })
      ]
    })
    const [small, large] = item.variants
    if (!small || !large) throw new Error('missing variants')

    const res = bed.productService.bulkUpdate(bed.actor(), {
      items: [
        {
          variantId: small.variantId,
          mrpMinor: null,
          costPriceMinor: null,
          reorderLevelMilli: null,
          location: null,
          categoryId: null
        },
        {
          variantId: large.variantId,
          sellingPriceMinor: 36000
        }
      ]
    })
    expect(res).toEqual({ updatedItems: 2 })

    const after = bed.productService.get(bed.actor(), { productId: item.productId })
    expect(after.categoryId).toBeNull()
    expect(after.returnable).toBe(false)
    expect(after.customValues).toEqual([
      { productFieldId: brand.productFieldId, name: 'Brand', value: 'Cothas' }
    ])

    const afterSmall = after.variants.find((v) => v.variantId === small.variantId)
    const afterLarge = after.variants.find((v) => v.variantId === large.variantId)
    expect(afterSmall).toMatchObject({
      sellingPriceMinor: 15000,
      mrpMinor: null,
      costPriceMinor: null,
      reorderLevelMilli: null,
      location: null,
      barcodes: ['8901000000111', '8901000000222']
    })
    expect(afterLarge).toMatchObject({
      sellingPriceMinor: 36000,
      mrpMinor: 38000,
      costPriceMinor: 28000,
      reorderLevelMilli: 5000,
      location: 'Rack C5',
      barcodes: ['8901000000333']
    })
  })

  it('moves a product once when one pack size changes category', async () => {
    const { bed, gst5, staples, personalCare } = await store()
    const rice = bed.productService.create(bed.actor(), {
      name: 'Basmati Rice',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '1 kg', sku: 'RICE-1K' }),
        variant({ variantName: '5 kg', sku: 'RICE-5K' })
      ]
    })
    const [small, large] = rice.variants
    if (!small || !large) throw new Error('missing variants')

    const auditBefore = bed.audit().length
    expect(
      bed.productService.bulkUpdate(bed.actor(), {
        items: [{ variantId: small.variantId, categoryId: personalCare }]
      })
    ).toEqual({ updatedItems: 1 })
    expect(bed.productService.get(bed.actor(), { productId: rice.productId }).categoryId).toBe(
      personalCare
    )
    const entries = bed.audit().slice(auditBefore)
    expect(entries).toHaveLength(1)
    expect(JSON.parse(entries[0]?.details ?? '{}')).toEqual({
      name: 'Basmati Rice',
      changes: { category: { from: 'Staples', to: 'Personal Care' } },
      bulk: true
    })

    // Listing both pack sizes with the same new category writes one audit entry and counts both.
    const auditBeforeBoth = bed.audit().length
    expect(
      bed.productService.bulkUpdate(bed.actor(), {
        items: [
          { variantId: small.variantId, categoryId: staples },
          { variantId: large.variantId, categoryId: staples }
        ]
      })
    ).toEqual({ updatedItems: 2 })
    expect(bed.audit().slice(auditBeforeBoth)).toHaveLength(1)
  })

  it('collects all row problems, rolls back, and reports exact paths and messages', async () => {
    const { bed, gst5, staples, personalCare } = await store()
    const rice = bed.productService.create(bed.actor(), {
      name: 'Rice',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '1 kg', sku: 'R-1', sellingPriceMinor: 6000, mrpMinor: 7000 }),
        variant({ variantName: '5 kg', sku: 'R-5', sellingPriceMinor: 28000, mrpMinor: 30000 })
      ]
    })
    const soap = bed.productService.create(bed.actor(), {
      name: 'Soap',
      categoryId: personalCare,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'S-1', unitCode: 'pcs', sellingPriceMinor: 4500, mrpMinor: 5000 })]
    })
    const [r1, r5] = rice.variants
    const [s1] = soap.variants
    if (!r1 || !r5 || !s1) throw new Error('missing variants')

    const auditBefore = bed.audit().length

    // One wrong row among three saves nothing.
    const oneWrong = await rejection(() =>
      bed.productService.bulkUpdate(bed.actor(), {
        items: [
          { variantId: r1.variantId, sellingPriceMinor: 6200 },
          { variantId: r5.variantId, mrpMinor: 25000 },
          { variantId: s1.variantId, location: 'Rack Z' }
        ]
      })
    )
    expect(oneWrong).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: '1 item has a problem. Nothing was saved.',
      details: [
        {
          path: 'items.1.sellingPriceMinor',
          message: "The selling price can't be more than the MRP"
        }
      ]
    })
    expect(
      bed.productService.get(bed.actor(), { productId: rice.productId }).variants[0]
        ?.sellingPriceMinor
    ).toBe(6000)
    expect(
      bed.productService.get(bed.actor(), { productId: soap.productId }).variants[0]?.location
    ).toBeNull()
    expect(bed.audit().length).toBe(auditBefore)

    // Two wrong rows give two issues with exact paths and messages.
    const twoWrong = await rejection(() =>
      bed.productService.bulkUpdate(bed.actor(), {
        items: [
          { variantId: r1.variantId, mrpMinor: 5500 },
          { variantId: r5.variantId, sellingPriceMinor: 27000 },
          { variantId: s1.variantId, reorderLevelMilli: 1500 }
        ]
      })
    )
    expect(twoWrong).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: '2 items have a problem. Nothing was saved.',
      details: [
        {
          path: 'items.0.sellingPriceMinor',
          message: "The selling price can't be more than the MRP"
        },
        {
          path: 'items.2.reorderLevelMilli',
          message: 'Pieces are counted in whole numbers'
        }
      ]
    })
    expect(bed.audit().length).toBe(auditBefore)
  })

  it('refuses archived category unless already set, archived/unknown items, and conflicting categories', async () => {
    const { bed, gst5, staples, personalCare } = await store()
    const dal = bed.productService.create(bed.actor(), {
      name: 'Toor Dal',
      categoryId: staples,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({ variantName: '500 g', sku: 'DAL-500' }),
        variant({ variantName: '1 kg', sku: 'DAL-1K' })
      ]
    })
    const soap = bed.productService.create(bed.actor(), {
      name: 'Soap',
      categoryId: personalCare,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'SOAP-1' })]
    })
    const archivedProduct = bed.productService.create(bed.actor(), {
      name: 'Old Tea',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [variant({ sku: 'TEA-OLD' })]
    })
    const [dalSmall, dalLarge] = dal.variants
    const [soapOnly] = soap.variants
    const [teaOnly] = archivedProduct.variants
    if (!dalSmall || !dalLarge || !soapOnly || !teaOnly) throw new Error('missing variants')

    bed.catalogService.setCategoryActive(bed.actor(), { categoryId: staples, active: false })
    bed.productService.setVariantActive(bed.actor(), {
      variantId: dalSmall.variantId,
      active: false
    })
    bed.productService.setActive(bed.actor(), {
      productId: archivedProduct.productId,
      active: false
    })

    // Keeping the archived category the product already has is allowed.
    expect(
      bed.productService.bulkUpdate(bed.actor(), {
        items: [{ variantId: dalLarge.variantId, categoryId: staples, sellingPriceMinor: 4600 }]
      })
    ).toEqual({ updatedItems: 1 })

    // Newly choosing an archived category, archived item, archived product's item, and unknown id are all refused.
    const errors = await rejection(() =>
      bed.productService.bulkUpdate(bed.actor(), {
        items: [
          { variantId: soapOnly.variantId, categoryId: staples },
          { variantId: dalSmall.variantId, sellingPriceMinor: 4000 },
          { variantId: teaOnly.variantId, sellingPriceMinor: 4000 },
          { variantId: 999_999, sellingPriceMinor: 4000 }
        ]
      })
    )
    expect(errors).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: '4 items have a problem. Nothing was saved.',
      details: [
        { path: 'items.0.categoryId', message: 'The category “Staples” is archived' },
        { path: 'items.1', message: 'Archived items cannot be changed. Restore the item first.' },
        { path: 'items.2', message: 'Archived items cannot be changed. Restore the item first.' },
        { path: 'items.3', message: 'That pack size no longer exists.' }
      ]
    })

    // Two active pack sizes of one product with different categories fails on the second.
    bed.productService.setVariantActive(bed.actor(), {
      variantId: dalSmall.variantId,
      active: true
    })
    const conflict = await rejection(() =>
      bed.productService.bulkUpdate(bed.actor(), {
        items: [
          { variantId: dalSmall.variantId, categoryId: personalCare },
          { variantId: dalLarge.variantId, categoryId: null }
        ]
      })
    )
    expect(conflict).toMatchObject({
      code: 'VALIDATION_FAILED',
      message: '1 item has a problem. Nothing was saved.',
      details: [
        {
          path: 'items.1.categoryId',
          message: 'Pack sizes of the same product must have the same category'
        }
      ]
    })
  })

  it('validates bulkUpdateSchema rules without adding defaults or null for missing keys', () => {
    const parsed = bulkUpdateSchema.parse({ items: [{ variantId: 1, sellingPriceMinor: 100 }] })
    expect(Object.keys(parsed.items[0] ?? {})).toEqual(['variantId', 'sellingPriceMinor'])

    expect(bulkUpdateSchema.safeParse({ items: [] }).success).toBe(false)
    expect(bulkUpdateSchema.safeParse({ items: [{ variantId: 1 }] }).success).toBe(false)
    expect(
      bulkUpdateSchema.safeParse({
        items: [
          { variantId: 1, sellingPriceMinor: 100 },
          { variantId: 1, mrpMinor: 200 }
        ]
      }).success
    ).toBe(false)
    expect(
      bulkUpdateSchema.safeParse({
        items: Array.from({ length: 501 }, (_, i) => ({
          variantId: i + 1,
          sellingPriceMinor: 100
        }))
      }).success
    ).toBe(false)
  })

  it('forbids a cashier and keeps past bill prices unchanged', async () => {
    const { bed, gst5 } = await store()
    const soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sku: 'SOAP-1', sellingPriceMinor: 4500, mrpMinor: 5000 })]
    })
    const soapVar = soap.variants[0]
    if (!soapVar) throw new Error('missing variant')

    const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')
    if (!cash) throw new Error('missing cash method')
    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'bulk-price-bill-1',
      lines: [{ variantId: soapVar.variantId, quantityMilli: 1000, unitPriceMinor: 4500 }],
      payments: [{ paymentMethodId: cash.paymentMethodId, amountMinor: 4500 }]
    })

    await bed.signInAs('cashier')
    expect(
      await rejection(() =>
        bed.productService.bulkUpdate(bed.actor(), {
          items: [{ variantId: soapVar.variantId, sellingPriceMinor: 4800 }]
        })
      )
    ).toMatchObject({
      code: 'FORBIDDEN',
      details: { permission: 'product.manage' }
    })

    await bed.signInAs('manager')
    expect(
      bed.productService.bulkUpdate(bed.actor(), {
        items: [{ variantId: soapVar.variantId, sellingPriceMinor: 4800 }]
      })
    ).toEqual({ updatedItems: 1 })

    expect(bed.salesService.get(bed.actor(), sale.saleId).lines[0]?.unitPriceMinor).toBe(4500)
    const updatedSoap = bed.productService.get(bed.actor(), { productId: soap.productId })
    expect(updatedSoap.variants[0]?.sellingPriceMinor).toBe(4800)
  })
})
