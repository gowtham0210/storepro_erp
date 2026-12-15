import { useQuery } from '@tanstack/react-query'
import type { DiscountRow } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import { Alert, Card, DataTable, EmptyState, Money, Spinner, type Column } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ExportButton } from './ExportButton'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'

/** 250 basis points as "2.5%". */
const percent = (bp: number | null): string => (bp === null ? '–' : `${(bp / 100).toFixed(1)}%`)

function columns(first: string): Column<DiscountRow>[] {
  return [
    { id: 'label', header: first, cell: (r) => r.label },
    { id: 'bills', header: 'Bills', align: 'right', cell: (r) => r.billCount },
    {
      id: 'gross',
      header: 'Before discount',
      align: 'right',
      cell: (r) => <Money minor={r.grossMinor} />
    },
    {
      id: 'discount',
      header: 'Discount',
      align: 'right',
      cell: (r) => <Money minor={r.discountMinor} className="font-medium" />
    },
    { id: 'percent', header: 'Discount %', align: 'right', cell: (r) => percent(r.discountBp) }
  ]
}

/** Only this many rows are shown on screen; the CSV has them all. */
const MAX_ROWS_SHOWN = 100

/** M19-25: how much was given off sales in the period, by customer and by item. */
export function DiscountsTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const { from, to } = range
  const report = useQuery({
    queryKey: ['reports:discounts', { from, to }],
    queryFn: () => invoke('reports:discounts', { from, to }),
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
  const empty = <EmptyState title="No discounts in this period" />
  const customers = data.byCustomer.filter((r) => r.discountMinor > 0).slice(0, MAX_ROWS_SHOWN)
  const items = data.byItem.filter((r) => r.discountMinor > 0).slice(0, MAX_ROWS_SHOWN)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat
          label={REPORT_METRICS.grossBeforeDiscount.label}
          minor={data.totals.grossMinor}
          definition={REPORT_METRICS.grossBeforeDiscount.definition}
        />
        <Stat
          label={REPORT_METRICS.discountGiven.label}
          minor={data.totals.discountMinor}
          definition={REPORT_METRICS.discountGiven.definition}
        />
        <Stat
          label={REPORT_METRICS.discountPercent.label}
          value={percent(data.totals.discountBp)}
          definition={REPORT_METRICS.discountPercent.definition}
        />
      </div>
      <Card
        title="By customer"
        flush
        actions={<ExportButton request={{ report: 'discounts', from, to }} />}
      >
        <DataTable
          caption="Discount by customer"
          columns={columns('Customer')}
          rows={customers}
          getRowId={(r) => r.key}
          density="compact"
          empty={empty}
        />
      </Card>
      <Card title="By item" flush>
        <DataTable
          caption="Discount by item"
          columns={columns('Item')}
          rows={items}
          getRowId={(r) => r.key}
          density="compact"
          empty={empty}
        />
        <p className="px-4 py-3 text-sm text-fg-muted">
          Only customers and items that had a discount are listed. The CSV has every one.
        </p>
      </Card>
    </div>
  )
}
