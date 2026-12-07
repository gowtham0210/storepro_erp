import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ItemLookup, PriceList, PriceListItem } from '@shared/ipc/contract'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const STANDARD: PriceList = {
  priceListId: 1,
  name: 'Standard',
  isStandard: true,
  archived: false,
  itemCount: 0,
  customerCount: 0
}
const WHOLESALE: PriceList = {
  priceListId: 2,
  name: 'Wholesale',
  isStandard: false,
  archived: false,
  itemCount: 1,
  customerCount: 2
}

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

describe('price lists screen (M10-10)', () => {
  const setUp = (items: PriceListItem[] = [RICE_PRICE]) => {
    fakeBackend.on('price-lists:list', () => [STANDARD, WHOLESALE])
    fakeBackend.on('price-lists:items', ({ priceListId }) => ({
      items: priceListId === 2 ? items : [],
      total: priceListId === 2 ? items.length : 0
    }))
    fakeBackend.on('catalog:list-categories', () => [
      { categoryId: 1, name: 'Grocery', active: true, productCount: 3 }
    ])
  }

  it('shows the lists, and each price beside the catalogue price in words', async () => {
    const user = userEvent.setup()
    setUp()
    renderApp('/price-lists')
    const lists = await screen.findByRole('list', { name: 'Price lists' }, { timeout: 5000 })
    expect(within(lists).getByText('Standard')).toBeTruthy()
    expect(await screen.findByText(/Applies to every customer/)).toBeTruthy()

    await user.click(within(lists).getByRole('button', { name: /Wholesale/ }))
    const table = await screen.findByRole('table', { name: 'Prices in Wholesale' })
    expect(within(table).getByText('Ponni Rice 5 kg')).toBeTruthy()
    expect(within(table).getByText('₹320.00')).toBeTruthy()
    expect(within(table).getByText('₹290.00')).toBeTruthy()
    expect(within(table).getByText('From 10')).toBeTruthy()
    expect(screen.getByText(/Given to 2 customers/)).toBeTruthy()
  })

  it('adds a price for a chosen product, sending money in minor units and quantity in thousandths', async () => {
    const user = userEvent.setup()
    setUp([])
    fakeBackend.on('products:search', () => [RICE_ITEM])
    fakeBackend.on('price-lists:add-item', (input) => ({
      ...RICE_PRICE,
      priceMinor: input.priceMinor,
      minQuantityMilli: input.minQuantityMilli
    }))
    renderApp('/price-lists')
    const lists = await screen.findByRole('list', { name: 'Price lists' }, { timeout: 5000 })
    await user.click(within(lists).getByRole('button', { name: /Wholesale/ }))
    await user.click(await screen.findByRole('button', { name: 'Add price' }))

    const search = await screen.findByRole('dialog', { name: 'Find product' })
    await user.type(within(search).getByLabelText('Search item'), 'rice')
    await user.click(await within(search).findByRole('button', { name: /Add Ponni Rice 5 kg/ }))

    const dialog = await screen.findByRole('dialog', { name: 'Add price' })
    expect(
      within(dialog).getByText(/Ponni Rice 5 kg in Wholesale. The catalogue price is ₹320.00/)
    ).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/^Price/), '295.50')
    await user.type(within(dialog).getByLabelText(/^From quantity/), '10')
    await user.click(within(dialog).getByRole('button', { name: 'Add price' }))

    await waitFor(() =>
      expect(fakeBackend.callsTo('price-lists:add-item')).toEqual([
        {
          priceListId: 2,
          variantId: 10,
          priceMinor: 295_50,
          minQuantityMilli: 10_000,
          validFrom: null,
          validTo: null
        }
      ])
    )
  })

  it('asks for a price before saving, and checks the days are in order', async () => {
    const user = userEvent.setup()
    setUp([])
    fakeBackend.on('products:search', () => [RICE_ITEM])
    renderApp('/price-lists')
    const lists = await screen.findByRole('list', { name: 'Price lists' }, { timeout: 5000 })
    await user.click(within(lists).getByRole('button', { name: /Wholesale/ }))
    await user.click(await screen.findByRole('button', { name: 'Add price' }))
    const search = await screen.findByRole('dialog', { name: 'Find product' })
    await user.type(within(search).getByLabelText('Search item'), 'rice')
    await user.click(await within(search).findByRole('button', { name: /Add Ponni Rice 5 kg/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add price' })

    await user.click(within(dialog).getByRole('button', { name: 'Add price' }))
    expect(await within(dialog).findByText('Enter a price, like 305 or 305.50')).toBeTruthy()
    await user.type(within(dialog).getByLabelText(/^Price/), '280')
    await user.type(within(dialog).getByLabelText('First day'), '2026-12-31')
    await user.type(within(dialog).getByLabelText('Last day'), '2026-12-25')
    await user.click(within(dialog).getByRole('button', { name: 'Add price' }))
    expect(
      await within(dialog).findByText('The last day cannot be before the first day')
    ).toBeTruthy()
    expect(fakeBackend.callsTo('price-lists:add-item')).toEqual([])
  })

  it('changes and removes a price', async () => {
    const user = userEvent.setup()
    setUp()
    fakeBackend.on('price-lists:update-item', (input) => ({ ...RICE_PRICE, ...input }))
    fakeBackend.on('price-lists:remove-item', () => undefined)
    renderApp('/price-lists')
    const lists = await screen.findByRole('list', { name: 'Price lists' }, { timeout: 5000 })
    await user.click(within(lists).getByRole('button', { name: /Wholesale/ }))
    await user.click(await screen.findByRole('button', { name: 'Change price of Ponni Rice 5 kg' }))

    const dialog = await screen.findByRole('dialog', { name: 'Change price' })
    const price = within(dialog).getByLabelText(/^Price/)
    expect((price as HTMLInputElement).value).toBe('290.00')
    await user.clear(price)
    await user.type(price, '285')
    await user.click(within(dialog).getByRole('button', { name: 'Save price' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('price-lists:update-item')).toEqual([
        {
          priceListItemId: 7,
          priceMinor: 285_00,
          minQuantityMilli: 10_000,
          validFrom: null,
          validTo: null
        }
      ])
    )

    await user.click(await screen.findByRole('button', { name: 'Remove price of Ponni Rice 5 kg' }))
    await user.click(await screen.findByRole('button', { name: 'Remove price' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('price-lists:remove-item')).toEqual([{ priceListItemId: 7 }])
    )
  })

  it('sets many prices a percentage under the catalogue price', async () => {
    const user = userEvent.setup()
    setUp()
    fakeBackend.on('price-lists:bulk-set', () => ({ added: 3, updated: 1, capped: 0 }))
    renderApp('/price-lists')
    const lists = await screen.findByRole('list', { name: 'Price lists' }, { timeout: 5000 })
    await user.click(within(lists).getByRole('button', { name: /Wholesale/ }))
    await user.click(await screen.findByRole('button', { name: 'Set from catalogue price' }))

    const dialog = await screen.findByRole('dialog', {
      name: 'Set prices from the catalogue price'
    })
    await user.type(within(dialog).getByLabelText(/^Percentage/), '7.5')
    await user.click(within(dialog).getByRole('button', { name: 'Set prices' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('price-lists:bulk-set')).toEqual([
        { priceListId: 2, percentBp: -750, categoryId: null, roundingMinor: 1 }
      ])
    )
  })

  it('checks a pasted CSV file and only imports when every row is right', async () => {
    const user = userEvent.setup()
    setUp()
    fakeBackend.on('price-lists:import-preview', () => ({
      totalRows: 2,
      validRowCount: 1,
      errorRowCount: 1,
      rows: [
        {
          rowNumber: 1,
          sku: 'RICE-5KG',
          productName: 'Ponni Rice 5 kg',
          priceMinor: 290_00,
          minQuantityMilli: 0,
          validFrom: null,
          validTo: null,
          valid: true,
          issues: []
        },
        {
          rowNumber: 2,
          sku: 'NOPE',
          productName: null,
          priceMinor: 10_00,
          minQuantityMilli: 0,
          validFrom: null,
          validTo: null,
          valid: false,
          issues: [{ field: 'sku', message: 'No active product has this SKU' }]
        }
      ]
    }))
    renderApp('/price-lists')
    const lists = await screen.findByRole('list', { name: 'Price lists' }, { timeout: 5000 })
    await user.click(within(lists).getByRole('button', { name: /Wholesale/ }))
    await user.click(await screen.findByRole('button', { name: 'Import CSV' }))
    const dialog = await screen.findByRole('dialog', { name: 'Import prices' })
    const importButton = within(dialog).getByRole('button', { name: 'Import prices' })
    expect((importButton as HTMLButtonElement).disabled).toBe(true)

    await user.click(within(dialog).getByLabelText('Or paste the CSV'))
    await user.paste('sku,price\nRICE-5KG,290\nNOPE,10')
    await user.click(within(dialog).getByRole('button', { name: 'Check the file' }))
    expect(await within(dialog).findByText(/1 of 2 rows need fixing/)).toBeTruthy()
    expect(within(dialog).getByText('No active product has this SKU')).toBeTruthy()
    expect((importButton as HTMLButtonElement).disabled).toBe(true)
    expect(fakeBackend.callsTo('price-lists:import-commit')).toEqual([])
  })

  it('adds a list', async () => {
    const user = userEvent.setup()
    setUp()
    fakeBackend.on('price-lists:create', ({ name }) => ({
      ...WHOLESALE,
      priceListId: 3,
      name,
      customerCount: 0,
      itemCount: 0
    }))
    fakeBackend.on('price-lists:set-archived', () => ({ ...WHOLESALE, archived: true }))
    renderApp('/price-lists')
    await screen.findByRole('list', { name: 'Price lists' }, { timeout: 5000 })
    await user.click(screen.getByRole('button', { name: 'New list' }))
    const dialog = await screen.findByRole('dialog', { name: 'New price list' })
    await user.type(within(dialog).getByLabelText(/^Name/), 'Staff')
    await user.click(within(dialog).getByRole('button', { name: 'Add list' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('price-lists:create')).toEqual([{ name: 'Staff' }])
    )
  })

  it('is closed to a cashier, who cannot manage prices', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    setUp()
    renderApp('/price-lists')
    expect(
      await screen.findByText("You don't have access to Price lists", {}, { timeout: 5000 })
    ).toBeTruthy()
    expect(fakeBackend.callsTo('price-lists:items')).toEqual([])
  })
})
