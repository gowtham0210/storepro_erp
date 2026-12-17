import { afterEach, describe, expect, it } from 'vitest'
import { createTestLogger } from '../test/helpers'
import { Database } from './database'
import { BASE_TIME, insertBusiness, insertProduct, insertTaxClass } from './dev/builders'
import { checkIntegrity } from './integrity'
import { migrate } from './migrator'
import { migrations } from './migrations'
import { buildPrefixMatchQuery } from './search'
import { fixedClock, useMigratedDb } from './test/testDb'

function migrateOpts(appVersion: string) {
  return {
    appVersion,
    backupDir: null,
    clock: fixedClock,
    logger: createTestLogger()
  }
}

function useV36Db(): () => Database {
  let db: Database | undefined
  afterEach(() => {
    db?.close()
    db = undefined
  })
  return () => {
    if (!db) {
      db = Database.open(':memory:')
      migrate(db, migrations.slice(0, 36), migrateOpts('1.2.2'))
    }
    return db
  }
}

function search(db: Database, input: string): number[] {
  const query = buildPrefixMatchQuery(input)
  if (!query) throw new Error(`Expected non-empty search query for "${input}"`)
  return db
    .all<{ rowid: number }>(
      'SELECT rowid FROM variant_search WHERE variant_search MATCH ? ORDER BY rank, rowid',
      [query]
    )
    .map((r) => r.rowid)
}

function insertField(db: Database, name: string, position: number): number {
  return db.run(
    `INSERT INTO product_fields (name, position, created_at, updated_at)
     VALUES (?, ?, ?, ?)`,
    [name, position, BASE_TIME, BASE_TIME]
  ).lastInsertRowid
}

function setFieldValue(db: Database, productId: number, fieldId: number, value: string): void {
  db.run(
    `INSERT INTO product_field_values (product_id, product_field_id, value)
     VALUES (?, ?, ?)`,
    [productId, fieldId, value]
  )
}

function assertSound(db: Database): void {
  expect(db.all('PRAGMA foreign_key_check')).toEqual([])
  expect(checkIntegrity(db, 'full').ok).toBe(true)
}

