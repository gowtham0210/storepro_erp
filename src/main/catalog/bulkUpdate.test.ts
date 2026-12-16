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
})
