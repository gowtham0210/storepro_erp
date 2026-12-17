import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  FolderTree,
  ListPlus,
  Package,
  Plus,
  Ruler,
  TableProperties,
  Upload
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import type { ProductListFilter, ProductListItem, ProductStatusFilter } from '@shared/ipc/contract'
import { itemStockText } from '@shared/packs'
import { formatStoreTime } from '@shared/storeTime'
import { useCan } from '../auth/permissions'
import {
  BulkArchiveBar,
  type BulkArchiveError,
  type SelectedProductItem
} from '../catalog/BulkArchiveBar'
import { NewProductDialog, ProductDialog } from '../catalog/ProductDialog'
import { ProductImportDialog } from '../catalog/ProductImportDialog'
import { CategoriesDialog, FieldsDialog, UnitsDialog } from '../catalog/ReferenceDialogs'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  EmptyState,
  Field,
  Money,
  PageHeader,
  Quantity,
  Select,
  TextInput,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { cx } from '../lib/cx'
import { describeError } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'

type ShowFilter = ProductStatusFilter | 'unsold'

const PAGE_SIZE = 50
const UNSOLD_DAYS = 90
const SHOW_FILTERS: readonly ShowFilter[] = ['active', 'archived', 'all', 'unsold']

function itemName(item: ProductListItem): string {
  return item.variantName ? `${item.productName} ${item.variantName}` : item.productName
}

function selectedItem(item: ProductListItem): SelectedProductItem {
  return {
    name: itemName(item),
    active: item.active,
    onHandMilli: item.onHandMilli,
    productId: item.productId,
    sharesStock: item.packStock !== undefined
  }
}

type DialogState =
  | { kind: 'new' }
  | { kind: 'import' }
  | { kind: 'product'; productId: number }
  | { kind: 'categories' }
  | { kind: 'units' }
  | { kind: 'fields' }
  | null

/** Typing settles for a moment before the list is searched again. */
function useSettled<T>(value: T, delayMs = 200): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return settled
}

const baseColumns: Column<ProductListItem>[] = [
  {
    id: 'item',
    header: 'Item',
    cell: (item) => (
      <div>
        <span className="font-medium">{item.productName}</span>
        {item.variantName && <span> · {item.variantName}</span>}
        {!item.active && (
          <>
            {' '}
            <Badge>Archived</Badge>
          </>
        )}
        <div className="text-sm text-fg-muted">{item.sku}</div>
      </div>
    )
  },
  {
    id: 'barcode',
    header: 'Barcode',
    cell: (item) =>
      item.barcodes.length === 0 ? (
        <span className="text-fg-muted">None</span>
      ) : (
        <span className="tabular">
          {item.barcodes[0]}
          {item.barcodes.length > 1 && (
            <span className="text-fg-muted"> +{item.barcodes.length - 1}</span>
          )}
        </span>
      )
  },
  {
    id: 'category',
    header: 'Category',
    cell: (item) => item.categoryName ?? <span className="text-fg-muted">None</span>
  },
  {
    id: 'price',
    header: 'Price',
    align: 'right',
    cell: (item) => (
      <span>
        <Money minor={item.sellingPriceMinor} />
        <span className="text-fg-muted"> / {item.unitCode}</span>
      </span>
    )
  },
  {
    id: 'mrp',
    header: 'MRP',
    align: 'right',
    cell: (item) =>
      item.mrpMinor === null ? (
        <span className="text-fg-muted">–</span>
      ) : (
        <Money minor={item.mrpMinor} />
      )
  },
  {
    id: 'stock',
    header: 'In stock',
    align: 'right',
    cell: (item) => {
      if (item.onHandMilli === null) {
        return <span className="text-fg-muted">Not tracked</span>
      }
      if (item.packStock) {
        return (
          <span className={cx('tabular whitespace-nowrap', item.onHandMilli <= 0 && 'text-danger')}>
            {itemStockText(item)}
          </span>
        )
      }
      return (
        <Quantity
          milli={item.onHandMilli}
          unit={item.unitCode}
          className={item.onHandMilli <= 0 ? 'text-danger' : ''}
        />
      )
    }
  }
]

