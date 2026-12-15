import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { SaleDetail, SaleListItem } from '@shared/ipc/contract'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const SALE = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  checkoutKey: 'chk-101',
  completedAt: Date.UTC(2026, 9, 20, 6, 0),
  cashierUserId: 1,
  cashierName: 'Ravi Kumar',
  customerId: null,
  customerName: null,
  priceListName: null,
  pricesIncludeTax: true,
  placeOfSupplyCode: null,
  grossMinor: 0,
  discountMinor: 0,
  taxableMinor: 0,
  taxMinor: 0,
  roundOffMinor: 0,
  grandTotalMinor: 0,
  paidMinor: 0,
  tenderedMinor: 0,
  changeMinor: 0,
  lines: [],
  taxSummary: [],
  payments: [],
  refunds: [],
  voidInfo: null
} as SaleDetail

const ITEM: SaleListItem = {
  saleId: 101,
  invoiceNumber: 'INV000001',
  completedAt: SALE.completedAt,
  cashierName: 'Ravi Kumar',
  customerName: null,
  priceListName: null,
  lineCount: 1,
  grandTotalMinor: 0,
  paymentSummary: 'Cash',
  isVoided: false
}

async function openSale(): Promise<void> {
  fakeBackend.on('sales:list', () => ({ items: [ITEM], total: 1 }))
  fakeBackend.on('sales:get', () => SALE)
  fakeBackend.on('reports:sale-profit', () => ({
    revenueMinor: 40_000,
    costMinor: 32_000,
    costedRevenueMinor: 40_000,
    profitMinor: 8_000,
    uncostedLines: 1
  }))
  renderApp('/sales')
  await userEvent.click(await screen.findByRole('button', { name: 'View invoice INV000001' }))
}

describe('Profit on a bill (M11-22)', () => {
  it('shows what the bill earned to a person who may see profit', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('administrator') }
    await openSale()
    const dialog = await screen.findByRole('dialog', { name: /Invoice INV000001/i })
    expect(await within(dialog).findByText('Profit on this bill')).toBeTruthy()
    expect(within(dialog).getByText(/1 item has no cost price/)).toBeTruthy()
  })

  it('shows nothing about profit to a cashier', async () => {
    fakeBackend.authState = { status: 'signed-in', user: userWithRole('cashier') }
    await openSale()
    const dialog = await screen.findByRole('dialog', { name: /Invoice INV000001/i })
    expect(within(dialog).queryByText('Profit on this bill')).toBeNull()
    expect(fakeBackend.callsTo('reports:sale-profit')).toHaveLength(0)
  })
})
