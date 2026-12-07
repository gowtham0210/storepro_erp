import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type {
  CheckoutInput,
  CustomerListItem,
  CustomerSummary,
  ItemLookup,
  PriceList
} from '@shared/ipc/contract'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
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
  taxClassId: 2,
  tracksInventory: false,
  onHandMilli: 0
}

const customer = (overrides: Partial<CustomerListItem>): CustomerListItem => ({
  customerId: 1,
  name: 'Meena Stores',
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null,
  active: true,
  allowCredit: false,
  creditLimitMinor: null,
  saleCount: 0,
  lastPurchaseAt: null,
  priceListId: 7,
  priceListName: 'Wholesale',
  balanceMinor: 0,
  overdueMinor: 0,
  ...overrides
})

const MEENA = customer({})
const RAVI = customer({ customerId: 2, name: 'Ravi Kumar', priceListId: null, priceListName: null })

const list = (priceListId: number, name: string, isStandard = false): PriceList => ({
  priceListId,
  name,
  isStandard,
  archived: false,
  itemCount: 0,
  customerCount: 0
})

describe('Customer price lists at the counter (M10-11)', () => {
  async function addRiceFor(user: ReturnType<typeof userEvent.setup>, name: string | null) {
    fakeBackend.on('products:find-by-barcode', () => RICE)
    fakeBackend.on('customers:list', () => ({ items: [MEENA, RAVI], total: 2 }))
    renderApp('/billing')
    if (name) {
      await user.click(await screen.findByRole('button', { name: 'Add customer' }))
      const picker = await screen.findByRole('dialog', { name: 'Choose a customer' })
      await user.click(await within(picker).findByRole('button', { name: new RegExp(name) }))
    }
    await user.type(await screen.findByLabelText('Scan barcode or enter SKU'), 'RICE-5KG{Enter}')
    return screen.findByRole('table', { name: 'Current bill items' })
  }

  it('prices the line from the customer’s list and says where the price came from', async () => {
    const user = userEvent.setup()
    fakeBackend.on('prices:resolve', (input) => [
      {
        variantId: RICE.variantId,
        unitPriceMinor: input.customerId === 1 ? 30_000 : 32_000,
        listUnitPriceMinor: input.customerId === 1 ? 30_000 : 32_000,
        offers: [],
        source: input.customerId === 1 ? 'customer_list' : 'catalogue',
        priceListId: input.customerId === 1 ? 7 : null,
        priceListName: input.customerId === 1 ? 'Wholesale' : null,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      }
    ])
    const table = await addRiceFor(user, 'Meena')
    expect(await within(table).findByText('Wholesale price')).toBeTruthy()
    expect(within(table).getAllByText('₹300.00').length).toBeGreaterThan(0)
    expect(screen.getByText('Wholesale prices')).toBeTruthy()
    expect(fakeBackend.callsTo('prices:resolve')).toContainEqual({
      customerId: 1,
      lines: [{ variantId: RICE.variantId, quantityMilli: 1000 }]
    })
  })

  it('sends the list price at checkout, not as an override', async () => {
    const user = userEvent.setup()
    fakeBackend.on('prices:resolve', () => [
      {
        variantId: RICE.variantId,
        unitPriceMinor: 30_000,
        listUnitPriceMinor: 30_000,
        offers: [],
        source: 'customer_list',
        priceListId: 7,
        priceListName: 'Wholesale',
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      }
    ])
    fakeBackend.on('sales:checkout', (input: CheckoutInput) => {
      throw new Error(`stop after recording ${input.lines.length} line`)
    })
    const table = await addRiceFor(user, 'Meena')
    await within(table).findByText('Wholesale price')
    fireEvent.keyDown(window, { key: 'F12', code: 'F12' })
    const pay = await screen.findByRole('dialog', { name: 'Take payment' })
    await user.click(within(pay).getByRole('button', { name: 'Complete sale' }))
    await waitFor(() => expect(fakeBackend.callsTo('sales:checkout')).toHaveLength(1))
    expect(fakeBackend.callsTo('sales:checkout')[0]).toEqual(
      expect.objectContaining({
        customerId: 1,
        lines: [expect.objectContaining({ variantId: RICE.variantId, unitPriceMinor: 30_000 })]
      })
    )
    expect(screen.queryByText('Overridden')).toBeNull()
  })

  it('shows an offer on the line and sends the offer price at checkout', async () => {
    const user = userEvent.setup()
    fakeBackend.on('prices:resolve', () => [
      {
        variantId: RICE.variantId,
        unitPriceMinor: 28_800,
        listUnitPriceMinor: 32_000,
        offers: [{ offerId: 1, name: 'Diwali', savingMinor: 3_200 }],
        source: 'catalogue',
        priceListId: null,
        priceListName: null,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      }
    ])
    fakeBackend.on('sales:checkout', () => {
      throw new Error('stop')
    })
    const table = await addRiceFor(user, null)
    expect(await within(table).findByText('Diwali offer')).toBeTruthy()
    expect(within(table).getAllByText('₹288.00').length).toBeGreaterThan(0)
    fireEvent.keyDown(window, { key: 'F12', code: 'F12' })
    const pay = await screen.findByRole('dialog', { name: 'Take payment' })
    await user.click(within(pay).getByRole('button', { name: 'Complete sale' }))
    await waitFor(() => expect(fakeBackend.callsTo('sales:checkout')).toHaveLength(1))
    expect(fakeBackend.callsTo('sales:checkout')[0]).toEqual(
      expect.objectContaining({
        lines: [expect.objectContaining({ unitPriceMinor: 28_800 })]
      })
    )
    expect(screen.queryByText('Overridden')).toBeNull()
  })

  it('keeps the catalogue price for a walk-in customer', async () => {
    const user = userEvent.setup()
    fakeBackend.on('prices:resolve', () => [
      {
        variantId: RICE.variantId,
        unitPriceMinor: 32_000,
        listUnitPriceMinor: 32_000,
        offers: [],
        source: 'catalogue',
        priceListId: null,
        priceListName: null,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      }
    ])
    const table = await addRiceFor(user, null)
    expect(within(table).getAllByText('₹320.00').length).toBeGreaterThan(0)
    expect(within(table).queryByText(/Wholesale|Standard list price|Special price/)).toBeNull()
    expect(screen.queryByText('Overridden')).toBeNull()
  })
})

