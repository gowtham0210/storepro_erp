import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { SalesBreakdownDimension, SalesBreakdownRow } from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import {
  Alert,
  Card,
  DataTable,
  EmptyState,
  Field,
  Money,
  Select,
  Spinner,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ExportButton } from './ExportButton'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'
import { SalesByCharts } from './TabCharts'

const OPTIONS: { value: SalesBreakdownDimension; label: string }[] = [
  { value: 'cashier', label: 'Cashier' },
  { value: 'category', label: 'Category' },
  { value: 'customer', label: 'Customer' }
]

const HINTS: Record<SalesBreakdownDimension, string> = {
  cashier:
    'Bills rung up by each cashier. A refund counts for the cashier who processed the return.',
  category:
    'Made from the bill lines, so a bill with items from two categories counts in both. Round-off belongs to a whole bill, so it is shown on its own line.',
  customer:
    'Bills by who bought. A refund counts for the customer of the bill it came off. Walk-in customers are those with no customer on the bill.'
}

/** Only this many rows are shown on screen; the CSV has them all. */
const MAX_ROWS_SHOWN = 200

/** M19-14: the period's sales by cashier, by category or by customer; each adds up to the sales report. */
export function SalesByTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const [by, setBy] = useState<SalesBreakdownDimension>('cashier')
  const { from, to } = range
  const report = useQuery({
    queryKey: ['reports:sales-by', { by, from, to }],
    queryFn: () => invoke('reports:sales-by', { by, from, to }),
    placeholderData: keepPreviousData,
    enabled: range.error === null
  })
  const first = OPTIONS.find((o) => o.value === by)?.label ?? 'Cashier'
  const columns: Column<SalesBreakdownRow>[] = [
    { id: 'label', header: first, cell: (r) => r.label },
    { id: 'bills', header: REPORT_METRICS.bills.label, align: 'right', cell: (r) => r.billCount },
    {
      id: 'billed',
      header: REPORT_METRICS.billed.label,
      align: 'right',
      cell: (r) => <Money minor={r.billedMinor} />
    },
    {
      id: 'discounts',
      header: REPORT_METRICS.discounts.label,
      align: 'right',
      cell: (r) => <Money minor={r.discountMinor} />
    },
    {
      id: 'refunds',
      header: REPORT_METRICS.refunds.label,
      align: 'right',
      cell: (r) =>
        r.refundsMinor === 0 ? (
          <span className="text-fg-muted">–</span>
        ) : (
          <Money minor={r.refundsMinor} />
        )
    },
    {
      id: 'net',
      header: REPORT_METRICS.netSales.label,
      align: 'right',
      cell: (r) => <Money minor={r.netSalesMinor} className="font-medium" />
    },
    ...(by === 'category'
      ? []
      : [
          {
            id: 'credit',
            header: REPORT_METRICS.soldOnCredit.label,
            align: 'right' as const,
            cell: (r: SalesBreakdownRow) =>
              !r.soldOnCreditMinor ? (
                <span className="text-fg-muted">–</span>
              ) : (
                <Money minor={r.soldOnCreditMinor} />
              )
          }
        ])
  ]
  const data = report.data
  const rows = data?.rows.slice(0, MAX_ROWS_SHOWN) ?? []
  return (
    <div className="space-y-4">
      <Field label="Split sales by" hint={HINTS[by]} className="max-w-md">
        <Select
          value={by}
          onChange={(event) => setBy(event.target.value as SalesBreakdownDimension)}
          options={OPTIONS}
        />
      </Field>
      {range.error ? null : report.error ? (
        <Alert tone="danger" title={describeError(report.error).title}>
          {describeError(report.error).message}
        </Alert>
      ) : !data ? (
        <Spinner label="Loading the figures" />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat
              label={REPORT_METRICS.billed.label}
              minor={data.totals.billedMinor}
              definition={REPORT_METRICS.billed.definition}
            />
            <Stat
              label={REPORT_METRICS.refunds.label}
              minor={data.totals.refundsMinor}
              definition={REPORT_METRICS.refunds.definition}
            />
            <Stat
              label={REPORT_METRICS.netSales.label}
              minor={data.totals.netSalesMinor}
              definition="The same total as the sales report for these dates."
            />
            <Stat
              label={REPORT_METRICS.bills.label}
              value={data.totals.billCount}
              definition={REPORT_METRICS.bills.definition}
            />
          </div>
          <SalesByCharts report={data} title={`by ${first.toLowerCase()}`} />
          <Card
            title={`Sales by ${first.toLowerCase()}`}
            flush
            actions={
              <ExportButton
                request={{ report: 'sales-by', by, from, to }}
                disabled={data.rows.length === 0}
              />
            }
          >
            <DataTable
              caption={`Sales by ${first.toLowerCase()}`}
              columns={columns}
              rows={rows}
              getRowId={(r) => r.key}
              density="compact"
              empty={<EmptyState title="No sales in this period" />}
            />
            {data.unallocatedRoundOffMinor !== 0 && (
              <p className="px-4 py-3 text-sm text-fg-muted">
                Round-off of <Money minor={data.unallocatedRoundOffMinor} /> belongs to whole bills,
                not to a category. It is in the totals above.
              </p>
            )}
            {data.rows.length > rows.length && (
              <p className="px-4 py-3 text-sm text-fg-muted">
                Showing the {rows.length} with the most sales, out of {data.rows.length}. The CSV
                has them all.
              </p>
            )}
          </Card>
        </>
      )}
    </div>
  )
}
