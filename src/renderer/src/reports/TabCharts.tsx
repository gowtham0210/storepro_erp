import { useSearchParams } from 'react-router'
import { AGEING_BUCKETS, type Ageing } from '@shared/ageing'
import type {
  DailySalesRow,
  ExpensesReport,
  GstSummary,
  ProfitGroup,
  ReturnsReportGroup,
  SalesBreakdownReport,
  StockMovementRow,
  StockReportTotals,
  TopProductRow
} from '@shared/ipc/contract'
import { EmptyState } from '../components/ui'
import { ChartCard, Donut, HBars, TimeChart, type BarRow } from './charts/chartKit'

/** The charts each report tab shows above its table. They use figures the tab already has. */

/** Moves to another report tab, keeping the period. */
export function useOpenTab(): (tab: string, period?: { from: string; to: string }) => void {
  const [, setParams] = useSearchParams()
  return (tab, period) =>
    setParams((current) => {
      const next = new URLSearchParams(current)
      next.set('tab', tab)
      if (period) {
        next.set('from', period.from)
        next.set('to', period.to)
      }
      return next
    })
}

const GRID = 'grid grid-cols-1 gap-4 xl:grid-cols-2'
const dayLabel = (date: string): string => `${date.slice(8)}/${date.slice(5, 7)}`
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const weekdayIndex = (date: string): number => (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
const longDay = (date: string): string =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  })

const none = (text: string): React.JSX.Element => <EmptyState title={text} />

/** Sales: net sales on each day, and which days of the week sell most. */
export function SalesCharts({ days }: { days: readonly DailySalesRow[] }): React.JSX.Element {
  const open = useOpenTab()
  const byWeekday = WEEKDAYS.map((_, i) =>
    days.filter((d) => weekdayIndex(d.date) === i).reduce((s, d) => s + d.netSalesMinor, 0)
  )
  const best = byWeekday.reduce((a, v, i) => (v > (byWeekday[a] ?? 0) ? i : a), 0)
  const hasSales = days.some((d) => d.netSalesMinor !== 0)
  return (
    <div className={GRID}>
      <ChartCard title="Net sales per day" note="Hover for the figures.">
        {days.length < 2 ? (
          none('Pick two or more days to see a trend')
        ) : (
          <TimeChart
            labels={days.map((d) => dayLabel(d.date))}
            tooltipLabels={days.map((d) => longDay(d.date))}
            series={[{ name: 'Net sales', values: days.map((d) => d.netSalesMinor) }]}
            kind="money"
            mode={days.length > 31 ? 'line' : 'bars'}
            summary={`Net sales per day from ${days[0]?.date} to ${days.at(-1)?.date}`}
            onSelect={(i) => {
              const day = days[i]
              if (day) open('sales', { from: day.date, to: day.date })
            }}
          />
        )}
      </ChartCard>
      <ChartCard title="Which days of the week sell most" note="Net sales added up by weekday.">
        {!hasSales ? (
          none('No sales in this period')
        ) : (
          <TimeChart
            labels={WEEKDAYS}
            series={[{ name: 'Net sales', values: byWeekday }]}
            kind="money"
            mode="bars"
            highlight={best}
            summary={`Net sales by day of the week. Best day: ${WEEKDAYS[best]}`}
          />
        )}
      </ChartCard>
    </div>
  )
}

