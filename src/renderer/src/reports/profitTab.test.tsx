import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { ProfitGroup, ProfitReport } from '@shared/ipc/contract'
import { fakeBackend, userWithRole } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const group = (key: string, label: string, over: Partial<ProfitGroup> = {}): ProfitGroup => ({
  key,
  label,
  revenueMinor: 40_000,
  costedRevenueMinor: 40_000,
  uncostedRevenueMinor: 0,
  costMinor: 30_000,
  profitMinor: 10_000,
  marginBp: 2500,
  ...over
})

const PROFIT: ProfitReport = {
  from: '2026-10-19',
  to: '2026-10-19',
  summary: {
    revenueMinor: 65_000,
    costedRevenueMinor: 60_000,
    uncostedRevenueMinor: 5_000,
    costMinor: 54_000,
    profitMinor: 6_000,
    marginBp: 1000
  },
  days: [group('2026-10-19', '2026-10-19')],
  byProduct: [
    group('1', 'Neem Soap (SOAP)'),
    group('2', 'Ponni Rice (RICE)', {
      profitMinor: -4_000,
      marginBp: -2000,
      uncostedRevenueMinor: 10_000
    })
  ],
  byCategory: [group('9', 'Toiletries')],
  byBill: [
    group('2', 'INV000002', { profitMinor: -4_000, marginBp: -2000 }),
    group('1', 'INV000001')
  ]
}

describe('Reports: profit and loss (M19-24)', () => {
  it('shows profit less expenses, and says what is left out', async () => {
    fakeBackend.on('reports:profit', () => PROFIT)
    fakeBackend.on('reports:profit-and-loss', () => ({
      from: '2026-10-19',
      to: '2026-10-19',
      salesMinor: 65_000,
      uncostedSalesMinor: 5_000,
      costMinor: 54_000,
      grossProfitMinor: 6_000,
      expenses: [{ expenseCategoryId: 1, name: 'Rent', count: 1, totalMinor: 2_000 }],
      expensesMinor: 2_000,
      netProfitMinor: 4_000
    }))
    renderApp('/reports?tab=profit')
    expect(await screen.findByText('Expenses: Rent')).toBeTruthy()
    expect(screen.getByText('Net profit')).toBeTruthy()
    expect(screen.getByText(/so the profit is never overstated/)).toBeTruthy()
  })
})

describe('Reports: profit and margin (M19-12)', () => {
  it('shows profit and margin, by day, category and item, and says what is left out', async () => {
    fakeBackend.on('reports:profit', () => PROFIT)
    renderApp('/reports?tab=profit')
    const items = await screen.findByRole('table', { name: 'Profit by item' })
    const rice = within(items).getByText('Ponni Rice (RICE)').closest('tr')!
    expect(within(rice).getByText('-20.0%')).toBeTruthy()
    expect(within(rice).getByText('₹100.00')).toBeTruthy()
    expect(screen.getByRole('table', { name: 'Profit by day' })).toBeTruthy()
    expect(screen.getByRole('table', { name: 'Profit by category' })).toBeTruthy()
    const bills = screen.getByRole('table', { name: 'Profit by bill' })
    const rows = within(bills).getAllByRole('row')
    // The bill that lost money comes first.
    expect(within(rows[1]!).getByText('INV000002')).toBeTruthy()
    expect(screen.getAllByText('10.0%').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Sales with no cost price').length).toBeGreaterThan(0)
  })

  it('saves the profit report as CSV for the dates on screen', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:profit', () => PROFIT)
    fakeBackend.on('reports:export', () => ({
      status: 'saved',
      fileName: 'profit_2026-10-19.csv',
      rows: 2
    }))
    renderApp('/reports?tab=profit&from=2026-10-19&to=2026-10-19')
    await screen.findByRole('table', { name: 'Profit by item' })
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:export')).toEqual([
        { report: 'profit', from: '2026-10-19', to: '2026-10-19' }
      ])
    )
  })

  it('has no Profit tab for someone without report.profit', async () => {
    fakeBackend.authState = {
      status: 'signed-in',
      user: userWithRole('manager', { permissions: ['report.view'] })
    }
    renderApp('/reports')
    await screen.findByRole('tab', { name: 'Sales' })
    expect(screen.queryByRole('tab', { name: 'Profit' })).toBeNull()
  })
})
