import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  ArchiveRestore,
  Banknote,
  ChevronLeft,
  ChevronRight,
  FileText,
  PackageMinus,
  Pencil,
  Wallet,
  Plus,
  Truck
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import type {
  SupplierDuesFilter,
  SupplierListFilter,
  SupplierListItem,
  SupplierStatusFilter,
  SupplierSummary
} from '@shared/ipc/contract'
import { SUPPLIER_DUES_FILTERS, SUPPLIER_STATUS_FILTERS } from '@shared/schemas/purchasing'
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
  useConfirm,
  useToast,
  type Column,
  type MenuItem
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { refreshSuppliers, SupplierDialog } from '../purchasing/SupplierDialog'
import { SupplierOpeningBalanceDialog } from '../purchasing/SupplierOpeningBalanceDialog'
import { SupplierPaymentDialog } from '../purchasing/SupplierPaymentDialog'
import { SupplierReturnsDialog } from '../purchasing/SupplierReturnsDialog'
import { SupplierStatementDialog } from '../purchasing/SupplierStatementDialog'

const PAGE_SIZE = 50

/** M15-15: "15 days", or "On receipt" for 0. */
function describeTerms(days: number): string {
  if (days === 0) return 'On receipt'
  return days === 1 ? '1 day' : `${days} days`
}

/**
 * M15-01: the supplier list, with add, edit and archive. M15-09: opening
 * balances. M15-16: each supplier's statement. M15-17: what is owed and
 * overdue, the filters for them, and Pay supplier.
 */
