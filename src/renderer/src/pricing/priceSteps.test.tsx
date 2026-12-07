import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ItemLookup, PriceHistoryEntry, PriceList, PriceListItem } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const WHOLESALE: PriceList = {
  priceListId: 2,
  name: 'Wholesale',
  isStandard: false,
  archived: false,
  itemCount: 1,
  customerCount: 2
}
const STANDARD: PriceList = { ...WHOLESALE, priceListId: 1, name: 'Standard', isStandard: true }

const RICE_PRICE: PriceListItem = {
  priceListItemId: 7,
  priceListId: 2,
  variantId: 10,
  productName: 'Ponni Rice 5 kg',
  variantName: null,
  sku: 'RICE-5KG',
  catalogueMinor: 320_00,
  priceMinor: 290_00,
  minQuantityMilli: 10_000,
  validFrom: null,
  validTo: null,
  archived: false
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

const entry = (over: Partial<PriceHistoryEntry>): PriceHistoryEntry => ({
  ...RICE_PRICE,
  listName: 'Wholesale',
  state: 'current',
  ...over
})

describe('quantity prices and scheduled prices on the price list screen (M10-12, M10-13)', () => {
  async function openWholesale(user: ReturnType<typeof userEvent.setup>) {
    fakeBackend.on('price-lists:list', () => [STANDARD, WHOLESALE])
    fakeBackend.on('price-lists:items', ({ priceListId }) => ({
      items: priceListId === 2 ? [RICE_PRICE] : [],
      total: priceListId === 2 ? 1 : 0
    }))
    renderApp('/price-lists')
    const lists = await screen.findByRole('list', { name: 'Price lists' }, { timeout: 5000 })
    await user.click(within(lists).getByRole('button', { name: /Wholesale/ }))
    await screen.findByRole('table', { name: 'Prices in Wholesale' })
  }

  it('shows the product’s quantity prices and saves the changed steps', async () => {
    const user = userEvent.setup()
    fakeBackend.on('price-lists:history', () => [entry({})])
    fakeBackend.on('price-lists:set-quantity-prices', () => [RICE_PRICE])
    await openWholesale(user)
    await user.click(screen.getByRole('button', { name: 'Quantity prices of Ponni Rice 5 kg' }))
    const dialog = await screen.findByRole('dialog', { name: 'Quantity prices' })
    expect(within(dialog).getByText(/The catalogue price is ₹320.00/)).toBeTruthy()
    const quantity = await within(dialog).findByLabelText('From quantity 1')
    expect((quantity as HTMLInputElement).value).toBe('10')

    await user.click(within(dialog).getByRole('button', { name: 'Add quantity price' }))
    await user.type(within(dialog).getByLabelText('From quantity 2'), '50')
    await user.type(within(dialog).getByLabelText('Price for each, from quantity 2'), '270')
    await user.click(within(dialog).getByRole('button', { name: 'Save quantity prices' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('price-lists:set-quantity-prices')).toEqual([
        {
          priceListId: 2,
          variantId: 10,
          slabs: [
            { minQuantityMilli: 10_000, priceMinor: 290_00 },
            { minQuantityMilli: 50_000, priceMinor: 270_00 }
          ]
        }
      ])
    )
  })

  it('does not send a step with no quantity', async () => {
    const user = userEvent.setup()
    fakeBackend.on('price-lists:history', () => [])
    await openWholesale(user)
    await user.click(screen.getByRole('button', { name: 'Quantity prices of Ponni Rice 5 kg' }))
    const dialog = await screen.findByRole('dialog', { name: 'Quantity prices' })
    await user.click(await within(dialog).findByRole('button', { name: 'Add quantity price' }))
    await user.click(within(dialog).getByRole('button', { name: 'Save quantity prices' }))
    expect(await within(dialog).findByText('Enter a quantity above zero')).toBeTruthy()
    expect(fakeBackend.callsTo('price-lists:set-quantity-prices')).toEqual([])
  })

  it('schedules a price change for a chosen product', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [RICE_ITEM])
    fakeBackend.on('price-lists:schedule', () => RICE_PRICE)
    await openWholesale(user)
    await user.click(screen.getByRole('button', { name: 'Schedule price change' }))
    const search = await screen.findByRole('dialog', { name: 'Find product' })
    await user.type(within(search).getByLabelText('Search item'), 'rice')
    await user.click(await within(search).findByRole('button', { name: /Add Ponni Rice 5 kg/ }))

    const dialog = await screen.findByRole('dialog', { name: 'Schedule a price change' })
    await user.click(within(dialog).getByRole('button', { name: 'Schedule price' }))
    expect(await within(dialog).findByText('Choose the day the new price starts')).toBeTruthy()

    await user.type(within(dialog).getByLabelText(/^New price/), '335')
    await user.type(within(dialog).getByLabelText(/^Starts on/), '2999-01-05')
    await user.click(within(dialog).getByRole('button', { name: 'Schedule price' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('price-lists:schedule')).toEqual([
        {
          priceListId: 2,
          variantId: 10,
          priceMinor: 335_00,
          minQuantityMilli: 0,
          from: '2999-01-05'
        }
      ])
    )
  })

  it('shows the price history with what ended and what starts later', async () => {
    const user = userEvent.setup()
    fakeBackend.on('price-lists:history', () => [
      entry({
        priceListItemId: 1,
        priceMinor: 320_00,
        minQuantityMilli: 0,
        validTo: '2026-10-31',
        state: 'ended'
      }),
      entry({
        priceListItemId: 2,
        priceMinor: 335_00,
        minQuantityMilli: 0,
        validFrom: '2026-11-01',
        state: 'upcoming'
      }),
      entry({ priceListItemId: 3, priceMinor: 250_00, archived: true, state: 'removed' })
    ])
    await openWholesale(user)
    await user.click(screen.getByRole('button', { name: 'Price history of Ponni Rice 5 kg' }))
    const table = await screen.findByRole('table', { name: 'Price history of Ponni Rice 5 kg' })
    expect(within(table).getByText('Ended')).toBeTruthy()
    expect(within(table).getByText('Starts later')).toBeTruthy()
    expect(within(table).getByText('Removed')).toBeTruthy()
    expect(within(table).getByText('Until 2026-10-31')).toBeTruthy()
    expect(within(table).getByText('From 2026-11-01')).toBeTruthy()
  })
})