describe('migration 0037 (custom_fields)', () => {
  const getV36Db = useV36Db()
  const getDb = useMigratedDb()

  it('preserves every search result and row count when upgrading from v36 to v37', () => {
    const db = getV36Db()
    insertBusiness(db)
    const gst5 = insertTaxClass(db, 'GST 5%', 500)

    const dal = insertProduct(db, {
      name: 'Toor Dal',
      taxClassId: gst5,
      variants: [
        {
          variantName: '500 g',
          sku: 'TOOR-500',
          priceMinor: 85_00,
          barcodes: ['8901000000011', '8901000000012']
        },
        {
          variantName: '1 kg',
          sku: 'TOOR-1KG',
          priceMinor: 160_00,
          barcodes: ['8901000000028']
        }
      ]
    })
    const coffee = insertProduct(db, {
      name: 'Café Crème',
      taxClassId: gst5,
      variants: [
        {
          variantName: '200 g',
          sku: 'CAFE-200',
          priceMinor: 250_00,
          barcodes: ['8901000000035', '8901000000036']
        }
      ]
    })
    const archived = insertProduct(db, {
      name: 'Old Soap',
      taxClassId: gst5,
      variants: [{ sku: 'OLD-SOAP', priceMinor: 30_00, barcodes: ['8901000000042'] }]
    })
    db.run('UPDATE products SET archived_at = ? WHERE product_id = ?', [
      BASE_TIME,
      archived.productId
    ])

    const [toor500, toor1kg] = dal.variantIds as [number, number]
    const cafe200 = coffee.variantIds[0]!
    const oldSoap = archived.variantIds[0]!

    const queries = [
      'too',
      'cafe',
      'café',
      'TOOR-1KG',
      '8901000000012',
      '8901000000036',
      'toor 1k',
      'cafe crem',
      'old'
    ]
    const before = Object.fromEntries(queries.map((q) => [q, search(db, q)]))
    // Which items are found; their order is compared before and after the upgrade below.
    const sorted = Object.fromEntries(
      Object.entries(before).map(([q, ids]) => [q, [...ids].sort((a, b) => a - b)])
    )
    expect(sorted).toEqual({
      too: [toor500, toor1kg],
      cafe: [cafe200],
      café: [cafe200],
      'TOOR-1KG': [toor1kg],
      '8901000000012': [toor500],
      '8901000000036': [cafe200],
      'toor 1k': [toor1kg],
      'cafe crem': [cafe200],
      old: [oldSoap]
    })

    const result = migrate(db, migrations.slice(0, 37), migrateOpts('1.2.3'))
    expect(result.applied).toEqual([37])

    const after = Object.fromEntries(queries.map((q) => [q, search(db, q)]))
    expect(after).toEqual(before)

    const searchRows = db.get<{ n: number }>('SELECT count(*) AS n FROM variant_search')!.n
    const variantRows = db.get<{ n: number }>('SELECT count(*) AS n FROM product_variants')!.n
    expect(searchRows).toBe(variantRows)
    assertSound(db)
  })

  it('keeps every existing search trigger working after upgrading from v36', () => {
    const db = getV36Db()
    insertBusiness(db)
    const gst5 = insertTaxClass(db, 'GST 5%', 500)
    const dal = insertProduct(db, {
      name: 'Toor Dal',
      taxClassId: gst5,
      variants: [{ variantName: '500 g', sku: 'TOOR-500', priceMinor: 85_00 }]
    })
    const v1 = dal.variantIds[0]!

    migrate(db, migrations.slice(0, 37), migrateOpts('1.2.3'))

    // New variant
    const v2 = db.run(
      `INSERT INTO product_variants (product_id, variant_name, sku, unit_code, selling_price_minor,
         created_at, updated_at)
       VALUES (?, '2 kg', 'TOOR-2KG', 'pcs', 31000, ?, ?)`,
      [dal.productId, BASE_TIME, BASE_TIME]
    ).lastInsertRowid
    expect(search(db, 'toor 2k')).toEqual([v2])
    expect(search(db, 'TOOR-2KG')).toEqual([v2])

    // Rename of variant
    expect(search(db, 'toor 2000')).toEqual([])
    db.run("UPDATE product_variants SET variant_name = '2000 g' WHERE variant_id = ?", [v2])
    expect(search(db, 'toor 2000')).toEqual([v2])

    // Rename of product
    expect(search(db, 'dal')).toHaveLength(2)
    db.run("UPDATE products SET name = 'Arhar Split' WHERE product_id = ?", [dal.productId])
    expect(search(db, 'dal')).toEqual([])
    expect(search(db, 'arhar').sort((a, b) => a - b)).toEqual([v1, v2])

    // SKU change
    db.run("UPDATE product_variants SET sku = 'ARHAR-2KG' WHERE variant_id = ?", [v2])
    expect(search(db, 'TOOR-2KG')).toEqual([])
    expect(search(db, 'ARHAR-2KG')).toEqual([v2])

    // Barcode added and removed
    db.run('INSERT INTO barcodes (barcode, variant_id, created_at) VALUES (?, ?, ?)', [
      '8909999999999',
      v2,
      BASE_TIME
    ])
    expect(search(db, '8909999999999')).toEqual([v2])
    db.run("DELETE FROM barcodes WHERE barcode = '8909999999999'")
    expect(search(db, '8909999999999')).toEqual([])
    expect(search(db, 'arhar').sort((a, b) => a - b)).toEqual([v1, v2])

    assertSound(db)
  })

  it('indexes field values across all pack sizes and follows inserts, updates and deletes', () => {
    const db = getDb()
    insertBusiness(db)
    const gst5 = insertTaxClass(db, 'GST 5%', 500)

    const shirt = insertProduct(db, {
      name: 'Shirt',
      taxClassId: gst5,
      variants: [
        { variantName: 'Small', sku: 'SHIRT-S', priceMinor: 799_00 },
        { variantName: 'Large', sku: 'SHIRT-L', priceMinor: 849_00 }
      ]
    })
    insertProduct(db, {
      name: 'Mug',
      taxClassId: gst5,
      variants: [{ sku: 'MUG-1', priceMinor: 199_00 }]
    })
    const [small, large] = shirt.variantIds as [number, number]

    const brand = insertField(db, 'Brand', 1)
    const material = insertField(db, 'Material', 2)

    setFieldValue(db, shirt.productId, brand, 'Raymond')
    expect(search(db, 'ray')).toEqual([small, large])
    expect(search(db, 'shirt ray')).toEqual([small, large])

    db.run(
      "UPDATE product_field_values SET value = 'Arrow' WHERE product_id = ? AND product_field_id = ?",
      [shirt.productId, brand]
    )
    expect(search(db, 'ray')).toEqual([])
    expect(search(db, 'arr')).toEqual([small, large])

    setFieldValue(db, shirt.productId, material, 'Cotton')
    expect(search(db, 'arr')).toEqual([small, large])
    expect(search(db, 'cot')).toEqual([small, large])
    expect(search(db, 'arr cot')).toEqual([small, large])

    db.run('DELETE FROM product_field_values WHERE product_id = ? AND product_field_id = ?', [
      shirt.productId,
      brand
    ])
    expect(search(db, 'arr')).toEqual([])
    expect(search(db, 'cot')).toEqual([small, large])

    db.run('DELETE FROM product_field_values WHERE product_id = ? AND product_field_id = ?', [
      shirt.productId,
      material
    ])
    expect(search(db, 'cot')).toEqual([])
    expect(search(db, 'shirt')).toEqual([small, large])

    assertSound(db)
  })

  it('hides archived fields from search and restores them when unarchived', () => {
    const db = getDb()
    insertBusiness(db)
    const gst5 = insertTaxClass(db, 'GST 5%', 500)

    const shirt = insertProduct(db, {
      name: 'Shirt',
      taxClassId: gst5,
      variants: [
        { variantName: 'Small', sku: 'SHIRT-S', priceMinor: 799_00 },
        { variantName: 'Large', sku: 'SHIRT-L', priceMinor: 849_00 }
      ]
    })
    const trousers = insertProduct(db, {
      name: 'Trousers',
      taxClassId: gst5,
      variants: [{ sku: 'TRS-1', priceMinor: 1299_00 }]
    })
    const [small, large] = shirt.variantIds as [number, number]
    const trs = trousers.variantIds[0]!

    const brand = insertField(db, 'Brand', 1)
    const fabric = insertField(db, 'Fabric', 2)

    setFieldValue(db, shirt.productId, brand, 'Raymond')
    setFieldValue(db, shirt.productId, fabric, 'Linen')
    setFieldValue(db, trousers.productId, fabric, 'Denim')

    expect(search(db, 'ray')).toEqual([small, large])
    expect(search(db, 'lin')).toEqual([small, large])
    expect(search(db, 'den')).toEqual([trs])

    db.run('UPDATE product_fields SET archived_at = ? WHERE product_field_id = ?', [
      BASE_TIME,
      brand
    ])
    expect(search(db, 'ray')).toEqual([])
    expect(search(db, 'lin')).toEqual([small, large])
    expect(search(db, 'den')).toEqual([trs])
    expect(
      db.get(
        'SELECT value FROM product_field_values WHERE product_id = ? AND product_field_id = ?',
        [shirt.productId, brand]
      )
    ).toEqual({ value: 'Raymond' })

    // Unarchiving brings the field's values back into search.
    db.run('UPDATE product_fields SET archived_at = NULL WHERE product_field_id = ?', [brand])
    expect(search(db, 'ray')).toEqual([small, large])
    expect(search(db, 'lin')).toEqual([small, large])
    expect(search(db, 'den')).toEqual([trs])

    // Renaming a field changes nothing in search.
    db.run("UPDATE product_fields SET name = 'Label' WHERE product_field_id = ?", [brand])
    expect(search(db, 'ray')).toEqual([small, large])
    expect(search(db, 'lab')).toEqual([])

    assertSound(db)
  })

  it('enforces field and value constraints', () => {
    const db = getDb()
    insertBusiness(db)
    const gst5 = insertTaxClass(db, 'GST 5%', 500)
    const { productId } = insertProduct(db, {
      name: 'Shirt',
      taxClassId: gst5,
      variants: [{ sku: 'SHIRT-1', priceMinor: 799_00 }]
    })

    const brand = insertField(db, 'Brand', 1)

    // Field name and position checks
    expect(() => insertField(db, '', 2)).toThrow(/CHECK/)
    expect(() => insertField(db, '   ', 2)).toThrow(/CHECK/)
    expect(() => insertField(db, 'A'.repeat(31), 2)).toThrow(/CHECK/)
    expect(() => insertField(db, 'brand', 2)).toThrow(/UNIQUE/)
    expect(() => insertField(db, 'Color', 0)).toThrow(/CHECK/)
    expect(() => insertField(db, 'A'.repeat(30), 2)).not.toThrow()

    // Value length and foreign key checks
    expect(() => setFieldValue(db, productId, brand, '')).toThrow(/CHECK/)
    expect(() => setFieldValue(db, productId, brand, '   ')).toThrow(/CHECK/)
    expect(() => setFieldValue(db, productId, brand, 'A'.repeat(81))).toThrow(/CHECK/)
    expect(() => setFieldValue(db, productId, 9999, 'Raymond')).toThrow(/FOREIGN KEY/)
    expect(() => setFieldValue(db, 9999, brand, 'Raymond')).toThrow(/FOREIGN KEY/)
    expect(() => setFieldValue(db, productId, brand, 'A'.repeat(80))).not.toThrow()

    assertSound(db)
  })
})
