import { useQuery } from '@tanstack/react-query'
import type { PayableRow } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import { formatBusinessDate } from '@shared/supplierDocuments'
import { Alert, Card, DataTable, EmptyState, Money, Spinner, type Column } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ageingColumns } from './AgeingCells'
import { ExportButton } from './ExportButton'
import { Stat } from './Stat'
import { OwedCharts } from './TabCharts'

const COLUMNS: Column<PayableRow>[] = [
  {
    id: 'supplier',
    header: 'Supplier',
    cell: (r) => <span className="font-medium">{r.name}</span>
  },
  {
    id: 'owed',
    header: 'We owe',
    align: 'right',
    cell: (r) => <Money minor={r.balanceMinor} className="font-semibold" />
  },
  ...ageingColumns<PayableRow>(),
  {
    id: 'overdue',
    header: REPORT_METRICS.payableOverdue.label,
    align: 'right',
    cell: (r) =>
      r.overdueMinor === 0 ? (
        <span className="text-fg-muted">–</span>
      ) : (
        <Money minor={r.overdueMinor} className="font-medium text-danger" />
      )
  },
  {
    id: 'dueThisWeek',
    header: REPORT_METRICS.payableDueThisWeek.label,
    align: 'right',
    cell: (r) =>
      r.dueThisWeekMinor === 0 ? (
        <span className="text-fg-muted">–</span>
      ) : (
        <Money minor={r.dueThisWeekMinor} />
      )
  }
]

/** M19-11: whom the store owes, how old it is, what is overdue and what is due this week. */
export function PayablesTab(): React.JSX.Element {
  const report = useQuery({
    queryKey: ['reports:payables'],
    queryFn: () => invoke('reports:payables')
  })
  if (report.error) {
    return (
      <Alert tone="danger" title={describeError(report.error).title}>
        {describeError(report.error).message}
      </Alert>
    )
  }
  const data = report.data
  if (!data) return <Spinner label="Loading the figures" />
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={REPORT_METRICS.payable.label}
          minor={data.totalOwedMinor}
          definition={REPORT_METRICS.payable.definition}
        />
        <Stat
          label={REPORT_METRICS.payableOverdue.label}
          minor={data.overdueMinor}
          tone={data.overdueMinor > 0 ? 'danger' : 'default'}
          definition={REPORT_METRICS.payableOverdue.definition}
        />
        <Stat
          label={REPORT_METRICS.payableDueThisWeek.label}
          minor={data.dueThisWeekMinor}
          definition={`${REPORT_METRICS.payableDueThisWeek.definition} Today is ${formatBusinessDate(data.asOf)}.`}
        />
        <Stat
          label={REPORT_METRICS.advances.label}
          minor={data.advancesMinor}
          definition={REPORT_METRICS.advances.definition}
        />
      </div>
      <OwedCharts
        ageing={data.ageing}
        people={data.items.map((i) => ({
          id: i.supplierId,
          name: i.name,
          amountMinor: i.balanceMinor
        }))}
        ageingTitle="What the store owes, by age"
        peopleTitle="Suppliers owed most"
        empty="The store owes nothing"
      />
      <Card
        title="Whom the store owes"
        flush
        actions={
          <ExportButton request={{ report: 'payables' }} disabled={data.items.length === 0} />
        }
      >
        <DataTable
          caption="Money owed to suppliers"
          columns={COLUMNS}
          rows={data.items}
          getRowId={(r) => r.supplierId}
          density="compact"
          empty={<EmptyState title="The store owes no supplier" />}
        />
      </Card>
    </div>
  )
}
