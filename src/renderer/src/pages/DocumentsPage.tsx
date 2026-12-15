import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { FilePlus2, Files, HandCoins, Pencil, Printer, Receipt, Send, XCircle } from 'lucide-react'
import { useNavigate } from 'react-router'
import { useState } from 'react'
import type {
  SalesDocumentDetail,
  SalesDocumentKind,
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
import { BulkInvoiceDialog } from '../documents/BulkInvoiceDialog'
import { AdvanceDialog } from '../documents/AdvanceDialog'
import { DocumentDialog } from '../documents/DocumentDialog'
import { DocumentSummaryDialog } from '../documents/DocumentSummaryDialog'
import { DocumentPrintDialog } from '../documents/DocumentPrintDialog'
import { DOCUMENT_WORDS } from '../documents/documentWords'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { useInvoicePrinting } from '../printing/invoiceA4'
import { ShareDialog } from '../share/ShareDialog'
import { useStoreTimeZone } from '../store/storeContext'

const PAGE_SIZE = 50

const STATUS_LABEL: Record<SalesDocumentStatus, string> = {
  open: 'Open',
  partial: 'Part invoiced',
  closed: 'Invoiced',
  cancelled: 'Cancelled'
}

/** Phase C, M31-02 and M31-07: quotations, sale orders and delivery challans, one list for each. */
export default function DocumentsPage({ kind }: { kind: SalesDocumentKind }): React.JSX.Element {
  const words = DOCUMENT_WORDS[kind]
  const navigate = useNavigate()
  const can = useCan()
  const canManage = can(words.permission)
  const timeZone = useStoreTimeZone()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState('')
  const settled = useSettled(search.trim())
  const [status, setStatus] = useState<'unfinished' | 'all' | 'cancelled'>('unfinished')
  const [editing, setEditing] = useState<{ detail?: SalesDocumentDetail } | null>(null)
  const [viewing, setViewing] = useState<SalesDocumentDetail | null>(null)
  const printing = useInvoicePrinting()
  const [printingDoc, setPrintingDoc] = useState<SalesDocumentSummary | null>(null)
  const canCollect = can('credit.collect')
  const [bulk, setBulk] = useState(false)
  const [sharing, setSharing] = useState<SalesDocumentSummary | null>(null)
  const [advancing, setAdvancing] = useState<SalesDocumentSummary | null>(null)
  const [cancelling, setCancelling] = useState<SalesDocumentSummary | null>(null)
  const [today] = useState(() => businessDateOf(Date.now(), timeZone))

  const filter = {
    kind,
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
      const detail = await invoke('documents:get', { salesDocumentId: doc.salesDocumentId })
      // Once any of it is on an invoice, or it is cancelled, it can only be looked at.
      const locked = detail.status !== 'open' || detail.lines.some((line) => line.invoicedMilli > 0)
      if (locked) setViewing(detail)
      else setEditing({ detail })
    } catch (failure) {
      toast.error(describeError(failure).message)
    }
  }

  const columns: Column<SalesDocumentSummary>[] = [
    {
      id: 'number',
      header: words.singular,
      cell: (d) => <span className="font-mono">{d.documentNumber}</span>
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: (d) => d.customerName ?? <span className="text-fg-muted">Not a customer yet</span>
    },
    { id: 'date', header: 'Date', cell: (d) => formatStoreTime(d.issuedAt, timeZone, 'date') },
    ...(words.dueLabel === null
      ? []
      : [
          {
            id: 'valid',
            header: words.dueLabel,
            cell: (d: SalesDocumentSummary) =>
              d.dueOn === null ? (
                <span className="text-fg-muted">No date</span>
              ) : (
                <span>
                  {d.dueOn}{' '}
                  {d.dueOn < today && (d.status === 'open' || d.status === 'partial') && (
                    <Badge tone="warning">{kind === 'estimate' ? 'Expired' : 'Overdue'}</Badge>
                  )}
                </span>
              )
          }
        ]),
    {
      id: 'total',
      header: 'Total',
      align: 'right',
      cell: (d) => <Money minor={d.grandTotalMinor} />
    },
    ...(kind === 'sale_order'
      ? [
          {
            id: 'advance',
            header: 'Advance',
            align: 'right' as const,
            cell: (d: SalesDocumentSummary) =>
              d.advanceMinor > 0 ? (
                <Money minor={d.advanceMinor} />
              ) : (
                <span className="text-fg-muted">–</span>
              )
          }
        ]
      : []),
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
          ...(kind === 'sale_order' &&
          canManage &&
          canCollect &&
          (d.status === 'open' || d.status === 'partial')
            ? [
                {
                  id: 'advance',
                  label: 'Take an advance',
                  icon: <HandCoins />,
                  onSelect: () => setAdvancing(d)
                }
              ]
            : []),
          ...(d.status !== 'cancelled'
            ? [
                {
                  id: 'share',
                  label: 'Send to customer',
                  icon: <Send />,
                  onSelect: () => setSharing(d)
                }
              ]
            : []),
          ...(printing.enabled
            ? [
                {
                  id: 'print',
                  label: 'Print or save as PDF',
                  icon: <Printer />,
                  onSelect: () => setPrintingDoc(d)
                }
              ]
            : []),
          ...(canManage && (d.status === 'open' || d.status === 'partial')
            ? [
                {
                  id: 'invoice',
                  label: 'Make invoice',
                  icon: <Receipt />,
                  onSelect: () =>
                    navigate('/billing', { state: { fromDocumentIds: [d.salesDocumentId] } })
                }
              ]
            : []),
          ...(canManage && d.status === 'open'
            ? [
                {
                  id: 'cancel',
                  label: `Cancel ${words.singular.toLowerCase()}`,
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
        title={words.title}
        description={words.description}
        actions={
          canManage && (
            <div className="flex flex-wrap gap-2">
              {kind !== 'estimate' && (
                <Button icon={<Files />} onClick={() => setBulk(true)}>
                  One invoice from several
                </Button>
              )}
              <Button variant="primary" icon={<FilePlus2 />} onClick={() => setEditing({})}>
                {words.newLabel}
              </Button>
            </div>
          )
        }
      />
      <form
        role="search"
        aria-label={`Find ${words.plural}`}
        onSubmit={(event) => event.preventDefault()}
        className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr]"
      >
        <Field label="Search" hint="Number or customer">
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
          caption={words.title}
          columns={columns}
          rows={list.data?.items ?? []}
          getRowId={(d) => d.salesDocumentId}
          empty={
            <EmptyState
              title={`No ${words.plural}`}
              description={canManage ? `Choose ${words.newLabel} to make one.` : 'Nothing to show.'}
            />
          }
        />
      )}
      {editing && (
        <DocumentDialog kind={kind} quotation={editing.detail} onClose={() => setEditing(null)} />
      )}
      {sharing && (
        <ShareDialog
          target={{ kind: 'document', salesDocumentId: sharing.salesDocumentId }}
          onClose={() => setSharing(null)}
        />
      )}
      {viewing && <DocumentSummaryDialog document={viewing} onClose={() => setViewing(null)} />}
      {bulk && <BulkInvoiceDialog onClose={() => setBulk(false)} />}
      {advancing && <AdvanceDialog document={advancing} onClose={() => setAdvancing(null)} />}
      {printingDoc && (
        <DocumentPrintDialog document={printingDoc} onClose={() => setPrintingDoc(null)} />
      )}
      {cancelling && (
        <CancelDocumentDialog
          document={cancelling}
          label={words.singular.toLowerCase()}
          onClose={() => setCancelling(null)}
          onDone={() => void queryClient.invalidateQueries({ queryKey: ['documents:list'] })}
        />
      )}
    </div>
  )
}
