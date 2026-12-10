import { useQuery } from '@tanstack/react-query'
import { formatMoney } from '@shared/money'
import type { DailySalesRow, PaymentTotal } from '@shared/ipc/contract'
import { Card, EmptyState, Spinner, useCurrency } from '../components/ui'
import { invoke } from '../ipc/client'
import type { ReportRangeState } from './useReportRange'

/** Colours that stay apart in light and in grey: the first is the accent, the rest differ in lightness too. */
const SERIES = ['#1d4ed8', '#0f766e', '#b45309', '#7c3aed', '#be123c', '#475569']

/** The trend needs several days to mean anything: a shorter period shows the 14 days up to its end. */
export const TREND_MIN_DAYS = 7
export const TREND_FALLBACK_DAYS = 14

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  return Math.round((b - a) / 86_400_000) + 1
}

/** The period the sales trend covers, and whether it is the chosen one or the 14 days before its end. */
export function trendPeriod(from: string, to: string): { from: string; to: string; own: boolean } {
  return daysBetween(from, to) >= TREND_MIN_DAYS
    ? { from, to, own: true }
    : { from: addDays(to, -(TREND_FALLBACK_DAYS - 1)), to, own: false }
}

/** A round number just above the largest value, so bars never touch the top. */
function niceMax(value: number): number {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((s) => value <= s * power) ?? 10
  return step * power
}

/** Short money for axis labels: 12.5k, 1.2M. */
function shortMoney(minor: number, minorUnits: number): string {
  const major = minor / 10 ** minorUnits
  if (major >= 1_000_000) return `${+(major / 1_000_000).toFixed(1)}M`
  if (major >= 1_000) return `${+(major / 1_000).toFixed(1)}k`
  return String(Math.round(major))
}

function ChartFrame({
  title,
  note,
  children
}: {
  title: string
  note?: string | undefined
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Card title={title}>
      {note && <p className="-mt-1 mb-3 text-sm text-fg-subtle">{note}</p>}
      {children}
    </Card>
  )
}