/** M09-05: every item the store sells, searchable by name, SKU and barcode. */
export default function ProductsPage(): React.JSX.Element {
  const navigate = useNavigate()
  const can = useCan()
  const canManage = can('product.manage')
  const canImport = can('data.import')
  const timeZone = useStoreTimeZone()
  const [params, setParams] = useSearchParams()
  const [dialog, setDialog] = useState<DialogState>(null)
  const [search, setSearch] = useState(params.get('q') ?? '')
  const settledSearch = useSettled(search.trim())
  const categories = useIpcQuery('catalog:list-categories')
  const [selected, setSelected] = useState<Map<number, SelectedProductItem>>(() => new Map())
  const [bulkError, setBulkError] = useState<BulkArchiveError | null>(null)
  const selectAllRef = useRef<HTMLInputElement>(null)

  const statusParam = params.get('status')
  const show: ShowFilter = SHOW_FILTERS.includes(statusParam as ShowFilter)
    ? (statusParam as ShowFilter)
    : 'active'
  const category = Number(params.get('category')) || undefined
  const page = Math.max(0, Number(params.get('page')) || 0)
  const querySearch = params.get('q') ?? ''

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

  // The settled search goes into the address, so Back returns to it.
  useEffect(() => {
    if (settledSearch !== (params.get('q') ?? '')) setParam('q', settledSearch)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the search settles
  }, [settledSearch])

  const filterKey = `${querySearch}|${category ?? ''}|${show}`
  const prevFilterKey = useRef(filterKey)
  useEffect(() => {
    if (prevFilterKey.current === filterKey) return
    prevFilterKey.current = filterKey
    setSelected((current) => (current.size === 0 ? current : new Map()))
    setBulkError(null)
  }, [filterKey])

  const filter: ProductListFilter = useMemo(
    () => ({
      ...(querySearch ? { search: querySearch } : {}),
      ...(category === undefined ? {} : { categoryId: category }),
      status: show === 'unsold' ? 'active' : show,
      ...(show === 'unsold' ? { notSoldDays: UNSOLD_DAYS } : {}),
      offset: page * PAGE_SIZE,
      limit: PAGE_SIZE
    }),
    [querySearch, category, show, page]
  )
  const list = useQuery({
    queryKey: ['products:list', filter],
    queryFn: () => invoke('products:list', filter),
    placeholderData: keepPreviousData
  })
  const items = list.data?.items ?? []
  const total = list.data?.total ?? 0
  const first = total === 0 ? 0 : page * PAGE_SIZE + 1
  const last = Math.min(total, (page + 1) * PAGE_SIZE)
  const lastPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1)
  const pastTheEnd = list.data !== undefined && !list.isPlaceholderData && page > lastPage

  // Archiving everything on the last page leaves it empty: go to the last page that has items.
  useEffect(() => {
    if (pastTheEnd) setParam('page', lastPage === 0 ? '' : String(lastPage))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the page no longer exists
  }, [pastTheEnd, lastPage])
  const filtered = Boolean(querySearch || category !== undefined || show !== 'active')
  const unsoldOnly = show === 'unsold' && !querySearch && category === undefined

  const selectedOnPageCount = items.filter((item) => selected.has(item.variantId)).length
  const allOnPageSelected = items.length > 0 && selectedOnPageCount === items.length
  const someOnPageSelected = selectedOnPageCount > 0 && !allOnPageSelected

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someOnPageSelected
    }
  }, [someOnPageSelected])

  const toggleItem = (item: ProductListItem): void => {
    setSelected((current) => {
      const next = new Map(current)
      if (next.has(item.variantId)) {
        next.delete(item.variantId)
      } else {
        next.set(item.variantId, selectedItem(item))
      }
      return next
    })
  }

  const toggleSelectAllOnPage = (): void => {
    setSelected((current) => {
      const next = new Map(current)
      if (allOnPageSelected) {
        for (const item of items) next.delete(item.variantId)
      } else {
        for (const item of items) {
          next.set(item.variantId, selectedItem(item))
        }
      }
      return next
    })
  }

  const columns: Column<ProductListItem>[] = [
    ...(canManage
      ? [
          {
            id: 'select',
            header: 'Select',
            width: '3rem',
            align: 'center' as const,
            cell: (item: ProductListItem) => (
              <div
                className="-mx-4 -my-2.5 flex items-center justify-center px-4 py-2.5"
                onClick={(event) => event.stopPropagation()}
              >
                <input
                  type="checkbox"
                  aria-label={`Select ${itemName(item)}`}
                  checked={selected.has(item.variantId)}
                  onChange={() => toggleItem(item)}
                />
              </div>
            )
          } satisfies Column<ProductListItem>
        ]
      : []),
    ...baseColumns,
    ...(show === 'unsold'
      ? [
          {
            id: 'lastSold',
            header: 'Last sold',
            cell: (item: ProductListItem) =>
              item.lastSoldAt == null ? (
                <span className="text-fg-muted">Never</span>
              ) : (
                <span className="text-fg-muted">
                  {formatStoreTime(item.lastSoldAt, timeZone, 'date')}
                </span>
              )
          } satisfies Column<ProductListItem>
        ]
      : [])
  ]

  return (
    <>
      <PageHeader
        title="Products"
        description="Items, pack sizes, prices and barcodes. Price changes apply to the next bill."
        actions={
          <>
            <Button icon={<FolderTree />} onClick={() => setDialog({ kind: 'categories' })}>
              Categories
            </Button>
            <Button icon={<Ruler />} onClick={() => setDialog({ kind: 'units' })}>
              Units
            </Button>
            <Button icon={<ListPlus />} onClick={() => setDialog({ kind: 'fields' })}>
              Fields
            </Button>
            {canImport && (
              <Button icon={<Upload />} onClick={() => setDialog({ kind: 'import' })}>
                Import CSV
              </Button>
            )}
            {canManage && (
              <Button icon={<TableProperties />} onClick={() => void navigate('/products/bulk')}>
                Bulk update
              </Button>
            )}
            {canManage && (
              <Button variant="primary" icon={<Plus />} onClick={() => setDialog({ kind: 'new' })}>
                Add product
              </Button>
            )}
          </>
        }
      />
      <form
        role="search"
        aria-label="Find products"
        onSubmit={(event) => event.preventDefault()}
        className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_1fr]"
      >
        <Field label="Search" hint="Name, SKU or barcode">
          <TextInput
            type="search"
            value={search}
            onChange={(event) => {
              const next = event.target.value
              setSearch(next)
              if (next.trim() !== search.trim()) {
                setSelected((current) => (current.size === 0 ? current : new Map()))
                setBulkError(null)
              }
            }}
          />
        </Field>
        <Field label="Category">
          <Select
            value={category === undefined ? '' : String(category)}
            onChange={(event) => setParam('category', event.target.value)}
            placeholder="All categories"
            options={(categories.data ?? []).map((c) => ({
              value: String(c.categoryId),
              label: c.active ? c.name : `${c.name} (archived)`
            }))}
          />
        </Field>
        <Field label="Show">
          <Select
            value={show}
            onChange={(event) =>
              setParam('status', event.target.value === 'active' ? '' : event.target.value)
            }
            options={[
              { value: 'active', label: 'On sale' },
              { value: 'archived', label: 'Archived' },
              { value: 'all', label: 'All items' },
              { value: 'unsold', label: 'Not sold in 90 days' }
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
          {bulkError && (
            <Alert tone="danger" className="mb-4" onDismiss={() => setBulkError(null)}>
              <p>{bulkError.message}</p>
              {bulkError.itemMessages.length > 0 && (
                <ul className="mt-1 list-disc pl-5 text-sm">
                  {bulkError.itemMessages.map((msg, index) => (
                    <li key={index}>{msg}</li>
                  ))}
                </ul>
              )}
            </Alert>
          )}
          {canManage && (
            <div className="mb-2">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-fg">
                <input
                  ref={selectAllRef}
                  type="checkbox"
                  checked={allOnPageSelected}
                  disabled={items.length === 0 || list.isPending}
                  onChange={toggleSelectAllOnPage}
                />
                <span>Select all on this page</span>
              </label>
            </div>
          )}
          <DataTable
            caption="Products"
            columns={columns}
            rows={items}
            getRowId={(item) => item.variantId}
            loading={list.isPending}
            onRowActivate={(item) => setDialog({ kind: 'product', productId: item.productId })}
            empty={
              <EmptyState
                icon={<Package />}
                title={
                  unsoldOnly
                    ? 'No unsold items'
                    : filtered
                      ? 'No products match'
                      : 'No products yet'
                }
                description={
                  unsoldOnly
                    ? 'Every item was sold in the last 90 days, or is new.'
                    : filtered
                      ? 'Try other words, or clear the filters.'
                      : canManage
                        ? 'Add the items you sell, with their prices and barcodes.'
                        : undefined
                }
                action={
                  !filtered && canManage ? (
                    <Button
                      variant="primary"
                      icon={<Plus />}
                      onClick={() => setDialog({ kind: 'new' })}
                    >
                      Add product
                    </Button>
                  ) : undefined
                }
              />
            }
          />
          <div className="mt-4 flex items-center justify-between gap-4">
            <p className="text-sm text-fg-muted" role="status">
              {list.isPending ? '' : total === 0 ? '' : `Showing ${first}–${last} of ${total}`}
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
          {canManage && (
            <BulkArchiveBar
              selected={selected}
              onClear={() => {
                setSelected(new Map())
                setBulkError(null)
              }}
              onError={setBulkError}
            />
          )}
        </>
      )}
      {dialog?.kind === 'new' && (
        <NewProductDialog
          onClose={() => setDialog(null)}
          onCreated={(product) => setDialog({ kind: 'product', productId: product.productId })}
        />
      )}
      {dialog?.kind === 'product' && (
        <ProductDialog productId={dialog.productId} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'categories' && <CategoriesDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'units' && <UnitsDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'fields' && <FieldsDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'import' && <ProductImportDialog onClose={() => setDialog(null)} />}
    </>
  )
}
