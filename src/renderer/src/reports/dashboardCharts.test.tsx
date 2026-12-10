import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { fakeBackend } from '../test/fakeBackend'
import { renderApp } from '../test/renderApp'
import { trendPeriod } from './DashboardCharts'

describe('trendPeriod', () => {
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
})

describe('Dashboard charts on the Overview tab', () => {
  it('draws the trend, the payment mix and the top items', async () => {
    fakeBackend.on('reports:sales', ({ from, to }) => ({
      from,
      to,
      summary: {
        billCount: 2,
        grossMinor: 30_000,
        discountMinor: 0,
        taxMinor: 0,
        roundOffMinor: 0,
        billedMinor: 30_000,
        averageBillMinor: 15_000,
        refundCount: 0,
        refundsMinor: 0,
        refundedTaxMinor: 0,
        netSalesMinor: 30_000,
        voidedCount: 0,
        voidedMinor: 0,
        soldOnCreditMinor: 0,
        collectedMinor: 30_000,
        paidBackMinor: 0,
        netCollectedMinor: 30_000,
        payments: [
          {
            paymentMethodId: 1,
            methodName: 'Cash',
            kind: 'cash',
            collectedMinor: 20_000,
            refundedMinor: 0,
            netMinor: 20_000
          },
          {
            paymentMethodId: 2,
            methodName: 'UPI',
            kind: 'upi',
            collectedMinor: 10_000,
            refundedMinor: 0,
            netMinor: 10_000
          }
        ]
      },
      days: [
        {
          date: from,
          billCount: 2,
          grossMinor: 30_000,
          discountMinor: 0,
          taxMinor: 0,
          billedMinor: 30_000,
          refundsMinor: 0,
          netSalesMinor: 30_000
        }
      ]
    }))
    fakeBackend.on('reports:top-products', ({ from, to }) => ({
      from,
      to,
      rankBy: 'value',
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
    renderApp('/reports')

    const charts = await screen.findByTestId('dashboard-charts')
    expect(await within(charts).findByRole('img', { name: /Net sales per day/ })).toBeTruthy()
    expect(within(charts).getByRole('img', { name: /Cash 67%, UPI 33%/ })).toBeTruthy()
    expect(await within(charts).findByText('Toor Dal 1 kg')).toBeTruthy()
    expect(within(charts).getByText(/14 days up to/)).toBeTruthy()
  })
})
