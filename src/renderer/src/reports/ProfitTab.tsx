import { useQuery } from '@tanstack/react-query'
import type { ProfitGroup } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import { Alert, Card, DataTable, EmptyState, Money, Spinner, type Column } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ExportButton } from './ExportButton'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'
import { ProfitCharts } from './TabCharts'

/** 1,250 basis points as "12.5%". */
const percent = (bp: number | null): string => (bp === null ? '–' : `${(bp / 100).toFixed(1)}%`)

function columns(first: string): Column<ProfitGroup>[] {
  return [
    { id: 'label', header: first, cell: (g) => g.label },
    {
      id: 'revenue',
      header: REPORT_METRICS.profitRevenue.label,
      align: 'right',
      cell: (g) => <Money minor={g.revenueMinor} />
    },
    {
      id: 'cost',
      header: REPORT_METRICS.costOfGoods.label,
      align: 'right',
      cell: (g) => <Money minor={g.costMinor} />
    },
    {
      id: 'profit',
      header: REPORT_METRICS.profit.label,
      align: 'right',
      cell: (g) => (
        <Money
          minor={g.profitMinor}
          className={g.profitMinor < 0 ? 'font-medium text-danger' : 'font-medium'}
        />
      )
    },
    {
      id: 'margin',
      header: REPORT_METRICS.margin.label,
      align: 'right',
      cell: (g) => percent(g.marginBp)
    },
    {
      id: 'uncosted',
      header: REPORT_METRICS.noCostSales.label,
      align: 'right',
      cell: (g) =>
        g.uncostedRevenueMinor === 0 ? (
          <span className="text-fg-muted">–</span>
        ) : (
          <Money minor={g.uncostedRevenueMinor} />
        )
    }
  ]
}

/** Only this many items are shown on screen; the CSV has them all. */
const MAX_ITEMS_SHOWN = 100

/**
 * M19-12: sales before tax minus the cost recorded on each line when it was sold, by day, category
 * and item. For people who may view profit (`report.profit`).
 */
export function ProfitTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const { from, to } = range
  const report = useQuery({
    queryKey: ['reports:profit', { from, to }],
    queryFn: () => invoke('reports:profit', { from, to }),
    enabled: range.error === null
  })
  const pnl = useQuery({
    queryKey: ['reports:profit-and-loss', { from, to }],
    queryFn: () => invoke('reports:profit-and-loss', { from, to }),
    enabled: range.error === null
  })
  if (range.error) return <></>
  if (report.error) {
    return (
      <Alert tone="danger" title={describeError(report.error).title}>
        {describeError(report.error).message}
      </Alert>
    )
  }
  const data = report.data
  if (!data) return <Spinner label="Loading the figures" />
  const s = data.summary
  const empty = <EmptyState title="No sales in this period" />
  const items = data.byProduct.slice(0, MAX_ITEMS_SHOWN)
  // Bills with the least profit first, so a bill sold at a loss is easy to find.
  const bills = data.byBill.slice(0, MAX_ITEMS_SHOWN)

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat
          label={REPORT_METRICS.profitRevenue.label}
          minor={s.revenueMinor}
          definition={REPORT_METRICS.profitRevenue.definition}
        />
        <Stat
          label={REPORT_METRICS.costOfGoods.label}
          minor={s.costMinor}
          definition={REPORT_METRICS.costOfGoods.definition}
        />
        <Stat
          label={REPORT_METRICS.profit.label}
          minor={s.profitMinor}
          tone={s.profitMinor < 0 ? 'danger' : 'default'}
          definition={REPORT_METRICS.profit.definition}
        />
        <Stat
          label={REPORT_METRICS.margin.label}
          value={percent(s.marginBp)}
          definition={REPORT_METRICS.margin.definition}
        />
        <Stat
          label={REPORT_METRICS.noCostSales.label}
          minor={s.uncostedRevenueMinor}
          definition={REPORT_METRICS.noCostSales.definition}
        />
      </div>
      {pnl.data && (
        <Card
          title="Profit and loss"
          actions={<ExportButton request={{ report: 'profit-and-loss', from, to }} />}
        >
          <dl className="space-y-1.5 text-sm">
            <PnlRow label="Sales before tax" minor={pnl.data.salesMinor} />
            <PnlRow label="Cost of goods sold" minor={-pnl.data.costMinor} />
            <PnlRow label="Gross profit" minor={pnl.data.grossProfitMinor} strong />
            {pnl.data.expenses.map((e) => (
              <PnlRow
                key={e.expenseCategoryId}
                label={`Expenses: ${e.name}`}
                minor={-e.totalMinor}
              />
            ))}
            <PnlRow label="Total expenses" minor={-pnl.data.expensesMinor} />
            <PnlRow label="Net profit" minor={pnl.data.netProfitMinor} strong />
          </dl>
          {pnl.data.uncostedSalesMinor > 0 && (
            <p className="mt-3 text-sm text-fg-muted">
              Sales with no cost price are in the sales figure above but not in the profit, so the
              profit is never overstated.
            </p>
          )}
        </Card>
      )}
      <ProfitCharts days={data.days} byCategory={data.byCategory} />
      <Card
        title="By day"
        flush
        actions={<ExportButton request={{ report: 'profit', from, to }} />}
      >
        <DataTable
          caption="Profit by day"
          columns={columns('Date')}
          rows={data.days}
          getRowId={(g) => g.key}
          density="compact"
          empty={empty}
        />
      </Card>
      <Card title="By category" flush>
        <DataTable
          caption="Profit by category"
          columns={columns('Category')}
          rows={data.byCategory}
          getRowId={(g) => g.key}
          density="compact"
          empty={empty}
        />
      </Card>
      <Card title="By item" flush>
        <DataTable
          caption="Profit by item"
          columns={columns('Item')}
          rows={items}
          getRowId={(g) => g.key}
          density="compact"
          empty={empty}
        />
        {data.byProduct.length > items.length && (
          <p className="px-4 py-3 text-sm text-fg-muted">
            Showing the {items.length} items with the most profit, out of {data.byProduct.length}.
            The CSV has them all.
          </p>
        )}
      </Card>
      <Card title="By bill" flush>
        <DataTable
          caption="Profit by bill"
          columns={columns('Bill')}
          rows={bills}
          getRowId={(g) => g.key}
          density="compact"
          empty={empty}
        />
        <p className="px-4 py-3 text-sm text-fg-muted">
          Least profit first, so a bill sold at a loss comes first.
          {data.byBill.length > bills.length
            ? ` Showing ${bills.length} of ${data.byBill.length} bills. The CSV has them all.`
            : ''}
        </p>
      </Card>
    </div>
  )
}

function PnlRow({
  label,
  minor,
  strong = false
}: {
  label: string
  minor: number
  strong?: boolean
}): React.JSX.Element {
  return (
    <div
      className={`flex justify-between ${strong ? 'border-t border-border pt-1.5 font-semibold text-fg' : 'text-fg-muted'}`}
    >
      <dt>{label}</dt>
      <dd className={minor < 0 && strong ? 'text-danger' : undefined}>
        <Money minor={minor} />
      </dd>
    </div>
  )
}
