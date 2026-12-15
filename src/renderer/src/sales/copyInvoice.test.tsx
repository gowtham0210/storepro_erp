import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { ItemLookup, SaleDetail } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { createEmptyCart, saleToCart } from './cart'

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

const SALE = {
  saleId: 7,
  invoiceNumber: 'INV000007',
  customerId: null,
  customerName: null,
  lines: [
    { variantId: 10, description: 'Ponni Rice 5 kg', sku: 'RICE-5KG', quantityMilli: 3_000 },
    { variantId: 99, description: 'Old Item', sku: 'OLD', quantityMilli: 1_000 }
  ]
} as unknown as SaleDetail

describe('Copy an invoice into a new bill (M11-21)', () => {
  it('puts the same items and quantities on a new bill, and names what cannot be sold now', () => {
    const { cart, missing } = saleToCart(SALE, new Map([[10, RICE]]), null)
    expect(cart.lines).toHaveLength(1)
    expect(cart.lines[0]).toMatchObject({
      variantId: 10,
      quantityMilli: 3_000,
      unitPriceMinor: 32_000
    })
    expect(missing).toEqual(['Old Item'])
    expect(cart.checkoutKey).not.toBe(createEmptyCart().checkoutKey)
  })

  it('opens the bill screen with the items of the old invoice', async () => {
    fakeBackend.on('sales:get', () => SALE)
    fakeBackend.on('products:search', () => [RICE])
    const { router } = renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })

    await router.navigate('/billing', { state: { copySaleId: 7 } })

    expect(await screen.findByText(/Items of INV000007 are on the bill/)).toBeTruthy()
    expect((await screen.findAllByText('Ponni Rice 5 kg')).length).toBeGreaterThan(0)
  })
})
