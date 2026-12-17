import { describe, expect, it } from 'vitest'
import type { StockListItem } from './ipc/contract'
import {
  alsoSoldAsText,
  findPackByCode,
  formatPackStock,
  itemStockText,
  largestPackText,
  movementPackText,
  packFoundCountText,
  packPiecesText,
  packSizesText,
  piecesForPacks
} from './packs'

describe('packs', () => {
  it('converts packs to pieces with BigInt integer arithmetic', () => {
    expect(piecesForPacks(5000, 12_000)).toBe(60_000)
    expect(piecesForPacks(2000, 2500)).toBe(5000)
    expect(piecesForPacks(0, 12_000)).toBe(0)
    expect(piecesForPacks(-2000, 12_000)).toBe(-24_000)
    // Exceeds Number.MAX_SAFE_INTEGER before dividing by 1000, but fits safely after.
    expect(piecesForPacks(100_000_000, 100_000_000)).toBe(10_000_000_000_000)
  })

  it('rejects non-integer inputs in piecesForPacks', () => {
    expect(() => piecesForPacks(1.5, 12_000)).toThrow(RangeError)
    expect(() => piecesForPacks(5000, 12.5)).toThrow(RangeError)
  })

  it('formats combined pack stock for all stock ranges', () => {
    expect(
      formatPackStock({
        stockMilli: 45_000,
        factorMilli: 12_000,
        packUnit: 'box',
        stockUnit: 'pcs'
      })
    ).toBe('3 box + 9 pcs')
    expect(
      formatPackStock({
        stockMilli: 60_000,
        factorMilli: 12_000,
        packUnit: 'box',
        stockUnit: 'pcs'
      })
    ).toBe('5 box')
    expect(
      formatPackStock({ stockMilli: 9000, factorMilli: 12_000, packUnit: 'box', stockUnit: 'pcs' })
    ).toBe('9 pcs')
    expect(
      formatPackStock({ stockMilli: 0, factorMilli: 12_000, packUnit: 'box', stockUnit: 'pcs' })
    ).toBe('0 pcs')
    expect(
      formatPackStock({ stockMilli: -9000, factorMilli: 12_000, packUnit: 'box', stockUnit: 'pcs' })
    ).toBe('-9 pcs')
    expect(
      formatPackStock({
        stockMilli: -15_000,
        factorMilli: 12_000,
        packUnit: 'box',
        stockUnit: 'pcs'
      })
    ).toBe('-15 pcs')
  })

  it('formats fractional remainders and fractional factors cleanly', () => {
    expect(
      formatPackStock({ stockMilli: 5500, factorMilli: 2500, packUnit: 'bag', stockUnit: 'kg' })
    ).toBe('2 bag + 0.5 kg')
    expect(
      formatPackStock({ stockMilli: 500, factorMilli: 2500, packUnit: 'bag', stockUnit: 'kg' })
    ).toBe('0.5 kg')
  })

  it('formats ItemLookup stock text for linked, normal and untracked items', () => {
    expect(
      itemStockText({
        onHandMilli: 3000,
        unitCode: 'box',
        packStock: {
          stockVariantId: 1,
          stockName: 'Piece',
          stockUnitCode: 'pcs',
          factorMilli: 12_000,
          stockOnHandMilli: 45_000,
          stockReorderLevelMilli: null
        }
      })
    ).toBe('3 box + 9 pcs')
    expect(
      itemStockText({
        onHandMilli: 0,
        unitCode: 'box',
        packStock: {
          stockVariantId: 1,
          stockName: 'Piece',
          stockUnitCode: 'pcs',
          factorMilli: 12_000,
          stockOnHandMilli: 9000,
          stockReorderLevelMilli: null
        }
      })
    ).toBe('9 pcs')
    expect(itemStockText({ onHandMilli: 20_000, unitCode: 'pcs' })).toBe('20 pcs')
    expect(itemStockText({ onHandMilli: 2500, unitCode: 'kg' })).toBe('2.5 kg')
    expect(itemStockText({ onHandMilli: null, unitCode: 'pcs' })).toBeNull()
  })

  it('formats pack quantity in pieces of the smaller pack', () => {
    expect(packPiecesText(5000, { factorMilli: 12_000, stockUnitCode: 'pcs' })).toBe('= 60 pcs')
    expect(packPiecesText(2000, { factorMilli: 2500, stockUnitCode: 'kg' })).toBe('= 5 kg')
    expect(packPiecesText(1500, { factorMilli: 5000, stockUnitCode: 'kg' })).toBe('= 7.5 kg')
    expect(packPiecesText(0, { factorMilli: 12_000, stockUnitCode: 'pcs' })).toBe('= 0 pcs')
  })

  it('formats largest pack text when at least one whole first pack can be made', () => {
    expect(largestPackText(79_000, 'pcs', [{ unitCode: 'box', factorMilli: 12_000 }])).toBe(
      '6 box + 7 pcs'
    )
    expect(largestPackText(72_000, 'pcs', [{ unitCode: 'box', factorMilli: 12_000 }])).toBe('6 box')
    expect(largestPackText(12_000, 'pcs', [{ unitCode: 'box', factorMilli: 12_000 }])).toBe('1 box')
    expect(largestPackText(11_000, 'pcs', [{ unitCode: 'box', factorMilli: 12_000 }])).toBeNull()
    expect(largestPackText(0, 'pcs', [{ unitCode: 'box', factorMilli: 12_000 }])).toBeNull()
    expect(largestPackText(-12_000, 'pcs', [{ unitCode: 'box', factorMilli: 12_000 }])).toBeNull()
    expect(largestPackText(79_000, 'pcs', [])).toBeNull()
    expect(largestPackText(79_000, 'pcs', undefined)).toBeNull()
    expect(largestPackText(79_000, 'pcs', null)).toBeNull()

    // Always checks the first pack in the sorted list, even if a smaller pack fits.
    const sorted = [
      { unitCode: 'case', factorMilli: 144_000 },
      { unitCode: 'box', factorMilli: 12_000 }
    ]
    expect(largestPackText(79_000, 'pcs', sorted)).toBeNull()
    expect(largestPackText(150_000, 'pcs', sorted)).toBe('1 case + 6 pcs')

    // Fractional factors work with exact integer math.
    expect(largestPackText(5500, 'kg', [{ unitCode: 'bag', factorMilli: 2500 }])).toBe(
      '2 bag + 0.5 kg'
    )
    expect(largestPackText(2000, 'kg', [{ unitCode: 'bag', factorMilli: 2500 }])).toBeNull()

    expect(() => largestPackText(1.5, 'pcs', [{ unitCode: 'box', factorMilli: 12_000 }])).toThrow(
      RangeError
    )
  })

  it('formats "Also sold as" and pack conversion summaries', () => {
    expect(alsoSoldAsText('pcs', undefined)).toBeNull()
    expect(alsoSoldAsText('pcs', [])).toBeNull()
    expect(alsoSoldAsText('pcs', [{ name: 'Box', factorMilli: 12_000 }])).toBe(
      'Also sold as Box (12 pcs)'
    )
    expect(
      alsoSoldAsText('pcs', [
        { name: 'Carton', factorMilli: 144_000 },
        { name: 'Box', factorMilli: 12_000 }
      ])
    ).toBe('Also sold as Carton (144 pcs), Box (12 pcs)')

    expect(packSizesText('pcs', undefined)).toBeNull()
    expect(packSizesText('pcs', [])).toBeNull()
    expect(packSizesText('pcs', [{ name: 'Box', factorMilli: 12_000 }])).toBe('1 Box = 12 pcs')
    expect(
      packSizesText('pcs', [
        { name: 'Carton', factorMilli: 144_000 },
        { name: 'Box', factorMilli: 12_000 }
      ])
    ).toBe('1 Carton = 144 pcs, 1 Box = 12 pcs')

    expect(packFoundCountText('pcs', { name: 'Box', factorMilli: 12_000 })).toBe(
      'Box found. Count in pcs: 1 Box = 12 pcs.'
    )
  })

  it('finds a stock row by linked pack barcode or case-insensitive SKU', () => {
    const piece = {
      variantId: 1,
      packs: [
        {
          variantId: 2,
          name: 'Box',
          sku: 'BISC-BOX',
          barcodes: ['8901000000099'],
          unitCode: 'box',
          factorMilli: 12_000
        }
      ]
    }
    const plain: Pick<StockListItem, 'variantId' | 'packs'> = { variantId: 3 }

    expect(findPackByCode([piece, plain], '')).toBeNull()
    expect(findPackByCode([piece, plain], '   ')).toBeNull()
    expect(findPackByCode([piece, plain], '8901000000099')?.pack.variantId).toBe(2)
    expect(findPackByCode([piece, plain], 'bisc-box')?.item.variantId).toBe(1)
    expect(findPackByCode([piece, plain], 'BISC-BOX')?.pack.name).toBe('Box')
    expect(findPackByCode([piece, plain], 'OTHER')).toBeNull()
  })

  it('formats movement pack text without sign and includes name only when it differs', () => {
    expect(movementPackText({ name: 'Box', unitCode: 'box', quantityMilli: -1000 })).toBe('1 box')
    expect(movementPackText({ name: 'BOX', unitCode: 'box', quantityMilli: 2000 })).toBe('2 box')
    expect(movementPackText({ name: 'Family Pack', unitCode: 'box', quantityMilli: -3000 })).toBe(
      'Family Pack · 3 box'
    )
  })
})
