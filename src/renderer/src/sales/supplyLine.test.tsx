import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import axe from 'axe-core'
import { describe, expect, it } from 'vitest'
import type { CustomerListItem, ItemLookup, SupplyPreview } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { findAndAdd } from '../test/billingEntry'
import { renderApp } from '../test/renderApp'
import { addItemToCart, createEmptyCart, setCartCustomer, toCheckoutInput } from './cart'

const RICE: ItemLookup = {
  variantId: 10,
  productId: 1,
  name: 'Ponni Rice 5 kg',
  sku: 'RICE-5KG',
  unitCode: 'pcs',
  allowsFraction: false,
  sellingPriceMinor: 32_000,
  mrpMinor: 35_000,
  taxClassId: 3, // GST 18%
  tracksInventory: true,
  onHandMilli: 20_000
}

const CHENNAI: CustomerListItem = {
  customerId: 5,
  name: 'Chennai Traders',
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: '33AAPFU0939F1Z2',
  stateCode: '33',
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

const INTER: SupplyPreview = {
  supply: 'inter',
  placeOfSupplyName: '33 Tamil Nadu',
  canChoose: true,
  otherStateName: '33 Tamil Nadu'
}
const INTRA: SupplyPreview = { ...INTER, supply: 'intra', placeOfSupplyName: null }

async function startBill(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  fakeBackend.on('products:search', () => [RICE])
  fakeBackend.on('customers:list', () => ({ items: [CHENNAI], total: 1 }))
  fakeBackend.on('sales:preview-supply', (input) => (input.supply === 'intra' ? INTRA : INTER))
  renderApp('/billing')
  await screen.findByRole('heading', { level: 1, name: 'Billing' })
  fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
  await findAndAdd(user, 'rice', 'Ponni Rice 5 kg')
  await user.click(screen.getByRole('button', { name: 'Add customer' }))
  const dialog = await screen.findByRole('dialog')
  await user.click(await within(dialog).findByText('Chennai Traders'))
  return user
}

describe('Billing counter: IGST choice (GST phase C, step 4)', () => {
  it('shows IGST for a customer in another state, and bills it as IGST', async () => {
    await startBill()
    const line = await screen.findByText(/Delivered to 33 Tamil Nadu: IGST is charged\./)
    expect(line).toBeTruthy()
    const preview = screen.getByRole('region', { name: 'Bill preview' })
    await waitFor(() => expect(within(preview).getByText(/IGST 18%/)).toBeTruthy())
    expect(within(preview).queryByText(/CGST/)).toBeNull()
  })

  it('lets the cashier choose that the customer collects here, which brings CGST and SGST back', async () => {
    const user = await startBill()
    await screen.findByText(/IGST is charged/)
    await user.click(screen.getByRole('button', { name: 'Customer collects here (CGST and SGST)' }))
    expect(
      await screen.findByText(/Customer collects the goods here: CGST and SGST are charged\./)
    ).toBeTruthy()
    const preview = screen.getByRole('region', { name: 'Bill preview' })
    await waitFor(() => expect(within(preview).getByText(/CGST 9%/)).toBeTruthy())
    expect(within(preview).queryByText(/IGST/)).toBeNull()
    // The choice goes to checkout, so the main program uses it.
    expect(fakeBackend.callsTo('sales:preview-supply').at(-1)).toMatchObject({
      customerId: 5,
      supply: 'intra'
    })
  })

  it('shows nothing when there is no customer, or no choice to make', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [RICE])
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
    await findAndAdd(user, 'rice', 'Ponni Rice 5 kg')
    expect(screen.queryByText(/IGST is charged/)).toBeNull()
    expect(screen.queryByText(/collects the goods here/)).toBeNull()
  })

  it('has no axe violations with the choice shown', async () => {
    await startBill()
    await screen.findByText(/IGST is charged/)
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } }
    })
    expect(results.violations).toEqual([])
  })
})

