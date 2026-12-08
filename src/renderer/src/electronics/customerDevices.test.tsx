import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { CustomerDevice, CustomerListItem } from '@shared/ipc/contract'
import { fakeBackend, STORE } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const RAVI: CustomerListItem = {
  customerId: 2,
  name: 'Ravi Kumar',
  phone: null,
  email: null,
  address: null,
  taxRegistrationNumber: null,
  active: true,
  allowCredit: true,
  creditLimitMinor: 5_000_00,
  saleCount: 1,
  lastPurchaseAt: null,
  priceListId: null,
  priceListName: null,
  balanceMinor: 0,
  overdueMinor: 0
}

const DEVICES: CustomerDevice[] = [
  {
    serialUnitId: 1,
    productName: 'Phone X',
    variantName: null,
    serialPrimary: 'SN-1',
    serialSecondary: '490154203237518',
    isPlaceholder: false,
    saleId: 11,
    invoiceNumber: 'INV000011',
    soldAt: Date.UTC(2026, 8, 1, 6, 30),
    status: 'SOLD',
    warranty: { state: 'in_warranty', months: 12, endsOn: '2027-09-01', note: null }
  },
  {
    serialUnitId: 2,
    productName: 'Tablet Y',
    variantName: '64 GB',
    serialPrimary: 'TAB-1',
    serialSecondary: null,
    isPlaceholder: false,
    saleId: 12,
    invoiceNumber: 'INV000012',
    soldAt: Date.UTC(2025, 0, 10, 6, 30),
    status: 'SOLD',
    warranty: { state: 'expired', months: 6, endsOn: '2025-07-10', note: null }
  },
  {
    serialUnitId: 3,
    productName: 'Phone Z',
    variantName: null,
    serialPrimary: 'SN-9',
    serialSecondary: null,
    isPlaceholder: false,
    saleId: 13,
    invoiceNumber: 'INV000013',
    soldAt: Date.UTC(2026, 9, 1, 6, 30),
    status: 'IN_STOCK',
    warranty: {
      state: 'ended',
      months: 12,
      endsOn: '2027-10-01',
      note: 'The device was returned from invoice INV000013'
    }
  }
]

function serve(modules: ('grocery' | 'electronics')[]): void {
  fakeBackend.on('store:get-profile', () => ({ ...STORE, enabledModules: modules }))
  fakeBackend.on('customers:list', () => ({ items: [RAVI], total: 1 }))
  fakeBackend.on('customers:get-credit-status', () => ({
    customerId: 2,
    allowCredit: true,
    limitMinor: 5_000_00,
    usesDefaultLimit: false,
    balanceMinor: 0,
    availableMinor: 5_000_00
  }))
  fakeBackend.on('customers:list-invoices', () => [])
  fakeBackend.on('customers:list-repayments', () => ({ items: [], total: 0 }))
  fakeBackend.on('customers:get-statement', () => ({
    customerId: 2,
    customerName: 'Ravi Kumar',
    from: null,
    to: '2026-10-19',
    broughtForwardMinor: 0,
    entries: [],
    totals: { soldMinor: 0, refundedMinor: 0, repaidMinor: 0, otherMinor: 0 },
    closingBalanceMinor: 0
  }))
  fakeBackend.on('serials:customer-devices', () => DEVICES)
  fakeBackend.on('credit:get-settings', () => ({ defaultLimitMinor: 2_000_00, overdueDays: 30 }))
}

describe('devices on the customer account page (M25-16)', () => {
  it('lists the devices bought, with the invoice and where each warranty stands', async () => {
    const user = userEvent.setup()
    serve(['grocery', 'electronics'])
    renderApp('/customers')
    await user.click(await screen.findByRole('button', { name: 'Account for Ravi Kumar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Account for Ravi Kumar' })
    const table = await within(dialog).findByRole('table', { name: 'Devices bought' })
    expect(fakeBackend.callsTo('serials:customer-devices')).toEqual([{ customerId: 2 }])

    const phone = (await within(table).findByText('INV000011')).closest('tr')!
    expect(phone.textContent).toContain('Phone X')
    expect(phone.textContent).toContain('SN-1 / 490154203237518')
    expect(phone.textContent).toContain('In warranty')
    expect(phone.textContent).toContain('Until 1 Sept 2027')

    const tablet = within(table).getByText('INV000012').closest('tr')!
    expect(tablet.textContent).toContain('Tablet Y (64 GB)')
    expect(tablet.textContent).toContain('Expired')
    expect(tablet.textContent).toContain('Ended 10 Jul 2025')

    // A returned device has no warranty left, whatever the date was.
    const returned = within(table).getByText('INV000013').closest('tr')!
    expect(returned.textContent).toContain('Returned')
    expect(returned.textContent).not.toContain('Until')
  })

  it('shows no devices section, and asks for none, while Electronics is off', async () => {
    const user = userEvent.setup()
    serve(['grocery'])
    renderApp('/customers')
    await user.click(await screen.findByRole('button', { name: 'Account for Ravi Kumar' }))
    const dialog = await screen.findByRole('dialog', { name: 'Account for Ravi Kumar' })
    await within(dialog).findByRole('region', { name: 'Account summary' })
    expect(within(dialog).queryByText('Devices bought')).toBeNull()
    expect(fakeBackend.callsTo('serials:customer-devices')).toEqual([])
  })
})
