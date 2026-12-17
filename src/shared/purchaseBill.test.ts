import { describe, expect, it } from 'vitest'
import { MAX_PURCHASE_ROUND_OFF_MINOR, purchaseBillTotals, purchaseGstMinor } from './purchaseBill'

describe('purchaseGstMinor', () => {
  it('returns 0 when rate is null or zero', () => {
    expect(purchaseGstMinor(10_000, null)).toBe(0)
    expect(purchaseGstMinor(10_000, 0)).toBe(0)
    expect(purchaseGstMinor(0, 1800)).toBe(0)
  })

  it('rounds half-up for a table of awkward amounts, matching the SQL view formula', () => {
    // [goodsMinor, rateBp, expectedGstMinor]
    const cases: readonly [number, number, number][] = [
      [10_000, 1800, 1800], // ₹100.00 at 18% -> ₹18.00
      [5, 1000, 1], // 0.5000 paise -> rounds up to 1
      [4, 1000, 0], // 0.4000 paise -> rounds down to 0
      [100, 50, 1], // ₹1.00 at 0.5% = 0.5 paise -> 1
      [99, 50, 0], // ₹0.99 at 0.5% = 0.495 paise -> 0
      [333, 250, 8], // 8.325 paise -> 8
      [334, 250, 8], // 8.350 paise -> 8
      [340, 250, 9], // 8.500 paise -> 9
      [1010, 500, 51], // 50.500 paise -> 51
      [1009, 500, 50], // 50.450 paise -> 50
      [1999, 500, 100], // 99.950 paise -> 100
      [1, 5000, 1], // 0.5000 paise -> 1
      [1, 4999, 0], // 0.4999 paise -> 0
      [27_550, 1200, 3306], // exact
      [27_555, 1200, 3307], // 3306.6 -> 3307
      [27_554, 1200, 3306], // 3306.48 -> 3306
      [99_999, 2800, 28_000], // 27999.72 -> 28000
      [123_456, 300, 3704] // 3703.68 -> 3704
    ]
    for (const [goodsMinor, rateBp, expected] of cases) {
      expect(purchaseGstMinor(goodsMinor, rateBp)).toBe(expected)
      // Matches SQLite integer division (goods_minor * gst_rate_bp + 5000) / 10000
      const sqlEquivalent = Number((BigInt(goodsMinor) * BigInt(rateBp) + 5000n) / 10_000n)
      expect(purchaseGstMinor(goodsMinor, rateBp)).toBe(sqlEquivalent)
    }
  })

  it('stays exact when goodsMinor * rateBp exceeds Number.MAX_SAFE_INTEGER', () => {
    // 1_000_000 * 1_000_000_000 = 1e15 (max allowed line goods); * 1805 = 1.805e18 > MAX_SAFE_INTEGER
    const largeGoods = 1_000_000_000_000_000
    expect(purchaseGstMinor(largeGoods, 1805)).toBe(180_500_000_000_000)

    const awkwardLarge = 900_719_925_474_099
    expect(purchaseGstMinor(awkwardLarge, 1805)).toBe(162_579_946_548_075)
  })

  it('rejects negative or non-integer inputs', () => {
    expect(() => purchaseGstMinor(-1, 500)).toThrow()
    expect(() => purchaseGstMinor(10.5, 500)).toThrow()
    expect(() => purchaseGstMinor(100, -1)).toThrow()
    expect(() => purchaseGstMinor(100, 5.5)).toThrow()
  })
})

describe('purchaseBillTotals', () => {
  it('defines the ₹10.00 round-off limit', () => {
    expect(MAX_PURCHASE_ROUND_OFF_MINOR).toBe(1000)
  })

  it('adds goods, per-line GST and round-off, counting lines without a rate', () => {
    expect(
      purchaseBillTotals(
        [
          { goodsMinor: 10_000, rateBp: 1800 },
          { goodsMinor: 20_000, rateBp: 500 },
          { goodsMinor: 5_000, rateBp: null },
          { goodsMinor: 3_000, rateBp: null }
        ],
        -40
      )
    ).toEqual({
      goodsMinor: 38_000,
      gstMinor: 2800,
      roundOffMinor: -40,
      totalMinor: 40_760,
      gstMissingLines: 2
    })
  })

  it('defaults roundOffMinor to 0 and handles empty lines', () => {
    expect(purchaseBillTotals([{ goodsMinor: 10_000, rateBp: 1800 }])).toEqual({
      goodsMinor: 10_000,
      gstMinor: 1800,
      roundOffMinor: 0,
      totalMinor: 11_800,
      gstMissingLines: 0
    })
    expect(purchaseBillTotals([])).toEqual({
      goodsMinor: 0,
      gstMinor: 0,
      roundOffMinor: 0,
      totalMinor: 0,
      gstMissingLines: 0
    })
    expect(() => purchaseBillTotals([], 1.5)).toThrow()
  })
})