describe('Credit held for the customer, on the payment screen (Phase C advance)', () => {
  const status = (balanceMinor: number) =>
    fakeBackend.on('customers:get-credit-status', () => ({
      customerId: 5,
      allowCredit: false,
      limitMinor: null,
      usesDefaultLimit: false,
      balanceMinor,
      availableMinor: null
    }))

  it('offers On account, and says it is taken from the advance, for a customer who may not buy on credit', async () => {
    const user = await startBill()
    status(-50_000)
    fireEvent.keyDown(window, { key: 'F12', code: 'F12' })
    const dialog = await screen.findByRole('dialog', { name: 'Take payment' })
    const method = within(dialog).getByLabelText('Payment method') as HTMLSelectElement
    await waitFor(() =>
      expect(Array.from(method.options).some((o) => o.text === 'On account')).toBe(true)
    )
    await user.selectOptions(method, 'On account')
    expect(await within(dialog).findByText(/paid in advance/)).toBeTruthy()
  })

  it('does not offer On account when nothing is held and credit is not allowed', async () => {
    await startBill()
    status(0)
    fireEvent.keyDown(window, { key: 'F12', code: 'F12' })
    const dialog = await screen.findByRole('dialog', { name: 'Take payment' })
    const method = within(dialog).getByLabelText('Payment method') as HTMLSelectElement
    expect(Array.from(method.options).some((o) => o.text === 'On account')).toBe(false)
  })
})

describe('Ship to on the billing counter (Phase B)', () => {
  it('opens a delivery address box once a customer is chosen, and sends what is typed', async () => {
    const user = await startBill()
    await user.click(await screen.findByRole('button', { name: 'Deliver to a different address' }))
    const box = await screen.findByLabelText('Delivery address for this bill')
    await user.type(box, 'Godown 7, Mattuthavani')
    expect((box as HTMLTextAreaElement).value).toBe('Godown 7, Mattuthavani')
    const results = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false } }
    })
    expect(results.violations).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.queryByLabelText('Delivery address for this bill')).toBeNull()
  })

  it('shows the billing address and the delivery address of the customer', async () => {
    await startBill()
    expect(await screen.findByText('Billing address')).toBeTruthy()
    expect(screen.getByText('Delivery address')).toBeTruthy()
  })

  it('has no delivery address control for a walk-in bill', async () => {
    const user = userEvent.setup()
    fakeBackend.on('products:search', () => [RICE])
    renderApp('/billing')
    await screen.findByRole('heading', { level: 1, name: 'Billing' })
    fireEvent.keyDown(window, { key: 'F4', code: 'F4' })
    await findAndAdd(user, 'rice', 'Ponni Rice 5 kg')
    expect(screen.queryByRole('button', { name: 'Deliver to a different address' })).toBeNull()
  })

  it('sends it to checkout only when something was typed, and forgets it for the next customer', () => {
    const paid = [{ paymentMethodId: 1, amountMinor: 100 }]
    let cart = addItemToCart(createEmptyCart(), RICE)
    expect(toCheckoutInput(cart, paid)).not.toHaveProperty('shippingAddress')
    cart = { ...cart, shippingAddress: '  Shop 2, Anna Nagar  ' }
    expect(toCheckoutInput(cart, paid)).toMatchObject({ shippingAddress: 'Shop 2, Anna Nagar' })
    cart = setCartCustomer(cart, { customerId: 6, name: 'Other' })
    expect(cart.shippingAddress).toBe('')
  })
})

describe('The bill carries the cashier’s choice to checkout', () => {
  const paid = [{ paymentMethodId: 1, amountMinor: 100 }]
  it('sends supply only when the cashier chose, and forgets it for the next customer', () => {
    let cart = addItemToCart(createEmptyCart(), RICE)
    expect(toCheckoutInput(cart, paid)).not.toHaveProperty('supply')
    cart = { ...cart, supply: 'intra' }
    expect(toCheckoutInput(cart, paid)).toMatchObject({ supply: 'intra' })
    cart = setCartCustomer(cart, { customerId: 6, name: 'Other' })
    expect(cart.supply).toBeNull()
    expect(toCheckoutInput(cart, paid)).not.toHaveProperty('supply')
  })
})
