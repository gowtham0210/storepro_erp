import { useQuery } from '@tanstack/react-query'
import { ClipboardList } from 'lucide-react'
import { useState } from 'react'
import type { WarrantyClaimSummary } from '@shared/ipc/contract'
import { formatStoreTime } from '@shared/storeTime'
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Field,
  Select,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'
import { ClaimDialog } from './ClaimDialog'
import { CLAIM_FILTERS, claimStatusLabel, daysOpen, daysText, type ClaimFilter } from './claimWords'

const PAGE_SIZE = 50

/**
 * M25-15: every warranty claim, newest first, with a status filter and how long each has been
 * open. Claims not yet finished are shown first by default, as they need something done.
 */
export function WarrantyClaimsTab(): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const [filter, setFilter] = useState<ClaimFilter>('unfinished')
  const [page, setPage] = useState(0)
  const [openClaimId, setOpenClaimId] = useState<number | null>(null)
  const list = useQuery({
    queryKey: ['warranty:list', filter, page],
    queryFn: () =>
      invoke('warranty:list', { status: filter, offset: page * PAGE_SIZE, limit: PAGE_SIZE })
  })
  // Days open are counted to when the list was read, which is close enough to now.
  const now = list.dataUpdatedAt

  const columns: Column<WarrantyClaimSummary>[] = [
    {
      id: 'claim',
      header: 'Claim',
      cell: (c) => (
        <div>
          <span className="font-mono font-semibold">{c.claimNumber}</span>
          <div className="text-sm text-fg-muted">
            {formatStoreTime(c.openedAt, timeZone, 'date')}
          </div>
        </div>
      )
    },
    {
      id: 'device',
      header: 'Device',
      cell: (c) => (
        <div>
          {c.productName}
          {c.variantName ? ` (${c.variantName})` : ''}
          <div className="font-mono text-sm text-fg-muted">{c.serialPrimary}</div>
        </div>
      )
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: (c) =>
        c.customerName ? (
          <div>
            {c.customerName}
            {c.customerPhone && <div className="text-sm text-fg-muted">{c.customerPhone}</div>}
          </div>
        ) : (
          <span className="text-fg-muted">Walk-in</span>
        )
    },
    {
      id: 'problem',
      header: 'Problem',
      cell: (c) => <span className="line-clamp-2">{c.problem}</span>
    },
    {
      id: 'status',
      header: 'Status',
      cell: (c) => {
        const status = claimStatusLabel(c.status)
        return (
          <div className="flex flex-col items-start gap-1">
            <Badge tone={status.tone}>{status.text}</Badge>
            {c.outOfWarranty && <Badge tone="warning">Out of warranty</Badge>}
          </div>
        )
      }
    },
    {
      id: 'days',
      header: 'Days open',
      align: 'right',
      cell: (c) => daysText(daysOpen(c, now))
    }
  ]

  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <div className="space-y-4">
      <div className="max-w-xs">
        <Field label="Show">
          <Select
            value={filter}
            options={CLAIM_FILTERS.map(([value, label]) => ({ value, label }))}
            onChange={(event) => {
              setFilter(event.target.value as ClaimFilter)
              setPage(0)
            }}
          />
        </Field>
      </div>
      {list.error ? (
        <Alert tone="danger">{describeError(list.error).message}</Alert>
      ) : (
        <Card title="Warranty claims" flush>
          <DataTable
            caption="Warranty claims"
            columns={columns}
            rows={list.data?.items ?? []}
            loading={list.isLoading}
            getRowId={(c) => c.claimId}
            onRowActivate={(c) => setOpenClaimId(c.claimId)}
            density="compact"
            empty={
              <EmptyState
                icon={<ClipboardList />}
                title={filter === 'unfinished' ? 'No claims waiting' : 'No claims'}
                description="Open a claim from a sold device: search for it on the Find a device tab."
              />
            }
          />
          {pages > 1 && (
            <div className="flex items-center justify-between gap-3 border-t border-divider px-5 py-3 text-sm">
              <span className="text-fg-muted">
                Page {page + 1} of {pages} · {total} claims
              </span>
              <div className="flex gap-2">
                <Button size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                  Previous
                </Button>
                <Button
                  size="sm"
                  disabled={page + 1 >= pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}
      {openClaimId !== null && (
        <ClaimDialog claimId={openClaimId} onClose={() => setOpenClaimId(null)} />
      )}
    </div>
  )
}
