import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

  it('saves the report as CSV, Excel or PDF for the dates on screen (M19-26)', async () => {
    const user = userEvent.setup()
    fakeBackend.on('reports:day-book', () => REPORT)
    fakeBackend.on('reports:export', () => ({ status: 'saved', fileName: 'a.csv', rows: 3 }))
    fakeBackend.on('reports:export-as', () => ({ status: 'saved', fileName: 'a.xlsx', rows: 3 }))
    renderApp('/reports?tab=dayBook')
    await screen.findByRole('table', { name: 'Day book' })

    await user.click(screen.getByRole('button', { name: 'Export Excel' }))
    await waitFor(() => expect(fakeBackend.callsTo('reports:export-as')).toHaveLength(1))
    await user.click(screen.getByRole('button', { name: 'Export PDF' }))
    await waitFor(() => expect(fakeBackend.callsTo('reports:export-as')).toHaveLength(2))
    await user.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() => expect(fakeBackend.callsTo('reports:export')).toHaveLength(1))

    const [excel, pdf] = fakeBackend.callsTo('reports:export-as')
    expect(excel).toMatchObject({ format: 'xlsx', request: { report: 'day-book' } })
    expect(pdf).toMatchObject({ format: 'pdf' })
  })
})
