import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type { ItemLookup } from '@shared/ipc/contract'
import { findAndAdd } from '../test/billingEntry'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { addItemToCart, createEmptyCart, toCheckoutInput, updateLineNote } from './cart'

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

describe('Order number and details on the bill screen (M11-18, M11-19)', () => {
  it('opens the details, takes up to four extra ones, and has no axe violations', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [RICE])
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
    await findAndAdd(user, 'rice', 'Ponni Rice 5 kg')

    await user.click(screen.getByRole('button', { name: 'Add order number or other details' }))
    await user.type(screen.getByLabelText('Buyer’s order number'), 'PO-12')
    for (let i = 0; i < 4; i++) {
      await user.click(screen.getByRole('button', { name: 'Add a detail' }))
    }
    expect(screen.getAllByLabelText('Detail name')).toHaveLength(4)
    expect(screen.queryByRole('button', { name: 'Add a detail' })).toBeNull()

    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } }
    })
    expect(results.violations).toEqual([])
  })

  it('sends them to checkout only when something was typed, and drops half-filled details', () => {
    const paid = [{ paymentMethodId: 1, amountMinor: 100 }]
    let cart = addItemToCart(createEmptyCart(), RICE)
    expect(toCheckoutInput(cart, paid)).not.toHaveProperty('references')
    cart = {
      ...cart,
      references: {
        poNumber: ' PO-12 ',
        poDate: '',
        custom: [
          { label: 'Vehicle no.', value: 'TN 59' },
          { label: 'Empty', value: '' }
        ]
      }
    }
    expect(toCheckoutInput(cart, paid).references).toEqual({
      poNumber: 'PO-12',
      poDate: null,
      custom: [{ label: 'Vehicle no.', value: 'TN 59' }]
    })
  })

  it('sends the note typed on a line, and nothing when it is cleared (M11-15)', () => {
    const paid = [{ paymentMethodId: 1, amountMinor: 100 }]
    let cart = addItemToCart(createEmptyCart(), RICE)
    expect(toCheckoutInput(cart, paid).lines[0]).not.toHaveProperty('note')
    cart = updateLineNote(cart, 10, '  Gift wrapped ')
    expect(toCheckoutInput(cart, paid).lines[0]!.note).toBe('Gift wrapped')
    cart = updateLineNote(cart, 10, '   ')
    expect(toCheckoutInput(cart, paid).lines[0]).not.toHaveProperty('note')
  })
})
