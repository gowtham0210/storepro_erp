import { beforeEach, describe, expect, it } from 'vitest'
import type { Database } from './database'
import { BASE_TIME, insertBusiness, insertProduct, insertTaxClass } from './dev/builders'
import { useMigratedDb } from './test/testDb'

/** M10-14: the offers table (migration 0017). */
describe('offer schema (M10-14)', () => {
  const getDb = useMigratedDb()
  let db: Database
  let productId: number

  const addOffer = (
    spec: {
      name?: string
      kind?: string
      value?: number
      product?: number | null
      category?: number | null
      from?: string
      to?: string
    } = {}
  ): number =>
    db.run(
      `INSERT INTO offers (name, kind, value, product_id, category_id, valid_from, valid_to, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        spec.name ?? 'Diwali',
        spec.kind ?? 'percent',
        spec.value ?? 1000,
        spec.product === undefined ? productId : spec.product,
        spec.category ?? null,
        spec.from ?? '2026-11-01',
        spec.to ?? '2026-11-10',
        BASE_TIME,
        BASE_TIME
      ]
    ).lastInsertRowid

  beforeEach(() => {
    db = getDb()
    insertBusiness(db)
    productId = insertProduct(db, {
      name: 'Ponni Rice 5 kg',
      taxClassId: insertTaxClass(db, 'GST 5%', 500),
      variants: [{ sku: 'RICE', priceMinor: 320_00 }]
    }).productId
  })

  it('stores an offer on a product', () => {
    addOffer()
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM offers')?.n).toBe(1)
  })

  it('needs exactly one of a product or a category', () => {
    expect(() => addOffer({ product: null, category: null })).toThrow()
    const categoryId = db.run(
      'INSERT INTO categories (name, created_at, updated_at) VALUES (?, ?, ?)',
      ['Grocery', BASE_TIME, BASE_TIME]
    ).lastInsertRowid
    expect(() => addOffer({ category: categoryId })).toThrow()
    expect(() => addOffer({ product: null, category: categoryId })).not.toThrow()
  })

  it('refuses a percentage over 100%, an amount of zero and a name used twice', () => {
    expect(() => addOffer({ value: 10_001 })).toThrow()
    expect(() => addOffer({ kind: 'amount', value: 0 })).toThrow()
    addOffer()
    expect(() => addOffer({ name: 'DIWALI' })).toThrow()
  })

  it('refuses days that are not real or out of order', () => {
    expect(() => addOffer({ from: '2026-02-30' })).toThrow()
    expect(() => addOffer({ from: '2026-11-10', to: '2026-11-01' })).toThrow()
  })

  it('lets a sale line say which offer it was sold with', () => {
    const columns = db.all<{ name: string }>('PRAGMA table_info(sale_items)').map((c) => c.name)
    expect(columns).toEqual(
      expect.arrayContaining(['offer_id', 'offer_name', 'offer_saving_minor'])
    )
  })
})
