import { describe, expect, it } from 'vitest'
import type { ResolvedLinePrice } from '@shared/ipc/contract'
import { describePriceSource } from './cart'

/** M10-12: what the cashier is told about where a line's price came from. */
describe('what the cashier is told about a price (M10-12)', () => {
  const price = (over: Partial<ResolvedLinePrice>): ResolvedLinePrice => ({
    variantId: 1,
    unitPriceMinor: 290_00,
    listUnitPriceMinor: 290_00,
    offers: [],
    source: 'standard_list',
    priceListId: 1,
    priceListName: 'Standard',
    minQuantityMilli: 0,
    validFrom: null,
    validTo: null,
    ...over
  })

  it('says which quantity step applied', () => {
    expect(describePriceSource(price({ minQuantityMilli: 10_000 }))).toBe(
      'Quantity price, 10 or more'
    )
    expect(
      describePriceSource(
        price({ source: 'customer_list', priceListName: 'Wholesale', minQuantityMilli: 50_000 })
      )
    ).toBe('Wholesale price, 50 or more')
  })

  it('says nothing for the catalogue price', () => {
    expect(describePriceSource(price({ source: 'catalogue', priceListName: null }))).toBeNull()
    expect(describePriceSource(null)).toBeNull()
  })

  it('calls a price with days a special price', () => {
    expect(describePriceSource(price({ validFrom: '2026-11-01' }))).toBe('Special price')
  })

  it('names the offers a price came with, after the list it came from (M10-14)', () => {
    const offer = (offerId: number, name: string) => ({ offerId, name, savingMinor: 10_00 })
    expect(
      describePriceSource(
        price({ source: 'catalogue', priceListName: null, offers: [offer(1, 'Diwali')] })
      )
    ).toBe('Diwali offer')
    expect(
      describePriceSource(
        price({
          source: 'customer_list',
          priceListName: 'Wholesale',
          offers: [offer(1, 'Festival'), offer(2, 'Loyalty')]
        })
      )
    ).toBe('Wholesale price · Festival + Loyalty offer')
  })
})
