import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import type { DailySalesRow, PaymentTotal } from '@shared/ipc/contract'
import { addDays } from '@shared/storeTime'
import { useCan } from '../auth/permissions'
import { Card, EmptyState, Spinner } from '../components/ui'
import { invoke } from '../ipc/client'
import {
  ChartCard,
  Delta,
  Donut,
  HBars,
  Segmented,
  TimeChart,
  type BarRow
} from './charts/chartKit'
import type { ReportRangeState } from './useReportRange'

/** The trend needs several days to mean anything: a shorter period shows the 14 days up to its end. */
export const TREND_MIN_DAYS = 7
export const TREND_FALLBACK_DAYS = 14

function daysBetween(from: string, to: string): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1
  )
}

/** The period the sales trend covers, and whether it is the chosen one or the 14 days before its end. */
export function trendPeriod(from: string, to: string): { from: string; to: string; own: boolean } {
  return daysBetween(from, to) >= TREND_MIN_DAYS
    ? { from, to, own: true }
    : { from: addDays(to, -(TREND_FALLBACK_DAYS - 1)), to, own: false }
}

/** The period of the same length that ends the day before this one starts. */
export function previousPeriod(from: string, to: string): { from: string; to: string } {
  const length = daysBetween(from, to)
  const end = addDays(from, -1)
  return { from: addDays(end, -(length - 1)), to: end }
}

const dayLabel = (date: string): string => `${date.slice(8)}/${date.slice(5, 7)}`
const longDay = (date: string): string =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  })
const hourText = (hour: number): string => {
  const h = hour % 12 === 0 ? 12 : hour % 12
  return `${h}${hour < 12 ? 'am' : 'pm'}`
}

type Metric = 'net' | 'bills' | 'average' | 'profit'

/** Moves to another report tab, optionally for a different period, keeping the rest of the address. */
function useDrill(): (tab: string, period?: { from: string; to: string }) => void {
  const [, setParams] = useSearchParams()
  return (tab, period) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.set('tab', tab)
        if (period) {
          next.set('from', period.from)
          next.set('to', period.to)
        }
        next.delete('page')
        return next
      },
      { replace: false }
    )
}

const failed = (what: string): React.JSX.Element => (
  <p className="text-sm text-danger">{what} could not be loaded.</p>
)

/**
 * The dashboard: key figures against the previous period, then charts you can hover for exact
 * figures, switch between measures, compare with the period before, and click to see a day, an item
 * or a category in its own report.
 */