/** Sales by: the biggest rows of whichever split is chosen, as bars (and a ring for categories). */
export function SalesByCharts({
  report,
  title
}: {
  report: SalesBreakdownReport
  title: string
}): React.JSX.Element {
  const rows = report.rows
    .filter((r) => r.netSalesMinor > 0)
    .sort((a, b) => b.netSalesMinor - a.netSalesMinor)
  const bars: BarRow[] = rows.slice(0, 8).map((r) => ({
    key: r.key,
    label: r.label,
    value: r.netSalesMinor,
    note: `${r.billCount} ${r.billCount === 1 ? 'bill' : 'bills'}`
  }))
  const rest = rows.slice(8).reduce((s, r) => s + r.netSalesMinor, 0)
  return (
    <div className={report.by === 'category' ? GRID : undefined}>
      <ChartCard
        title={`Net sales ${title}`}
        note={rows.length > 8 ? 'The biggest eight.' : undefined}
      >
        {bars.length === 0 ? (
          none('No sales in this period')
        ) : (
          <HBars rows={bars} label={`Net sales ${title}`} />
        )}
      </ChartCard>
      {report.by === 'category' && (
        <ChartCard title="Share of sales" note="How the net sales divide between categories.">
          {rows.length === 0 ? (
            none('No sales in this period')
          ) : (
            <Donut
              slices={[
                ...rows
                  .slice(0, 5)
                  .map((r) => ({ key: r.key, label: r.label, value: r.netSalesMinor })),
                ...(rows.length > 5
                  ? [
                      {
                        key: 'rest',
                        label: 'Everything else',
                        value: rest + rows.slice(5, 8).reduce((s, r) => s + r.netSalesMinor, 0)
                      }
                    ]
                  : [])
              ]}
              summary="Share of net sales by category"
            />
          )}
        </ChartCard>
      )}
    </div>
  )
}

/** Top items: the ten leading items by value or quantity. */
export function TopItemsChart({
  items,
  rankBy
}: {
  items: readonly TopProductRow[]
  rankBy: 'value' | 'quantity'
}): React.JSX.Element {
  const rows: BarRow[] = items.slice(0, 10).map((i) => ({
    key: i.variantId,
    label: i.name,
    value: rankBy === 'value' ? i.netValueMinor : Math.round(i.netMilli / 100) / 10,
    ...(rankBy === 'quantity' ? { note: i.unitCode } : {})
  }))
  return (
    <ChartCard title={rankBy === 'value' ? 'Top items by sales' : 'Top items by quantity sold'}>
      {rows.length === 0 ? (
        none('No items sold in this period')
      ) : (
        <HBars rows={rows} kind={rankBy === 'value' ? 'money' : 'count'} label="Top items" />
      )}
    </ChartCard>
  )
}

/** Stock: how many items have enough, are running low, or are out. */
export function StockChart({ totals }: { totals: StockReportTotals }): React.JSX.Element {
  const slices = [
    { key: 'ok', label: 'Enough in stock', value: Math.max(0, totals.itemCount - totals.lowCount) },
    { key: 'low', label: 'Running low', value: Math.max(0, totals.lowCount - totals.outCount) },
    { key: 'out', label: 'Out of stock', value: totals.outCount }
  ]
  return (
    <ChartCard title="Stock health" note="Items by stock level, for the items in this list.">
      {totals.itemCount === 0 ? (
        none('No items')
      ) : (
        <Donut
          slices={slices}
          kind="count"
          summary={`Items by stock level: ${slices.map((s) => `${s.label} ${s.value}`).join(', ')}`}
        />
      )}
    </ChartCard>
  )
}

/** Stock movements: units in and units out for each kind of movement, over the movements listed. */
export function MovementsChart({
  items,
  total,
  labels
}: {
  items: readonly StockMovementRow[]
  total: number
  labels: Record<string, string>
}): React.JSX.Element {
  const kinds = [...new Set(items.map((m) => m.movementType))]
  const rows: BarRow[] = kinds
    .map((kind) => {
      const mine = items.filter((m) => m.movementType === kind)
      return {
        key: kind,
        label: labels[kind] ?? kind,
        value: mine.length,
        note: `${mine.length === 1 ? '1 movement' : `${mine.length} movements`}`
      }
    })
    .sort((a, b) => b.value - a.value)
  return (
    <ChartCard
      title="Movements by kind"
      note={
        items.length < total
          ? `Counts the ${items.length} movements on this page of ${total}.`
          : undefined
      }
    >
      {rows.length === 0 ? (
        none('No movements in this period')
      ) : (
        <HBars rows={rows} kind="count" label="Movements by kind" />
      )}
    </ChartCard>
  )
}

