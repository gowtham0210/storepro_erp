import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { SalesBreakdownReport } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const row = (key: number, label: string, over = {}) => ({
  key,
  label,
  billCount: 2,
  grossMinor: 40_000,
  discountMinor: 0,
  taxMinor: 1_900,
  billedMinor: 40_000,
  refundsMinor: 0,
  netSalesMinor: 40_000,
  soldOnCreditMinor: 0,
  ...over
})

const report = (by: SalesBreakdownReport['by'], over = {}): SalesBreakdownReport => ({
  from: '2026-10-19',
  to: '2026-10-19',
  by,
  rows: [row(1, 'Asha'), row(2, 'Balu', { refundsMinor: 10_000, netSalesMinor: 30_000 })],
  totals: {
    billCount: 4,
    grossMinor: 80_000,
    discountMinor: 0,
    taxMinor: 3_800,
    billedMinor: 80_000,
    refundsMinor: 10_000,
    netSalesMinor: 70_000,
    soldOnCreditMinor: 0
  },
  unallocatedRoundOffMinor: 0,
  ...over
})

describe('Reports: sales by cashier, category and customer (M19-14)', () => {
  it('splits by cashier first, then asks again when another split is chosen', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:sales-by', (input) => report(input.by))
    renderApp('/reports?tab=salesBy')
    const table = await screen.findByRole('table', { name: 'Sales by cashier' })
    const balu = within(table).getByText('Balu').closest('tr')!
    expect(within(balu).getByText('₹100.00')).toBeTruthy() // refunded
    expect(within(balu).getByText('₹300.00')).toBeTruthy() // net
    expect(screen.getByText('The same total as the sales report for these dates.')).toBeTruthy()

    await user.selectOptions(screen.getByLabelText('Split sales by'), 'category')
    await screen.findByRole('table', { name: 'Sales by category' })
    expect((fakeBackend.callsTo('reports:sales-by') as { by: string }[]).map((c) => c.by)).toEqual([
      'cashier',
      'category'
    ])
    // Credit is not worked out by category.
    expect(screen.queryByRole('columnheader', { name: 'Sold on credit' })).toBeNull()
  })

  it('says round-off belongs to whole bills in a category split', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:sales-by', (input) =>
      report(input.by, input.by === 'category' ? { unallocatedRoundOffMinor: -50 } : {})
    )
    renderApp('/reports?tab=salesBy')
    await screen.findByRole('table', { name: 'Sales by cashier' })
    await user.selectOptions(screen.getByLabelText('Split sales by'), 'category')
    expect(await screen.findByText(/belongs to whole bills, not to a category/)).toBeTruthy()
  })

  it('saves the split on screen as CSV', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:sales-by', (input) => report(input.by))
    fakeBackend.on('reports:export', () => ({
      status: 'saved',
      fileName: 'sales-by-customer_2026-10-19.csv',
      rows: 2
    }))
    renderApp('/reports?tab=salesBy&from=2026-10-19&to=2026-10-19')
    await screen.findByRole('table', { name: 'Sales by cashier' })
    await user.selectOptions(screen.getByLabelText('Split sales by'), 'customer')
    await screen.findByRole('table', { name: 'Sales by customer' })
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:export')).toEqual([
        { report: 'sales-by', by: 'customer', from: '2026-10-19', to: '2026-10-19' }
      ])
    )
  })
})
