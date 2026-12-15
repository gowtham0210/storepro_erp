import { useQuery } from '@tanstack/react-query'
import type { DayBookKind, DayBookRow } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import { formatStoreTime } from '@shared/storeTime'
import { Alert, Card, DataTable, EmptyState, Money, Spinner, type Column } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'
import { ExportButton } from './ExportButton'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'

const KIND_LABELS: Record<DayBookKind, string> = {
  sale: 'Bill',
  return: 'Customer return',
  repayment: 'Repayment received',
  supplier_payment: 'Supplier payment',
  expense: 'Expense'
}

/** Only this many rows are shown on screen; the CSV has them all. */
const MAX_ROWS_SHOWN = 500

/**
 * M19-21: the day book. Every bill, refund, repayment, supplier payment and expense of the dates
 * chosen, in time order, with the money that came in and the money that went out.
 */
export function DayBookTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const { from, to } = range
  const timeZone = useStoreTimeZone()
  const report = useQuery({
    queryKey: ['reports:day-book', { from, to }],
    queryFn: () => invoke('reports:day-book', { from, to }),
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
  const rows = data.rows.slice(0, MAX_ROWS_SHOWN)
  const columns: Column<DayBookRow>[] = [
    {
      id: 'time',
      header: 'Time',
      cell: (r) => <span className="text-fg-muted">{formatStoreTime(r.at, timeZone)}</span>
    },
    { id: 'type', header: 'Type', cell: (r) => KIND_LABELS[r.kind] },
    { id: 'number', header: 'Number', cell: (r) => r.number || '–' },
    { id: 'party', header: 'Name', cell: (r) => r.party },
    {
      id: 'bill',
      header: 'Bill amount',
      align: 'right',
      cell: (r) =>
        r.billMinor === null ? (
          <span className="text-fg-muted">–</span>
        ) : (
          <Money minor={r.billMinor} />
        )
    },
    {
      id: 'in',
      header: 'Money in',
      align: 'right',
      cell: (r) =>
        r.inMinor === 0 ? <span className="text-fg-muted">–</span> : <Money minor={r.inMinor} />
    },
    {
      id: 'out',
      header: 'Money out',
      align: 'right',
      cell: (r) =>
        r.outMinor === 0 ? <span className="text-fg-muted">–</span> : <Money minor={r.outMinor} />
    }
  ]
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat
          label={REPORT_METRICS.moneyIn.label}
          minor={data.inMinor}
          definition={REPORT_METRICS.moneyIn.definition}
        />
        <Stat
          label={REPORT_METRICS.moneyOut.label}
          minor={data.outMinor}
          definition={REPORT_METRICS.moneyOut.definition}
        />
        <Stat
          label={REPORT_METRICS.moneyNet.label}
          minor={data.inMinor - data.outMinor}
          tone={data.inMinor - data.outMinor < 0 ? 'danger' : 'default'}
          definition={REPORT_METRICS.moneyNet.definition}
        />
      </div>
      <Card
        title="Every document, in time order"
        flush
        actions={
          <ExportButton request={{ report: 'day-book', from, to }} disabled={!data.rows.length} />
        }
      >
        <DataTable
          caption="Day book"
          columns={columns}
          rows={rows}
          getRowId={(r) => `${r.kind}-${r.number}-${r.at}-${r.party}-${r.outMinor}`}
          density="compact"
          empty={<EmptyState title="Nothing was recorded in this period" />}
        />
        {data.rows.length > rows.length && (
          <p className="px-4 py-3 text-sm text-fg-muted">
            Showing the first {rows.length} of {data.rows.length}. The CSV has them all.
          </p>
        )}
        <p className="px-4 py-3 text-sm text-fg-muted">
          A bill’s money in is what was paid, not what was put on the customer’s account.
        </p>
      </Card>
    </div>
  )
}
