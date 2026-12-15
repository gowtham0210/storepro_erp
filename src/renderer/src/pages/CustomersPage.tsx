import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Archive,
  ArchiveRestore,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  HandCoins,
  History,
  Landmark,
  Pencil,
  Plus,
  Send,
  Tags,
  Upload,
  Users,
  Wallet
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import type {
  CustomerDuesFilter,
  CustomerListFilter,
  CustomerListItem,
  CustomerStatusFilter,
  CustomerSummary
} from '@shared/ipc/contract'
import { CUSTOMER_DUES_FILTERS, CUSTOMER_STATUS_FILTERS } from '@shared/schemas/customers'
import { formatStoreTime } from '@shared/storeTime'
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
import { CollectPaymentDialog } from '../credit/CollectPaymentDialog'
import { CustomerAccountDialog } from '../credit/CustomerAccountDialog'
import { CustomerCreditDialog } from '../credit/CustomerCreditDialog'
import { CustomerPriceListDialog } from '../pricing/CustomerPriceListDialog'
import { CustomerOpeningBalanceDialog } from '../credit/CustomerOpeningBalanceDialog'
import { CustomerDialog, refreshCustomers } from '../customers/CustomerDialog'
import { CustomerHistoryDialog } from '../customers/CustomerHistoryDialog'
import { CustomerImportDialog } from '../customers/CustomerImportDialog'
import { ShareDialog } from '../share/ShareDialog'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { useStoreTimeZone } from '../store/storeContext'

const PAGE_SIZE = 50

type DialogState =
  | { kind: 'edit'; customer?: CustomerSummary | undefined }
  | { kind: 'history'; customerId: number }
  | { kind: 'credit'; customer: CustomerSummary }
  | { kind: 'price-list'; customer: CustomerSummary }
  | { kind: 'opening'; customer: CustomerSummary }
  | { kind: 'account'; customer: CustomerSummary }
  | { kind: 'collect'; customer: CustomerSummary }
  | { kind: 'import' }
  | { kind: 'remind'; customer: CustomerSummary }
  | null

/**
 * M17-01, M17-03: customers, their details and what they have bought. M17-05:
 * their credit. M17-13: their account. M17-14: what each owes and has overdue,
 * and Collect payment.
 */
