import { useQuery } from '@tanstack/react-query'
import type { CollectionRow } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import { Alert, Card, DataTable, EmptyState, Money, Spinner, type Column } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'

const COLUMNS: Column<CollectionRow>[] = [
  { id: 'method', header: 'Payment method', cell: (r) => r.methodName },
  {
    id: 'sales',
    header: 'On bills',
    align: 'right',
    cell: (r) =>
      r.onSalesMinor === 0 ? (
        <span className="text-fg-muted">–</span>
      ) : (
        <Money minor={r.onSalesMinor} />
      )
  },
  {
    id: 'repayments',
    header: REPORT_METRICS.repayments.label,
    align: 'right',
    cell: (r) =>
      r.repaymentsMinor === 0 ? (
        <span className="text-fg-muted">–</span>
      ) : (
        <Money minor={r.repaymentsMinor} />
      )
  },
  {
    id: 'total',
    header: REPORT_METRICS.collectedTotal.label,
    align: 'right',
    cell: (r) => <Money minor={r.totalMinor} className="font-medium" />
  }
]

/**
 * M19-13: credit and collections on the dashboard. What customers owe and what the store owes are
 * as of today; what was collected is for the chosen period, with repayments kept apart from bills.
 */
export function CollectionsCard({ range }: { range: ReportRangeState }): React.JSX.Element {
  const { from, to } = range
  const report = useQuery({
    queryKey: ['reports:collections', { from, to }],
    queryFn: () => invoke('reports:collections', { from, to }),
    enabled: range.error === null
  })
  if (report.error) {
    return (
      <Alert tone="danger" title={describeError(report.error).title}>
        {describeError(report.error).message}
      </Alert>
    )
  }
  const data = report.data
  if (!data) return <Spinner label="Loading credit and collections" />
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label={REPORT_METRICS.collectedTotal.label}
          minor={data.collectedMinor}
          definition={REPORT_METRICS.collectedTotal.definition}
        />
        <Stat
          label={REPORT_METRICS.repayments.label}
          minor={data.repaymentsMinor}
          definition={REPORT_METRICS.repayments.definition}
        />
        <Stat
          label={REPORT_METRICS.receivable.label}
          minor={data.owedToStoreMinor}
          definition="What customers owe today."
        />
        <Stat
          label={REPORT_METRICS.payable.label}
          minor={data.owedByStoreMinor}
          definition="What the store owes suppliers today."
        />
      </div>
      <Card title="Collected, by payment method" flush>
        <DataTable
          caption="Money collected by payment method"
          columns={COLUMNS}
          rows={data.byMethod}
          getRowId={(r) => r.paymentMethodId}
          empty={<EmptyState title="Nothing was collected in this period" />}
        />
      </Card>
    </div>
  )
}
