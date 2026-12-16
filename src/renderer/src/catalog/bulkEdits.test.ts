import { describe, expect, it } from 'vitest'
import type { BulkItemRow } from '@shared/ipc/contract'
import {
  buildChanges,
  errorsFromServer,
  formatChangeSummary,
  isFieldChanged,
  isRowChanged,
  textOf
} from './bulkEdits'

function makeRow(overrides: Partial<BulkItemRow> = {}): BulkItemRow {
  return {
    variantId: 1,
    productId: 10,
    name: 'Toor Dal 1 kg',
    sku: 'ITEM-0001',
    unitCode: 'kg',
    allowsFraction: true,
    categoryId: 1,
    categoryName: 'Staples',
    packSizeCount: 1,
    sellingPriceMinor: 4500,
    mrpMinor: 5000,
    costPriceMinor: 3800,
    reorderLevelMilli: 2000,
    location: 'Rack A1',
    tracksInventory: true,
    ...overrides
  }
}

describe('bulkEdits', () => {
  it('formats stored values with textOf and treats equivalent formatted input as unchanged', () => {
    const row = makeRow()
    expect(textOf(row, 'sellingPriceMinor', 2)).toBe('45.00')
    expect(textOf(row, 'mrpMinor', 2)).toBe('50.00')
    expect(textOf(row, 'costPriceMinor', 2)).toBe('38.00')
    expect(textOf(row, 'reorderLevelMilli', 2)).toBe('2')
    expect(textOf(row, 'location', 2)).toBe('Rack A1')
    expect(textOf(makeRow({ mrpMinor: null, location: null }), 'mrpMinor', 2)).toBe('')
    expect(textOf(makeRow({ mrpMinor: null, location: null }), 'location', 2)).toBe('')

    expect(isFieldChanged(row, 'sellingPriceMinor', '45.00', 2)).toBe(false)
    expect(isFieldChanged(row, 'sellingPriceMinor', '45', 2)).toBe(false)
    expect(isRowChanged(row, { sellingPriceMinor: '45.00' }, undefined, 2)).toBe(false)

    const result = buildChanges([row], { [row.variantId]: { sellingPriceMinor: '45.00' } }, {}, 2)
    expect(result.items).toEqual([])
    expect(result.rowIds).toEqual([])
    expect(result.errors).toEqual({})
  })

  it('clearing the MRP gives null while clearing the selling price is an error', () => {
    const row = makeRow()
    const clearedMrp = buildChanges([row], { [row.variantId]: { mrpMinor: '' } }, {}, 2)
    expect(clearedMrp.errors).toEqual({})
    expect(clearedMrp.items).toEqual([{ variantId: row.variantId, mrpMinor: null }])
    expect(clearedMrp.counts.mrpMinor).toBe(1)

    expect(isFieldChanged(row, 'sellingPriceMinor', '', 2)).toBe(true)
    const clearedPrice = buildChanges([row], { [row.variantId]: { sellingPriceMinor: '' } }, {}, 2)
    expect(clearedPrice.items).toEqual([])
    expect(clearedPrice.errors[row.variantId]?.sellingPriceMinor).toBe('Enter the selling price')
  })

  it('reports selling price above MRP on sellingPriceMinor whether price or MRP changed', () => {
    const row = makeRow({ sellingPriceMinor: 4500, mrpMinor: 5000 })

    const raisedPrice = buildChanges([row], { [row.variantId]: { sellingPriceMinor: '55' } }, {}, 2)
    expect(raisedPrice.errors[row.variantId]?.sellingPriceMinor).toBe(
      "The selling price can't be more than the MRP"
    )

    const loweredMrp = buildChanges([row], { [row.variantId]: { mrpMinor: '40' } }, {}, 2)
    expect(loweredMrp.errors[row.variantId]?.sellingPriceMinor).toBe(
      "The selling price can't be more than the MRP"
    )
  })

  it('enforces whole numbers for pcs and allows decimals for kg', () => {
    const pcsRow = makeRow({ variantId: 1, unitCode: 'pcs', allowsFraction: false })
    const kgRow = makeRow({ variantId: 2, unitCode: 'kg', allowsFraction: true })

    const bad = buildChanges([pcsRow], { 1: { reorderLevelMilli: '2.5' } }, {}, 2)
    expect(bad.errors[1]?.reorderLevelMilli).toBeTruthy()
    expect(bad.items).toEqual([])

    const good = buildChanges([kgRow], { 2: { reorderLevelMilli: '2.5' } }, {}, 2)
    expect(good.errors).toEqual({})
    expect(good.items).toEqual([{ variantId: 2, reorderLevelMilli: 2500 }])
  })

  it('sends a category edit once across 3 pack sizes on the pack size with another edit', () => {
    const v1 = makeRow({ variantId: 11, productId: 50, name: 'Dal 500 g', packSizeCount: 3 })
    const v2 = makeRow({ variantId: 12, productId: 50, name: 'Dal 1 kg', packSizeCount: 3 })
    const v3 = makeRow({ variantId: 13, productId: 50, name: 'Dal 2 kg', packSizeCount: 3 })

    const withOtherEdit = buildChanges([v1, v2, v3], { 12: { location: 'Rack B' } }, { 50: 2 }, 2)
    expect(withOtherEdit.errors).toEqual({})
    expect(withOtherEdit.items).toEqual([{ variantId: 12, location: 'Rack B', categoryId: 2 }])
    expect(withOtherEdit.rowIds).toEqual([12])
    expect(withOtherEdit.counts.categoryId).toBe(1)
    expect(withOtherEdit.counts.location).toBe(1)

    const categoryOnly = buildChanges([v1, v2, v3], {}, { 50: 2 }, 2)
    expect(categoryOnly.items).toEqual([{ variantId: 11, categoryId: 2 }])
    expect(categoryOnly.counts.categoryId).toBe(1)
  })

  it('summarises per-field change counts in plain English', () => {
    const rows = [
      makeRow({ variantId: 1, productId: 1 }),
      makeRow({ variantId: 2, productId: 2 }),
      makeRow({ variantId: 3, productId: 3 })
    ]
    const result = buildChanges(
      rows,
      {
        1: { sellingPriceMinor: '48', mrpMinor: '55' },
        2: { sellingPriceMinor: '49', costPriceMinor: '40', reorderLevelMilli: '5' },
        3: { location: 'Shelf B' }
      },
      { 1: 2 },
      2
    )
    expect(result.counts).toEqual({
      sellingPriceMinor: 2,
      mrpMinor: 1,
      costPriceMinor: 1,
      reorderLevelMilli: 1,
      location: 1,
      categoryId: 1
    })
    expect(formatChangeSummary(result.counts)).toBe(
      '2 selling prices, 1 MRP, 1 cost price, 1 low-stock level, 1 location, 1 category'
    )
  })

  it('maps server errors by item index to variantId and ignores unrelated paths', () => {
    const mapped = errorsFromServer(
      [
        { path: 'items.1.mrpMinor', message: 'Check the MRP' },
        { path: 'items.0', message: 'Archived items cannot be changed.' },
        { path: 'items', message: 'Choose at least one item' },
        { path: 'items.9.mrpMinor', message: 'Missing index' },
        { path: 'other', message: 'Ignored' }
      ],
      [101, 102]
    )
    expect(mapped).toEqual({
      101: { row: 'Archived items cannot be changed.' },
      102: { mrpMinor: 'Check the MRP' }
    })
  })
})