/** Purchases: spend by supplier. */
export function PurchasesChart({
  bySupplier
}: {
  bySupplier: ReadonlyArray<{
    supplierId: number
    supplierName: string
    receiptCount: number
    totalMinor: number
  }>
}): React.JSX.Element {
  const rows: BarRow[] = [...bySupplier]
    .filter((s) => s.totalMinor > 0)
    .sort((a, b) => b.totalMinor - a.totalMinor)
    .slice(0, 8)
    .map((s) => ({
      key: s.supplierId,
      label: s.supplierName,
      value: s.totalMinor,
      note: `${s.receiptCount} ${s.receiptCount === 1 ? 'receipt' : 'receipts'}`
    }))
  return (
    <ChartCard title="Purchases by supplier">
      {rows.length === 0 ? (
        none('No purchases in this period')
      ) : (
        <HBars rows={rows} label="Purchases by supplier" />
      )}
    </ChartCard>
  )
}

/** Expenses: a ring by category and bars by how it was paid. */
export function ExpensesCharts({ report }: { report: ExpensesReport }): React.JSX.Element {
  const cats = [...report.byCategory]
    .filter((c) => c.totalMinor > 0)
    .sort((a, b) => b.totalMinor - a.totalMinor)
  const slices = [
    ...cats
      .slice(0, 5)
      .map((c) => ({ key: c.expenseCategoryId, label: c.name, value: c.totalMinor })),
    ...(cats.length > 5
      ? [
          {
            key: 'rest',
            label: 'Everything else',
            value: cats.slice(5).reduce((s, c) => s + c.totalMinor, 0)
          }
        ]
      : [])
  ]
  const methods: BarRow[] = [...report.byMethod]
    .filter((m) => m.totalMinor > 0)
    .sort((a, b) => b.totalMinor - a.totalMinor)
    .map((m) => ({ key: m.paymentMethodId, label: m.methodName, value: m.totalMinor }))
  return (
    <div className={GRID}>
      <ChartCard title="Where the money goes" note="Expenses by category.">
        {slices.length === 0 ? (
          none('No expenses in this period')
        ) : (
          <Donut slices={slices} summary="Expenses by category" />
        )}
      </ChartCard>
      <ChartCard title="How expenses were paid">
        {methods.length === 0 ? (
          none('No expenses in this period')
        ) : (
          <HBars rows={methods} label="Expenses by payment method" />
        )}
      </ChartCard>
    </div>
  )
}

/** Returns: refunds on each day and by reason. */
export function ReturnsCharts({
  days,
  byReason
}: {
  days: readonly ReturnsReportGroup[]
  byReason: readonly ReturnsReportGroup[]
}): React.JSX.Element {
  const reasons: BarRow[] = [...byReason]
    .filter((r) => r.refundedMinor > 0 || r.returnCount > 0)
    .sort((a, b) => b.refundedMinor - a.refundedMinor)
    .map((r) => ({
      key: r.key,
      label: r.label,
      value: r.refundedMinor,
      note: `${r.returnCount} ${r.returnCount === 1 ? 'return' : 'returns'}`
    }))
  return (
    <div className={GRID}>
      <ChartCard title="Refunds per day">
        {days.length < 2 ? (
          none('Pick two or more days to see a trend')
        ) : (
          <TimeChart
            labels={days.map((d) => dayLabel(d.key))}
            tooltipLabels={days.map((d) => longDay(d.key))}
            series={[{ name: 'Refunded', values: days.map((d) => d.refundedMinor) }]}
            kind="money"
            mode={days.length > 31 ? 'line' : 'bars'}
            summary="Refunds paid back per day"
          />
        )}
      </ChartCard>
      <ChartCard title="Refunds by reason">
        {reasons.length === 0 ? (
          none('No returns in this period')
        ) : (
          <HBars rows={reasons} label="Refunds by reason" />
        )}
      </ChartCard>
    </div>
  )
}

