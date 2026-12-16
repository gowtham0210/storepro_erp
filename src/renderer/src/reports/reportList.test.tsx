import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { emptyAgeing } from '@shared/ageing'
import type { SalesReport } from '@shared/ipc/contract'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { REPORT_GROUPS, TABS, visibleReportGroups } from './reportGroups'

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

function registerReportMocks(): void {
  fakeBackend.on('reports:sales', ({ from, to }) => ({ ...EMPTY_SALES, from, to }))
  fakeBackend.on('reports:stock', () => ({
    items: [],
    totals: { itemCount: 0, lowCount: 0, outCount: 0, valueMinor: 0, itemsWithoutCost: 0 },
    byCategory: []
  }))
  fakeBackend.on('reports:day-book', ({ from, to }) => ({
    from,
    to,
    rows: [],
    inMinor: 0,
    outMinor: 0
  }))
  fakeBackend.on('reports:expenses', ({ from, to }) => ({
    from,
    to,
    count: 0,
    totalMinor: 0,
    voidedCount: 0,
    voidedMinor: 0,
    byCategory: [],
    byMethod: []
  }))
  fakeBackend.on('reports:receivables', () => ({
    asOf: '2026-10-19',
    items: [],
    totalOwedMinor: 0,
    ageing: emptyAgeing(),
    advancesMinor: 0
  }))
}

