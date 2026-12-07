import { describe, expect, it } from 'vitest'
import { checkMargin } from './margin'

const base = { taxRateBp: 500, pricesIncludeTax: true, minMarginBp: 0 }

describe('margin check (M10-15)', () => {
  it('measures the margin on the price before tax', () => {
    // ₹105.00 with 5% tax inside is ₹100.00 before tax; cost ₹80.00 gives 20%.
    expect(checkMargin({ ...base, priceMinor: 105_00, costMinor: 80_00 })).toEqual({
      level: 'ok',
      marginBp: 2000,
      netPriceMinor: 100_00
    })
  })

  it('uses the price as it is when prices do not include tax', () => {
    expect(
      checkMargin({ ...base, pricesIncludeTax: false, priceMinor: 100_00, costMinor: 80_00 })
        .netPriceMinor
    ).toBe(100_00)
  })

  it('is below cost when the price before tax is under the cost', () => {
    // ₹84.00 with 5% tax inside is ₹80.00 before tax. ₹83.00 is under the ₹80.00 cost.
    expect(checkMargin({ ...base, priceMinor: 84_00, costMinor: 80_00 }).level).toBe('ok')
    const low = checkMargin({ ...base, priceMinor: 83_00, costMinor: 80_00 })
    expect(low.level).toBe('below_cost')
    expect(low.marginBp).toBeLessThan(0)
  })

  it('a price equal to the cost is not below cost, and has a zero margin', () => {
    expect(
      checkMargin({ ...base, pricesIncludeTax: false, priceMinor: 80_00, costMinor: 80_00 })
    ).toMatchObject({
      level: 'ok',
      marginBp: 0
    })
  })

  it('is below the minimum margin when it leaves less than the store wants', () => {
    const check = checkMargin({
      ...base,
      pricesIncludeTax: false,
      priceMinor: 100_00,
      costMinor: 92_00,
      minMarginBp: 1000
    })
    expect(check).toMatchObject({ level: 'below_margin', marginBp: 800 })
    expect(
      checkMargin({
        ...base,
        pricesIncludeTax: false,
        priceMinor: 100_00,
        costMinor: 90_00,
        minMarginBp: 1000
      }).level
    ).toBe('ok')
  })

  it('cannot check goods with no cost entered', () => {
    expect(checkMargin({ ...base, priceMinor: 1_00, costMinor: null })).toMatchObject({
      level: 'ok',
      marginBp: null
    })
  })

  it('treats a free item with a cost as below cost', () => {
    expect(checkMargin({ ...base, priceMinor: 0, costMinor: 10_00 }).level).toBe('below_cost')
  })
})
