import { CalendarClock, History, Layers, Pencil, Plus, Percent, Trash2, Upload } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { ItemLookup, PriceList, PriceListItem } from '@shared/ipc/contract'
import {
  Alert,
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Money,
  Spinner,
  TextInput,
  useConfirm,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { ProductSearchDialog } from '../sales/BillingDialogs'
import {
  BulkDialog,
  ListNameDialog,
  PriceDialog,
  PriceImportDialog,
  describeApplies,
  refreshPriceLists
} from './PriceListDialogs'
import { PriceHistoryDialog, QuantityPricesDialog, SchedulePriceDialog } from './PriceStepsDialogs'

type Product = { variantId: number; name: string; catalogueMinor: number }

type DialogState =
  | { kind: 'new-list' }
  | { kind: 'rename-list' }
  | { kind: 'pick-product'; then: 'price' | 'schedule' | 'quantity' }
  | { kind: 'schedule'; product: Product }
  | { kind: 'quantity'; product: Product }
  | { kind: 'history'; product: { variantId: number; name: string } }
  | {
      kind: 'price'
      product: { variantId: number; name: string; catalogueMinor: number }
      item: PriceListItem | null
    }
  | { kind: 'bulk' }
  | { kind: 'import' }
  | null

/** Typing settles for a moment before the table is searched again. */
function useSettled<T>(value: T, delayMs = 200): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return settled
}

const PAGE_SIZE = 100

/**
 * M10-10: the price lists screen. Lists on the left; the chosen list's prices
 * on the right, each beside the catalogue price. Standard applies to every
 * customer; any other list is given to customers one by one.
 */
