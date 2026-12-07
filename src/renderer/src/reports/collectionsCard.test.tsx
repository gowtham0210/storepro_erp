import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { CollectionsReport, SalesReport } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const EMPTY_SALES: SalesReport = {
  from: '2026-10-19',
  to: '2026-10-19',
  summary: {
    billCount: 0,
    grossMinor: 0,
    discountMinor: 0,
    taxMinor: 0,
    roundOffMinor: 0,
    billedMinor: 0,
    averageBillMinor: 0,
    refundCount: 0,
    refundsMinor: 0,
    refundedTaxMinor: 0,
    netSalesMinor: 0,
    voidedCount: 0,
    voidedMinor: 0,
    payments: [],
    collectedMinor: 0,
    paidBackMinor: 0,
    netCollectedMinor: 0,
    soldOnCreditMinor: 0
  },
  days: []
}

const COLLECTIONS: CollectionsReport = {
  from: '2026-10-19',
  to: '2026-10-19',
  owedToStoreMinor: 30_000,
  owedByStoreMinor: 250_000,
  byMethod: [
    {
      paymentMethodId: 1,
      methodName: 'Cash',
      kind: 'cash',
      onSalesMinor: 90_000,
      repaymentsMinor: 25_000,
      totalMinor: 115_000
    },
    {
      paymentMethodId: 2,
      methodName: 'UPI',
      kind: 'upi',
      onSalesMinor: 40_000,
      repaymentsMinor: 0,
      totalMinor: 40_000
    }
  ],
  onSalesMinor: 130_000,
  repaymentsMinor: 25_000,
  collectedMinor: 155_000
}

describe('Dashboard: credit and collections (M19-13)', () => {
  it('shows what was collected, with repayments apart from bills, and what is owed each way', async () => {
    fakeBackend.on('reports:sales', () => EMPTY_SALES)
    fakeBackend.on('reports:collections', () => COLLECTIONS)
    renderApp('/reports')
    const table = await screen.findByRole('table', { name: 'Money collected by payment method' })
    const cash = within(table).getByText('Cash').closest('tr')!
    expect(within(cash).getByText('₹900.00')).toBeTruthy()
    expect(within(cash).getByText('₹250.00')).toBeTruthy()
    expect(within(cash).getByText('₹1,150.00')).toBeTruthy()
    // UPI has no repayments: shown as a dash, not as zero money.
    const upi = within(table).getByText('UPI').closest('tr')!
    expect(within(upi).queryByText('₹0.00')).toBeNull()
    expect(screen.getByText('₹1,550.00')).toBeTruthy() // collected
    expect(screen.getByText('₹300.00')).toBeTruthy() // owed to the store
    expect(screen.getByText('₹2,500.00')).toBeTruthy() // owed by the store
  })
})
