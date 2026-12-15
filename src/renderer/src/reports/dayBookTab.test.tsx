import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { DayBookReport } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'

const AT = Date.UTC(2026, 9, 19, 5, 0)
const REPORT: DayBookReport = {
  from: '2026-10-19',
  to: '2026-10-19',
  rows: [
    {
      at: AT,
      kind: 'sale',
      number: 'INV000001',
      party: 'Walk-in',
      billMinor: 10_000,
      inMinor: 10_000,
      outMinor: 0,
      note: null
    },
    {
      at: AT + 1000,
      kind: 'sale',
      number: 'INV000002',
      party: 'Meena Stores',
      billMinor: 20_000,
      inMinor: 0,
      outMinor: 0,
      note: null
    },
    {
      at: AT + 2000,
      kind: 'expense',
      number: '',
      party: 'Rent',
      billMinor: null,
      inMinor: 0,
      outMinor: 2_500,
      note: 'October rent'
    }
  ],
  inMinor: 10_000,
  outMinor: 2_500
}

describe('Reports: day book (M19-21)', () => {
  it('lists every document with money in and out, and the totals', async () => {
    fakeBackend.on('reports:day-book', () => REPORT)
    renderApp('/reports?tab=dayBook')
    const table = await screen.findByRole('table', { name: 'Day book' })
    expect(within(table).getByText('INV000001')).toBeTruthy()
    expect(within(table).getByText('Meena Stores')).toBeTruthy()
    expect(within(table).getByText('Expense')).toBeTruthy()
    expect(screen.getAllByText('Money in').length).toBeGreaterThan(0)
    expect(screen.getByText(/not what was put on the customer’s account/)).toBeTruthy()
  })

  it('says so when nothing was recorded', async () => {
    fakeBackend.on('reports:day-book', () => ({ ...REPORT, rows: [], inMinor: 0, outMinor: 0 }))
    renderApp('/reports?tab=dayBook')
    expect(await screen.findByText('Nothing was recorded in this period')).toBeTruthy()
  })
})