export default function SuppliersPage(): React.JSX.Element {
  const can = useCan()
  const canManage = can('supplier.manage')
  const canPay = can('supplier.pay')
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState(params.get('q') ?? '')
  const settledSearch = useSettled(search.trim())
  const [dialog, setDialog] = useState<{ supplier?: SupplierSummary } | null>(null)
  const [openingFor, setOpeningFor] = useState<SupplierSummary | null>(null)
  const [statementFor, setStatementFor] = useState<SupplierSummary | null>(null)
  const [payFor, setPayFor] = useState<SupplierSummary | null>(null)
  const [returnsFor, setReturnsFor] = useState<SupplierSummary | null>(null)

  const statusParam = params.get('status')
  const status: SupplierStatusFilter = SUPPLIER_STATUS_FILTERS.includes(
    statusParam as SupplierStatusFilter
  )
    ? (statusParam as SupplierStatusFilter)
    : 'active'
  const duesParam = params.get('dues')
  const dues: SupplierDuesFilter | null = SUPPLIER_DUES_FILTERS.includes(
    duesParam as SupplierDuesFilter
  )
    ? (duesParam as SupplierDuesFilter)
    : null
  const page = Math.max(0, Number(params.get('page')) || 0)

  const setParam = (name: string, value: string): void => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value) next.set(name, value)
        else next.delete(name)
        if (name !== 'page') next.delete('page')
        return next
      },
      { replace: true }
    )
  }

  useEffect(() => {
    if (settledSearch !== (params.get('q') ?? '')) setParam('q', settledSearch)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the search settles
  }, [settledSearch])

  const filter: SupplierListFilter = useMemo(
    () => ({
      ...(params.get('q') ? { search: params.get('q') ?? '' } : {}),
      status,
      ...(dues ? { dues } : {}),
      offset: page * PAGE_SIZE,
      limit: PAGE_SIZE
    }),
    [params, status, dues, page]
  )

  const list = useQuery({
    queryKey: ['suppliers:list', filter],
    queryFn: () => invoke('suppliers:list', filter),
    placeholderData: keepPreviousData
  })
  const items = list.data?.items ?? []
  const total = list.data?.total ?? 0
  const first = total === 0 ? 0 : page * PAGE_SIZE + 1
  const last = Math.min(total, (page + 1) * PAGE_SIZE)
  const filtered = Boolean(params.get('q') || status !== 'active' || dues)

  const toggleActive = async (supplier: SupplierSummary): Promise<void> => {
    if (
      supplier.active &&
      !(await confirm({
        title: `Archive ${supplier.name}?`,
        description:
          'They will no longer be offered on new orders or goods receipts. Past purchases keep their name, and you can restore them any time.',
        confirmLabel: 'Archive supplier'
      }))
    ) {
      return
    }
    try {
      await invoke('suppliers:set-active', {
        supplierId: supplier.supplierId,
        active: !supplier.active
      })
      toast.success(`${supplier.name} was ${supplier.active ? 'archived' : 'restored'}.`)
      await refreshSuppliers(queryClient)
    } catch (failure) {
      toast.error(describeError(failure).message)
    }
  }

  const columns: Column<SupplierListItem>[] = [
    {
      id: 'name',
      header: 'Supplier',
      cell: (s) => (
        <div>
          <span className="font-medium">{s.name}</span> {!s.active && <Badge>Archived</Badge>}
          {s.address && <div className="text-sm text-fg-muted">{s.address}</div>}
        </div>
      )
    },
    {
      id: 'contact',
      header: 'Contact',
      cell: (s) =>
        s.contactPerson || s.phone || s.email ? (
          <div>
            {s.contactPerson && <div>{s.contactPerson}</div>}
            <div className="text-sm text-fg-muted">
              {[s.phone, s.email].filter(Boolean).join(' · ')}
            </div>
          </div>
        ) : (
          <span className="text-fg-muted">–</span>
        )
    },
    {
      id: 'tax',
      header: 'GSTIN / tax number',
      cell: (s) =>
        s.taxRegistrationNumber ? (
          <span className="font-mono text-sm">{s.taxRegistrationNumber}</span>
        ) : (
          <span className="text-fg-muted">–</span>
        )
    },
    {
      id: 'terms',
      header: 'Payment terms',
      cell: (s) =>
        s.paymentTermsDays === null ? (
          <span className="text-fg-muted">–</span>
        ) : (
          describeTerms(s.paymentTermsDays)
        )
    },
    {
      id: 'balance',
      header: 'We owe',
      align: 'right',
      cell: (s) =>
        s.balanceMinor === 0 ? (
          <span className="text-fg-muted">–</span>
        ) : s.balanceMinor > 0 ? (
          <Money minor={s.balanceMinor} />
        ) : (
          <span className="whitespace-nowrap">
            <Money minor={-s.balanceMinor} /> <span className="text-sm text-fg-muted">advance</span>
          </span>
        )
    },
    {
      id: 'overdue',
      header: 'Overdue',
      align: 'right',
      cell: (s) =>
        s.overdueMinor > 0 ? (
          <Money minor={s.overdueMinor} className="font-medium text-danger" />
        ) : (
          <span className="text-fg-muted">–</span>
        )
    },
    { id: 'documents', header: 'Purchases', align: 'right', cell: (s) => s.documentCount },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (s) => {
        const more: MenuItem[] = [
          ...(canPay && s.active
            ? [
                {
                  id: 'opening',
                  label: 'Opening balance',
                  icon: <Wallet />,
                  onSelect: () => setOpeningFor(s)
                }
              ]
            : []),
          ...(canManage
            ? [
                {
                  id: 'edit',
                  label: 'Edit',
                  icon: <Pencil />,
                  onSelect: () => setDialog({ supplier: s })
                },
                {
                  id: 'archive',
                  label: s.active ? 'Archive' : 'Restore',
                  icon: s.active ? <Archive /> : <ArchiveRestore />,
                  onSelect: () => void toggleActive(s)
                }
              ]
            : [])
        ]
        return (
          <span className="inline-flex gap-1" onClick={(event) => event.stopPropagation()}>
            {canPay && s.active && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Banknote />}
                aria-label={`Pay ${s.name}`}
                onClick={() => setPayFor(s)}
              >
                Pay
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              icon={<FileText />}
              aria-label={`Statement for ${s.name}`}
              onClick={() => setStatementFor(s)}
            >
              Statement
            </Button>
            <Button
              size="sm"
              variant="ghost"
              icon={<PackageMinus />}
              aria-label={`Returns and credit notes for ${s.name}`}
              onClick={() => setReturnsFor(s)}
            >
              Returns
            </Button>
            {more.length > 0 && <MenuButton label={`More actions for ${s.name}`} items={more} />}
          </span>
        )
      }
    }
  ]

  return (
    <>
      <PageHeader
        title="Suppliers"
        description="The people and companies you buy stock from."
        actions={
          canManage && (
            <Button variant="primary" icon={<Plus />} onClick={() => setDialog({})}>
              Add supplier
            </Button>
          )
        }
      />

      <form
        role="search"
        aria-label="Find suppliers"
        onSubmit={(event) => event.preventDefault()}
        className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_1fr]"
      >
        <Field label="Search" hint="Name, contact, phone or tax number">
          <TextInput
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Field>
        <Field label="Show">
          <Select
            value={status}
            onChange={(event) =>
              setParam('status', event.target.value === 'active' ? '' : event.target.value)
            }
            options={[
              { value: 'active', label: 'Active suppliers' },
              { value: 'archived', label: 'Archived suppliers' },
              { value: 'all', label: 'All suppliers' }
            ]}
          />
        </Field>
        <Field label="Dues">
          <Select
            value={dues ?? ''}
            onChange={(event) => setParam('dues', event.target.value)}
            options={[
              { value: '', label: 'Any balance' },
              { value: 'owed', label: 'We owe money' },
              { value: 'overdue', label: 'Has overdue bills' }
            ]}
          />
        </Field>
      </form>

      {list.error ? (
        <Alert tone="danger" title={describeError(list.error).title}>
          {describeError(list.error).message}
        </Alert>
      ) : (
        <>
          <DataTable
            caption="Suppliers"
            columns={columns}
            rows={items}
            getRowId={(s) => s.supplierId}
            loading={list.isPending}
            empty={
              <EmptyState
                icon={<Truck />}
                title={filtered ? 'No suppliers match' : 'No suppliers yet'}
                description={
                  filtered
                    ? 'Try other words, or show all suppliers.'
                    : canManage
                      ? 'Add the people you buy stock from to record purchases.'
                      : 'Suppliers will appear here once they are added.'
                }
              />
            }
          />
          <div className="mt-4 flex items-center justify-between gap-4">
            <p className="text-sm text-fg-muted" role="status">
              {list.isPending || total === 0 ? '' : `Showing ${first}–${last} of ${total}`}
            </p>
            {total > PAGE_SIZE && (
              <span className="flex gap-2">
                <Button
                  icon={<ChevronLeft />}
                  disabled={page === 0}
                  onClick={() => setParam('page', String(page - 1))}
                >
                  Previous
                </Button>
                <Button
                  icon={<ChevronRight />}
                  disabled={last >= total}
                  onClick={() => setParam('page', String(page + 1))}
                >
                  Next
                </Button>
              </span>
            )}
          </div>
        </>
      )}

      {dialog && <SupplierDialog supplier={dialog.supplier} onClose={() => setDialog(null)} />}
      {payFor && <SupplierPaymentDialog supplier={payFor} onClose={() => setPayFor(null)} />}
      {returnsFor && (
        <SupplierReturnsDialog supplier={returnsFor} onClose={() => setReturnsFor(null)} />
      )}
      {statementFor && (
        <SupplierStatementDialog supplier={statementFor} onClose={() => setStatementFor(null)} />
      )}
      {openingFor && (
        <SupplierOpeningBalanceDialog supplier={openingFor} onClose={() => setOpeningFor(null)} />
      )}
    </>
  )
}
