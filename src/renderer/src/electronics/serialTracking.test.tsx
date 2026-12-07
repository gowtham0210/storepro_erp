import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ProductDetail, ProductListItem, SerialSettings } from '@shared/ipc/contract'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const PHONE: ProductListItem = {
  variantId: 11,
  productId: 1,
  productName: 'Phone X',
  variantName: null,
  sku: 'PHONE-X',
  barcodes: [],
  unitCode: 'pcs',
  categoryName: null,
  sellingPriceMinor: 10_000_00,
  mrpMinor: null,
  tracksInventory: true,
  onHandMilli: 0,
  active: true
}

const DETAIL: ProductDetail = {
  productId: 1,
  name: 'Phone X',
  categoryId: null,
  taxClassId: 2,
  hsnCode: null,
  tracksInventory: true,
  returnable: true,
  active: true,
  createdAt: 0,
  updatedAt: 0,
  variants: [
    {
      variantId: 11,
      variantName: null,
      sku: 'PHONE-X',
      unitCode: 'pcs',
      sellingPriceMinor: 10_000_00,
      mrpMinor: null,
      costPriceMinor: null,
      reorderLevelMilli: null,
      barcodes: [],
      active: true,
      onHandMilli: 0,
      hasHistory: false
    }
  ]
}

const OFF: SerialSettings = {
  productId: 1,
  tracksSerials: false,
  warrantyMonths: 0,
  cannotEnableReason: null,
  needsEnableFlow: false
}

function openPhone(electronics: boolean): void {
  if (electronics) {
    fakeBackend.on('store:get-profile', () => ({
      ...STORE,
      enabledModules: ['grocery', 'electronics']
    }))
  }
  fakeBackend.on('products:list', () => ({ items: [PHONE], total: 1 }))
  fakeBackend.on('products:get', () => DETAIL)
  renderApp('/products')
}

describe('serial tracking on the product screen (M25-03)', () => {
  it('shows nothing about serial numbers while the Electronics module is off', async () => {
    const user = userEvent.setup()
    openPhone(false)
    await user.click(await screen.findByText('Phone X'))
    const dialog = await screen.findByRole('dialog', { name: 'Phone X' })
    expect(within(dialog).getByText('Pack sizes and prices')).toBeTruthy()
    expect(within(dialog).queryByText('Serial numbers and warranty')).toBeNull()
    expect(fakeBackend.callsTo('serials:get-settings')).toEqual([])
  })

  it('switches tracking on with the warranty months', async () => {
    const user = userEvent.setup()
    fakeBackend.on('serials:get-settings', () => OFF)
    fakeBackend.on('serials:set-tracking', (input) => ({ ...OFF, ...input }))
    openPhone(true)
    await user.click(await screen.findByText('Phone X'))
    const dialog = await screen.findByRole('dialog', { name: 'Phone X' })
    const save = await within(dialog).findByRole('button', { name: 'Save serial settings' })
    expect((save as HTMLButtonElement).disabled).toBe(true)

    await user.click(within(dialog).getByRole('radio', { name: /Track each device/ }))
    await user.clear(within(dialog).getByLabelText(/^Warranty/))
    await user.type(within(dialog).getByLabelText(/^Warranty/), '12')
    await user.click(save)

    await waitFor(() =>
      expect(fakeBackend.callsTo('serials:set-tracking')).toEqual([
        { productId: 1, tracksSerials: true, warrantyMonths: 12 }
      ])
    )
  })

  it('says why tracking cannot be switched on when there is stock, and does not send it', async () => {
    const user = userEvent.setup()
    fakeBackend.on('serials:get-settings', () => ({
      ...OFF,
      cannotEnableReason: 'Phone X has 5 in stock. Use “Enable serial tracking” first.',
      needsEnableFlow: true
    }))
    openPhone(true)
    await user.click(await screen.findByText('Phone X'))
    const dialog = await screen.findByRole('dialog', { name: 'Phone X' })
    await user.click(await within(dialog).findByRole('radio', { name: /Track each device/ }))
    expect(await within(dialog).findByText(/Phone X has 5 in stock/)).toBeTruthy()
    const save = within(dialog).getByRole('button', { name: 'Save serial settings' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    expect(fakeBackend.callsTo('serials:set-tracking')).toEqual([])
  })

  it('refuses a warranty longer than 120 months before sending', async () => {
    const user = userEvent.setup()
    fakeBackend.on('serials:get-settings', () => ({ ...OFF, tracksSerials: true }))
    openPhone(true)
    await user.click(await screen.findByText('Phone X'))
    const dialog = await screen.findByRole('dialog', { name: 'Phone X' })
    await user.clear(await within(dialog).findByLabelText(/^Warranty/))
    await user.type(within(dialog).getByLabelText(/^Warranty/), '200')
    expect(await within(dialog).findByText('Enter 0 to 120 whole months')).toBeTruthy()
    expect(
      (within(dialog).getByRole('button', { name: 'Save serial settings' }) as HTMLButtonElement)
        .disabled
    ).toBe(true)
  })
})