export function PriceLists(): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const lists = useIpcQuery('price-lists:list')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const settledSearch = useSettled(search)
  const [showRemoved, setShowRemoved] = useState(false)
  const [page, setPage] = useState(0)
  const [dialog, setDialog] = useState<DialogState>(null)

  const selected: PriceList | undefined =
    lists.data?.find((l) => l.priceListId === selectedId) ?? lists.data?.[0]

  const items = useIpcQuery('price-lists:items', {
    priceListId: selected?.priceListId ?? 0,
    search: settledSearch || undefined,
    includeArchived: showRemoved,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE
  })

  const failed = (failure: unknown): void => {
    toast.error(describeError(failure).message)
  }

  const remove = async (item: PriceListItem): Promise<void> => {
    const ok = await confirm({
      title: 'Remove this price?',
      description: `${item.productName} goes back to the next price that applies. The old price stays in the audit log.`,
      confirmLabel: 'Remove price',
      tone: 'danger'
    })
    if (!ok) return
    try {
      await invoke('price-lists:remove-item', { priceListItemId: item.priceListItemId })
      await refreshPriceLists(queryClient)
      toast.success('Price removed.')
    } catch (failure) {
      failed(failure)
    }
  }

  const setArchived = async (list: PriceList, archived: boolean): Promise<void> => {
    try {
      await invoke('price-lists:set-archived', { priceListId: list.priceListId, archived })
      await refreshPriceLists(queryClient)
      toast.success(archived ? 'List archived.' : 'List restored.')
    } catch (failure) {
      failed(failure)
    }
  }

  const productOf = (item: PriceListItem): Product => ({
    variantId: item.variantId,
    name: item.variantName ? `${item.productName} · ${item.variantName}` : item.productName,
    catalogueMinor: item.catalogueMinor
  })

  const columns: Column<PriceListItem>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: (item) => (
        <div>
          <span className={item.archived ? 'text-fg-muted line-through' : 'font-medium'}>
            {item.productName}
            {item.variantName && ` · ${item.variantName}`}
          </span>
          <div className="text-sm text-fg-muted">{item.sku}</div>
        </div>
      )
    },
    {
      id: 'catalogue',
      header: 'Catalogue price',
      align: 'right',
      cell: (item) => <Money minor={item.catalogueMinor} />
    },
    {
      id: 'price',
      header: 'Price in this list',
      align: 'right',
      cell: (item) => <Money minor={item.priceMinor} className="font-medium" />
    },
    { id: 'applies', header: 'Applies', cell: (item) => describeApplies(item) },
    {
      id: 'actions',
      header: 'Actions',
      align: 'right',
      cell: (item) =>
        item.archived ? (
          <Badge>Removed</Badge>
        ) : (
          <span className="flex justify-end gap-2">
            <Button
              size="sm"
              icon={<Pencil />}
              aria-label={`Change price of ${item.productName}`}
              onClick={() =>
                setDialog({
                  kind: 'price',
                  product: {
                    variantId: item.variantId,
                    name: item.variantName
                      ? `${item.productName} · ${item.variantName}`
                      : item.productName,
                    catalogueMinor: item.catalogueMinor
                  },
                  item
                })
              }
            >
              Change
            </Button>
            <Button
              size="sm"
              icon={<Layers />}
              aria-label={`Quantity prices of ${item.productName}`}
              onClick={() => setDialog({ kind: 'quantity', product: productOf(item) })}
            >
              Quantity prices
            </Button>
            <Button
              size="sm"
              icon={<History />}
              aria-label={`Price history of ${item.productName}`}
              onClick={() => setDialog({ kind: 'history', product: productOf(item) })}
            >
              History
            </Button>
            <Button
              size="sm"
              icon={<Trash2 />}
              aria-label={`Remove price of ${item.productName}`}
              onClick={() => void remove(item)}
            >
              Remove
            </Button>
          </span>
        )
    }
  ]

  if (lists.error) return <Alert tone="danger">{describeError(lists.error).message}</Alert>
  if (!lists.data || !selected) return <Spinner label="Loading price lists" />

  const total = items.data?.total ?? 0
  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1)

  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <Card title="Price lists">
        <ul aria-label="Price lists" className="space-y-1">
          {lists.data.map((list) => (
            <li key={list.priceListId}>
              <button
                type="button"
                aria-current={list.priceListId === selected.priceListId ? 'true' : undefined}
                onClick={() => {
                  setSelectedId(list.priceListId)
                  setPage(0)
                }}
                className={
                  'flex w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left hover:bg-surface-muted ' +
                  (list.priceListId === selected.priceListId ? 'bg-surface-muted font-medium' : '')
                }
              >
                <span className={list.archived ? 'text-fg-muted line-through' : ''}>
                  {list.name}
                </span>
                <span className="text-sm text-fg-muted">
                  {list.itemCount} {list.itemCount === 1 ? 'price' : 'prices'}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <Button className="mt-3" icon={<Plus />} onClick={() => setDialog({ kind: 'new-list' })}>
          New list
        </Button>
      </Card>

      <section aria-label={`${selected.name} prices`} className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              {selected.name}
              {selected.archived && (
                <>
                  {' '}
                  <Badge>Archived</Badge>
                </>
              )}
            </h2>
            <p className="text-sm text-fg-muted">
              {selected.isStandard
                ? 'Applies to every customer. A quantity price or a scheduled price put here works for everyone.'
                : selected.customerCount === 0
                  ? 'Not given to any customer yet. Choose it on the customer’s page.'
                  : `Given to ${selected.customerCount} ${selected.customerCount === 1 ? 'customer' : 'customers'}. Goods with no price here use the Standard list, then the catalogue price.`}
            </p>
          </div>
          {!selected.isStandard && (
            <span className="flex gap-2">
              <Button onClick={() => setDialog({ kind: 'rename-list' })}>Rename</Button>
              <Button onClick={() => void setArchived(selected, !selected.archived)}>
                {selected.archived ? 'Restore list' : 'Archive list'}
              </Button>
            </span>
          )}
        </div>

        {!selected.archived && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              icon={<Plus />}
              onClick={() => setDialog({ kind: 'pick-product', then: 'price' })}
            >
              Add price
            </Button>
            <Button
              icon={<CalendarClock />}
              onClick={() => setDialog({ kind: 'pick-product', then: 'schedule' })}
            >
              Schedule price change
            </Button>
            <Button
              icon={<Layers />}
              onClick={() => setDialog({ kind: 'pick-product', then: 'quantity' })}
            >
              Quantity prices
            </Button>
            <Button icon={<Percent />} onClick={() => setDialog({ kind: 'bulk' })}>
              Set from catalogue price
            </Button>
            <Button icon={<Upload />} onClick={() => setDialog({ kind: 'import' })}>
              Import CSV
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4">
          <TextInput
            aria-label="Search prices"
            placeholder="Search by name or SKU"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value)
              setPage(0)
            }}
            className="max-w-xs"
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showRemoved}
              onChange={(event) => {
                setShowRemoved(event.target.checked)
                setPage(0)
              }}
            />
            Show removed prices
          </label>
        </div>

        {items.error ? (
          <Alert tone="danger">{describeError(items.error).message}</Alert>
        ) : (
          <DataTable
            caption={`Prices in ${selected.name}`}
            columns={columns}
            rows={items.data?.items ?? []}
            getRowId={(item) => item.priceListItemId}
            loading={items.isLoading}
            empty={
              <EmptyState
                title="No prices in this list yet"
                description="Everything is sold at the catalogue price. Add a price, set many from the catalogue price, or import a CSV file."
              />
            }
          />
        )}
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between text-sm">
            <span>
              Page {page + 1} of {lastPage + 1}
            </span>
            <span className="flex gap-2">
              <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button size="sm" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </span>
          </div>
        )}
      </section>

      {dialog?.kind === 'new-list' && (
        <ListNameDialog
          list={null}
          onClose={() => setDialog(null)}
          onSaved={(id) => {
            setSelectedId(id)
            setPage(0)
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'rename-list' && (
        <ListNameDialog
          list={selected}
          onClose={() => setDialog(null)}
          onSaved={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'pick-product' && (
        <ProductSearchDialog
          // The dialog selects, then closes itself: keep whatever the selection opened.
          onClose={() => setDialog((now) => (now?.kind === 'pick-product' ? null : now))}
          onSelect={(found: ItemLookup) => {
            const product = {
              variantId: found.variantId,
              name: found.name,
              catalogueMinor: found.sellingPriceMinor
            }
            const then = dialog.then
            setDialog(
              then === 'schedule'
                ? { kind: 'schedule', product }
                : then === 'quantity'
                  ? { kind: 'quantity', product }
                  : { kind: 'price', product, item: null }
            )
          }}
        />
      )}
      {dialog?.kind === 'schedule' && (
        <SchedulePriceDialog
          priceListId={selected.priceListId}
          listName={selected.name}
          product={dialog.product}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'quantity' && (
        <QuantityPricesDialog
          priceListId={selected.priceListId}
          listName={selected.name}
          product={dialog.product}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'history' && (
        <PriceHistoryDialog product={dialog.product} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'price' && (
        <PriceDialog
          priceListId={selected.priceListId}
          listName={selected.name}
          product={dialog.product}
          item={dialog.item}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'bulk' && (
        <BulkDialog
          priceListId={selected.priceListId}
          listName={selected.name}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'import' && (
        <PriceImportDialog
          priceListId={selected.priceListId}
          listName={selected.name}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
