import { describe, expect, it } from 'vitest'
import { multiplyByQuantity } from './money'
import {
  MAX_PURCHASE_ROUND_OFF_MINOR,
  purchaseBillTotals,
  purchaseGstMinor,
  supplierReturnCredits,
  type SupplierReturnBill,
  type SupplierReturnBillLine
} from './purchaseBill'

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

describe('supplierReturnCredits', () => {
  const line = (overrides: Partial<SupplierReturnBillLine> = {}): SupplierReturnBillLine => ({
    goodsReceiptItemId: 1,
    receivedMilli: 1_000,
    returnedMilli: 0,
    unitCostMinor: 10_000,
    gstRateBp: 1800,
    creditedGoodsMinor: 0,
    creditedGstMinor: 0,
    ...overrides
  })

  it('keeps older bills (includesGst false) at cost x quantity with zero GST', () => {
    const bill: SupplierReturnBill = {
      totalMinor: 20_000,
      includesGst: false,
      creditedMinor: 0,
      lines: [line({ receivedMilli: 2_000, unitCostMinor: 10_000, gstRateBp: 1800 })]
    }
    expect(supplierReturnCredits(bill, new Map([[1, 1_000]]))).toEqual([
      { goodsReceiptItemId: 1, goodsMinor: 10_000, gstMinor: 0, creditMinor: 10_000 }
    ])
    expect(supplierReturnCredits(bill, new Map([[1, 2_000]]))).toEqual([
      { goodsReceiptItemId: 1, goodsMinor: 20_000, gstMinor: 0, creditMinor: 20_000 }
    ])
  })

  it('credits goods + GST on a full return and settles +0.40 and -0.40 round-off on finish', () => {
    const baseLine = line()
    expect(
      supplierReturnCredits(
        { totalMinor: 11_800, includesGst: true, creditedMinor: 0, lines: [baseLine] },
        new Map([[1, 1_000]])
      )
    ).toEqual([{ goodsReceiptItemId: 1, goodsMinor: 10_000, gstMinor: 1800, creditMinor: 11_800 }])

    expect(
      supplierReturnCredits(
        { totalMinor: 11_840, includesGst: true, creditedMinor: 0, lines: [baseLine] },
        new Map([[1, 1_000]])
      )
    ).toEqual([{ goodsReceiptItemId: 1, goodsMinor: 10_000, gstMinor: 1800, creditMinor: 11_840 }])

    expect(
      supplierReturnCredits(
        { totalMinor: 11_760, includesGst: true, creditedMinor: 0, lines: [baseLine] },
        new Map([[1, 1_000]])
      )
    ).toEqual([{ goodsReceiptItemId: 1, goodsMinor: 10_000, gstMinor: 1800, creditMinor: 11_760 }])
  })

  it('never drops creditMinor below 0 when negative round-off exceeds the last line', () => {
    const bill: SupplierReturnBill = {
      totalMinor: 9_950,
      includesGst: true,
      creditedMinor: 10_000,
      lines: [
        line({
          goodsReceiptItemId: 1,
          receivedMilli: 1_000,
          returnedMilli: 1_000,
          unitCostMinor: 10_000,
          gstRateBp: 0,
          creditedGoodsMinor: 10_000
        }),
        line({ goodsReceiptItemId: 2, receivedMilli: 1_000, unitCostMinor: 50, gstRateBp: 0 })
      ]
    }
    expect(supplierReturnCredits(bill, new Map([[2, 1_000]]))).toEqual([
      { goodsReceiptItemId: 2, goodsMinor: 50, gstMinor: 0, creditMinor: 0 }
    ])
  })

  it('sums three part returns of awkward prices and fractions without leaving paise', () => {
    // 3 x ₹33.33 at 18% -> goods 9999, GST 1800, total 11799
    let l1 = line({ receivedMilli: 3_000, unitCostMinor: 3_333, gstRateBp: 1800 })
    const parts18: number[] = []
    let credited = 0
    for (let i = 0; i < 3; i++) {
      const [res] = supplierReturnCredits(
        { totalMinor: 11_799, includesGst: true, creditedMinor: credited, lines: [l1] },
        new Map([[1, 1_000]])
      )
      parts18.push(res!.creditMinor)
      credited += res!.creditMinor
      l1 = {
        ...l1,
        returnedMilli: l1.returnedMilli + 1_000,
        creditedGoodsMinor: l1.creditedGoodsMinor + res!.goodsMinor,
        creditedGstMinor: l1.creditedGstMinor + res!.gstMinor
      }
    }
    expect(parts18).toEqual([3_933, 3_933, 3_933])
    expect(credited).toBe(11_799)

    // 3 x ₹33.33 at 5% -> goods 9999, GST 500 (167 + 167 + 166)
    let l2 = line({ receivedMilli: 3_000, unitCostMinor: 3_333, gstRateBp: 500 })
    const gst5: number[] = []
    credited = 0
    for (let i = 0; i < 3; i++) {
      const [res] = supplierReturnCredits(
        { totalMinor: 10_499, includesGst: true, creditedMinor: credited, lines: [l2] },
        new Map([[1, 1_000]])
      )
      gst5.push(res!.gstMinor)
      credited += res!.creditMinor
      l2 = {
        ...l2,
        returnedMilli: l2.returnedMilli + 1_000,
        creditedGoodsMinor: l2.creditedGoodsMinor + res!.goodsMinor,
        creditedGstMinor: l2.creditedGstMinor + res!.gstMinor
      }
    }
    expect(gst5).toEqual([167, 167, 166])
    expect(credited).toBe(10_499)

    // Fractional split 0.333 + 0.333 + 0.334 kg of ₹100.00 at 18%
    let l3 = line({ receivedMilli: 1_000, unitCostMinor: 10_000, gstRateBp: 1800 })
    const fracGst: number[] = []
    credited = 0
    for (const qty of [333, 333, 334]) {
      const [res] = supplierReturnCredits(
        { totalMinor: 11_800, includesGst: true, creditedMinor: credited, lines: [l3] },
        new Map([[1, qty]])
      )
      fracGst.push(res!.gstMinor)
      credited += res!.creditMinor
      l3 = {
        ...l3,
        returnedMilli: l3.returnedMilli + qty,
        creditedGoodsMinor: l3.creditedGoodsMinor + res!.goodsMinor,
        creditedGstMinor: l3.creditedGstMinor + res!.gstMinor
      }
    }
    expect(fracGst).toEqual([599, 599, 602])
    expect(credited).toBe(11_800)
  })

  it('caps intermediate goods and GST to what is left on the line', () => {
    // 1.000 kg at ₹1.02 (102 paise) at 18% -> whole goods 102, GST 18
    // Three 0.250 splits round up to 26 goods each (78); the 0.249 split would round to 25 > 24 left
    let current = line({ receivedMilli: 1_000, unitCostMinor: 102, gstRateBp: 1800 })
    let credited = 0
    for (const qty of [250, 250, 250]) {
      const [res] = supplierReturnCredits(
        { totalMinor: 120, includesGst: true, creditedMinor: credited, lines: [current] },
        new Map([[1, qty]])
      )
      credited += res!.creditMinor
      current = {
        ...current,
        returnedMilli: current.returnedMilli + qty,
        creditedGoodsMinor: current.creditedGoodsMinor + res!.goodsMinor,
        creditedGstMinor: current.creditedGstMinor + res!.gstMinor
      }
    }
    expect(current.creditedGoodsMinor).toBe(78)
    const [fourth] = supplierReturnCredits(
      { totalMinor: 120, includesGst: true, creditedMinor: credited, lines: [current] },
      new Map([[1, 249]])
    )
    expect(fourth!.goodsMinor).toBe(24)
    // Each of the three gave back 5 of the 18, so 3 is left; its own share would round to 4.
    expect(fourth!.gstMinor).toBe(3)
  })

  it('gives the bill round-off to the last chosen line when multiple lines finish the bill', () => {
    const bill: SupplierReturnBill = {
      totalMinor: 17_440,
      includesGst: true,
      creditedMinor: 0,
      lines: [
        line({ goodsReceiptItemId: 1, unitCostMinor: 10_000, gstRateBp: 1800 }),
        line({ goodsReceiptItemId: 2, unitCostMinor: 5_000, gstRateBp: 1200 })
      ]
    }
    expect(
      supplierReturnCredits(
        bill,
        new Map([
          [1, 1_000],
          [2, 1_000]
        ])
      )
    ).toEqual([
      { goodsReceiptItemId: 1, goodsMinor: 10_000, gstMinor: 1800, creditMinor: 11_800 },
      { goodsReceiptItemId: 2, goodsMinor: 5_000, gstMinor: 600, creditMinor: 5_640 }
    ])
    expect(
      supplierReturnCredits(
        bill,
        new Map([
          [2, 1_000],
          [1, 1_000]
        ])
      )
    ).toEqual([
      { goodsReceiptItemId: 2, goodsMinor: 5_000, gstMinor: 600, creditMinor: 5_600 },
      { goodsReceiptItemId: 1, goodsMinor: 10_000, gstMinor: 1800, creditMinor: 11_840 }
    ])
  })

  it('handles lines without a GST rate and rejects invalid quantities', () => {
    const bill: SupplierReturnBill = {
      totalMinor: 10_000,
      includesGst: true,
      creditedMinor: 0,
      lines: [line({ gstRateBp: null })]
    }
    expect(supplierReturnCredits(bill, new Map([[1, 1_000]]))).toEqual([
      { goodsReceiptItemId: 1, goodsMinor: 10_000, gstMinor: 0, creditMinor: 10_000 }
    ])
    expect(supplierReturnCredits(bill, new Map())).toEqual([])
    expect(() => supplierReturnCredits(bill, new Map([[99, 1_000]]))).toThrow()
    expect(() => supplierReturnCredits(bill, new Map([[1, 1_001]]))).toThrow()
    expect(() => supplierReturnCredits(bill, new Map([[1, -1]]))).toThrow()
  })

  it('always adds up to the bill total across random splits and reversals', () => {
    let seed = 0x51a7c39
    const nextInt = (min: number, max: number): number => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
      return min + (seed % (max - min + 1))
    }
    const rates: (number | null)[] = [null, 0, 500, 1200, 1800, 2800]

    for (let trial = 0; trial < 200; trial++) {
      const lineCount = nextInt(1, 4)
      const billLines: SupplierReturnBillLine[] = []
      const totalsInput: { goodsMinor: number; rateBp: number | null }[] = []
      for (let i = 0; i < lineCount; i++) {
        const fractional = nextInt(0, 1) === 1
        const receivedMilli = fractional ? nextInt(1_000, 5_000) : nextInt(1, 8) * 1_000
        const unitCostMinor = nextInt(10_000, 50_000)
        const gstRateBp = rates[nextInt(0, rates.length - 1)]!
        billLines.push({
          goodsReceiptItemId: i + 1,
          receivedMilli,
          returnedMilli: 0,
          unitCostMinor,
          gstRateBp,
          creditedGoodsMinor: 0,
          creditedGstMinor: 0
        })
        totalsInput.push({
          goodsMinor: multiplyByQuantity(unitCostMinor, receivedMilli),
          rateBp: gstRateBp
        })
      }
      const roundOffMinor = nextInt(-500, 500)
      const billTotals = purchaseBillTotals(totalsInput, roundOffMinor)

      interface StepRecord {
        chosen: Map<number, number>
        credits: ReturnType<typeof supplierReturnCredits>
      }
      const history: StepRecord[] = []
      let stateLines = billLines
      let creditedMinor = 0
      let reversedOnce = false

      while (stateLines.some((l) => l.returnedMilli < l.receivedMilli)) {
        const open = stateLines.filter((l) => l.returnedMilli < l.receivedMilli)
        const takeLines = nextInt(1, open.length)
        const chosen = new Map<number, number>()
        // Shuffle open lines deterministically and pick `takeLines` of them.
        const pool = [...open]
        for (let i = pool.length - 1; i > 0; i--) {
          const j = nextInt(0, i)
          ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
        }
        for (const picked of pool.slice(0, takeLines)) {
          const left = picked.receivedMilli - picked.returnedMilli
          const qty = left <= 200 || nextInt(0, 3) === 0 ? left : nextInt(100, left - 100)
          chosen.set(picked.goodsReceiptItemId, qty)
        }

        const credits = supplierReturnCredits(
          {
            totalMinor: billTotals.totalMinor,
            includesGst: true,
            creditedMinor,
            lines: stateLines
          },
          chosen
        )
        history.push({ chosen, credits })
        for (const c of credits) {
          expect(c.goodsMinor).toBeGreaterThanOrEqual(0)
          expect(c.gstMinor).toBeGreaterThanOrEqual(0)
          expect(c.creditMinor).toBeGreaterThanOrEqual(0)
          creditedMinor += c.creditMinor
          const q = chosen.get(c.goodsReceiptItemId)!
          stateLines = stateLines.map((l) =>
            l.goodsReceiptItemId === c.goodsReceiptItemId
              ? {
                  ...l,
                  returnedMilli: l.returnedMilli + q,
                  creditedGoodsMinor: l.creditedGoodsMinor + c.goodsMinor,
                  creditedGstMinor: l.creditedGstMinor + c.gstMinor
                }
              : l
          )
        }

        // Occasionally reverse an earlier step before finishing (including after the first full finish).
        if (!reversedOnce && history.length >= 2 && nextInt(0, 2) === 0) {
          reversedOnce = true
          const dropIdx = nextInt(0, history.length - 1)
          const [dropped] = history.splice(dropIdx, 1)
          for (const c of dropped!.credits) {
            creditedMinor -= c.creditMinor
            const q = dropped!.chosen.get(c.goodsReceiptItemId)!
            stateLines = stateLines.map((l) =>
              l.goodsReceiptItemId === c.goodsReceiptItemId
                ? {
                    ...l,
                    returnedMilli: l.returnedMilli - q,
                    creditedGoodsMinor: l.creditedGoodsMinor - c.goodsMinor,
                    creditedGstMinor: l.creditedGstMinor - c.gstMinor
                  }
                : l
            )
          }
        }
      }

      const totalGoods = stateLines.reduce((sum, l) => sum + l.creditedGoodsMinor, 0)
      const totalGst = stateLines.reduce((sum, l) => sum + l.creditedGstMinor, 0)
      expect(creditedMinor).toBe(billTotals.totalMinor)
      expect(totalGoods).toBe(billTotals.goodsMinor)
      expect(totalGst).toBe(billTotals.gstMinor)
    }
  })
})
