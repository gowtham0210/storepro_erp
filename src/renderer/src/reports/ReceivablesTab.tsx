import { useQuery } from '@tanstack/react-query'
import type { ReceivableRow } from '@shared/ipc/contract'
import { AGEING_BUCKETS } from '@shared/ageing'
import { REPORT_METRICS } from '@shared/reports'
import { formatBusinessDate } from '@shared/supplierDocuments'
import { Alert, Card, DataTable, EmptyState, Money, Spinner, type Column } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ageingColumns } from './AgeingCells'
import { ExportButton } from './ExportButton'
import { Stat } from './Stat'
import { OwedCharts } from './TabCharts'

const COLUMNS: Column<ReceivableRow>[] = [
  {
    id: 'customer',
    header: 'Customer',
    cell: (r) => (
      <div>
        <span className="font-medium">{r.name}</span>
        {r.phone && <div className="text-sm text-fg-muted">{r.phone}</div>}
      </div>
    )
  },
  {
    id: 'owes',
    header: 'Owes',
    align: 'right',
    cell: (r) => <Money minor={r.balanceMinor} className="font-semibold" />
  },
  ...ageingColumns<ReceivableRow>(),
  {
    id: 'repaid',
    header: 'Last repayment',
    cell: (r) =>
      r.lastRepaymentOn === null ? (
        <span className="text-fg-muted">–</span>
      ) : (
        formatBusinessDate(r.lastRepaymentOn)
      )
  }
]

/** M19-10: who owes the store money, and how old it is. As of today, so it has no period. */
export function ReceivablesTab(): React.JSX.Element {
  const report = useQuery({
    queryKey: ['reports:receivables'],
    queryFn: () => invoke('reports:receivables')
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
          label={REPORT_METRICS.receivable.label}
          minor={data.totalOwedMinor}
          definition={REPORT_METRICS.receivable.definition}
        />
        <Stat
          label="Customers who owe"
          value={data.items.length}
          definition={`As of ${formatBusinessDate(data.asOf)}.`}
        />
        <Stat
          label={AGEING_BUCKETS[3].label}
          minor={data.ageing.over90}
          tone={data.ageing.over90 > 0 ? 'danger' : 'default'}
          definition={REPORT_METRICS.ageing.definition}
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
          id: i.customerId,
          name: i.name,
          amountMinor: i.balanceMinor
        }))}
        ageingTitle="What customers owe, by age"
        peopleTitle="Customers who owe most"
        empty="Nobody owes anything"
      />
      <Card
        title="Who owes the store money"
        flush
        actions={
          <ExportButton request={{ report: 'receivables' }} disabled={data.items.length === 0} />
        }
      >
        <DataTable
          caption="Money owed by customers"
          columns={COLUMNS}
          rows={data.items}
          getRowId={(r) => r.customerId}
          density="compact"
          empty={<EmptyState title="No customer owes money" />}
        />
      </Card>
    </div>
  )
}
