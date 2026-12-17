import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it } from 'vitest'
import { parseCsv } from '@shared/csv'
import { createTestbed, OWNER } from '../auth/test/testbed'
import { useMigratedDb } from '../db/test/testDb'

/**
 * M22-01 & M22-02 (FR-026): CSV product import tests.
 *
 * Covers:
 *  - RFC-4180 CSV parsing (UTF-8 BOM, quoted commas, escaped quotes, CRLF/LF).
 *  - Template generation with required headers and sample rows.
 *  - Column mapping override and automatic header alias detection.
 *  - Row-by-row validation preview with specific field errors (missing name,
 *    unknown unit, selling price > MRP, duplicate SKU/barcode within CSV or
 *    against existing products, fractional reorder level on whole-number unit,
 *    inconsistent category/tax across variants of the same product).
 *  - Atomic commit: creates new categories, multi-variant products, auto-SKUs,
 *    and barcodes in one transaction, and records `data.products_imported` in
 *    the audit log.
 *  - Refuses to commit any batch with validation errors (never silently drops rows).
 */
describe('ProductImportService (M22-01 & M22-02)', () => {
  const getDb = useMigratedDb()

  async function setupStore() {
    const bed = createTestbed(getDb())
    await bed.storeService.completeSetup({
      store: TEST_STORE,
      administrator: OWNER
    })
    return { bed, actor: bed.actor() }
  }

  it('parses RFC-4180 CSV with UTF-8 BOM, quoted fields, escaped quotes, and CRLF', () => {
    const raw =
      '\uFEFFproduct_name,variant_name,selling_price\r\n' +
      '"Rice, Sona Masoori","5 ""Super"" kg",320.50\r\n' +
      '\r\n' +
      'Sugar,1 kg,48.00\n'
    const parsed = parseCsv(raw)
    expect(parsed.headers).toEqual(['product_name', 'variant_name', 'selling_price'])
    expect(parsed.rows).toEqual([
      {
        rowNumber: 2,
        values: {
          product_name: 'Rice, Sona Masoori',
          variant_name: '5 "Super" kg',
          selling_price: '320.50'
        }
      },
      {
        rowNumber: 4,
        values: {
          product_name: 'Sugar',
          variant_name: '1 kg',
          selling_price: '48.00'
        }
      }
    ])
  })

  it('provides a downloadable CSV template whose sample rows pass preview validation cleanly', async () => {
    const { bed, actor } = await setupStore()
    const template = bed.productImportService.getTemplate(actor)
    expect(template.filename).toBe('storepro-products-template.csv')
    expect(template.columns.length).toBeGreaterThanOrEqual(10)

    const preview = bed.productImportService.preview(actor, { csvText: template.csvText })
    expect(preview.totalRows).toBe(2)
    expect(preview.validRowCount).toBe(2)
    expect(preview.errorRowCount).toBe(0)
    expect(preview.productCountToCreate).toBe(1)
    expect(preview.variantCountToCreate).toBe(2)
    expect(preview.categoriesToCreate).toEqual(['Staples'])
  })

  it('validates every row and reports field-level errors without dropping rows', async () => {
    const { bed, actor } = await setupStore()

    // Create an existing product to test duplicate SKU and barcode detection against DB
    const taxClassId = bed.taxClasses.list()[0]!.taxClassId
    bed.productService.create(actor, {
      name: 'Existing Oil',
      categoryId: null,
      taxClassId,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        {
          variantName: '1 L',
          sku: 'OIL-1L',
          unitCode: 'l',
          sellingPriceMinor: 150_00,
          mrpMinor: 160_00,
          costPriceMinor: null,
          reorderLevelMilli: null,
          barcodes: ['8900000000001']
        }
      ]
    })

    const csvText = [
      'product_name,variant_name,sku,barcode,category,unit_code,selling_price,mrp,cost_price,tax_class,hsn_code,reorder_level,tracks_inventory',
      // Row 2: Valid row
      'Tur Dal,1 kg,DAL-1KG,8900000000010,Pulses,kg,140.00,155.00,120.00,5%,0713,5.5,yes',
      // Row 3: Missing product name & selling price > MRP
      ',500 g,DAL-500G,,Pulses,pcs,200.00,180.00,,5%,0713,10,yes',
      // Row 4: Duplicate SKU against existing DB + duplicate barcode against Row 2
      'Chana Dal,1 kg,OIL-1L,8900000000010,Pulses,pcs,95.00,100.00,,5%,0713,1.5,yes',
      // Row 5: Unknown unit, invalid HSN, unknown tax rate
      'Moong Dal,1 kg,MOONG-1KG,,Pulses,bushels,110.00,120.00,,99%,123,5,maybe'
    ].join('\n')

    const preview = bed.productImportService.preview(actor, { csvText })
    expect(preview.totalRows).toBe(4)
    expect(preview.validRowCount).toBe(1)
    expect(preview.errorRowCount).toBe(3)

    expect(preview.rows[0]!.valid).toBe(true)
    expect(preview.rows[0]!.issues).toEqual([])

    const row3Fields = preview.rows[1]!.issues.map((i) => i.field)
    expect(row3Fields).toContain('productName')
    expect(row3Fields).toContain('sellingPrice')

    const row4Fields = preview.rows[2]!.issues.map((i) => i.field)
    expect(row4Fields).toContain('sku')
    expect(row4Fields).toContain('barcode')
    expect(row4Fields).toContain('reorderLevel') // 1.5 on 'pcs' unit which does not allow fractions

    const row5Fields = preview.rows[3]!.issues.map((i) => i.field)
    expect(row5Fields).toContain('unitCode')
    expect(row5Fields).toContain('taxClass')
    expect(row5Fields).toContain('hsnCode')
    expect(row5Fields).toContain('tracksInventory')

    // Refuses to commit while any row has errors
    expect(() => bed.productImportService.commit(actor, { csvText })).toThrow(
      /3 of 4 row\(s\) have validation errors/
    )
    // Nothing beyond the initial product was created
    expect(bed.productService.list(actor, {}).items).toHaveLength(1)
  })

  it('supports custom column mappings and atomically commits multi-variant products and categories', async () => {
    const { bed, actor } = await setupStore()

    const customCsv = [
      'ItemTitle,Pack,Rate,MaxPrice,UOM,Dept,CodeBar',
      'Nandini Milk,500 ml,24.00,25.00,pcs,Dairy,8901112223331',
      'Nandini Milk,1 L,46.00,48.00,pcs,Dairy,8901112223332',
      'Britannia Bread,,45.00,45.00,pcs,Bakery,8901112223333'
    ].join('\n')

    const mapping = {
      productName: 'ItemTitle',
      variantName: 'Pack',
      sellingPrice: 'Rate',
      mrp: 'MaxPrice',
      unitCode: 'UOM',
      category: 'Dept',
      barcode: 'CodeBar'
    }

    const preview = bed.productImportService.preview(actor, { csvText: customCsv, mapping })
    expect(preview.errorRowCount).toBe(0)
    expect(preview.validRowCount).toBe(3)
    expect(preview.productCountToCreate).toBe(2)
    expect(preview.variantCountToCreate).toBe(3)
    expect(preview.categoriesToCreate).toEqual(['Dairy', 'Bakery'])

    const result = bed.productImportService.commit(actor, { csvText: customCsv, mapping })
    expect(result).toEqual({
      importedRowCount: 3,
      createdProductCount: 2,
      createdVariantCount: 3,
      createdCategoryCount: 2
    })

    const products = bed.productService.list(actor, {})
    expect(products.items).toHaveLength(3)
    const milkItems = products.items.filter((p) => p.productName === 'Nandini Milk')
    expect(milkItems).toHaveLength(2)
    expect(milkItems[0]!.categoryName).toBe('Dairy')

    const foundByBarcode = bed.productService.findByBarcode(actor, {
      barcode: '8901112223332'
    })
    expect(foundByBarcode?.name).toBe('Nandini Milk 1 L')
    expect(foundByBarcode?.sellingPriceMinor).toBe(46_00)

    const auditActions = bed.audit().map((a) => a.action)
    expect(auditActions).toContain('data.products_imported')
  })

  it('imports variant location (trimmed, blank as null, alias Rack) and refuses > 60 chars', async () => {
    const { bed, actor } = await setupStore()

    const csvText = [
      'product_name,variant_name,unit_code,selling_price,location',
      'Toor Dal,1 kg,kg,140.00,"  Rack A3  "',
      'Moong Dal,1 kg,kg,120.00,'
    ].join('\n')

    const preview = bed.productImportService.preview(actor, { csvText })
    expect(preview.errorRowCount).toBe(0)
    expect(preview.rows[0]!.location).toBe('Rack A3')
    expect(preview.rows[1]!.location).toBeUndefined()

    bed.productImportService.commit(actor, { csvText })
    const items = bed.productService.list(actor, {}).items
    const toor = bed.productService.get(actor, {
      productId: items.find((i) => i.productName === 'Toor Dal')!.productId
    })
    const moong = bed.productService.get(actor, {
      productId: items.find((i) => i.productName === 'Moong Dal')!.productId
    })
    expect(toor.variants[0]!.location).toBe('Rack A3')
    expect(moong.variants[0]!.location).toBeNull()

    const rackCsv = ['product_name,unit_code,selling_price,Rack', 'Salt,kg,25.00,Bin 4'].join('\n')
    const rackPreview = bed.productImportService.preview(actor, { csvText: rackCsv })
    expect(rackPreview.resolvedMapping.location).toBe('Rack')
    expect(rackPreview.rows[0]!.location).toBe('Bin 4')

    const tooLongCsv = [
      'product_name,unit_code,selling_price,location',
      `Pepper,kg,500.00,${'R'.repeat(61)}`
    ].join('\n')
    const badPreview = bed.productImportService.preview(actor, { csvText: tooLongCsv })
    expect(badPreview.errorRowCount).toBe(1)
    expect(badPreview.rows[0]!.issues).toEqual([expect.objectContaining({ field: 'location' })])
    expect(() => bed.productImportService.commit(actor, { csvText: tooLongCsv })).toThrow()
    expect(bed.productService.list(actor, {}).items).toHaveLength(2)
  })

  it('matches active custom fields, ignores switched-off fields, and lets built-in size win', async () => {
    const { bed, actor } = await setupStore()

    bed.catalogService.createField(actor, { name: 'Brand' })
    bed.catalogService.createField(actor, { name: 'Shade No' })
    const material = bed.catalogService.createField(actor, { name: 'Material' })
    bed.catalogService.setFieldActive(actor, {
      productFieldId: material.productFieldId,
      active: false
    })
    bed.catalogService.createField(actor, { name: 'Size' })

    const csvWithBuiltInSize = [
      'product_name,size,unit_code,selling_price,brand,shade_no,Material',
      'Lipstick,4 g,pcs,450.00,Lakme,S12,Wax'
    ].join('\n')

    const preview1 = bed.productImportService.preview(actor, { csvText: csvWithBuiltInSize })
    expect(preview1.errorRowCount).toBe(0)
    expect(preview1.customFields).toEqual(['Brand', 'Shade No'])
    expect(preview1.rows[0]!.variantName).toBe('4 g')
    expect(preview1.rows[0]!.customValues).toEqual([
      { name: 'Brand', value: 'Lakme' },
      { name: 'Shade No', value: 'S12' }
    ])

    bed.productImportService.commit(actor, { csvText: csvWithBuiltInSize })
    const lipstick = bed.productService.get(actor, {
      productId: bed.productService.list(actor, {}).items[0]!.productId
    })
    expect(lipstick.customValues?.map((v) => ({ name: v.name, value: v.value }))).toEqual([
      { name: 'Brand', value: 'Lakme' },
      { name: 'Shade No', value: 'S12' }
    ])
    expect(bed.productService.search(actor, { query: 'S12' }).map((i) => i.name)).toEqual([
      'Lipstick 4 g'
    ])

    const csvWithVariantAndSize = [
      'product_name,variant_name,Size,unit_code,selling_price',
      'Cotton Shirt,Pack of 1,XL,pcs,799.00'
    ].join('\n')

    const preview2 = bed.productImportService.preview(actor, { csvText: csvWithVariantAndSize })
    expect(preview2.errorRowCount).toBe(0)
    expect(preview2.customFields).toEqual(['Size'])
    expect(preview2.rows[0]!.variantName).toBe('Pack of 1')
    expect(preview2.rows[0]!.customValues).toEqual([{ name: 'Size', value: 'XL' }])

    bed.productImportService.commit(actor, { csvText: csvWithVariantAndSize })
    expect(bed.productService.search(actor, { query: 'XL' }).map((i) => i.name)).toEqual([
      'Cotton Shirt Pack of 1'
    ])
  })

  it('refuses pack sizes that disagree on a custom field and values > 80 chars without saving', async () => {
    const { bed, actor } = await setupStore()
    bed.catalogService.createField(actor, { name: 'Brand' })

    const disagreeCsv = [
      'product_name,variant_name,unit_code,selling_price,Brand',
      'Toor Dal,500 g,kg,85.00,Tata',
      'Toor Dal,1 kg,kg,160.00,24 Mantra'
    ].join('\n')

    const preview1 = bed.productImportService.preview(actor, { csvText: disagreeCsv })
    expect(preview1.errorRowCount).toBe(1)
    expect(preview1.rows[1]!.issues).toEqual([
      {
        field: 'Brand',
        message: 'All pack sizes of "Toor Dal" must share the same Brand (differs from row 2)'
      }
    ])
    expect(() => bed.productImportService.commit(actor, { csvText: disagreeCsv })).toThrow()
    expect(bed.productService.list(actor, {}).items).toHaveLength(0)

    const tooLongCsv = [
      'product_name,unit_code,selling_price,Brand',
      `Oats,kg,120.00,${'B'.repeat(81)}`
    ].join('\n')
    const preview2 = bed.productImportService.preview(actor, { csvText: tooLongCsv })
    expect(preview2.errorRowCount).toBe(1)
    expect(preview2.rows[0]!.issues).toEqual([expect.objectContaining({ field: 'Brand' })])
    expect(() => bed.productImportService.commit(actor, { csvText: tooLongCsv })).toThrow()
    expect(bed.productService.list(actor, {}).items).toHaveLength(0)
  })

  it('includes location and active custom fields in template and keeps old-column behaviour', async () => {
    const { bed, actor } = await setupStore()
    bed.catalogService.createField(actor, { name: 'Brand, Main' })
    bed.catalogService.createField(actor, { name: 'Shade "A"' })
    const hidden = bed.catalogService.createField(actor, { name: 'Hidden' })
    bed.catalogService.setFieldActive(actor, {
      productFieldId: hidden.productFieldId,
      active: false
    })

    const template = bed.productImportService.getTemplate(actor)
    const reorderIdx = template.columns.findIndex((c) => c.header === 'reorder_level')
    expect(template.columns[reorderIdx + 1]?.header).toBe('location')
    expect(template.columns.slice(-2).map((c) => c.header)).toEqual(['Brand, Main', 'Shade "A"'])

    const tplPreview = bed.productImportService.preview(actor, { csvText: template.csvText })
    expect(tplPreview.errorRowCount).toBe(0)
    expect(tplPreview.customFields).toEqual(['Brand, Main', 'Shade "A"'])
    expect(tplPreview.rows[0]!.location).toBe('Rack A3')

    const oldCsv = ['product_name,unit_code,selling_price', 'Sugar,kg,48.00'].join('\n')
    const oldPreview = bed.productImportService.preview(actor, { csvText: oldCsv })
    expect(oldPreview.customFields).toBeUndefined()
    expect(oldPreview.rows[0]!.location).toBeUndefined()
    expect(oldPreview.rows[0]!.customValues).toBeUndefined()

    const result = bed.productImportService.commit(actor, { csvText: oldCsv })
    expect(result).toEqual({
      importedRowCount: 1,
      createdProductCount: 1,
      createdVariantCount: 1,
      createdCategoryCount: 0
    })
  })
})