describe('Assigning a price list to a customer (M10-11)', () => {
  const lists = [list(1, 'Standard', true), list(7, 'Wholesale'), list(8, 'Staff')]

  it('saves the chosen list for the customer', async () => {
    const user = userEvent.setup()
    fakeBackend.on('customers:list', () => ({ items: [RAVI], total: 1 }))
    fakeBackend.on('price-lists:list', () => lists)
    fakeBackend.on(
      'price-lists:assign',
      (input) => ({ customerId: input.customerId }) as CustomerSummary
    )
    renderApp('/customers')
    await user.click(await screen.findByRole('button', { name: 'Price list for Ravi Kumar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Price list for Ravi Kumar' })
    const select = await within(dialog).findByLabelText('Price list')
    expect(within(select).queryByRole('option', { name: 'Standard' })).toBeNull()
    await user.selectOptions(select, 'Staff')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('price-lists:assign')).toEqual([{ customerId: 2, priceListId: 8 }])
    )
  })

  it('shows each customer’s list in the customer table', async () => {
    fakeBackend.on('customers:list', () => ({ items: [MEENA, RAVI], total: 2 }))
    renderApp('/customers')
    const table = await screen.findByRole('table', { name: 'Customers' })
    const row = async (name: string) => (await within(table).findByText(name)).closest('tr')!
    expect((await row('Meena Stores')).textContent).toContain('Wholesale')
    expect((await row('Ravi Kumar')).textContent).toContain('Standard')
  })

  it('is not offered to a cashier', async () => {
    fakeBackend.on('customers:list', () => ({ items: [MEENA], total: 1 }))
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    renderApp('/customers')
    await screen.findByRole('button', { name: 'Credit for Meena Stores' }).catch(() => null)
    await screen.findByText('Meena Stores')
    expect(screen.queryByRole('button', { name: 'Price list for Meena Stores' })).toBeNull()
  })
})
