import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { PayablesReport, ReceivablesReport } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const NO_AGE = { days0to30: 0, days31to60: 0, days61to90: 0, over90: 0 }

const RECEIVABLES: ReceivablesReport = {
  asOf: '2026-10-19',
  items: [
    {
      customerId: 1,
      name: 'Meena Stores',
      phone: '9840012345',
      balanceMinor: 220_000,
      ageing: { days0to30: 70_000, days31to60: 50_000, days61to90: 0, over90: 100_000 },
      lastRepaymentOn: '2026-10-19'
    },
    {
      customerId: 2,
      name: 'Anand Traders',
      phone: null,
      balanceMinor: 30_000,
      ageing: { ...NO_AGE, days0to30: 30_000 },
      lastRepaymentOn: null
    }
  ],
  totalOwedMinor: 250_000,
  ageing: { days0to30: 100_000, days31to60: 50_000, days61to90: 0, over90: 100_000 },
  advancesMinor: 40_000
}

const PAYABLES: PayablesReport = {
  asOf: '2026-10-19',
  weekEnd: '2026-10-25',
  items: [
    {
      supplierId: 1,
      name: 'Anand Wholesale',
      balanceMinor: 550_000,
      ageing: { ...NO_AGE, days0to30: 200_000, days31to60: 350_000 },
      overdueMinor: 350_000,
      dueThisWeekMinor: 0
    },
    {
      supplierId: 2,
      name: 'Sri Balaji Traders',
      balanceMinor: 160_000,
      ageing: { ...NO_AGE, days0to30: 160_000 },
      overdueMinor: 0,
      dueThisWeekMinor: 140_000
    }
  ],
  totalOwedMinor: 710_000,
  ageing: { ...NO_AGE, days0to30: 360_000, days31to60: 350_000 },
  overdueMinor: 350_000,
  dueThisWeekMinor: 140_000,
  advancesMinor: 70_000
}

describe('Reports: money owed to the store and by the store (M19-10, M19-11)', () => {
  it('shows who owes the store money, split by age, with totals', async () => {
    fakeBackend.on('reports:receivables', () => RECEIVABLES)
    renderApp('/reports?tab=receivables')
    const table = await screen.findByRole('table', { name: 'Money owed by customers' })
    const meena = within(table).getByText('Meena Stores').closest('tr')!
    expect(within(meena).getByText('₹2,200.00')).toBeTruthy()
    expect(within(meena).getByText('₹700.00')).toBeTruthy()
    expect(within(meena).getByText('₹1,000.00')).toBeTruthy()
    expect(within(meena).getByText('9840012345')).toBeTruthy()
    expect(screen.getByText('₹2,500.00')).toBeTruthy()
    // Money paid ahead is shown apart from what is owed.
    expect(screen.getByText('Paid ahead')).toBeTruthy()
    expect(screen.getByText('₹400.00')).toBeTruthy()
    // It is as of today, so there is no date range.
    expect(screen.queryByRole('group', { name: /period|date range/i })).toBeNull()
  })

  it('saves the receivables list as CSV', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:receivables', () => RECEIVABLES)
    fakeBackend.on('reports:export', () => ({
      status: 'saved',
      fileName: 'receivables_2026-10-19.csv',
      rows: 2
    }))
    renderApp('/reports?tab=receivables')
    await screen.findByRole('table', { name: 'Money owed by customers' })
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:export')).toEqual([{ report: 'receivables' }])
    )
  })

  it('says so when nobody owes money', async () => {
    fakeBackend.on('reports:receivables', () => ({
      ...RECEIVABLES,
      items: [],
      totalOwedMinor: 0,
      ageing: NO_AGE,
      advancesMinor: 0
    }))
    renderApp('/reports?tab=receivables')
    expect(await screen.findByText('No customer owes money')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Export CSV' }).hasAttribute('disabled')).toBe(true)
  })

  it('shows whom the store owes, with overdue and due this week', async () => {
    fakeBackend.on('reports:payables', () => PAYABLES)
    renderApp('/reports?tab=payables')
    const table = await screen.findByRole('table', { name: 'Money owed to suppliers' })
    const anand = within(table).getByText('Anand Wholesale').closest('tr')!
    expect(within(anand).getByText('₹5,500.00')).toBeTruthy()
    expect(within(anand).getAllByText('₹3,500.00').length).toBeGreaterThan(0)
    const balaji = within(table).getByText('Sri Balaji Traders').closest('tr')!
    expect(within(balaji).getByText('₹1,400.00')).toBeTruthy()
    expect(screen.getByText('₹7,100.00')).toBeTruthy()
    expect(screen.getByText(/Today is /)).toBeTruthy()
  })

  it('saves the payables list as CSV', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:payables', () => PAYABLES)
    fakeBackend.on('reports:export', () => ({
      status: 'saved',
      fileName: 'payables_2026-10-19.csv',
      rows: 2
    }))
    renderApp('/reports?tab=payables')
    await screen.findByRole('table', { name: 'Money owed to suppliers' })
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:export')).toEqual([{ report: 'payables' }])
    )
  })
})
