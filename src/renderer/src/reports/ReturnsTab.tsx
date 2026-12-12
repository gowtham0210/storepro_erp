import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type {
  ReturnsReportGroup,
  ReturnsReportLine,
  ReturnsReportProduct
} from '@shared/ipc/contract'
import { REPORT_METRICS } from '@shared/reports'
import { RETURN_DISPOSITION_LABELS } from '@shared/returns'
import { formatStoreTime } from '@shared/storeTime'
import {
  Alert,
  Badge,
  Card,
  DataTable,
  EmptyState,
  Money,
  Quantity,
  Spinner,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'
import { ExportButton } from './ExportButton'
import { Pager } from './Pager'
import { Stat } from './Stat'
import type { ReportRangeState } from './useReportRange'
import { ReturnsCharts } from './TabCharts'

const PAGE_SIZE = 100

function groupColumns(first: string): Column<ReturnsReportGroup>[] {
  return [
    { id: 'label', header: first, cell: (g) => g.label },
    { id: 'returns', header: 'Returns', align: 'right', cell: (g) => g.returnCount },
    { id: 'lines', header: 'Lines', align: 'right', cell: (g) => g.lineCount },
    {
      id: 'refunded',
      header: REPORT_METRICS.returnsRefunded.label,
      align: 'right',
      cell: (g) => <Money minor={g.refundedMinor} className="font-medium" />
    },
    {
      id: 'writtenOff',
      header: REPORT_METRICS.goodsWrittenOff.label,
      align: 'right',
      cell: (g) => <Money minor={g.writtenOffMinor} />
    }
  ]
}

const PRODUCT_COLUMNS: Column<ReturnsReportProduct>[] = [
  {
    id: 'item',
    header: 'Item',
    cell: (p) => (
      <div>
        <span className="font-medium">{p.description}</span>
        <div className="text-sm text-fg-muted">{p.sku}</div>
      </div>
    )
  },
  {
    id: 'quantity',
    header: 'Returned',
    align: 'right',
    cell: (p) => <Quantity milli={p.quantityMilli} unit={p.unitCode} />
  },
  {
    id: 'refunded',
    header: REPORT_METRICS.returnsRefunded.label,
    align: 'right',
    cell: (p) => <Money minor={p.refundedMinor} className="font-medium" />
  },
  {
    id: 'writtenOff',
    header: REPORT_METRICS.goodsWrittenOff.label,
    align: 'right',
    cell: (p) => <Money minor={p.writtenOffMinor} />
  }
]

/**
 * M16-15: what came back in the period, by reason, goods, cashier and what became of the
 * goods, with the value refunded and the goods written off.
 */
export function ReturnsTab({ range }: { range: ReportRangeState }): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const [page, setPage] = useState(0)
  const { from, to } = range
  const filter = { from, to, offset: page * PAGE_SIZE, limit: PAGE_SIZE }
  const report = useQuery({
    queryKey: ['reports:returns', filter],
    queryFn: () => invoke('reports:returns', filter),
    placeholderData: keepPreviousData,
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

  const lineColumns: Column<ReturnsReportLine>[] = [
    {
      id: 'return',
      header: 'Return',
      cell: (l) => (
        <div>
          <span className="font-mono font-semibold">{l.returnNumber}</span>
          <div className="text-sm text-fg-muted">
            {l.invoiceNumber ?? 'No invoice'} · {formatStoreTime(l.returnedAt, timeZone)}
          </div>
        </div>
      )
    },
    { id: 'item', header: 'Item', cell: (l) => l.description },
    {
      id: 'quantity',
      header: 'Returned',
      align: 'right',
      cell: (l) => <Quantity milli={l.quantityMilli} unit={l.unitCode} />
    },
    {
      id: 'goods',
      header: 'The goods',
      cell: (l) => (
        <Badge tone={l.disposition === 'restock' ? 'success' : 'warning'}>
          {RETURN_DISPOSITION_LABELS[l.disposition]}
        </Badge>
      )
    },
    {
      id: 'why',
      header: 'Why',
      cell: (l) => l.reasonName ?? <span className="text-fg-muted">Not recorded</span>
    },
    { id: 'cashier', header: 'Cashier', cell: (l) => l.cashierName },
    {
      id: 'value',
      header: REPORT_METRICS.returnsRefunded.label,
      align: 'right',
      cell: (l) => <Money minor={l.valueMinor} className="font-medium" />
    }
  ]

  const table = (title: string, first: string, rows: ReturnsReportGroup[], actions?: boolean) => (
    <Card
      title={title}
      flush
      actions={actions ? <ExportButton request={{ report: 'returns', from, to }} /> : undefined}
    >
      <DataTable
        caption={title}
        columns={groupColumns(first)}
        rows={rows}
        getRowId={(g) => g.key}
        density="compact"
        empty={<EmptyState title="No returns in this period" />}
      />
    </Card>
  )

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label={REPORT_METRICS.returnsRefunded.label}
          minor={s.refundedMinor}
          definition={REPORT_METRICS.returnsRefunded.definition}
        />
        <Stat
          label={REPORT_METRICS.goodsWrittenOff.label}
          minor={s.writtenOffMinor}
          definition={REPORT_METRICS.goodsWrittenOff.definition}
        />
        <Stat
          label="Returns"
          value={s.returnCount}
          definition={`Returns taken in the period, ${s.withoutInvoiceCount} of them without an invoice.`}
        />
        <Stat
          label="Back into stock"
          minor={s.restockedMinor}
          definition="Refund value of the goods that went back on the shelf."
        />
      </div>
      <ReturnsCharts days={data.days} byReason={data.byReason} />
      {table('By reason', 'Reason', data.byReason, true)}
      {table('By what became of the goods', 'The goods', data.byDisposition)}
      {table('By cashier', 'Cashier', data.byCashier)}
      <Card title="By item" flush>
        <DataTable
          caption="Returns by item"
          columns={PRODUCT_COLUMNS}
          rows={data.byProduct}
          getRowId={(p) => p.variantId}
          density="compact"
          empty={<EmptyState title="No returns in this period" />}
        />
      </Card>
      {table('By day', 'Date', data.days)}
      <Card title="Every returned line" flush>
        <DataTable
          caption="Returned lines"
          columns={lineColumns}
          rows={data.lines}
          getRowId={(l) => `${l.returnNumber}-${l.description}-${l.disposition}`}
          density="compact"
          empty={<EmptyState title="No returns in this period" />}
        />
      </Card>
      <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />
    </div>
  )
}
