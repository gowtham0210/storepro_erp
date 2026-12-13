import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { FilePlus2, Pencil, XCircle } from 'lucide-react'
import { useState } from 'react'
import type {
  SalesDocumentDetail,
  SalesDocumentStatus,
  SalesDocumentSummary
} from '@shared/ipc/contract'
import { businessDateOf, formatStoreTime } from '@shared/storeTime'
import { useCan } from '../auth/permissions'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  EmptyState,
  Field,
  MenuButton,
  Money,
  PageHeader,
  Select,
  TextInput,
  useToast,
  type Column,
  type MenuItem
} from '../components/ui'
import { CancelDocumentDialog } from '../documents/CancelDocumentDialog'
import { QuotationDialog } from '../documents/QuotationDialog'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { useStoreTimeZone } from '../store/storeContext'

const PAGE_SIZE = 50

const STATUS_LABEL: Record<SalesDocumentStatus, string> = {
  open: 'Open',
  partial: 'Part invoiced',
  closed: 'Invoiced',
  cancelled: 'Cancelled'
}

/** Phase C, M31-02 and M31-07: quotations. */
export default function QuotationsPage(): React.JSX.Element {
  const can = useCan()
  const canManage = can('quote.manage')
  const timeZone = useStoreTimeZone()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const settled = useSettled(search.trim())
  const [status, setStatus] = useState<'unfinished' | 'all' | 'cancelled'>('unfinished')
  const [editing, setEditing] = useState<{ detail?: SalesDocumentDetail } | null>(null)
  const [cancelling, setCancelling] = useState<SalesDocumentSummary | null>(null)
  const [today] = useState(() => businessDateOf(Date.now(), timeZone))

  const filter = {
    kind: 'estimate' as const,
    status,
    ...(settled ? { search: settled } : {}),
    limit: PAGE_SIZE
  }
  const list = useQuery({
    queryKey: ['documents:list', filter],
    queryFn: () => invoke('documents:list', filter),
    placeholderData: keepPreviousData
  })

  const open = async (doc: SalesDocumentSummary): Promise<void> => {
    try {
      setEditing({
        detail: await invoke('documents:get', { salesDocumentId: doc.salesDocumentId })
      })
    } catch (failure) {
      toast.error(describeError(failure).message)
    }
  }

  const columns: Column<SalesDocumentSummary>[] = [
    {
      id: 'number',
      header: 'Quotation',
      cell: (d) => <span className="font-mono">{d.documentNumber}</span>
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: (d) => d.customerName ?? <span className="text-fg-muted">Not a customer yet</span>
    },
    { id: 'date', header: 'Date', cell: (d) => formatStoreTime(d.issuedAt, timeZone, 'date') },
    {
      id: 'valid',
      header: 'Valid until',
      cell: (d) =>
        d.dueOn === null ? (
          <span className="text-fg-muted">No end date</span>
        ) : (
          <span>
            {d.dueOn}{' '}
            {d.dueOn < today && (d.status === 'open' || d.status === 'partial') && (
              <Badge tone="warning">Expired</Badge>
            )}
          </span>
        )
    },
    {
      id: 'total',
      header: 'Total',
      align: 'right',
      cell: (d) => <Money minor={d.grandTotalMinor} />
    },
    {
      id: 'status',
      header: 'Status',
      cell: (d) => (
        <Badge
          tone={d.status === 'cancelled' ? 'danger' : d.status === 'open' ? 'info' : 'success'}
        >
          {STATUS_LABEL[d.status]}
        </Badge>
      )
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (d) => {
        const items: MenuItem[] = [
          { id: 'open', label: 'Open', icon: <Pencil />, onSelect: () => void open(d) },
          ...(canManage && d.status === 'open'
            ? [
                {
                  id: 'cancel',
                  label: 'Cancel quotation',
                  icon: <XCircle />,
                  onSelect: () => setCancelling(d)
                }
              ]
            : [])
        ]
        return <MenuButton label={`Actions for ${d.documentNumber}`} items={items} />
      }
    }
  ]

  return (
    <div className="space-y-4">
      <PageHeader
        title="Quotations"
        description="Price goods for a customer before they buy. A quotation does not move stock or money."
        actions={
          canManage && (
            <Button variant="primary" icon={<FilePlus2 />} onClick={() => setEditing({})}>
              New quotation
            </Button>
          )
        }
      />
      <form
        role="search"
        aria-label="Find quotations"
        onSubmit={(event) => event.preventDefault()}
        className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr]"
      >
        <Field label="Search" hint="Quotation number or customer">
          <TextInput type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
        <Field label="Show">
          <Select
            value={status}
            onChange={(event) => setStatus(event.target.value as typeof status)}
            options={[
              { value: 'unfinished', label: 'Open' },
              { value: 'cancelled', label: 'Cancelled' },
              { value: 'all', label: 'All' }
            ]}
          />
        </Field>
      </form>
      {list.error ? (
        <Alert tone="danger">{describeError(list.error).message}</Alert>
      ) : (
        <DataTable
          caption="Quotations"
          columns={columns}
          rows={list.data?.items ?? []}
          getRowId={(d) => d.salesDocumentId}
          empty={
            <EmptyState
              title="No quotations"
              description={
                canManage
                  ? 'Choose New quotation to price goods for a customer.'
                  : 'Nothing to show.'
              }
            />
          }
        />
      )}
      {editing && <QuotationDialog quotation={editing.detail} onClose={() => setEditing(null)} />}
      {cancelling && (
        <CancelDocumentDialog
          document={cancelling}
          label="quotation"
          onClose={() => setCancelling(null)}
          onDone={() => void queryClient.invalidateQueries({ queryKey: ['documents:list'] })}
        />
      )}
    </div>
  )
}
