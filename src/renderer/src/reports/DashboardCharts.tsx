import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { AGEING_BUCKETS } from '@shared/ageing'
import type { DailySalesRow, PaymentTotal } from '@shared/ipc/contract'
import { addDays } from '@shared/storeTime'
import { useCan } from '../auth/permissions'
import { Card, EmptyState, Money, Spinner } from '../components/ui'
import { invoke } from '../ipc/client'
import { Delta, Donut, HBars, Segmented, TimeChart, type BarRow } from './charts/chartKit'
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

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** 0 = Monday, for a YYYY-MM-DD date. */
function weekdayIndex(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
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

function ChartCard({
  title,
  note,
  controls,
  children
}: {
  title: string
  note?: string | undefined
  controls?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Card title={title}>
      {(note || controls) && (
        <div className="-mt-1 mb-3 flex flex-wrap items-center justify-between gap-2">
          {note && <p className="text-sm text-fg-subtle">{note}</p>}
          {controls}
        </div>
      )}
      {children}
    </Card>
  )
}

const failed = (what: string): React.JSX.Element => (
  <p className="text-sm text-danger">{what} could not be loaded.</p>
)

function KpiCard({
  label,
  minor,
  previous,
  higherIsBetter,
  note
}: {
  label: string
  minor: number
  previous?: number | null | undefined
  higherIsBetter?: boolean
  note: string
}): React.JSX.Element {
  return (
    <Card>
      <p className="text-sm font-medium text-fg-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold">
        <Money minor={minor} />
      </p>
      <div className="mt-1">
        <Delta
          current={minor}
          previous={previous}
          {...(higherIsBetter === undefined ? {} : { higherIsBetter })}
        />
      </div>
      <p className="mt-1 text-sm text-fg-subtle">{note}</p>
    </Card>
  )
}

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
  const useExpenses = (a: string, b: string) =>
    useQuery({
      queryKey: ['reports:expenses', { from: a, to: b }],
      queryFn: () => invoke('reports:expenses', { from: a, to: b })
    })

  const now = useSales(from, to)
  const prevSales = useSales(before.from, before.to)
  const trend = useSales(period.from, period.to)
  const trendPrev = useSales(trendBefore.from, trendBefore.to, compare && metric !== 'profit')
  const profitNow = useProfit(from, to, canProfit)
  const profitPrev = useProfit(before.from, before.to, canProfit)
  const profitTrend = useProfit(period.from, period.to, canProfit && metric === 'profit')
  const profitTrendPrev = useProfit(
    trendBefore.from,
    trendBefore.to,
    canProfit && metric === 'profit' && compare
  )
  const expensesNow = useExpenses(from, to)
  const expensesPrev = useExpenses(before.from, before.to)
  const hours = useQuery({
    queryKey: ['reports:sales-by-hour', { from, to }],
    queryFn: () => invoke('reports:sales-by-hour', { from, to })
  })
  const byCategory = useQuery({
    queryKey: ['reports:sales-by', { by: 'category', from, to }],
    queryFn: () => invoke('reports:sales-by', { by: 'category', from, to })
  })
  const byCustomer = useQuery({
    queryKey: ['reports:sales-by', { by: 'customer', from, to }],
    queryFn: () => invoke('reports:sales-by', { by: 'customer', from, to })
  })
  const top = useQuery({
    queryKey: ['reports:top-products', { from, to, rankBy: rank, limit: 5 }],
    queryFn: () => invoke('reports:top-products', { from, to, rankBy: rank, limit: 5 })
  })
  const receivables = useQuery({
    queryKey: ['reports:receivables'],
    queryFn: () => invoke('reports:receivables')
  })
  const stock = useQuery({
    queryKey: ['reports:stock', { limit: 1, offset: 0 }],
    queryFn: () => invoke('reports:stock', { limit: 1, offset: 0 })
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

  // --- Weekday pattern, from the same days. ---
  const byWeekday = WEEKDAYS.map((name, i) => ({
    name,
    value: days.filter((d) => weekdayIndex(d.date) === i).reduce((s, d) => s + d.netSalesMinor, 0)
  }))

  // --- Categories: the biggest five, and the rest together. ---
  const categories = (byCategory.data?.rows ?? [])
    .filter((r) => r.netSalesMinor > 0)
    .sort((a, b) => b.netSalesMinor - a.netSalesMinor)
  const categorySlices = [
    ...categories.slice(0, 5).map((r) => ({ key: r.key, label: r.label, value: r.netSalesMinor })),
    ...(categories.length > 5
      ? [
          {
            key: 'other',
            label: 'Everything else',
            value: categories.slice(5).reduce((s, r) => s + r.netSalesMinor, 0)
          }
        ]
      : [])
  ]

  const customerRows: BarRow[] = (byCustomer.data?.rows ?? [])
    .filter((r) => r.key !== 0 && r.netSalesMinor > 0)
    .sort((a, b) => b.netSalesMinor - a.netSalesMinor)
    .slice(0, 5)
    .map((r) => ({
      key: r.key,
      label: r.label,
      value: r.netSalesMinor,
      note: `${r.billCount} ${r.billCount === 1 ? 'bill' : 'bills'}`
    }))

  const expenseRows: BarRow[] = [...(expensesNow.data?.byCategory ?? [])]
    .sort((a, b) => b.totalMinor - a.totalMinor)
    .slice(0, 6)
    .map((r) => ({ key: r.expenseCategoryId, label: r.name, value: r.totalMinor }))

  const ageingRows: BarRow[] = receivables.data
    ? AGEING_BUCKETS.map((b) => ({
        key: b.key,
        label: b.label,
        value: receivables.data.ageing[b.key]
      }))
    : []

  const topRows: BarRow[] = (top.data?.items ?? []).map((i) => ({
    key: i.variantId,
    label: i.name,
    value: rank === 'value' ? i.netValueMinor : Math.round(i.netMilli / 100) / 10,
    ...(rank === 'quantity' ? { note: i.unitCode } : {})
  }))

  const totals = stock.data?.totals
  const stockSlices = totals
    ? [
        {
          key: 'ok',
          label: 'Enough in stock',
          value: Math.max(0, totals.itemCount - totals.lowCount)
        },
        { key: 'low', label: 'Running low', value: Math.max(0, totals.lowCount - totals.outCount) },
        { key: 'out', label: 'Out of stock', value: totals.outCount }
      ]
    : []

  const s = now.data?.summary
  const p = prevSales.data?.summary
  const busiest = hours.data
    ? hours.data.hours.reduce((a, h) => (h.billCount > a.billCount ? h : a))
    : null

  return (
    <div className="space-y-4" data-testid="dashboard-charts">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {canProfit && profitNow.data && (
          <KpiCard
            label="Gross profit"
            minor={profitNow.data.summary.profitMinor}
            previous={profitPrev.data?.summary.profitMinor}
            note="Sales before tax minus what the goods cost."
          />
        )}
        {expensesNow.data && (
          <KpiCard
            label="Expenses"
            minor={expensesNow.data.totalMinor}
            previous={expensesPrev.data?.totalMinor}
            higherIsBetter={false}
            note="Rent, wages and other running costs."
          />
        )}
      </div>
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

        <ChartCard
          title="Which days sell most"
          note="Net sales by day of the week, over the trend period."
        >
          {!trend.data ? (
            <Spinner label="Loading" />
          ) : byWeekday.every((d) => d.value === 0) ? (
            <EmptyState title="No sales in this period" />
          ) : (
            <TimeChart
              labels={byWeekday.map((d) => d.name)}
              series={[{ name: 'Net sales', values: byWeekday.map((d) => d.value) }]}
              kind="money"
              mode="bars"
              highlight={byWeekday.reduce(
                (a, d, i) => (d.value > (byWeekday[a]?.value ?? 0) ? i : a),
                0
              )}
              summary="Net sales by day of the week"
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

        <ChartCard title="Sales by category" note="Click a category to open the full breakdown.">
          {byCategory.error ? (
            failed('The categories')
          ) : !byCategory.data ? (
            <Spinner label="Loading the categories" />
          ) : categorySlices.length === 0 ? (
            <EmptyState title="No sales in this period" />
          ) : (
            <Donut
              slices={categorySlices}
              summary={`Net sales by category: ${categorySlices.map((c) => c.label).join(', ')}`}
              onSelect={() => drill('salesBy')}
            />
          )}
        </ChartCard>

        <ChartCard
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

        <ChartCard
          title="Top customers"
          note="Net sales to named customers. Walk-in sales are not counted."
        >
          {byCustomer.error ? (
            failed('The customers')
          ) : !byCustomer.data ? (
            <Spinner label="Loading the customers" />
          ) : customerRows.length === 0 ? (
            <EmptyState title="No sales to named customers in this period" />
          ) : (
            <HBars rows={customerRows} label="Top customers" onSelect={() => drill('salesBy')} />
          )}
        </ChartCard>

        <ChartCard title="Where the money goes" note="Expenses by category, for the chosen period.">
          {expensesNow.error ? (
            failed('The expenses')
          ) : !expensesNow.data ? (
            <Spinner label="Loading the expenses" />
          ) : expenseRows.length === 0 ? (
            <EmptyState title="No expenses in this period" />
          ) : (
            <HBars
              rows={expenseRows}
              label="Expenses by category"
              onSelect={() => drill('expenses')}
            />
          )}
        </ChartCard>

        <ChartCard title="How old is what customers owe" note="Unpaid credit by age, as of today.">
          {receivables.error ? (
            failed('The credit figures')
          ) : !receivables.data ? (
            <Spinner label="Loading" />
          ) : receivables.data.totalOwedMinor === 0 ? (
            <EmptyState title="Nobody owes anything" />
          ) : (
            <HBars rows={ageingRows} label="Credit by age" onSelect={() => drill('receivables')} />
          )}
        </ChartCard>

        <ChartCard
          title="Stock health"
          note="Items by stock level, as of now. Click for the stock report."
        >
          {stock.error ? (
            failed('The stock figures')
          ) : !stock.data ? (
            <Spinner label="Loading the stock" />
          ) : stockSlices.every((x) => x.value === 0) ? (
            <EmptyState title="No items yet" />
          ) : (
            <Donut
              slices={stockSlices}
              kind="count"
              summary={`Items by stock level: ${stockSlices.map((x) => `${x.label} ${x.value}`).join(', ')}`}
              onSelect={() => drill('stock')}
            />
          )}
        </ChartCard>
      </div>
    </div>
  )
}
