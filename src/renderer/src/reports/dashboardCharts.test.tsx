import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { DailySalesRow, SalesReport } from '@shared/ipc/contract'
import { addDays } from '@shared/storeTime'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { previousPeriod, trendPeriod } from './DashboardCharts'

describe('trendPeriod and previousPeriod', () => {
  it('keeps a period of a week or more', () => {
    expect(trendPeriod('2026-10-01', '2026-10-07')).toEqual({
      from: '2026-10-01',
      to: '2026-10-07',
      own: true
    })
  })

  it('shows the 14 days up to the end for a shorter period, across a month end', () => {
    expect(trendPeriod('2026-11-03', '2026-11-03')).toEqual({
      from: '2026-10-21',
      to: '2026-11-03',
      own: false
    })
  })

  it('finds the period of the same length just before', () => {
    expect(previousPeriod('2026-10-08', '2026-10-14')).toEqual({
      from: '2026-10-01',
      to: '2026-10-07'
    })
    expect(previousPeriod('2026-11-01', '2026-11-01')).toEqual({
      from: '2026-10-31',
      to: '2026-10-31'
    })
  })
})

/** Each day sells 1,000.00 more than the one before, so the last day is the best. */
function serve(): void {
  fakeBackend.on('reports:sales', ({ from, to }): SalesReport => {
    const days: DailySalesRow[] = []
    for (let d = from, i = 1; d <= to; d = addDays(d, 1), i++) {
      days.push({
        date: d,
        billCount: i,
        grossMinor: i * 100_000,
        discountMinor: 0,
        taxMinor: 0,
        billedMinor: i * 100_000,
        refundsMinor: 0,
        netSalesMinor: i * 100_000
      })
    }
    const total = days.reduce((s, d) => s + d.netSalesMinor, 0)
    return {
      from,
      to,
      days,
      summary: {
        billCount: days.reduce((s, d) => s + d.billCount, 0),
        grossMinor: total,
        discountMinor: 0,
        taxMinor: 0,
        roundOffMinor: 0,
        billedMinor: total,
        averageBillMinor: 100_000,
        refundCount: 0,
        refundsMinor: 0,
        refundedTaxMinor: 0,
        netSalesMinor: total,
        voidedCount: 0,
        voidedMinor: 0,
        soldOnCreditMinor: 0,
        collectedMinor: total,
        paidBackMinor: 0,
        netCollectedMinor: total,
        payments: [
          {
            paymentMethodId: 1,
            methodName: 'Cash',
            kind: 'cash',
            collectedMinor: Math.round(total * 0.67),
            refundedMinor: 0,
            netMinor: Math.round(total * 0.67)
          },
          {
            paymentMethodId: 2,
            methodName: 'UPI',
            kind: 'upi',
            collectedMinor: total - Math.round(total * 0.67),
            refundedMinor: 0,
            netMinor: total - Math.round(total * 0.67)
          }
        ]
      }
    }
  })
  fakeBackend.on('reports:top-products', ({ from, to, rankBy }) => ({
    from,
    to,
    rankBy,
    items: [
      {
        variantId: 1,
        name: 'Toor Dal 1 kg',
        sku: 'TD1',
        unitCode: 'kg',
        soldMilli: 5000,
        returnedMilli: 0,
        netMilli: 5000,
        soldValueMinor: 20_000,
        returnedValueMinor: 0,
        netValueMinor: 20_000
      }
    ]
  }))
  fakeBackend.on('reports:sales-by-hour', ({ from, to }) => ({
    from,
    to,
    hours: Array.from({ length: 24 }, (_, hour) => ({
      hour,
      billCount: hour === 11 ? 9 : hour === 17 ? 4 : 0,
      billedMinor: 0
    }))
  }))
  fakeBackend.on('reports:sales-by', ({ by, from, to }) => ({
    from,
    to,
    by,
    unallocatedRoundOffMinor: 0,
    totals: {
      billCount: 0,
      grossMinor: 0,
      discountMinor: 0,
      taxMinor: 0,
      billedMinor: 0,
      refundsMinor: 0,
      netSalesMinor: 0,
      soldOnCreditMinor: null
    },
    rows: [
      {
        key: 1,
        label: by === 'category' ? 'Groceries' : 'Meena Stores',
        billCount: 3,
        grossMinor: 50_000,
        discountMinor: 0,
        taxMinor: 0,
        billedMinor: 50_000,
        refundsMinor: 0,
        netSalesMinor: 50_000,
        soldOnCreditMinor: null
      }
    ]
  }))
}