describe('Report groups and navigation', () => {
  it('puts every TabId in exactly one group with its label', () => {
    const entries = REPORT_GROUPS.flatMap((group) => group.items)
    const ids = entries.map((item) => item.id)

    expect(ids).toHaveLength(TABS.length)
    expect(new Set(ids).size).toBe(TABS.length)
    for (const [id, label] of TABS) {
      expect(entries.filter((item) => item.id === id)).toEqual([{ id, label }])
    }
    expect(REPORT_GROUPS.map((group) => group.heading)).toEqual([
      null,
      'Sales',
      'Stock and purchases',
      'Accounts',
      'Money owed',
      'Devices'
    ])
  })

  it('filters visibleReportGroups by profit, GST and electronics flags', () => {
    const all = visibleReportGroups({ canSeeProfit: true, gst: true, electronics: true })
    expect(all.map((group) => group.heading)).toEqual([
      null,
      'Sales',
      'Stock and purchases',
      'Accounts',
      'Money owed',
      'Devices'
    ])

    const noElectronics = visibleReportGroups({
      canSeeProfit: true,
      gst: true,
      electronics: false
    })
    expect(noElectronics.find((group) => group.heading === 'Devices')).toBeUndefined()
    expect(noElectronics).toHaveLength(5)

    const noProfit = visibleReportGroups({ canSeeProfit: false, gst: true, electronics: true })
    expect(noProfit.find((group) => group.heading === 'Accounts')?.items.map((i) => i.id)).toEqual([
      'dayBook',
      'expenses',
      'gst'
    ])

    const noGst = visibleReportGroups({ canSeeProfit: true, gst: false, electronics: true })
    expect(noGst.find((group) => group.heading === 'Accounts')?.items.map((i) => i.id)).toEqual([
      'profit',
      'dayBook',
      'expenses'
    ])

    const neitherProfitNorGst = visibleReportGroups({
      canSeeProfit: false,
      gst: false,
      electronics: false
    })
    expect(
      neitherProfitNorGst.find((group) => group.heading === 'Accounts')?.items.map((i) => i.id)
    ).toEqual(['dayBook', 'expenses'])
  })

  it.each([
    ['sales', 'Sales'],
    ['stock', 'Stock'],
    ['expenses', 'Expenses'],
    ['receivables', 'Owed to us']
  ] as const)('selects %s from the URL in both list and dropdown', async (id, label) => {
    registerReportMocks()
    renderApp(`/reports?tab=${id}`)

    const tab = await screen.findByRole('tab', { name: label })
    expect(tab.getAttribute('aria-selected')).toBe('true')
    const selectedTabs = screen
      .getAllByRole('tab')
      .filter((el) => el.getAttribute('aria-selected') === 'true')
    expect(selectedTabs).toHaveLength(1)
    expect((screen.getByLabelText('Report') as HTMLSelectElement).value).toBe(id)
  })

  it('falls back to Overview when the tab parameter is unknown', async () => {
    registerReportMocks()
    renderApp('/reports?tab=unknownReport')

    const overview = await screen.findByRole('tab', { name: 'Overview' })
    expect(overview.getAttribute('aria-selected')).toBe('true')
    const selectedTabs = screen
      .getAllByRole('tab')
      .filter((el) => el.getAttribute('aria-selected') === 'true')
    expect(selectedTabs).toHaveLength(1)
    expect((screen.getByLabelText('Report') as HTMLSelectElement).value).toBe('overview')
  })

  it('gives each visible group tablist its accessible name', async () => {
    registerReportMocks()
    renderApp('/reports')
    await screen.findByRole('tab', { name: 'Overview' })

    for (const name of ['Reports', 'Sales', 'Stock and purchases', 'Accounts', 'Money owed']) {
      expect(screen.getByRole('tablist', { name })).toBeTruthy()
    }
  })

  it('opens a report from a row click or dropdown choice while keeping from and to', async () => {
    const user = userEvent.setup()
    registerReportMocks()
    renderApp('/reports?from=2026-10-10&to=2026-10-15')

    await waitFor(() =>
      expect(fakeBackend.callsTo('reports:sales')).toContainEqual({
        from: '2026-10-10',
        to: '2026-10-15'
      })
    )

    await user.click(screen.getByRole('tab', { name: 'Day book' }))
    await screen.findByRole('table', { name: 'Day book' })
    expect(fakeBackend.callsTo('reports:day-book')).toContainEqual({
      from: '2026-10-10',
      to: '2026-10-15'
    })
    expect((screen.getByLabelText('From') as HTMLInputElement).value).toBe('2026-10-10')
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe('2026-10-15')

    await user.selectOptions(screen.getByLabelText('Report'), 'expenses')
    await screen.findByRole('table', { name: 'Expenses by category' })
    expect(fakeBackend.callsTo('reports:expenses')).toContainEqual({
      from: '2026-10-10',
      to: '2026-10-15'
    })
    expect((screen.getByLabelText('From') as HTMLInputElement).value).toBe('2026-10-10')
    expect((screen.getByLabelText('To') as HTMLInputElement).value).toBe('2026-10-15')
  })

  it('moves focus across groups with arrow, Home and End keys until Enter opens', async () => {
    const user = userEvent.setup()
    registerReportMocks()
    renderApp('/reports')
    const overview = await screen.findByRole('tab', { name: 'Overview' })
    await waitFor(() => expect(fakeBackend.callsTo('reports:sales').length).toBeGreaterThan(0))

    // Only the selected row starts with tabIndex 0.
    expect(overview.tabIndex).toBe(0)
    expect(screen.getByRole('tab', { name: 'Stock' }).tabIndex).toBe(-1)

    // ArrowDown from the last item of Sales moves to Stock without loading it.
    const lastInSales = screen.getByRole('tab', { name: 'Orders and challans' })
    lastInSales.focus()
    await user.keyboard('{ArrowDown}')
    const stockTab = screen.getByRole('tab', { name: 'Stock' })
    expect(document.activeElement).toBe(stockTab)
    expect(fakeBackend.callsTo('reports:stock')).toHaveLength(0)
    expect(overview.getAttribute('aria-selected')).toBe('true')

    // End/Home and ArrowDown/ArrowUp wrap across the full visible list.
    await user.keyboard('{End}')
    const lastTab = screen.getByRole('tab', { name: 'Credit reminders' })
    expect(document.activeElement).toBe(lastTab)

    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(overview)

    await user.keyboard('{ArrowUp}')
    expect(document.activeElement).toBe(lastTab)

    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(overview)

    // Leaving the list keeps tabIndex 0 on the selected row.
    await user.keyboard('{ArrowDown}')
    const salesTab = screen.getByRole('tab', { name: 'Sales' })
    expect(document.activeElement).toBe(salesTab)
    screen.getByLabelText('From').focus()
    await waitFor(() => expect(overview.tabIndex).toBe(0))
    expect(salesTab.tabIndex).toBe(-1)

    // Moving to Stock and pressing Enter opens Stock.
    lastInSales.focus()
    await user.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(stockTab)
    await user.keyboard('{Enter}')
    await screen.findByRole('table', { name: 'Stock on hand' })
    expect(stockTab.getAttribute('aria-selected')).toBe('true')
  })
})
