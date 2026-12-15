import { fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { CustomerListItem, ItemLookup } from '@shared/ipc/contract'
import { findAndAdd } from '../test/billingEntry'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const RICE: ItemLookup = {
  variantId: 10,
  productId: 1,
  name: 'Ponni Rice 5 kg',
  sku: 'RICE-5KG',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 32_000,
  mrpMinor: 35_000,
  taxClassId: 3,
  tracksInventory: true,
  onHandMilli: 20_000
}

const MEENA: CustomerListItem = {
  customerId: 5,
  name: 'Meena Stores',
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null,
  stateCode: null,
  active: true,
  allowCredit: false,
  creditLimitMinor: null,
  saleCount: 0,
  lastPurchaseAt: null,
  priceListId: null,
  priceListName: null,
  balanceMinor: 0,
  overdueMinor: 0
}

describe('Last prices to this customer (M11-20)', () => {
  it('lists them in the item editor, and a click puts one in the price box', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [RICE])
    fakeBackend.on('customers:list', () => ({ items: [MEENA], total: 1 }))
    fakeBackend.on('sales:last-prices', () => [
      { invoiceNumber: 'INV000009', completedAt: 1, unitPriceMinor: 30_000, quantityMilli: 2_000 },
      { invoiceNumber: 'INV000004', completedAt: 0, unitPriceMinor: 31_000, quantityMilli: 1_000 }
    ])
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
    await findAndAdd(user, 'rice', 'Ponni Rice 5 kg')
    await user.click(screen.getByRole('button', { name: 'Add customer' }))
    await user.click(await within(await screen.findByRole('dialog')).findByText('Meena Stores'))

    await user.click(await screen.findByRole('button', { name: 'Edit Ponni Rice 5 kg' }))
    const dialog = await screen.findByRole('dialog', { name: /Edit Ponni Rice/ })
    expect(await within(dialog).findByText('Last prices to this customer')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: /from INV000009/ }))

    expect((within(dialog).getByLabelText(/Unit price/) as HTMLInputElement).value).toBe('300.00')
    expect(fakeBackend.callsTo('sales:last-prices')[0]).toEqual({ customerId: 5, variantId: 10 })
  })

  it('asks for nothing on a bill with no customer', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [RICE])
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
    await findAndAdd(user, 'rice', 'Ponni Rice 5 kg')
    await user.click(await screen.findByRole('button', { name: 'Edit Ponni Rice 5 kg' }))
    await screen.findByRole('dialog', { name: /Edit Ponni Rice/ })
    expect(fakeBackend.callsTo('sales:last-prices')).toHaveLength(0)
  })
})

describe('Addresses of the customer chosen on the bill', () => {
  it('shows the customer’s saved billing and delivery addresses', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [RICE])
    fakeBackend.on('customers:list', () => ({
      items: [
        {
          ...MEENA,
          address: '12/34 Mint Street, Bangalore',
          shippingAddress: 'Godown 7, Hosur Road'
        }
      ],
      total: 1
    }))
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
    await findAndAdd(user, 'rice', 'Ponni Rice 5 kg')
    await user.click(screen.getByRole('button', { name: 'Add customer' }))
    await user.click(await within(await screen.findByRole('dialog')).findByText('Meena Stores'))

    expect(await screen.findByText('12/34 Mint Street, Bangalore')).toBeTruthy()
    expect(screen.getByText('Godown 7, Hosur Road')).toBeTruthy()
  })
})