export function DashboardCharts({
  range,
  payments
}: {
  range: ReportRangeState
  payments: readonly PaymentTotal[]
}): React.JSX.Element {
  const { from, to } = range
  const can = useCan()
  const canProfit = can('report.profit')
  const drill = useDrill()
  const period = trendPeriod(from, to)
  const before = previousPeriod(from, to)
  const trendBefore = previousPeriod(period.from, period.to)

  const [metric, setMetric] = useState<Metric>('net')
  const [mode, setMode] = useState<'bars' | 'line'>(
    daysBetween(period.from, period.to) > 31 ? 'line' : 'bars'
  )
  const [compare, setCompare] = useState(false)
  const [rank, setRank] = useState<'value' | 'quantity'>('value')

  const useSales = (a: string, b: string, enabled = true) =>
    useQuery({
      queryKey: ['reports:sales', { from: a, to: b }],
      queryFn: () => invoke('reports:sales', { from: a, to: b }),
      enabled
    })
  const useProfit = (a: string, b: string, enabled: boolean) =>
    useQuery({
      queryKey: ['reports:profit', { from: a, to: b }],
      queryFn: () => invoke('reports:profit', { from: a, to: b }),
      enabled
    })
  const now = useSales(from, to)
  const prevSales = useSales(before.from, before.to)
  const trend = useSales(period.from, period.to)
  const trendPrev = useSales(trendBefore.from, trendBefore.to, compare && metric !== 'profit')
  const profitTrend = useProfit(period.from, period.to, canProfit && metric === 'profit')
  const profitTrendPrev = useProfit(
    trendBefore.from,
    trendBefore.to,
    canProfit && metric === 'profit' && compare
  )
  const hours = useQuery({
    queryKey: ['reports:sales-by-hour', { from, to }],
    queryFn: () => invoke('reports:sales-by-hour', { from, to })
  })
  const top = useQuery({
    queryKey: ['reports:top-products', { from, to, rankBy: rank, limit: 5 }],
    queryFn: () => invoke('reports:top-products', { from, to, rankBy: rank, limit: 5 })
  })
  // --- The sales trend: one measure over the days, optionally against the period before. ---
  const days: DailySalesRow[] = trend.data?.days ?? []
  const average = (d: DailySalesRow): number =>
    d.billCount === 0 ? 0 : Math.round(d.billedMinor / d.billCount)
  const valuesFor = (rows: readonly DailySalesRow[], profitByDate?: Map<string, number>) =>
    rows.map((d) =>
      metric === 'net'
        ? d.netSalesMinor
        : metric === 'bills'
          ? d.billCount
          : metric === 'average'
            ? average(d)
            : (profitByDate?.get(d.date) ?? 0)
    )
  const profitMap = (days2: ReadonlyArray<{ key: string; profitMinor: number }> | undefined) =>
    new Map((days2 ?? []).map((g) => [g.key, g.profitMinor]))
  const valueKind = metric === 'bills' ? 'count' : 'money'
  const trendReady =
    trend.data !== undefined && (metric !== 'profit' || profitTrend.data !== undefined)
  const current = valuesFor(days, profitMap(profitTrend.data?.days))
  const previousDays: DailySalesRow[] = trendPrev.data?.days ?? []
  const previousValues =
    metric === 'profit'
      ? (profitTrendPrev.data?.days ?? []).map((g) => g.profitMinor)
      : valuesFor(previousDays)
  const names: Record<Metric, string> = {
    net: 'Net sales',
    bills: 'Bills',
    average: 'Average bill',
    profit: 'Gross profit'
  }
  const series = [
    { name: names[metric], values: current },
    ...(compare && previousValues.length > 0
      ? [
          {
            name: 'Previous period',
            color: '#94a3b8',
            dashed: true,
            values: current.map((_, i) => previousValues[i] ?? null)
          }
        ]
      : [])
  ]
  const peak = current.length === 0 ? -1 : current.indexOf(Math.max(...current))
  const metrics: Array<readonly [Metric, string]> = [
    ['net', 'Net sales'],
    ['bills', 'Bills'],
    ['average', 'Average bill'],
    ...(canProfit ? ([['profit', 'Gross profit']] as const) : [])
  ]

  const topRows: BarRow[] = (top.data?.items ?? []).map((i) => ({
    key: i.variantId,
    label: i.name,
    value: rank === 'value' ? i.netValueMinor : Math.round(i.netMilli / 100) / 10,
    ...(rank === 'quantity' ? { note: i.unitCode } : {})
  }))

  const s = now.data?.summary
  const p = prevSales.data?.summary
  const busiest = hours.data
    ? hours.data.hours.reduce((a, h) => (h.billCount > a.billCount ? h : a))
    : null

  return (
    <div className="space-y-4" data-testid="dashboard-charts">
      {s && p && (
        <p className="text-sm text-fg-subtle">
          <Delta current={s.netSalesMinor} previous={p.netSalesMinor} /> (net sales,{' '}
          {before.from === before.to ? before.from : `${before.from} to ${before.to}`}).
        </p>
      )}

      <ChartCard
        title="Trend"
        note={
          period.own
            ? 'Each day of the chosen period. Hover for the figures, click a day to open it.'
            : `Each of the 14 days up to ${period.to}. Hover for the figures, click a day to open it.`
        }
        controls={
          <div className="flex flex-wrap items-center gap-3">
            <Segmented label="Measure" value={metric} options={metrics} onChange={setMetric} />
            <Segmented
              label="Chart type"
              value={mode}
              options={[
                ['bars', 'Bars'],
                ['line', 'Line']
              ]}
              onChange={setMode}
            />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={compare}
                onChange={(event) => setCompare(event.target.checked)}
              />
              Compare with the period before
            </label>
          </div>
        }
      >
        {trend.error ? (
          failed('The trend')
        ) : !trendReady ? (
          <Spinner label="Loading the trend" />
        ) : (
          <TimeChart
            labels={days.map((d) => dayLabel(d.date))}
            tooltipLabels={days.map((d) => longDay(d.date))}
            series={series}
            kind={valueKind}
            mode={mode}
            highlight={mode === 'bars' && !compare ? peak : null}
            summary={`${names[metric]} per day from ${period.from} to ${period.to}${
              peak >= 0 && days[peak] ? `. The highest day was ${days[peak].date}` : ''
            }`}
            onSelect={(i) => {
              const day = days[i]
              if (day) drill('sales', { from: day.date, to: day.date })
            }}
          />
        )}
      </ChartCard>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ChartCard
          title="When customers buy"
          note={
            busiest && busiest.billCount > 0
              ? `Bills by hour of the day. Busiest: ${hourText(busiest.hour)} with ${busiest.billCount} ${busiest.billCount === 1 ? 'bill' : 'bills'}.`
              : 'Bills by hour of the day, for the chosen period.'
          }
        >
          {hours.error ? (
            failed('The hourly figures')
          ) : !hours.data ? (
            <Spinner label="Loading the hours" />
          ) : hours.data.hours.every((h) => h.billCount === 0) ? (
            <EmptyState title="No bills in this period" />
          ) : (
            <TimeChart
              labels={hours.data.hours.map((h) => hourText(h.hour))}
              tooltipLabels={hours.data.hours.map(
                (h) => `${hourText(h.hour)} to ${hourText(h.hour + 1)}`
              )}
              series={[{ name: 'Bills', values: hours.data.hours.map((h) => h.billCount) }]}
              kind="count"
              mode="bars"
              highlight={busiest?.hour ?? null}
              summary={`Bills by hour of the day${busiest ? `. Busiest hour: ${hourText(busiest.hour)}` : ''}`}
            />
          )}
        </ChartCard>

        <ChartCard title="How customers paid" note="Money received in the chosen period.">
          {payments.every((m) => m.collectedMinor <= 0) ? (
            <EmptyState title="No payments in this period" />
          ) : (
            <Donut
              slices={payments.map((m) => ({
                key: m.paymentMethodId,
                label: m.methodName,
                value: m.collectedMinor
              }))}
              summary={`Money received by payment method: ${payments
                .filter((m) => m.collectedMinor > 0)
                .map(
                  (m) =>
                    `${m.methodName} ${Math.round((m.collectedMinor / payments.reduce((t, x) => t + Math.max(0, x.collectedMinor), 0)) * 100)}%`
                )
                .join(', ')}`}
            />
          )}
        </ChartCard>

        <ChartCard
          className="xl:col-span-2"
          title={rank === 'value' ? 'Top 5 items by sales' : 'Top 5 items by quantity'}
          controls={
            <Segmented
              label="Rank items by"
              value={rank}
              options={[
                ['value', 'Value'],
                ['quantity', 'Quantity']
              ]}
              onChange={setRank}
            />
          }
        >
          {top.error ? (
            failed('The top items')
          ) : !top.data ? (
            <Spinner label="Loading the top items" />
          ) : topRows.length === 0 ? (
            <EmptyState title="No items sold in this period" />
          ) : (
            <HBars
              rows={topRows}
              kind={rank === 'value' ? 'money' : 'count'}
              label="Top items"
              onSelect={() => drill('products')}
            />
          )}
        </ChartCard>
      </div>
    </div>
  )
}
