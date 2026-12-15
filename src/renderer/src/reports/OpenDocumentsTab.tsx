import { useQuery } from '@tanstack/react-query'
import type { OpenDocumentRow, PendingItemRow } from '@shared/ipc/contract'
import { formatQuantity } from '@shared/quantity'
import { formatBusinessDate } from '@shared/supplierDocuments'
import {
  Alert,
  Badge,
  Card,
  DataTable,
  EmptyState,
  Money,
  Spinner,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ExportButton } from './ExportButton'
import { Stat } from './Stat'

const DOCUMENT_COLUMNS: Column<OpenDocumentRow>[] = [
  {
    id: 'number',
    header: 'Document',
    cell: (r) => (
      <div>
        <span className="font-mono">{r.documentNumber}</span>
        <div className="text-sm text-fg-muted">
          {r.kind === 'sale_order' ? 'Sale order' : 'Delivery challan'}
        </div>
      </div>
    )
  },
  { id: 'customer', header: 'Customer', cell: (r) => r.customerName },
  { id: 'date', header: 'Date', cell: (r) => formatBusinessDate(r.issuedOn) },
  {
    id: 'due',
    header: 'Due on',
    cell: (r) =>
      r.dueOn === null ? (
        <span className="text-fg-muted">–</span>
      ) : (
        <span>
          {formatBusinessDate(r.dueOn)}{' '}
          {r.daysOverdue > 0 && (
            <Badge tone="warning">{`${r.daysOverdue} ${r.daysOverdue === 1 ? 'day' : 'days'} late`}</Badge>
          )}
        </span>
      )
  },
  {
    id: 'status',
    header: 'Status',
    cell: (r) =>
      r.status === 'partial' ? <Badge tone="info">Part invoiced</Badge> : <Badge>Open</Badge>
  },
  { id: 'lines', header: 'Lines to invoice', align: 'right', cell: (r) => r.pendingLines },
  { id: 'total', header: 'Total', align: 'right', cell: (r) => <Money minor={r.totalMinor} /> },
  {
    id: 'advance',
    header: 'Advance held',
    align: 'right',
    cell: (r) =>
      r.advanceMinor > 0 ? (
        <Money minor={r.advanceMinor} />
      ) : (
        <span className="text-fg-muted">–</span>
      )
  }
]

const ITEM_COLUMNS: Column<PendingItemRow>[] = [
  {
    id: 'item',
    header: 'Item',
    cell: (r) => (
      <div>
        <span className="font-medium">{r.name}</span>
        <div className="text-sm text-fg-muted">{r.sku}</div>
      </div>
    )
  },
  {
    id: 'ordered',
    header: 'On open orders',
    align: 'right',
    cell: (r) =>
      r.orderedPendingMilli > 0 ? `${formatQuantity(r.orderedPendingMilli)} ${r.unitCode}` : '–'
  },
  {
    id: 'challan',
    header: 'Out on challans',
    align: 'right',
    cell: (r) =>
      r.challanPendingMilli > 0 ? `${formatQuantity(r.challanPendingMilli)} ${r.unitCode}` : '–'
  },
  {
    id: 'stock',
    header: 'In stock',
    align: 'right',
    cell: (r) => (r.onHandMilli === null ? '–' : `${formatQuantity(r.onHandMilli)} ${r.unitCode}`)
  },
  {
    id: 'short',
    header: 'Short by',
    align: 'right',
    cell: (r) =>
      r.shortMilli > 0 ? (
        <Badge tone="danger">{`${formatQuantity(r.shortMilli)} ${r.unitCode}`}</Badge>
      ) : (
        <span className="text-fg-muted">–</span>
      )
  }
]

/**
 * M19-22: the sale orders and delivery challans that are still open, which are late, and what is
 * still to be invoiced item by item against what is in stock. As of now, so it has no period.
 */
export function OpenDocumentsTab(): React.JSX.Element {
  const report = useQuery({
    queryKey: ['reports:open-documents'],
    queryFn: () => invoke('reports:open-documents')
  })
  if (report.error) {
    return (
      <Alert tone="danger" title={describeError(report.error).title}>
        {describeError(report.error).message}
      </Alert>
    )
  }
  if (!report.data) return <Spinner label="Loading the open orders and challans" />
  const { items, pending, counts } = report.data
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat
          label="Open"
          value={counts.open}
          definition="Sale orders and delivery challans with nothing on an invoice yet."
        />
        <Stat
          label="Part invoiced"
          value={counts.partial}
          definition="Some of it is on an invoice and some is still to be invoiced."
        />
        <Stat
          label="Late"
          value={counts.overdue}
          tone={counts.overdue > 0 ? 'danger' : 'default'}
          definition="Open or part invoiced sale orders past their due date."
        />
      </div>
      <Card
        title="Open orders and challans"
        flush
        actions={<ExportButton request={{ report: 'open-documents' }} disabled={!items.length} />}
      >
        <DataTable
          caption="Open orders and challans"
          columns={DOCUMENT_COLUMNS}
          rows={items}
          getRowId={(r) => r.salesDocumentId}
          density="compact"
          empty={
            <EmptyState
              title="Nothing open"
              description="A sale order or delivery challan leaves this list once all of it is invoiced or it is cancelled."
            />
          }
        />
      </Card>
      {pending.length > 0 && (
        <Card title="Still to invoice, item by item" flush>
          <DataTable
            caption="Still to invoice, item by item"
            columns={ITEM_COLUMNS}
            rows={pending}
            getRowId={(r) => r.variantId}
            density="compact"
          />
        </Card>
      )}
    </div>
  )
}