/** Net sales for each day, as bars. */
export function SalesTrendChart({
  days,
  summary
}: {
  days: readonly DailySalesRow[]
  summary: string
}): React.JSX.Element {
  const currency = useCurrency()
  const width = 640
  const height = 220
  const left = 44
  const bottom = 24
  const top = 8
  const max = niceMax(Math.max(0, ...days.map((d) => d.netSalesMinor)))
  const plotW = width - left
  const plotH = height - bottom - top
  const slot = plotW / Math.max(days.length, 1)
  const barW = Math.max(2, Math.min(28, slot * 0.7))
  const ticks = [0, 0.5, 1]
  const labelEvery = Math.max(1, Math.ceil(days.length / 8))
  return (
    <svg
      role="img"
      aria-label={summary}
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full"
    >
      {ticks.map((t) => {
        const y = top + plotH - plotH * t
        return (
          <g key={t}>
            <line x1={left} x2={width} y1={y} y2={y} stroke="#e2e8f0" strokeWidth={1} />
            <text x={left - 6} y={y + 4} textAnchor="end" fontSize={11} fill="#475569">
              {shortMoney(max * t, currency.minorUnits)}
            </text>
          </g>
        )
      })}
      {days.map((d, i) => {
        const h = (Math.max(0, d.netSalesMinor) / max) * plotH
        const x = left + slot * i + (slot - barW) / 2
        return (
          <g key={d.date}>
            <rect x={x} y={top + plotH - h} width={barW} height={h} rx={2} fill={SERIES[0]}>
              <title>{`${d.date}: ${formatMoney(d.netSalesMinor, currency)} from ${d.billCount} ${d.billCount === 1 ? 'bill' : 'bills'}`}</title>
            </rect>
            {i % labelEvery === 0 && (
              <text
                x={x + barW / 2}
                y={height - 6}
                textAnchor="middle"
                fontSize={11}
                fill="#475569"
              >
                {d.date.slice(8)}/{d.date.slice(5, 7)}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

/** How money was received, as a ring with a legend that carries the numbers. */
export function PaymentMixChart({
  payments
}: {
  payments: readonly PaymentTotal[]
}): React.JSX.Element {
  const currency = useCurrency()
  const parts = payments.filter((p) => p.collectedMinor > 0)
  const total = parts.reduce((sum, p) => sum + p.collectedMinor, 0)
  if (total === 0) return <EmptyState title="No payments in this period" />
  const radius = 54
  const circumference = 2 * Math.PI * radius
  const starts = parts.map((_, i) =>
    parts.slice(0, i).reduce((sum, p) => sum + (p.collectedMinor / total) * circumference, 0)
  )
  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg
        role="img"
        aria-label={`Money received by payment method: ${parts
          .map((p) => `${p.methodName} ${Math.round((p.collectedMinor / total) * 100)}%`)
          .join(', ')}`}
        viewBox="0 0 140 140"
        className="size-36 shrink-0"
      >
        <g transform="rotate(-90 70 70)">
          {parts.map((p, i) => {
            const length = (p.collectedMinor / total) * circumference
            const dash = `${length} ${circumference - length}`
            return (
              <circle
                key={p.paymentMethodId}
                cx={70}
                cy={70}
                r={radius}
                fill="none"
                stroke={SERIES[i % SERIES.length]}
                strokeWidth={22}
                strokeDasharray={dash}
                strokeDashoffset={-(starts[i] ?? 0)}
              />
            )
          })}
        </g>
      </svg>
      <ul className="min-w-0 flex-1 space-y-1.5 text-sm">
        {parts.map((p, i) => (
          <li key={p.paymentMethodId} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <span
                aria-hidden
                className="size-3 rounded-sm"
                style={{ background: SERIES[i % SERIES.length] }}
              />
              {p.methodName}
            </span>
            <span className="tabular">
              {formatMoney(p.collectedMinor, currency)}{' '}
              <span className="text-fg-subtle">
                ({Math.round((p.collectedMinor / total) * 100)}%)
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The items that sold most, as horizontal bars with the value written on each. */
export function TopItemsChart({
  items
}: {
  items: readonly { variantId: number; name: string; netValueMinor: number }[]
}): React.JSX.Element {
  const currency = useCurrency()
  if (items.length === 0) return <EmptyState title="No items sold in this period" />
  const max = Math.max(...items.map((i) => i.netValueMinor), 1)
  return (
    <ul aria-label="Top items by net sales" className="space-y-3">
      {items.map((item) => (
        <li key={item.variantId}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate">{item.name}</span>
            <span className="tabular shrink-0 font-medium">
              {formatMoney(item.netValueMinor, currency)}
            </span>
          </div>
          <div className="mt-1 h-2.5 rounded-full bg-surface-muted" aria-hidden>
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.max(2, (item.netValueMinor / max) * 100)}%`,
                background: SERIES[0]
              }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** The charts on the Overview tab. Each loads on its own, so one slow report does not hold the rest. */
export function DashboardCharts({
  range,
  payments
}: {
  range: ReportRangeState
  payments: readonly PaymentTotal[]
}): React.JSX.Element {
  const period = trendPeriod(range.from, range.to)
  const trend = useQuery({
    queryKey: ['reports:sales', { from: period.from, to: period.to }],
    queryFn: () => invoke('reports:sales', { from: period.from, to: period.to })
  })
  const top = useQuery({
    queryKey: [
      'reports:top-products',
      { from: range.from, to: range.to, rankBy: 'value', limit: 5 }
    ],
    queryFn: () =>
      invoke('reports:top-products', {
        from: range.from,
        to: range.to,
        rankBy: 'value',
        limit: 5
      })
  })
  const trendNote = period.own
    ? 'Net sales for each day of the chosen period.'
    : `Net sales for each of the 14 days up to ${period.to}.`
  const days = trend.data?.days ?? []
  const best = days.reduce<DailySalesRow | null>(
    (a, d) => (a === null || d.netSalesMinor > a.netSalesMinor ? d : a),
    null
  )
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2" data-testid="dashboard-charts">
      <div className="xl:col-span-2">
        <ChartFrame title="Sales trend" note={trendNote}>
          {trend.error ? (
            <p className="text-sm text-danger">The trend could not be loaded.</p>
          ) : !trend.data ? (
            <Spinner label="Loading the trend" />
          ) : (
            <SalesTrendChart
              days={days}
              summary={`Net sales per day from ${period.from} to ${period.to}${
                best ? `. The best day was ${best.date}` : ''
              }`}
            />
          )}
        </ChartFrame>
      </div>
      <ChartFrame title="How customers paid" note="Money received in the chosen period.">
        <PaymentMixChart payments={payments} />
      </ChartFrame>
      <ChartFrame title="Top 5 items" note="By net sales value in the chosen period.">
        {top.error ? (
          <p className="text-sm text-danger">The top items could not be loaded.</p>
        ) : !top.data ? (
          <Spinner label="Loading the top items" />
        ) : (
          <TopItemsChart items={top.data.items} />
        )}
      </ChartFrame>
    </div>
  )
}
