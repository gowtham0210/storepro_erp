import { describe, expect, it } from 'vitest'
import { chooseOffers, offerSaving, type OfferRule } from './offers'

const offer = (over: Partial<OfferRule>): OfferRule => ({
  offerId: 1,
  name: 'Diwali',
  kind: 'percent',
  value: 1000,
  canCombine: false,
  validFrom: '2026-11-01',
  validTo: '2026-11-10',
  ...over
})

describe('offers (M10-14)', () => {
  it('takes a percentage or an amount off, never more than the price', () => {
    expect(offerSaving({ kind: 'percent', value: 1000 }, 320_00)).toBe(32_00)
    expect(offerSaving({ kind: 'percent', value: 250 }, 199_99)).toBe(5_00)
    expect(offerSaving({ kind: 'amount', value: 5_00 }, 320_00)).toBe(5_00)
    expect(offerSaving({ kind: 'amount', value: 500_00 }, 320_00)).toBe(320_00)
  })

  it('applies on the first and the last day and not outside them', () => {
    const rule = offer({})
    expect(chooseOffers(100_00, [rule], '2026-10-31').offers).toEqual([])
    expect(chooseOffers(100_00, [rule], '2026-11-01').savingMinor).toBe(10_00)
    expect(chooseOffers(100_00, [rule], '2026-11-10').savingMinor).toBe(10_00)
    expect(chooseOffers(100_00, [rule], '2026-11-11').offers).toEqual([])
  })

  it('does not stack: the offer that takes off the most wins', () => {
    const result = chooseOffers(
      100_00,
      [
        offer({ offerId: 1, name: 'Ten percent', value: 1000 }),
        offer({ offerId: 2, name: 'Fifteen off', kind: 'amount', value: 15_00 })
      ],
      '2026-11-05'
    )
    expect(result).toEqual({
      offers: [{ offerId: 2, name: 'Fifteen off', savingMinor: 15_00 }],
      savingMinor: 15_00
    })
  })

  it('breaks a tie with the older offer', () => {
    const result = chooseOffers(
      100_00,
      [
        offer({ offerId: 4, name: 'Newer', value: 1000 }),
        offer({ offerId: 3, name: 'Older', kind: 'amount', value: 10_00 })
      ],
      '2026-11-05'
    )
    expect(result.offers.map((o) => o.name)).toEqual(['Older'])
  })

  it('adds up offers that can combine, when that is better than the best single one', () => {
    const result = chooseOffers(
      100_00,
      [
        offer({ offerId: 1, name: 'Festival', value: 1000, canCombine: true }),
        offer({ offerId: 2, name: 'Loyalty', kind: 'amount', value: 5_00, canCombine: true }),
        offer({ offerId: 3, name: 'Clearance', value: 1200 })
      ],
      '2026-11-05'
    )
    expect(result.savingMinor).toBe(15_00)
    expect(result.offers.map((o) => o.name)).toEqual(['Festival', 'Loyalty'])
  })

  it('gives the best single offer when it beats the combined ones', () => {
    const result = chooseOffers(
      100_00,
      [
        offer({ offerId: 1, name: 'Festival', value: 500, canCombine: true }),
        offer({ offerId: 2, name: 'Loyalty', kind: 'amount', value: 2_00, canCombine: true }),
        offer({ offerId: 3, name: 'Clearance', value: 2000 })
      ],
      '2026-11-05'
    )
    expect(result.offers.map((o) => o.name)).toEqual(['Clearance'])
    expect(result.savingMinor).toBe(20_00)
  })

  it('does not add one combinable offer to an offer that cannot combine', () => {
    const result = chooseOffers(
      100_00,
      [
        offer({ offerId: 1, name: 'Festival', value: 1000, canCombine: true }),
        offer({ offerId: 2, name: 'Clearance', value: 800 })
      ],
      '2026-11-05'
    )
    expect(result.offers.map((o) => o.name)).toEqual(['Festival'])
    expect(result.savingMinor).toBe(10_00)
  })

  it('never takes off more than the price when offers combine', () => {
    const result = chooseOffers(
      10_00,
      [
        offer({ offerId: 1, name: 'A', kind: 'amount', value: 8_00, canCombine: true }),
        offer({ offerId: 2, name: 'B', kind: 'amount', value: 7_00, canCombine: true })
      ],
      '2026-11-05'
    )
    expect(result.savingMinor).toBe(10_00)
  })

  it('gives nothing when there are no offers', () => {
    expect(chooseOffers(100_00, [], '2026-11-05')).toEqual({ offers: [], savingMinor: 0 })
  })
})
