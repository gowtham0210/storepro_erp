import { describe, expect, it } from 'vitest'
import { formatPackStock, itemStockText, packPiecesText, piecesForPacks } from './packs'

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
})
