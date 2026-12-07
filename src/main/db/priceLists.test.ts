import { beforeEach, describe, expect, it } from 'vitest'
import type { Database } from './database'
import {
  BASE_TIME,
  insertBusiness,
  insertCustomer,
  insertProduct,
  insertTaxClass
} from './dev/builders'
import { useMigratedDb } from './test/testDb'

interface ListRow {
  price_list_id: number
  name: string
  is_standard: number
}

/** M10-08: the price list tables (migration 0015). */
describe('price list schema (M10-08)', () => {
  const getDb = useMigratedDb()
  let db: Database
  let rice: number
  let meena: number

  const addList = (name: string): number =>
    db.run('INSERT INTO price_lists (name, created_at, updated_at) VALUES (?, ?, ?)', [
      name,
      BASE_TIME,
      BASE_TIME
    ]).lastInsertRowid

  const addPrice = (
    listId: number,
    spec: { price?: number; minQty?: number; from?: string | null; to?: string | null } = {}
  ): number =>
    db.run(
      `INSERT INTO price_list_items
         (price_list_id, variant_id, price_minor, min_quantity_milli, valid_from, valid_to, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        listId,
        rice,
        spec.price ?? 300_00,
        spec.minQty ?? 0,
        spec.from ?? null,
        spec.to ?? null,
        BASE_TIME,
        BASE_TIME
      ]
    ).lastInsertRowid

  beforeEach(() => {
    db = getDb()
    insertBusiness(db)
    const tax = insertTaxClass(db, 'GST 5%', 500)
    rice = insertProduct(db, {
      name: 'Ponni Rice 5 kg',
      taxClassId: tax,
      variants: [{ sku: 'RICE', priceMinor: 320_00 }]
    }).variantIds[0]!
    meena = insertCustomer(db, 'Meena Stores')
  })

  it('starts with one Standard list and customers on no list', () => {
    const lists = db.all<ListRow>('SELECT * FROM price_lists')
    expect(lists).toHaveLength(1)
    expect(lists[0]).toMatchObject({ name: 'Standard', is_standard: 1 })
    expect(
      db.get<{ price_list_id: number | null }>(
        'SELECT price_list_id FROM customers WHERE customer_id = ?',
        [meena]
      )?.price_list_id
    ).toBeNull()
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM price_list_items')?.n).toBe(0)
  })

  it('allows only one Standard list and never archives it', () => {
    expect(() =>
      db.run(
        'INSERT INTO price_lists (name, is_standard, created_at, updated_at) VALUES (?, 1, ?, ?)',
        ['Another', BASE_TIME, BASE_TIME]
      )
    ).toThrow(/UNIQUE/)
    expect(() =>
      db.run('UPDATE price_lists SET archived_at = ? WHERE is_standard = 1', [BASE_TIME])
    ).toThrow(/CHECK/)
  })

  it('keeps list names unique, ignoring case', () => {
    addList('Wholesale')
    expect(() => addList('wholesale')).toThrow(/UNIQUE/)
    expect(() => addList('   ')).toThrow(/CHECK/)
  })

  it('lets a customer have a list, and stops a list in use from being deleted', () => {
    const wholesale = addList('Wholesale')
    db.run('UPDATE customers SET price_list_id = ? WHERE customer_id = ?', [wholesale, meena])
    expect(() => db.run('DELETE FROM price_lists WHERE price_list_id = ?', [wholesale])).toThrow(
      /FOREIGN KEY/
    )
    expect(() =>
      db.run('UPDATE customers SET price_list_id = 999 WHERE customer_id = ?', [meena])
    ).toThrow(/FOREIGN KEY/)
  })

  it('holds quantity prices and dated prices, and refuses nonsense', () => {
    const wholesale = addList('Wholesale')
    addPrice(wholesale, { price: 300_00 })
    addPrice(wholesale, { price: 290_00, minQty: 10_000 })
    addPrice(wholesale, { price: 280_00, from: '2026-12-25', to: '2026-12-31' })
    expect(db.get<{ n: number }>('SELECT COUNT(*) AS n FROM price_list_items')?.n).toBe(3)

    expect(() => addPrice(wholesale, { price: -1 })).toThrow(/CHECK/)
    expect(() => addPrice(wholesale, { minQty: -1, from: '2026-01-01' })).toThrow(/CHECK/)
    expect(() => addPrice(wholesale, { from: '2026-13-40' })).toThrow(/CHECK/)
    // The last day cannot come before the first.
    expect(() => addPrice(wholesale, { from: '2026-12-31', to: '2026-12-25' })).toThrow(/CHECK/)
  })

  it('refuses the same price rule twice, but allows it again once the first is archived', () => {
    const wholesale = addList('Wholesale')
    const first = addPrice(wholesale, { price: 300_00, minQty: 10_000 })
    expect(() => addPrice(wholesale, { price: 295_00, minQty: 10_000 })).toThrow(/UNIQUE/)
    // A different quantity or window is a different rule.
    addPrice(wholesale, { price: 295_00, minQty: 20_000 })
    addPrice(wholesale, { price: 295_00, minQty: 10_000, from: '2027-01-01' })
    db.run('UPDATE price_list_items SET archived_at = ? WHERE price_list_item_id = ?', [
      BASE_TIME,
      first
    ])
    addPrice(wholesale, { price: 295_00, minQty: 10_000 })
  })

  it('refuses a price for goods that do not exist', () => {
    expect(() =>
      db.run(
        `INSERT INTO price_list_items (price_list_id, variant_id, price_minor, created_at, updated_at)
         VALUES (1, 9999, 100, ?, ?)`,
        [BASE_TIME, BASE_TIME]
      )
    ).toThrow(/FOREIGN KEY/)
  })
})