describe('Dashboard charts on the Overview tab', () => {
  it('draws the trend, hours, payments and top items', async () => {
    serve()
    renderApp('/reports')

    const charts = await screen.findByTestId('dashboard-charts')
    expect(await within(charts).findByRole('group', { name: /Net sales per day/ })).toBeTruthy()
    expect(within(charts).getByText(/14 days up to/)).toBeTruthy()
    expect(await within(charts).findByRole('img', { name: /Busiest hour: 11am/ })).toBeTruthy()
    expect(within(charts).getByText(/Busiest: 11am with 9 bills/)).toBeTruthy()
    expect(within(charts).getByRole('img', { name: /Cash 67%, UPI 33%/ })).toBeTruthy()
    expect(await within(charts).findByText('Toor Dal 1 kg')).toBeTruthy()
  })

  it('shows the exact figures when a day is hovered', async () => {
    serve()
    renderApp('/reports')
    const charts = await screen.findByTestId('dashboard-charts')
    const days = await within(charts).findAllByRole('button', { name: /show this day/ })
    // The 14th day sells 14 x 1,000.00.
    fireEvent.mouseMove(days[13]!, { clientX: 100, clientY: 100 })
    const tip = await screen.findByRole('tooltip')
    expect(tip.textContent).toContain('₹14,000.00')
  })

  it('switches the measure and compares with the period before', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/reports')
    const charts = await screen.findByTestId('dashboard-charts')
    await within(charts).findByRole('group', { name: /Net sales per day/ })

    await user.click(within(charts).getByRole('button', { name: 'Bills' }))
    expect(await within(charts).findByRole('group', { name: /Bills per day/ })).toBeTruthy()

    await user.click(within(charts).getByLabelText('Compare with the period before'))
    const days = await within(charts).findAllByRole('button', { name: /show this day/ })
    fireEvent.mouseMove(days[0]!, { clientX: 50, clientY: 50 })
    expect((await screen.findByRole('tooltip')).textContent).toContain('Previous period')
  })

  it('opens the Sales report for a day when it is clicked', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/reports')
    const charts = await screen.findByTestId('dashboard-charts')
    const days = await within(charts).findAllByRole('button', { name: /show this day/ })
    await user.click(days[5]!)

    expect(await screen.findByRole('table', { name: 'Sales by day' })).toBeTruthy()
    // The sixth of the 14 days is eight days before today.
    await waitFor(() => {
      const calls = fakeBackend.callsTo('reports:sales') as { from: string; to: string }[]
      const today = calls[0]!.from
      expect(calls.some((c) => c.from === c.to && c.from === addDays(today, -8))).toBe(true)
    })
  })
})

describe('Charts on the other tabs', () => {
  it('shows net sales per day and weekdays on the Sales tab', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/reports')
    await screen.findByTestId('dashboard-charts')
    await user.click(screen.getByRole('tab', { name: 'Sales' }))
    expect(await screen.findByRole('region', { name: 'Net sales per day' })).toBeTruthy()
    expect(await screen.findByRole('img', { name: /Net sales by day of the week/ })).toBeTruthy()
  })

  it('shows top items bars on the Top items tab', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/reports')
    await screen.findByTestId('dashboard-charts')
    await user.click(screen.getByRole('tab', { name: 'Top items' }))
    expect(await screen.findByRole('list', { name: 'Top items' })).toBeTruthy()
  })

  it('shows sales by category as bars and a ring on the Sales by tab', async () => {
    const user = userEvent.setup()
    serve()
    renderApp('/reports?tab=salesBy')
    expect(await screen.findByRole('region', { name: /Net sales by/ })).toBeTruthy()
    void user
  })
})
