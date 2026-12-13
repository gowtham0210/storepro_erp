import { describe, expect, it } from 'vitest'
import { supplyFor } from './gst'

// 27 Maharashtra (the store), 33 Tamil Nadu. GSTINs here only need the right shape.
const CHENNAI = '33AAAAA0000A1Z9'
const MUMBAI = '27AAAAA0000A1Z5'

describe('which tax a sale carries (supplyFor)', () => {
  it('charges IGST to a buyer with a GSTIN in another state, with that state as place of supply', () => {
    expect(supplyFor({ storeStateCode: '27', buyerGstin: CHENNAI })).toEqual({
      supply: 'inter',
      placeOfSupplyCode: '33',
      basis: 'gstin'
    })
  })

  it('keeps CGST and SGST for a buyer in the store’s state', () => {
    expect(supplyFor({ storeStateCode: '27', buyerGstin: MUMBAI })).toEqual({
      supply: 'intra',
      placeOfSupplyCode: '27',
      basis: 'gstin'
    })
  })

  it('treats a sale with no GSTIN as supplied in the store’s state, whatever state is typed', () => {
    const none = { supply: 'intra', placeOfSupplyCode: '27', basis: 'store' }
    expect(supplyFor({ storeStateCode: '27' })).toEqual(none)
    expect(supplyFor({ storeStateCode: '27', buyerGstin: '' })).toEqual(none)
    expect(supplyFor({ storeStateCode: '27', buyerGstin: 'not a gstin' })).toEqual(none)
    expect(supplyFor({ storeStateCode: '27', buyerStateCode: '33' })).toEqual(none)
  })

  it('lets the cashier say the buyer collects the goods here', () => {
    expect(supplyFor({ storeStateCode: '27', buyerGstin: CHENNAI, override: 'intra' })).toEqual({
      supply: 'intra',
      placeOfSupplyCode: '27',
      basis: 'chosen'
    })
  })

  it('lets the cashier say the goods are delivered to another state, from a GSTIN or a typed state', () => {
    expect(supplyFor({ storeStateCode: '27', buyerGstin: CHENNAI, override: 'inter' })).toEqual({
      supply: 'inter',
      placeOfSupplyCode: '33',
      basis: 'chosen'
    })
    expect(supplyFor({ storeStateCode: '27', buyerStateCode: '33', override: 'inter' })).toEqual({
      supply: 'inter',
      placeOfSupplyCode: '33',
      basis: 'chosen'
    })
  })

  it('refuses IGST with no buyer state, or one in the store’s own state', () => {
    expect(() => supplyFor({ storeStateCode: '27', override: 'inter' })).toThrow(/another state/)
    expect(() =>
      supplyFor({ storeStateCode: '27', buyerGstin: MUMBAI, override: 'inter' })
    ).toThrow(/another state/)
  })

  it('refuses a state code that does not exist', () => {
    expect(() => supplyFor({ storeStateCode: '99' })).toThrow(RangeError)
    expect(() => supplyFor({ storeStateCode: '27', buyerStateCode: '00' })).toThrow(RangeError)
  })

  it('trusts the GSTIN over a typed state', () => {
    expect(supplyFor({ storeStateCode: '27', buyerGstin: MUMBAI, buyerStateCode: '33' })).toEqual({
      supply: 'intra',
      placeOfSupplyCode: '27',
      basis: 'gstin'
    })
  })
})