export default function CustomersPage(): React.JSX.Element {
  const can = useCan()
  const canManage = can('customer.manage')
  const canSeeSales = can('sale.view')
  const canOverrideCredit = can('credit.override')
  const canManagePrices = can('price.manage')
  const canCollect = can('credit.collect')
  const canImport = can('data.import') && can('credit.override')
  const creditSettings = useIpcQuery('credit:get-settings')
  const defaultLimit = creditSettings.data?.defaultLimitMinor ?? null
  const timeZone = useStoreTimeZone()
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const [params, setParams] = useSearchParams()
  const [dialog, setDialog] = useState<DialogState>(null)
  const [search, setSearch] = useState(params.get('q') ?? '')
  const settledSearch = useSettled(search.trim())

  const statusParam = params.get('status')
  const status: CustomerStatusFilter = CUSTOMER_STATUS_FILTERS.includes(
    statusParam as CustomerStatusFilter
  )
    ? (statusParam as CustomerStatusFilter)
    : 'active'
  const duesParam = params.get('dues')
  const dues: CustomerDuesFilter | null = CUSTOMER_DUES_FILTERS.includes(
    duesParam as CustomerDuesFilter
  )
    ? (duesParam as CustomerDuesFilter)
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

  const filter: CustomerListFilter = useMemo(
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
    queryKey: ['customers:list', filter],
    queryFn: () => invoke('customers:list', filter),
    placeholderData: keepPreviousData
  })
  const items = list.data?.items ?? []
  const total = list.data?.total ?? 0
  const first = total === 0 ? 0 : page * PAGE_SIZE + 1
  const last = Math.min(total, (page + 1) * PAGE_SIZE)
  const filtered = Boolean(params.get('q') || status !== 'active' || dues)

  const toggleActive = async (customer: CustomerSummary): Promise<void> => {
    if (
      customer.active &&
      !(await confirm({
        title: `Archive ${customer.name}?`,
        description:
          'They will no longer be offered at the billing counter. Their past invoices keep their name, and you can restore them any time.',
        confirmLabel: 'Archive customer'
      }))
    ) {
      return
    }
    try {
      await invoke('customers:set-active', {
        customerId: customer.customerId,
        active: !customer.active
      })
      toast.success(`${customer.name} was ${customer.active ? 'archived' : 'restored'}.`)
      await refreshCustomers(queryClient)
    } catch (failure) {
      toast.error(describeError(failure).message)
    }
  }

  const columns: Column<CustomerListItem>[] = [
    {
      id: 'name',
      header: 'Customer',
      cell: (c) => (
        <div>
          <span className="font-medium">{c.name}</span> {!c.active && <Badge>Archived</Badge>}
          {c.address && <div className="text-sm text-fg-muted">{c.address}</div>}
        </div>
      )
    },
    {
      id: 'contact',
      header: 'Contact',
      cell: (c) =>
        c.phone || c.email ? (
          <div>
            {c.phone && <div className="tabular">{c.phone}</div>}
            {c.email && <div className="text-sm text-fg-muted">{c.email}</div>}
          </div>
        ) : (
          <span className="text-fg-muted">–</span>
        )
    },
    {
      id: 'tax',
      header: 'GSTIN / tax number',
      cell: (c) =>
        c.taxRegistrationNumber ? (
          <span className="font-mono text-sm">{c.taxRegistrationNumber}</span>
        ) : (
          <span className="text-fg-muted">–</span>
        )
    },
    {
      id: 'credit',
      header: 'Credit limit',
      align: 'right',
      cell: (c) =>
        !c.allowCredit ? (
          <span className="text-fg-muted">No credit</span>
        ) : c.creditLimitMinor !== null ? (
          <Money minor={c.creditLimitMinor} />
        ) : defaultLimit !== null ? (
          <span>
            <Money minor={defaultLimit} /> <span className="text-sm text-fg-muted">default</span>
          </span>
        ) : (
          <span className="text-fg-muted">–</span>
        )
    },
    {
      id: 'price-list',
      header: 'Price list',
      cell: (c) => c.priceListName ?? <span className="text-fg-muted">Standard</span>
    },
    {
      id: 'owes',
      header: 'Owes',
      align: 'right',
      cell: (c) =>
        c.balanceMinor === 0 ? (
          <span className="text-fg-muted">–</span>
        ) : c.balanceMinor > 0 ? (
          <Money minor={c.balanceMinor} />
        ) : (
          <span className="whitespace-nowrap">
            <Money minor={-c.balanceMinor} /> <span className="text-sm text-fg-muted">credit</span>
          </span>
        )
    },
    {
      id: 'overdue',
      header: 'Overdue',
      align: 'right',
      cell: (c) =>
        c.overdueMinor > 0 ? (
          <Money minor={c.overdueMinor} className="font-medium text-danger" />
        ) : (
          <span className="text-fg-muted">–</span>
        )
    },
    { id: 'sales', header: 'Purchases', align: 'right', cell: (c) => c.saleCount },
    {
      id: 'last',
      header: 'Last purchase',
      cell: (c) =>
        c.lastPurchaseAt === null ? (
          <span className="text-fg-muted">–</span>
        ) : (
          <span className="text-fg-muted">
            {formatStoreTime(c.lastPurchaseAt, timeZone, 'date')}
          </span>
        )
    },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (c) => {
        // The two jobs done most on a credit customer stay on the row, in words. The rest
        // are in the More list, where each one is named in full.
        const more: MenuItem[] = [
          ...(canSeeSales
            ? [
                {
                  id: 'purchases',
                  label: 'Purchases',
                  icon: <History />,
                  onSelect: () => setDialog({ kind: 'history', customerId: c.customerId })
                }
              ]
            : []),
          ...(canOverrideCredit && c.active
            ? [
                {
                  id: 'opening',
                  label: 'Opening balance',
                  icon: <BookOpen />,
                  onSelect: () => setDialog({ kind: 'opening', customer: c })
                }
              ]
            : []),
          ...(canManagePrices && c.active
            ? [
                {
                  id: 'price-list',
                  label: 'Price list',
                  icon: <Tags />,
                  onSelect: () => setDialog({ kind: 'price-list', customer: c })
                }
              ]
            : []),
          ...(canManage && c.active
            ? [
                {
                  id: 'credit',
                  label: 'Credit',
                  icon: <Wallet />,
                  onSelect: () => setDialog({ kind: 'credit', customer: c })
                }
              ]
            : []),
          ...(canManage
            ? [
                {
                  id: 'edit',
                  label: 'Edit',
                  icon: <Pencil />,
                  onSelect: () => setDialog({ kind: 'edit', customer: c })
                },
                {
                  id: 'archive',
                  label: c.active ? 'Archive' : 'Restore',
                  icon: c.active ? <Archive /> : <ArchiveRestore />,
                  onSelect: () => void toggleActive(c)
                }
              ]
            : [])
        ]
        return (
          <span className="inline-flex gap-1">
            {c.active && c.balanceMinor > 0 && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Send />}
                aria-label={`Send a payment reminder to ${c.name}`}
                onClick={() => setDialog({ kind: 'remind', customer: c })}
              >
                Remind
              </Button>
            )}
            {canCollect && c.active && (
              <Button
                size="sm"
                variant="ghost"
                icon={<HandCoins />}
                aria-label={`Collect payment from ${c.name}`}
                onClick={() => setDialog({ kind: 'collect', customer: c })}
              >
                Collect payment
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              icon={<Landmark />}
              aria-label={`Account for ${c.name}`}
              onClick={() => setDialog({ kind: 'account', customer: c })}
            >
              Account
            </Button>
            {more.length > 0 && <MenuButton label={`More actions for ${c.name}`} items={more} />}
          </span>
        )
      }
    }
  ]

  return (
    <>
      <PageHeader
        title="Customers"
        description="Who you sell to, and what they have bought."
        actions={
          <span className="inline-flex gap-2">
            {/* M17-17: customers with their credit and opening balances. */}
            {canImport && (
              <Button icon={<Upload />} onClick={() => setDialog({ kind: 'import' })}>
                Import CSV
              </Button>
            )}
            {canManage && (
              <Button variant="primary" icon={<Plus />} onClick={() => setDialog({ kind: 'edit' })}>
                Add customer
              </Button>
            )}
          </span>
        }
      />

      <form
        role="search"
        aria-label="Find customers"
        onSubmit={(event) => event.preventDefault()}
        className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_1fr]"
      >
        <Field label="Search" hint="Name, phone, email or tax number">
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
              { value: 'active', label: 'Active customers' },
              { value: 'archived', label: 'Archived customers' },
              { value: 'all', label: 'All customers' }
            ]}
          />
        </Field>
        <Field label="Dues">
          <Select
            value={dues ?? ''}
            onChange={(event) => setParam('dues', event.target.value)}
            options={[
              { value: '', label: 'Any balance' },
              { value: 'owes', label: 'Owes money' },
              { value: 'overdue', label: 'Has overdue invoices' }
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
            caption="Customers"
            columns={columns}
            rows={items}
            getRowId={(c) => c.customerId}
            loading={list.isPending}
            empty={
              <EmptyState
                icon={<Users />}
                title={filtered ? 'No customers match' : 'No customers yet'}
                description={
                  filtered
                    ? 'Try other words, or show all customers.'
                    : 'Add customers here, or at the billing counter while serving them.'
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

      {dialog?.kind === 'edit' && (
        <CustomerDialog customer={dialog.customer} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'import' && <CustomerImportDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'remind' && (
        <ShareDialog
          target={{ kind: 'reminder', customerId: dialog.customer.customerId }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'collect' && (
        <CollectPaymentDialog customer={dialog.customer} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'account' && (
        <CustomerAccountDialog customer={dialog.customer} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'opening' && (
        <CustomerOpeningBalanceDialog customer={dialog.customer} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'credit' && (
        <CustomerCreditDialog customer={dialog.customer} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'price-list' && (
        <CustomerPriceListDialog customer={dialog.customer} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'history' && (
        <CustomerHistoryDialog customerId={dialog.customerId} onClose={() => setDialog(null)} />
      )}
    </>
  )
}
