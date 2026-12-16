import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Package, Save } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useBlocker, useNavigate } from 'react-router'
import type { BulkItemListFilter, BulkItemRow } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney } from '@shared/money'
import { formatQuantity } from '@shared/quantity'
import { BULK_UPDATE_MAX_ITEMS } from '@shared/schemas/catalog'
import { refreshProducts } from '../catalog/ProductDialog'
import {
  buildChanges,
  errorsFromServer,
  formatChangeSummary,
  isFieldChanged,
  isRowChanged,
  textOf,
  type BulkCategoryEdits,
  type BulkErrorField,
  type BulkErrors,
  type BulkField,
  type BulkFieldEdits
} from '../catalog/bulkEdits'
import {
  Alert,
  Button,
  DataTable,
  EmptyState,
  Field,
  NumberInput,
  PageHeader,
  Select,
  TextInput,
  useConfirm,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { cx } from '../lib/cx'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { Pager } from '../reports/Pager'
import { useStore } from '../store/storeContext'

const PAGE_SIZE = 50

function ignoreEnter(event: KeyboardEvent): void {
  if (event.key === 'Enter') event.preventDefault()
}

function clearFieldError(
  current: BulkErrors,
  variantId: number,
  field: BulkErrorField
): BulkErrors {
  const rowErrors = current[variantId]
  if (!rowErrors || (rowErrors[field] === undefined && rowErrors.row === undefined)) {
    return current
  }
  const { [field]: _fixed, row: _row, ...nextRow } = rowErrors
  if (Object.keys(nextRow).length === 0) {
    const { [variantId]: _removed, ...rest } = current
    return rest
  }
  return { ...current, [variantId]: nextRow }
}

function mergeRowErrors(clientErrors: BulkErrors, serverErrors: BulkErrors): BulkErrors {
  const variantIds = new Set([
    ...Object.keys(clientErrors).map(Number),
    ...Object.keys(serverErrors).map(Number)
  ])
  const merged: BulkErrors = {}
  for (const id of variantIds) {
    const row = { ...serverErrors[id], ...clientErrors[id] }
    if (Object.keys(row).length > 0) merged[id] = row
  }
  return merged
}

/** Edit prices, stock thresholds, locations and categories across many items before saving once. */
export default function BulkUpdatePage(): React.JSX.Element {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const { currency } = useStore()
  const { minorUnits } = currency

  const [search, setSearch] = useState('')
  const settledSearch = useSettled(search.trim())
  const [categoryFilter, setCategoryFilter] = useState<number | undefined>(undefined)
  const [page, setPage] = useState(0)
  const [onlyChanged, setOnlyChanged] = useState(false)

  const [edits, setEdits] = useState<BulkFieldEdits>({})
  const [categoryEdits, setCategoryEdits] = useState<BulkCategoryEdits>({})
  const [rememberedRows, setRememberedRows] = useState<Map<number, BulkItemRow>>(() => new Map())
  const [focusedVariantId, setFocusedVariantId] = useState<number | null>(null)
  const [showClientErrors, setShowClientErrors] = useState(false)
  const [serverErrors, setServerErrors] = useState<BulkErrors>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const tableContainerRef = useRef<HTMLDivElement>(null)
  const categories = useIpcQuery('catalog:list-categories')

  const filter: BulkItemListFilter = useMemo(
    () => ({
      ...(settledSearch ? { search: settledSearch } : {}),
      ...(categoryFilter === undefined ? {} : { categoryId: categoryFilter }),
      offset: page * PAGE_SIZE,
      limit: PAGE_SIZE
    }),
    [settledSearch, categoryFilter, page]
  )

  const list = useQuery({
    queryKey: ['products:bulk-list', filter],
    queryFn: () => invoke('products:bulk-list', filter),
    placeholderData: keepPreviousData,
    enabled: !onlyChanged
  })

  const queryRows = useMemo(() => list.data?.items ?? [], [list.data?.items])

  // Include any row on the current page whose product already has a category edit from another page.
  const allCandidateRows = useMemo(() => {
    const merged = new Map(rememberedRows)
    for (const row of queryRows) {
      if (categoryEdits[row.productId] !== undefined && !merged.has(row.variantId)) {
        merged.set(row.variantId, row)
      }
    }
    return [...merged.values()]
  }, [rememberedRows, queryRows, categoryEdits])

  const changedRows = useMemo(
    () =>
      allCandidateRows.filter((row) =>
        isRowChanged(row, edits[row.variantId], categoryEdits[row.productId], minorUnits)
      ),
    [allCandidateRows, edits, categoryEdits, minorUnits]
  )

  const onlyChangedRows = useMemo(
    () =>
      allCandidateRows.filter(
        (row) =>
          row.variantId === focusedVariantId ||
          isRowChanged(row, edits[row.variantId], categoryEdits[row.productId], minorUnits)
      ),
    [allCandidateRows, focusedVariantId, edits, categoryEdits, minorUnits]
  )

  const changes = useMemo(
    () => buildChanges(changedRows, edits, categoryEdits, minorUnits),
    [changedRows, edits, categoryEdits, minorUnits]
  )

  // Every pack size that changes, so a category change counts all pack sizes of its product.
  const changedItemCount = changedRows.length
  const activeErrors = useMemo(
    () => (showClientErrors ? mergeRowErrors(changes.errors, serverErrors) : serverErrors),
    [showClientErrors, changes.errors, serverErrors]
  )

  const hasUnsaved = changedItemCount > 0
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      hasUnsaved && currentLocation.pathname !== nextLocation.pathname
  )

  useEffect(() => {
    if (blocker.state !== 'blocked') return
    let active = true
    void confirm({
      title: 'Leave without saving?',
      description: `Your changes to ${changedItemCount} ${
        changedItemCount === 1 ? 'item' : 'items'
      } will be lost.`,
      confirmLabel: 'Leave',
      tone: 'danger'
    }).then((leave) => {
      if (!active) return
      if (leave) blocker.proceed()
      else blocker.reset()
    })
    return () => {
      active = false
    }
  }, [blocker, confirm, changedItemCount])

  const flushCategoryRows = (): Map<number, BulkItemRow> => {
    const next = new Map(rememberedRows)
    for (const row of queryRows) {
      if (categoryEdits[row.productId] !== undefined) next.set(row.variantId, row)
    }
    setRememberedRows(next)
    return next
  }

  const handleFieldChange = (row: BulkItemRow, field: BulkField, nextText: string): void => {
    const storedText = textOf(row, field, minorUnits)
    setServerErrors((current) => clearFieldError(current, row.variantId, field))
    setSaveError(null)
    setRememberedRows((current) => {
      if (current.has(row.variantId)) return current
      const next = new Map(current)
      next.set(row.variantId, row)
      return next
    })
    setEdits((current) => {
      const prevRow = current[row.variantId]
      if (nextText === storedText) {
        if (!prevRow || prevRow[field] === undefined) return current
        const { [field]: _removed, ...restFields } = prevRow
        if (Object.keys(restFields).length === 0) {
          const { [row.variantId]: _removedRow, ...restRows } = current
          return restRows
        }
        return { ...current, [row.variantId]: restFields }
      }
      return {
        ...current,
        [row.variantId]: { ...prevRow, [field]: nextText }
      }
    })
  }

  const handleFieldBlur = (row: BulkItemRow, field: BulkField): void => {
    setFocusedVariantId((current) => (current === row.variantId ? null : current))
    const typed = edits[row.variantId]?.[field]
    if (typed === undefined) return
    if (!isFieldChanged(row, field, typed, minorUnits)) {
      handleFieldChange(row, field, textOf(row, field, minorUnits))
    }
  }

  const handleCategoryChange = (row: BulkItemRow, value: string): void => {
    const nextCategoryId = value === '' ? null : Number(value)
    setServerErrors((current) => clearFieldError(current, row.variantId, 'categoryId'))
    setSaveError(null)
    setRememberedRows((current) => {
      const next = new Map(current)
      next.set(row.variantId, row)
      for (const item of queryRows) {
        if (item.productId === row.productId) next.set(item.variantId, item)
      }
      return next
    })
    setCategoryEdits((current) => {
      if (nextCategoryId === row.categoryId) {
        if (!(row.productId in current)) return current
        const { [row.productId]: _removed, ...rest } = current
        return rest
      }
      return { ...current, [row.productId]: nextCategoryId }
    })
  }

  const resetAllEdits = (): void => {
    setEdits({})
    setCategoryEdits({})
    setRememberedRows(new Map())
    setFocusedVariantId(null)
    setShowClientErrors(false)
    setServerErrors({})
    setSaveError(null)
    setOnlyChanged(false)
    setPage(0)
  }

  const handleUndoAll = async (): Promise<void> => {
    const ok = await confirm({
      title: 'Undo all changes?',
      description: `Your unsaved changes to ${changedItemCount} ${
        changedItemCount === 1 ? 'item' : 'items'
      } will be discarded.`,
      confirmLabel: 'Undo all changes',
      tone: 'danger'
    })
    if (!ok) return
    resetAllEdits()
  }

  const handleSave = async (): Promise<void> => {
    const mergedMap = flushCategoryRows()
    const snapshotChanged = [...mergedMap.values()].filter((row) =>
      isRowChanged(row, edits[row.variantId], categoryEdits[row.productId], minorUnits)
    )
    const result = buildChanges(snapshotChanged, edits, categoryEdits, minorUnits)

    if (Object.keys(result.errors).length > 0) {
      setShowClientErrors(true)
      setOnlyChanged(true)
      const firstErrIdx = snapshotChanged.findIndex((r) => result.errors[r.variantId] !== undefined)
      setPage(firstErrIdx >= 0 ? Math.floor(firstErrIdx / PAGE_SIZE) : 0)
      setSaveError('Check the marked items. Nothing was saved.')
      return
    }

    if (result.items.length > BULK_UPDATE_MAX_ITEMS) {
      setSaveError(
        `Save at most ${BULK_UPDATE_MAX_ITEMS} items at a time. You have changed ${result.items.length}.`
      )
      return
    }

    const n = snapshotChanged.length
    if (result.items.length === 0) return

    const summary = formatChangeSummary(result.counts)
    const ok = await confirm({
      title: n === 1 ? 'Change 1 item?' : `Change ${n} items?`,
      description:
        `${summary}. Price changes apply to the next bill. ` +
        'There is no undo, but the audit log keeps the old values.',
      confirmLabel: 'Save changes'
    })
    if (!ok) return

    setSaving(true)
    setSaveError(null)
    setServerErrors({})
    try {
      await invoke('products:bulk-update', { items: result.items })
      toast.success(`${n} ${n === 1 ? 'item was' : 'items were'} changed.`)
      resetAllEdits()
      await Promise.all([
        refreshProducts(queryClient),
        queryClient.invalidateQueries({ queryKey: ['products:bulk-list'] })
      ])
    } catch (failure) {
      if (failure instanceof AppError && failure.code === 'VALIDATION_FAILED') {
        const mapped = errorsFromServer(failure.details, result.rowIds)
        if (Object.keys(mapped).length > 0) {
          setServerErrors(mapped)
          setOnlyChanged(true)
          const firstErrIdx = snapshotChanged.findIndex((r) => mapped[r.variantId] !== undefined)
          setPage(firstErrIdx >= 0 ? Math.floor(firstErrIdx / PAGE_SIZE) : 0)
        }
        setSaveError(failure.message || describeError(failure).message)
      } else {
        setSaveError(describeError(failure).message)
      }
    } finally {
      setSaving(false)
    }
  }

  const total = onlyChanged ? onlyChangedRows.length : (list.data?.total ?? 0)
  const totalPages = Math.ceil(total / PAGE_SIZE)
  const currentPage = onlyChanged ? (totalPages === 0 ? 0 : Math.min(page, totalPages - 1)) : page
  const pageRows = useMemo(
    () =>
      onlyChanged
        ? onlyChangedRows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
        : queryRows,
    [onlyChanged, onlyChangedRows, currentPage, queryRows]
  )

  const rowIndexByVariantId = useMemo(
    () => new Map(pageRows.map((row, index) => [row.variantId, index])),
    [pageRows]
  )

  const moveFocus = (rowIndex: number, colId: string, delta: -1 | 1): void => {
    const container = tableContainerRef.current
    if (!container) return
    for (let i = rowIndex + delta; i >= 0 && i < pageRows.length; i += delta) {
      const target = container.querySelector<HTMLElement>(
        `[data-bulk-row="${i}"][data-bulk-col="${colId}"]`
      )
      if (target) {
        target.focus()
        return
      }
    }
  }

  const handleCellKeyDown = (
    event: KeyboardEvent<HTMLElement>,
    rowIndex: number,
    colId: string,
    allowVerticalArrows = true
  ): void => {
    if (event.key === 'Enter') {
      event.preventDefault()
      moveFocus(rowIndex, colId, 1)
    } else if (allowVerticalArrows && event.key === 'ArrowDown') {
      event.preventDefault()
      moveFocus(rowIndex, colId, 1)
    } else if (allowVerticalArrows && event.key === 'ArrowUp') {
      event.preventDefault()
      moveFocus(rowIndex, colId, -1)
    }
  }

  const renderNumberCell = (
    row: BulkItemRow,
    field: Exclude<BulkField, 'location'>,
    columnLabel: string,
    options: {
      decimals: number
      prefix?: string | undefined
      suffix?: string | undefined
      oldLabel: string
    }
  ): React.JSX.Element => {
    const rowIndex = rowIndexByVariantId.get(row.variantId) ?? 0
    const editedText = edits[row.variantId]?.[field]
    const value = editedText ?? textOf(row, field, minorUnits)
    const changed = isFieldChanged(row, field, editedText, minorUnits)
    const error = activeErrors[row.variantId]?.[field]
    return (
      <div className="min-w-32">
        <NumberInput
          aria-label={`${columnLabel} of ${row.name}`}
          aria-invalid={error ? true : undefined}
          decimals={options.decimals}
          {...(options.prefix !== undefined ? { prefix: options.prefix } : {})}
          {...(options.suffix !== undefined ? { suffix: options.suffix } : {})}
          value={value}
          data-bulk-row={rowIndex}
          data-bulk-col={field}
          onFocus={() => setFocusedVariantId(row.variantId)}
          onBlur={() => handleFieldBlur(row, field)}
          onValueChange={(next) => handleFieldChange(row, field, next)}
          onKeyDown={(event) => handleCellKeyDown(event, rowIndex, field)}
          className={cx(changed && !error && 'border-accent! bg-accent-soft! ring-1 ring-accent')}
        />
        {changed && <p className="mt-1 text-xs text-fg-muted">{options.oldLabel}</p>}
        {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      </div>
    )
  }

  const columns: Column<BulkItemRow>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: (row) => {
        const rowError = activeErrors[row.variantId]?.row
        return (
          <div className="min-w-44">
            <div className="font-medium">{row.name}</div>
            <div className="text-xs text-fg-muted">
              {row.sku}
              {row.packSizeCount > 1 && ` · ${row.packSizeCount} pack sizes`}
            </div>
            {rowError && <p className="mt-1 text-xs text-danger">{rowError}</p>}
          </div>
        )
      }
    },
    {
      id: 'category',
      header: 'Category',
      cell: (row) => {
        const rowIndex = rowIndexByVariantId.get(row.variantId) ?? 0
        const editedCategory = categoryEdits[row.productId]
        const currentCategoryId = editedCategory !== undefined ? editedCategory : row.categoryId
        const changed = editedCategory !== undefined && editedCategory !== row.categoryId
        const error = activeErrors[row.variantId]?.categoryId
        const categoryOptions = (categories.data ?? [])
          .filter(
            (c) => c.active || c.categoryId === row.categoryId || c.categoryId === currentCategoryId
          )
          .map((c) => ({
            value: String(c.categoryId),
            label: c.active ? c.name : `${c.name} (archived)`
          }))
        return (
          <div className="min-w-40">
            <Select
              aria-label={`Category of ${row.name}`}
              aria-invalid={error ? true : undefined}
              placeholder="No category"
              value={currentCategoryId === null ? '' : String(currentCategoryId)}
              options={categoryOptions}
              data-bulk-row={rowIndex}
              data-bulk-col="categoryId"
              onChange={(event) => handleCategoryChange(row, event.target.value)}
              onKeyDown={(event) => handleCellKeyDown(event, rowIndex, 'categoryId', false)}
              className={cx(
                changed && !error && 'border-accent! bg-accent-soft! ring-1 ring-accent'
              )}
            />
            {changed && (
              <p className="mt-1 text-xs text-fg-muted">
                {row.categoryName === null ? 'was empty' : `was ${row.categoryName}`}
              </p>
            )}
            {changed && row.packSizeCount > 1 && (
              <p className="mt-1 text-xs text-accent-fg">
                Changes all {row.packSizeCount} pack sizes
              </p>
            )}
            {error && <p className="mt-1 text-xs text-danger">{error}</p>}
          </div>
        )
      }
    },
    {
      id: 'sellingPriceMinor',
      header: 'Selling price',
      cell: (row) =>
        renderNumberCell(row, 'sellingPriceMinor', 'Selling price', {
          decimals: minorUnits,
          prefix: currency.symbol,
          oldLabel: `was ${formatMoney(row.sellingPriceMinor, currency)}`
        })
    },
    {
      id: 'mrpMinor',
      header: 'MRP',
      cell: (row) =>
        renderNumberCell(row, 'mrpMinor', 'MRP', {
          decimals: minorUnits,
          prefix: currency.symbol,
          oldLabel:
            row.mrpMinor === null ? 'was empty' : `was ${formatMoney(row.mrpMinor, currency)}`
        })
    },
    {
      id: 'costPriceMinor',
      header: 'Cost price',
      cell: (row) =>
        renderNumberCell(row, 'costPriceMinor', 'Cost price', {
          decimals: minorUnits,
          prefix: currency.symbol,
          oldLabel:
            row.costPriceMinor === null
              ? 'was empty'
              : `was ${formatMoney(row.costPriceMinor, currency)}`
        })
    },
    {
      id: 'reorderLevelMilli',
      header: 'Low-stock level',
      cell: (row) => {
        if (!row.tracksInventory) {
          return <span className="text-fg-muted">–</span>
        }
        return renderNumberCell(row, 'reorderLevelMilli', 'Low-stock level', {
          decimals: row.allowsFraction ? 3 : 0,
          suffix: row.unitCode,
          oldLabel:
            row.reorderLevelMilli === null
              ? 'was empty'
              : `was ${formatQuantity(row.reorderLevelMilli)} ${row.unitCode}`
        })
      }
    },
    {
      id: 'location',
      header: 'Location',
      cell: (row) => {
        const rowIndex = rowIndexByVariantId.get(row.variantId) ?? 0
        const editedText = edits[row.variantId]?.location
        const value = editedText ?? textOf(row, 'location', minorUnits)
        const changed = isFieldChanged(row, 'location', editedText, minorUnits)
        const error = activeErrors[row.variantId]?.location
        return (
          <div className="min-w-32">
            <TextInput
              aria-label={`Location of ${row.name}`}
              aria-invalid={error ? true : undefined}
              maxLength={60}
              value={value}
              data-bulk-row={rowIndex}
              data-bulk-col="location"
              onFocus={() => setFocusedVariantId(row.variantId)}
              onBlur={() => handleFieldBlur(row, 'location')}
              onChange={(event) => handleFieldChange(row, 'location', event.target.value)}
              onKeyDown={(event) => handleCellKeyDown(event, rowIndex, 'location')}
              className={cx(
                changed && !error && 'border-accent! bg-accent-soft! ring-1 ring-accent'
              )}
            />
            {changed && (
              <p className="mt-1 text-xs text-fg-muted">
                {row.location === null || row.location === '' ? 'was empty' : `was ${row.location}`}
              </p>
            )}
            {error && <p className="mt-1 text-xs text-danger">{error}</p>}
          </div>
        )
      }
    }
  ]

  const filtered = Boolean(settledSearch || categoryFilter !== undefined)

  return (
    <>
      <PageHeader
        title="Bulk update"
        description="Change many items at once. Nothing is saved until you press Save changes."
        actions={
          <Button icon={<ArrowLeft />} onClick={() => void navigate('/products')}>
            Back to products
          </Button>
        }
      />

      <form
        role="search"
        aria-label="Find items"
        onSubmit={(event) => event.preventDefault()}
        className="mb-4 grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_auto]"
      >
        <Field label="Search" hint="Name, SKU or barcode">
          <TextInput
            type="search"
            value={search}
            onKeyDown={ignoreEnter}
            onChange={(event) => {
              flushCategoryRows()
              setSearch(event.target.value)
              setPage(0)
            }}
          />
        </Field>
        <Field label="Category">
          <Select
            value={categoryFilter === undefined ? '' : String(categoryFilter)}
            onChange={(event) => {
              flushCategoryRows()
              setCategoryFilter(event.target.value === '' ? undefined : Number(event.target.value))
              setPage(0)
            }}
            placeholder="All categories"
            options={(categories.data ?? []).map((c) => ({
              value: String(c.categoryId),
              label: c.active ? c.name : `${c.name} (archived)`
            }))}
          />
        </Field>
        <label className="flex h-10 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={onlyChanged}
            onChange={(event) => {
              flushCategoryRows()
              setOnlyChanged(event.target.checked)
              setPage(0)
            }}
          />
          <span>Only changed items ({changedRows.length})</span>
        </label>
      </form>

      {saveError && (
        <Alert tone="danger" className="mb-4">
          {saveError}
        </Alert>
      )}

      {!onlyChanged && list.error ? (
        <Alert tone="danger" title={describeError(list.error).title}>
          {describeError(list.error).message}
        </Alert>
      ) : (
        <>
          <div ref={tableContainerRef}>
            <DataTable
              caption="Items to change"
              columns={columns}
              rows={pageRows}
              getRowId={(row) => row.variantId}
              loading={!onlyChanged && list.isPending}
              density="compact"
              stickyFirstColumn
              empty={
                <EmptyState
                  icon={<Package />}
                  title={
                    onlyChanged
                      ? 'No changed items'
                      : filtered
                        ? 'No items match'
                        : 'No active items'
                  }
                  description={
                    onlyChanged
                      ? 'Change a price, low-stock level, location or category to see it here.'
                      : filtered
                        ? 'Try other words, or clear the filters.'
                        : 'Add products on the Products page first.'
                  }
                />
              }
            />
          </div>
          <Pager
            page={currentPage}
            pageSize={PAGE_SIZE}
            total={total}
            onPage={(nextPage) => {
              flushCategoryRows()
              setPage(nextPage)
            }}
          />
        </>
      )}

      <div
        className={cx(
          'sticky -bottom-6 z-10 mt-4 flex flex-wrap items-center justify-between gap-3',
          'rounded-lg border border-divider bg-surface px-4 py-3 shadow-sm'
        )}
      >
        <p className="text-sm font-medium text-fg" role="status">
          {changedItemCount === 1 ? '1 item changed' : `${changedItemCount} items changed`}
        </p>
        <span className="flex gap-3">
          <Button disabled={changedItemCount === 0 || saving} onClick={() => void handleUndoAll()}>
            Undo all changes
          </Button>
          <Button
            variant="primary"
            icon={<Save />}
            loading={saving}
            disabled={changedItemCount === 0}
            onClick={() => void handleSave()}
          >
            Save changes
          </Button>
        </span>
      </div>
    </>
  )
}