/** Profit: gross profit on each day and the categories that earn most. */
export function ProfitCharts({
  days,
  byCategory
}: {
  days: readonly ProfitGroup[]
  byCategory: readonly ProfitGroup[]
}): React.JSX.Element {
  const cats: BarRow[] = [...byCategory]
    .filter((c) => c.profitMinor > 0)
    .sort((a, b) => b.profitMinor - a.profitMinor)
    .slice(0, 8)
    .map((c) => ({ key: c.key, label: c.label, value: c.profitMinor }))
  return (
    <div className={GRID}>
      <ChartCard title="Gross profit per day">
        {days.length < 2 ? (
          none('Pick two or more days to see a trend')
        ) : (
          <TimeChart
            labels={days.map((d) => dayLabel(d.key))}
            tooltipLabels={days.map((d) => longDay(d.key))}
            series={[{ name: 'Gross profit', values: days.map((d) => d.profitMinor) }]}
            kind="money"
            mode={days.length > 31 ? 'line' : 'bars'}
            summary="Gross profit per day"
          />
        )}
      </ChartCard>
      <ChartCard title="Profit by category">
        {cats.length === 0 ? (
          none('No profit in this period')
        ) : (
          <HBars rows={cats} label="Gross profit by category" />
        )}
      </ChartCard>
    </div>
  )
}

/** GST: the tax charged on sales, by rate. */
export function GstChart({ byRate }: { byRate: GstSummary['byRate'] }): React.JSX.Element {
  const rows: BarRow[] = [...byRate]
    .filter((r) => r.taxMinor !== 0 || r.taxableMinor !== 0)
    .sort((a, b) => a.rateBp - b.rateBp)
    .map((r) => ({
      key: r.rateBp,
      label: `${+(r.rateBp / 100).toFixed(2)}% GST`,
      value: r.taxMinor,
      note: 'tax'
    }))
  return (
    <ChartCard title="Tax collected by rate" note="GST charged on sales, after credit notes.">
      {rows.length === 0 ? (
        none('No GST in this period')
      ) : (
        <HBars rows={rows} label="GST collected by rate" />
      )}
    </ChartCard>
  )
}

/** Money owed, by how old it is, and who owes most. Used by the credit and supplier-dues tabs. */
export function OwedCharts({
  ageing,
  people,
  ageingTitle,
  peopleTitle,
  empty
}: {
  ageing: Ageing
  people: ReadonlyArray<{ id: number; name: string; amountMinor: number }>
  ageingTitle: string
  peopleTitle: string
  empty: string
}): React.JSX.Element {
  const ages: BarRow[] = AGEING_BUCKETS.map((b) => ({
    key: b.key,
    label: b.label,
    value: ageing[b.key]
  }))
  const top: BarRow[] = [...people]
    .filter((p) => p.amountMinor > 0)
    .sort((a, b) => b.amountMinor - a.amountMinor)
    .slice(0, 8)
    .map((p) => ({ key: p.id, label: p.name, value: p.amountMinor }))
  const owed = ages.some((a) => a.value > 0)
  return (
    <div className={GRID}>
      <ChartCard title={ageingTitle} note="By how long ago it was put on the account.">
        {owed ? <HBars rows={ages} label={ageingTitle} /> : none(empty)}
      </ChartCard>
      <ChartCard title={peopleTitle}>
        {top.length === 0 ? none(empty) : <HBars rows={top} label={peopleTitle} />}
      </ChartCard>
    </div>
  )
}

/** Credit reminders: the customers with the most owed for longer than the chosen days. */
export function RemindersChart({
  rows,
  days
}: {
  rows: ReadonlyArray<{ id: number; name: string; amountMinor: number }>
  days: number
}): React.JSX.Element {
  const bars: BarRow[] = [...rows]
    .filter((r) => r.amountMinor > 0)
    .sort((a, b) => b.amountMinor - a.amountMinor)
    .slice(0, 8)
    .map((r) => ({ key: r.id, label: r.name, value: r.amountMinor }))
  return (
    <ChartCard title="Owed for longer" note={`The most owed from more than ${days} days ago.`}>
      {bars.length === 0 ? none('Nobody to remind') : <HBars rows={bars} label="Owed for longer" />}
    </ChartCard>
  )
}
