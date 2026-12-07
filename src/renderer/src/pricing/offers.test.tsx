import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ItemLookup, Offer } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const DIWALI: Offer = {
  offerId: 1,
  name: 'Diwali',
  kind: 'percent',
  value: 1000,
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

describe('offers screen (M10-14)', () => {
  it('lists offers with what they take off, where, when and whether they are on', async () => {
    fakeBackend.on('offers:list', () => [
      DIWALI,
      {
        ...DIWALI,
        offerId: 2,
        name: 'Grocery week',
        kind: 'amount',
        value: 5_00,
        productId: null,
        productName: null,
        categoryId: 3,
        categoryName: 'Grocery',
        canCombine: true,
        state: 'upcoming'
      }
    ])
    renderApp('/price-lists?tab=offers')
    const table = await screen.findByRole('table', { name: 'Offers' }, { timeout: 5000 })
    const diwali = (await within(table).findByText('Diwali')).closest('tr')!
    expect(diwali.textContent).toContain('10% off')
    expect(diwali.textContent).toContain('Ponni Rice 5 kg')
    expect(diwali.textContent).toContain('2026-11-01 to 2026-11-10')
    expect(diwali.textContent).toContain('On now')
    const week = within(table).getByText('Grocery week').closest('tr')!
    expect(week.textContent).toContain('₹5.00 off each')
    expect(week.textContent).toContain('All of Grocery')
    expect(week.textContent).toContain('Starts later')
  })

  it('adds a percentage offer on a chosen product, sending the percentage in basis points', async () => {
    const user = userEvent.setup()
    fakeBackend.on('offers:list', () => [])
    fakeBackend.on('products:search', () => [RICE_ITEM])
    fakeBackend.on('offers:create', () => DIWALI)
    renderApp('/price-lists?tab=offers')
    await user.click(await screen.findByRole('button', { name: 'Add offer' }, { timeout: 5000 }))
    const dialog = await screen.findByRole('dialog', { name: 'Add offer' })

    await user.click(within(dialog).getByRole('button', { name: 'Add offer' }))
    expect(await within(dialog).findByText('Enter a name for the offer')).toBeTruthy()
    expect(within(dialog).getByText('Choose the product')).toBeTruthy()
    expect(fakeBackend.callsTo('offers:create')).toEqual([])

    await user.type(within(dialog).getByLabelText(/^Offer name/), 'Diwali')
    await user.type(within(dialog).getByLabelText(/^Percentage/), '12.5')
    await user.click(within(dialog).getByRole('button', { name: 'Choose product' }))
    const search = await screen.findByRole('dialog', { name: 'Find product' })
    await user.type(within(search).getByLabelText('Search item'), 'rice')
    await user.click(await within(search).findByRole('button', { name: /Add Ponni Rice 5 kg/ }))
    expect(await within(dialog).findByText('Ponni Rice 5 kg')).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/^First day/), '2026-11-01')
    await user.type(within(dialog).getByLabelText(/^Last day/), '2026-11-10')
    await user.click(within(dialog).getByRole('button', { name: 'Add offer' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('offers:create')).toEqual([
        {
          name: 'Diwali',
          kind: 'percent',
          value: 1250,
          productId: 1,
          categoryId: null,
          validFrom: '2026-11-01',
          validTo: '2026-11-10',
          canCombine: false
        }
      ])
    )
  })

  it('adds an amount offer on a category that can combine', async () => {
    const user = userEvent.setup()
    fakeBackend.on('offers:list', () => [])
    fakeBackend.on('catalog:list-categories', () => [
      { categoryId: 3, name: 'Grocery', active: true, productCount: 3 }
    ])
    fakeBackend.on('offers:create', () => DIWALI)
    renderApp('/price-lists?tab=offers')
    await user.click(await screen.findByRole('button', { name: 'Add offer' }, { timeout: 5000 }))
    const dialog = await screen.findByRole('dialog', { name: 'Add offer' })
    await user.type(within(dialog).getByLabelText(/^Offer name/), 'Grocery week')
    await user.selectOptions(within(dialog).getByLabelText('Takes off'), 'An amount for each unit')
    await user.type(within(dialog).getByLabelText(/^Amount off each/), '5')
    await user.click(within(dialog).getByLabelText('A whole category'))
    await user.selectOptions(await within(dialog).findByLabelText('Category'), 'Grocery')
    await user.type(within(dialog).getByLabelText(/^First day/), '2026-11-01')
    await user.type(within(dialog).getByLabelText(/^Last day/), '2026-11-07')
    await user.click(within(dialog).getByLabelText(/Can combine with other offers/))
    await user.click(within(dialog).getByRole('button', { name: 'Add offer' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('offers:create')).toEqual([
        {
          name: 'Grocery week',
          kind: 'amount',
          value: 500,
          productId: null,
          categoryId: 3,
          validFrom: '2026-11-01',
          validTo: '2026-11-07',
          canCombine: true
        }
      ])
    )
  })

  it('archives an offer', async () => {
    const user = userEvent.setup()
    fakeBackend.on('offers:list', () => [DIWALI])
    fakeBackend.on('offers:set-archived', () => ({ ...DIWALI, archived: true, state: 'archived' }))
    renderApp('/price-lists?tab=offers')
    await user.click(
      await screen.findByRole('button', { name: 'Archive offer Diwali' }, { timeout: 5000 })
    )
    await waitFor(() =>
      expect(fakeBackend.callsTo('offers:set-archived')).toEqual([{ offerId: 1, archived: true }])
    )
  })

  it('opens the lists tab by default and switches to offers', async () => {
    const user = userEvent.setup()
    fakeBackend.on('price-lists:list', () => [])
    fakeBackend.on('offers:list', () => [])
    renderApp('/price-lists')
    await user.click(await screen.findByRole('tab', { name: 'Offers' }, { timeout: 5000 }))
    expect(await screen.findByRole('button', { name: 'Add offer' })).toBeTruthy()
  })
})
