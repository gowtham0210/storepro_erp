import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ItemLookup, Offer, PriceList, PriceListItem } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const STANDARD: PriceList = {
  priceListId: 1,
  name: 'Standard',
  isStandard: true,
  archived: false,
  itemCount: 0,
  customerCount: 0
}

const RICE_ITEM: ItemLookup = {
  variantId: 10,
  productId: 1,
  name: 'Ponni Rice 5 kg',
  sku: 'RICE-5KG',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 320_00,
  mrpMinor: null,
  taxClassId: 2,
  tracksInventory: true,
  onHandMilli: 20_000
}

const RICE_PRICE: PriceListItem = {
  priceListItemId: 7,
  priceListId: 1,
  variantId: 10,
  productName: 'Ponni Rice 5 kg',
  variantName: null,
  sku: 'RICE-5KG',
  catalogueMinor: 320_00,
  priceMinor: 250_00,
  minQuantityMilli: 0,
  validFrom: null,
  validTo: null,
  archived: false
}

const WARNING = 'Ponni Rice 5 kg would sell at ₹250.00, which is below its cost of ₹260.00.'

const tooLow = (): never => {
  throw new AppError('CONFLICT', WARNING, {
    lowPrice: { belowCost: 1, belowMargin: 0, items: [] }
  })
}

describe('warning about prices that are too low (M10-15)', () => {
  it('shows the warning when a price is under the cost, and saves only after “Save anyway”', async () => {
    const user = userEvent.setup()
    fakeBackend.on('price-lists:list', () => [STANDARD])
    fakeBackend.on('price-lists:items', () => ({ items: [], total: 0 }))
    fakeBackend.on('products:search', () => [RICE_ITEM])
    let calls = 0
    fakeBackend.on('price-lists:add-item', (input) => {
      calls++
      if (!input.acknowledgeLowPrice) return tooLow()
      return RICE_PRICE
    })
    renderApp('/price-lists')
    await user.click(await screen.findByRole('button', { name: 'Add price' }, { timeout: 5000 }))
    const search = await screen.findByRole('dialog', { name: 'Find product' })
    await user.type(within(search).getByLabelText('Search item'), 'rice')
    await user.click(await within(search).findByRole('button', { name: /Add Ponni Rice 5 kg/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add price' })
    await user.type(within(dialog).getByLabelText(/^Price/), '250')
    await user.click(within(dialog).getByRole('button', { name: 'Add price' }))

    expect(await within(dialog).findByText(/below its cost of ₹260.00/)).toBeTruthy()
    expect(calls).toBe(1)
    await user.click(within(dialog).getByRole('button', { name: 'Save anyway' }))
    await waitFor(() => expect(calls).toBe(2))
    expect(fakeBackend.callsTo('price-lists:add-item')[1]).toMatchObject({
      priceMinor: 250_00,
      acknowledgeLowPrice: true
    })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add price' })).toBeNull())
  })

  it('asks again when the price is changed after a warning', async () => {
    const user = userEvent.setup()
    fakeBackend.on('price-lists:list', () => [STANDARD])
    fakeBackend.on('price-lists:items', () => ({ items: [], total: 0 }))
    fakeBackend.on('products:search', () => [RICE_ITEM])
    fakeBackend.on('price-lists:add-item', () => tooLow())
    renderApp('/price-lists')
    await user.click(await screen.findByRole('button', { name: 'Add price' }, { timeout: 5000 }))
    const search = await screen.findByRole('dialog', { name: 'Find product' })
    await user.type(within(search).getByLabelText('Search item'), 'rice')
    await user.click(await within(search).findByRole('button', { name: /Add Ponni Rice 5 kg/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add price' })
    await user.type(within(dialog).getByLabelText(/^Price/), '250')
    await user.click(within(dialog).getByRole('button', { name: 'Add price' }))
    await within(dialog).findByText(/below its cost/)
    await user.type(within(dialog).getByLabelText(/^Price/), '1')
    await user.click(within(dialog).getByRole('button', { name: 'Save anyway' }))
    await waitFor(() => expect(fakeBackend.callsTo('price-lists:add-item')).toHaveLength(2))
    // The price changed, so the second request did not carry the acknowledgement.
    expect(fakeBackend.callsTo('price-lists:add-item')[1]).not.toHaveProperty('acknowledgeLowPrice')
  })

  it('warns about an offer that takes a price under the cost', async () => {
    const user = userEvent.setup()
    const offer: Offer = {
      offerId: 1,
      name: 'Clearance',
      kind: 'percent',
      value: 2500,
      productId: 1,
      productName: 'Ponni Rice 5 kg',
      categoryId: null,
      categoryName: null,
      validFrom: '2026-11-01',
      validTo: '2026-11-10',
      canCombine: false,
      archived: false,
      state: 'active'
    }
    fakeBackend.on('offers:list', () => [offer])
    fakeBackend.on('offers:update', (input) => {
      if (!input.acknowledgeLowPrice) return tooLow()
      return offer
    })
    renderApp('/price-lists?tab=offers')
    await user.click(
      await screen.findByRole('button', { name: 'Change offer Clearance' }, { timeout: 5000 })
    )
    const dialog = await screen.findByRole('dialog', { name: 'Change offer' })
    await user.click(within(dialog).getByRole('button', { name: 'Save offer' }))
    expect(await within(dialog).findByText(/below its cost/)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Save anyway' }))
    await waitFor(() => expect(fakeBackend.callsTo('offers:update')).toHaveLength(2))
    expect(fakeBackend.callsTo('offers:update')[1]).toMatchObject({ acknowledgeLowPrice: true })
  })
})
