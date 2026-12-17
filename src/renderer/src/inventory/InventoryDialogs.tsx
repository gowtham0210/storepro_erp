import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  History,
  Plus,
  SlidersHorizontal,
  Trash2
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type {
  AdjustmentReasonCode,
  InventoryMovement,
  MovementType,
  StockAdjustmentDetail,
  StockListItem,
  StockListPack
} from '@shared/ipc/contract'
import {
  findPackByCode,
  largestPackText,
  movementPackText,
  packFoundCountText,
  packSizesText
} from '@shared/packs'
import { formatQuantity, parseQuantity } from '@shared/quantity'
import { formatStoreTime } from '@shared/storeTime'
import { useCan } from '../auth/permissions'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Quantity,
  Select,
  Spinner,
  TextInput,
  useConfirm,
  useToast,
  type Column
} from '../components/ui'
import { imeiWarningsFrom } from '../electronics/serialEntry'
import { useStockSerialEntry } from '../electronics/StockSerialsSection'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { useSettled } from '../lib/useSettled'
import { Pager } from '../reports/Pager'
import { useStoreTimeZone } from '../store/storeContext'
import { loadAllStock } from './loadAllStock'

const COUNT_PAGE_SIZE = 100
const HISTORY_PAGE_SIZE = 25

/** A scanner ends a barcode with Enter, which must not save the form from a search box. */
function ignoreEnter(event: React.KeyboardEvent): void {
  if (event.key === 'Enter') event.preventDefault()
}

const OUTFLOW_REASONS = new Set<AdjustmentReasonCode>(['damage', 'expiry', 'theft_loss'])

const MOVEMENT_LABELS: Record<MovementType, string> = {
  sale: 'Sale',
  sale_void: 'Sale voided',
  sale_return: 'Customer return',
  goods_receipt: 'Goods received',
  purchase_return: 'Returned to supplier',
  purchase_return_void: 'Supplier return reversed',
  challan: 'Delivery challan',
  challan_cancel: 'Delivery challan cancelled',
  adjustment: 'Adjustment'
}

export async function refreshInventory(
  queryClient: ReturnType<typeof useQueryClient>
): Promise<void> {
  await Promise.all(
    [
      'inventory:list',
      'inventory:movements',
      'inventory:list-adjustments',
      'products:list',
      'products:get'
    ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
  )
}

interface DraftAdjustmentLine {
  variantId: number
  name: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  onHandMilli: number
  packs?: StockListPack[] | undefined
  direction: 'add' | 'remove'
  quantityText: string
  error?: string | undefined
}

function defaultDirectionFor(reason: AdjustmentReasonCode): 'add' | 'remove' {
  return OUTFLOW_REASONS.has(reason) ? 'remove' : 'add'
}

function parseNonNegativeQuantity(
  input: string,
  allowsFraction: boolean
): { ok: true; milli: number } | { ok: false; error: string } {
  const trimmed = input.trim()
  if (trimmed === '') return { ok: false, error: 'Enter a quantity' }
  if (/^0+(?:\.0+)?$/.test(trimmed)) {
    return { ok: true, milli: 0 }
  }
  try {
    return { ok: true, milli: parseQuantity(trimmed, { allowsFraction }) }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof RangeError ? error.message : 'Enter a valid quantity'
    }
  }
}

/** M14-04: record a stock adjustment for one or more items with a reason and note. */
export function StockAdjustmentDialog({
  initialItem,
  onClose
}: {
  initialItem?: StockListItem | undefined
  onClose: () => void
}): React.JSX.Element {
  const reasons = useIpcQuery('inventory:list-reasons')
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()

  const [reasonCode, setReasonCode] = useState<AdjustmentReasonCode>('opening_stock')
  const [notes, setNotes] = useState('')
  const [itemSearch, setItemSearch] = useState('')
  const settledSearch = useSettled(itemSearch.trim())
  const [pickVariantId, setPickVariantId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const stockFilter = useMemo(
    () => ({
      ...(settledSearch ? { search: settledSearch } : {}),
      limit: 200
    }),
    [settledSearch]
  )
  const stockPage = useQuery({
    queryKey: ['inventory:list', stockFilter],
    queryFn: () => invoke('inventory:list', stockFilter),
    placeholderData: keepPreviousData
  })
  const [lines, setLines] = useState<DraftAdjustmentLine[]>(() =>
    initialItem
      ? [
          {
            variantId: initialItem.variantId,
            name: initialItem.name,
            sku: initialItem.sku,
            unitCode: initialItem.unitCode,
            allowsFraction: initialItem.allowsFraction,
            onHandMilli: initialItem.onHandMilli,
            packs: initialItem.packs,
            direction: 'add',
            quantityText: ''
          }
        ]
      : []
  )

  // M25-05: items that track serial numbers need one per unit, coming in or going out.
  const serialEntry = useStockSerialEntry(
    lines.map((line) => {
      const parsed = parseNonNegativeQuantity(line.quantityText, line.allowsFraction)
      return {
        variantId: line.variantId,
        name: line.name,
        direction: line.direction === 'remove' ? 'out' : 'in',
        units: parsed.ok ? Math.round(parsed.milli / 1000) : 0
      }
    })
  )

  const allItems = stockPage.data?.items ?? []
  const totalItems = stockPage.data?.total ?? 0
  const usedIds = new Set(lines.map((line) => line.variantId))
  const availableItems = allItems.filter((item) => !usedIds.has(item.variantId))

  const handleReasonChange = (nextReason: AdjustmentReasonCode): void => {
    setReasonCode(nextReason)
    const nextDir = defaultDirectionFor(nextReason)
    setLines((current) =>
      current.map((line) =>
        line.quantityText.trim() === '' ? { ...line, direction: nextDir } : line
      )
    )
  }

  const addPickedItem = (variantIdText: string): void => {
    const id = Number(variantIdText)
    const found = allItems.find((item) => item.variantId === id)
    if (!found || usedIds.has(found.variantId)) return
    setLines((current) => [
      ...current,
      {
        variantId: found.variantId,
        name: found.name,
        sku: found.sku,
        unitCode: found.unitCode,
        allowsFraction: found.allowsFraction,
        onHandMilli: found.onHandMilli,
        packs: found.packs,
        direction: defaultDirectionFor(reasonCode),
        quantityText: ''
      }
    ])
    setPickVariantId('')
    setItemSearch('')
  }

  const updateLine = (
    variantId: number,
    patch: Partial<Pick<DraftAdjustmentLine, 'direction' | 'quantityText' | 'error'>>
  ): void => {
    setLines((current) =>
      current.map((line) =>
        line.variantId === variantId ? { ...line, ...patch, error: undefined } : line
      )
    )
  }

  const removeLine = (variantId: number): void => {
    setLines((current) => current.filter((line) => line.variantId !== variantId))
  }

  const handleSubmit = async (
    event: React.FormEvent | null,
    confirmImeiWarnings = false
  ): Promise<void> => {
    event?.preventDefault()
    setError(null)
    serialEntry.clearErrors()
    if (lines.length === 0) {
      setError('Choose at least one item to adjust.')
      return
    }

    let hasLineError = false
    const validatedLines: { variantId: number; quantityDeltaMilli: number }[] = []
    const nextLines = lines.map((line) => {
      try {
        const milli = parseQuantity(line.quantityText, { allowsFraction: line.allowsFraction })
        validatedLines.push({
          variantId: line.variantId,
          quantityDeltaMilli: line.direction === 'remove' ? -milli : milli
        })
        return { ...line, error: undefined }
      } catch (err) {
        hasLineError = true
        return {
          ...line,
          error: err instanceof RangeError ? err.message : 'Enter a valid quantity'
        }
      }
    })

    if (hasLineError) {
      setLines(nextLines)
      return
    }
    if (!serialEntry.check()) return
    const serials = serialEntry.build(confirmImeiWarnings)

    setSubmitting(true)
    try {
      const created = await invoke('inventory:adjust', {
        reasonCode,
        notes: notes.trim() === '' ? null : notes.trim(),
        items: validatedLines,
        ...(serials ? { serials } : {})
      })
      toast.success(`Stock adjustment ${created.adjustmentNumber} was recorded.`)
      await refreshInventory(queryClient)
      onClose()
    } catch (failure) {
      const warnings = imeiWarningsFrom(failure)
      if (warnings && !confirmImeiWarnings) {
        setSubmitting(false)
        const keep = await confirm({
          title: 'Keep these IMEI numbers?',
          description: `${warnings.join('. ')}. They may have been typed wrongly. Keep them only if you have checked the numbers on the devices.`,
          confirmLabel: 'Keep and record'
        })
        if (keep) await handleSubmit(null, true)
        return
      }
      setError(serialEntry.showFailure(failure) ? null : describeError(failure).message)
    } finally {
      setSubmitting(false)
    }
  }

  const loadError = reasons.error ?? stockPage.error

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Adjust stock"
      description="Record opening stock, damaged or expired goods, or other stock changes. Every adjustment is saved to the stock ledger and audit log."
      closeOnBackdrop={false}
    >
      {loadError ? (
        <Alert tone="danger">{describeError(loadError).message}</Alert>
      ) : !reasons.data || !stockPage.data ? (
        <Spinner label="Loading" />
      ) : (
        <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-5">
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Reason">
              <Select
                value={reasonCode}
                onChange={(event) => handleReasonChange(event.target.value as AdjustmentReasonCode)}
                options={reasons.data.map((r) => ({
                  value: r.adjustmentReasonCode,
                  label: r.name
                }))}
              />
            </Field>
            <Field label="Note" hint="Optional">
              <TextInput
                value={notes}
                maxLength={300}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="e.g. Damaged during unloading"
              />
            </Field>
          </div>

          <div className="space-y-3">
            <Field label="Find an item" hint="Name, SKU or barcode">
              <TextInput
                type="search"
                value={itemSearch}
                onKeyDown={ignoreEnter}
                onChange={(event) => setItemSearch(event.target.value)}
              />
            </Field>
            <Field label={lines.length === 0 ? 'Item' : 'Add another item'}>
              <Select
                value={pickVariantId}
                disabled={availableItems.length === 0}
                onChange={(event) => addPickedItem(event.target.value)}
                placeholder="Choose an item to adjust…"
                options={availableItems.map((item) => ({
                  value: String(item.variantId),
                  label: `${item.name} (${item.sku}) — ${formatQuantity(item.onHandMilli)} ${item.unitCode} in stock`
                }))}
              />
            </Field>
            {allItems.length === 0 || (itemSearch.trim() !== '' && availableItems.length === 0) ? (
              <p className="text-sm text-fg-muted">No items match.</p>
            ) : (
              totalItems > allItems.length && (
                <p className="text-sm text-fg-muted">
                  Showing {allItems.length} of {totalItems} items. Type part of the name to find
                  others.
                </p>
              )
            )}
          </div>

          {lines.length > 0 && (
            <div className="space-y-3">
              {lines.map((line) => {
                const parsed = parseNonNegativeQuantity(line.quantityText, line.allowsFraction)
                const deltaMilli =
                  parsed.ok && parsed.milli > 0
                    ? line.direction === 'remove'
                      ? -parsed.milli
                      : parsed.milli
                    : null
                const afterMilli = deltaMilli === null ? null : line.onHandMilli + deltaMilli
                const packHelp = packSizesText(line.unitCode, line.packs)
                return (
                  <div
                    key={line.variantId}
                    className="rounded-md border border-border-subtle bg-surface-raised p-3 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-medium">{line.name}</div>
                        <div className="text-sm text-fg-muted">
                          {line.sku} · In stock:{' '}
                          <Quantity milli={line.onHandMilli} unit={line.unitCode} />
                          {afterMilli !== null && (
                            <>
                              {' → New stock: '}
                              <Quantity
                                milli={afterMilli}
                                unit={line.unitCode}
                                className={
                                  afterMilli < 0 ? 'text-danger font-medium' : 'font-medium'
                                }
                              />
                            </>
                          )}
                        </div>
                        {packHelp && <div className="text-sm text-fg-muted">{packHelp}</div>}
                      </div>
                      {lines.length > 1 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Trash2 />}
                          aria-label={`Remove ${line.name}`}
                          onClick={() => removeLine(line.variantId)}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <Field label={`Action for ${line.name}`}>
                        <Select
                          value={line.direction}
                          onChange={(event) =>
                            updateLine(line.variantId, {
                              direction: event.target.value as 'add' | 'remove'
                            })
                          }
                          options={[
                            { value: 'add', label: 'Add to stock (+)' },
                            { value: 'remove', label: 'Remove from stock (−)' }
                          ]}
                        />
                      </Field>
                      <Field
                        label={`Quantity (${line.unitCode})`}
                        error={line.error}
                        hint={line.allowsFraction ? 'Up to 3 decimal places' : 'Whole numbers'}
                      >
                        <TextInput
                          aria-label={`Quantity for ${line.name}`}
                          inputMode={line.allowsFraction ? 'decimal' : 'numeric'}
                          value={line.quantityText}
                          onChange={(event) =>
                            updateLine(line.variantId, { quantityText: event.target.value })
                          }
                        />
                      </Field>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {serialEntry.section}

          <div className="flex justify-end gap-3 pt-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button
              type="submit"
              variant="primary"
              icon={<SlidersHorizontal />}
              loading={submitting}
            >
              Record adjustment
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

type CountSortBy = 'name' | 'location'

function compareByName(a: StockListItem, b: StockListItem): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
}

function compareByLocation(a: StockListItem, b: StockListItem): number {
  const locA = a.location?.trim() || null
  const locB = b.location?.trim() || null
  if (locA === null && locB === null) return compareByName(a, b)
  if (locA === null) return 1
  if (locB === null) return -1
  const byLocation = locA.localeCompare(locB, undefined, { numeric: true, sensitivity: 'base' })
  return byLocation !== 0 ? byLocation : compareByName(a, b)
}

/**
 * M14-06: physical stock count sheet. The user enters counted quantities for
 * any items they checked, sees the live variance against recorded stock, and
 * approves the reconciliation in one step.
 */
export function StockCountDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const stockQuery = useQuery({
    queryKey: ['inventory:list', 'count-sheet'],
    queryFn: () => loadAllStock(),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false
  })
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()

  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState<CountSortBy>('name')
  const [page, setPage] = useState(0)
  const [notes, setNotes] = useState('')
  const [counts, setCounts] = useState<Record<number, string>>({})
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const countInputRefs = useRef<Map<number, HTMLInputElement>>(new Map())

  const items = useMemo(() => stockQuery.data ?? [], [stockQuery.data])
  const matchedPack = useMemo(() => findPackByCode(items, search), [items, search])
  const sortedItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = q
      ? items.filter(
          (item) =>
            item.name.toLowerCase().includes(q) ||
            item.sku.toLowerCase().includes(q) ||
            item.barcodes.some((code) => code.toLowerCase().includes(q)) ||
            (item.packs?.some(
              (pack) =>
                pack.name.toLowerCase().includes(q) ||
                pack.sku.toLowerCase().includes(q) ||
                pack.barcodes.some((code) => code.toLowerCase().includes(q))
            ) ??
              false)
        )
      : items
    return [...filtered].sort(sortBy === 'location' ? compareByLocation : compareByName)
  }, [items, search, sortBy])

  const totalPages = Math.ceil(sortedItems.length / COUNT_PAGE_SIZE)
  const currentPage = totalPages === 0 ? 0 : Math.min(page, totalPages - 1)
  const pageItems = useMemo(
    () => sortedItems.slice(currentPage * COUNT_PAGE_SIZE, (currentPage + 1) * COUNT_PAGE_SIZE),
    [sortedItems, currentPage]
  )

  const summary = useMemo(() => {
    let counted = 0
    let withVariance = 0
    for (const item of items) {
      const raw = counts[item.variantId]?.trim() ?? ''
      if (!raw) continue
      counted++
      const parsed = parseNonNegativeQuantity(raw, item.allowsFraction)
      if (parsed.ok && parsed.milli !== item.onHandMilli) withVariance++
    }
    return { counted, withVariance }
  }, [items, counts])

  // M25-05: a counted item that tracks serial numbers names the devices behind its difference.
  const serialEntry = useStockSerialEntry(
    items.flatMap((item) => {
      const raw = counts[item.variantId]?.trim() ?? ''
      const parsed = raw ? parseNonNegativeQuantity(raw, item.allowsFraction) : null
      if (!parsed?.ok || parsed.milli === item.onHandMilli) return []
      const diff = parsed.milli - item.onHandMilli
      return [
        {
          variantId: item.variantId,
          name: item.name,
          direction: diff > 0 ? ('in' as const) : ('out' as const),
          units: Math.round(Math.abs(diff) / 1000)
        }
      ]
    })
  )

  const setCountText = (variantId: number, text: string): void => {
    setCounts((current) => ({ ...current, [variantId]: text }))
    setRowErrors((current) => {
      if (!(variantId in current)) return current
      return Object.fromEntries(Object.entries(current).filter(([id]) => Number(id) !== variantId))
    })
  }

  const handleSubmit = async (
    event: React.FormEvent | null,
    confirmImeiWarnings = false
  ): Promise<void> => {
    event?.preventDefault()
    setError(null)
    serialEntry.clearErrors()

    const nextRowErrors: Record<number, string> = {}
    const payloadItems: { variantId: number; countedMilli: number }[] = []

    for (const item of items) {
      const raw = counts[item.variantId]?.trim() ?? ''
      if (!raw) continue
      const parsed = parseNonNegativeQuantity(raw, item.allowsFraction)
      if (!parsed.ok) {
        nextRowErrors[item.variantId] = parsed.error
      } else {
        payloadItems.push({ variantId: item.variantId, countedMilli: parsed.milli })
      }
    }

    if (Object.keys(nextRowErrors).length > 0) {
      setRowErrors(nextRowErrors)
      const hasVisibleError = pageItems.some((item) => item.variantId in nextRowErrors)
      if (!hasVisibleError) {
        const allSorted = [...items].sort(sortBy === 'location' ? compareByLocation : compareByName)
        const firstWrongIndex = allSorted.findIndex((item) => item.variantId in nextRowErrors)
        const firstWrong = firstWrongIndex >= 0 ? allSorted[firstWrongIndex] : undefined
        if (firstWrong) {
          setSearch('')
          setPage(Math.floor(firstWrongIndex / COUNT_PAGE_SIZE))
          setError(`Check the counted quantity of ${firstWrong.name}.`)
        }
      }
      return
    }
    if (payloadItems.length === 0) {
      setError('Enter the counted quantity for at least one item.')
      return
    }

    if (!serialEntry.check()) return
    const serials = serialEntry.build(confirmImeiWarnings)

    setSubmitting(true)
    try {
      const created = await invoke('inventory:reconcile', {
        notes: notes.trim() === '' ? null : notes.trim(),
        items: payloadItems,
        ...(serials ? { serials } : {})
      })
      if (created) {
        toast.success(`Stock count ${created.adjustmentNumber} was recorded.`)
      } else {
        toast.success('Recorded stock already matches your count.')
      }
      await refreshInventory(queryClient)
      onClose()
    } catch (failure) {
      const warnings = imeiWarningsFrom(failure)
      if (warnings && !confirmImeiWarnings) {
        setSubmitting(false)
        const keep = await confirm({
          title: 'Keep these IMEI numbers?',
          description: `${warnings.join('. ')}. They may have been typed wrongly. Keep them only if you have checked the numbers on the devices.`,
          confirmLabel: 'Keep and record'
        })
        if (keep) await handleSubmit(null, true)
        return
      }
      setError(serialEntry.showFailure(failure) ? null : describeError(failure).message)
    } finally {
      setSubmitting(false)
    }
  }

  const columns: Column<StockListItem>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: (item) => (
        <div>
          <span className="font-medium">{item.name}</span>
          <div className="text-sm text-fg-muted">
            {item.sku}
            {item.location && ` · ${item.location}`}
          </div>
        </div>
      )
    },
    {
      id: 'recorded',
      header: 'Recorded',
      align: 'right',
      cell: (item) => {
        const packStockLine = largestPackText(item.onHandMilli, item.unitCode, item.packs)
        return (
          <div>
            <Quantity milli={item.onHandMilli} unit={item.unitCode} />
            {packStockLine && <div className="text-sm text-fg-muted">{packStockLine}</div>}
          </div>
        )
      }
    },
    {
      id: 'counted',
      header: 'Counted',
      cell: (item) => (
        <div className="max-w-40">
          <TextInput
            ref={(el) => {
              if (el) countInputRefs.current.set(item.variantId, el)
              else countInputRefs.current.delete(item.variantId)
            }}
            aria-label={`Counted quantity for ${item.name}`}
            inputMode={item.allowsFraction ? 'decimal' : 'numeric'}
            placeholder={formatQuantity(item.onHandMilli)}
            value={counts[item.variantId] ?? ''}
            aria-invalid={rowErrors[item.variantId] ? true : undefined}
            onChange={(event) => setCountText(item.variantId, event.target.value)}
          />
          {rowErrors[item.variantId] && (
            <p className="mt-1 text-xs text-danger">{rowErrors[item.variantId]}</p>
          )}
        </div>
      )
    },
    {
      id: 'variance',
      header: 'Difference',
      align: 'right',
      cell: (item) => {
        const raw = counts[item.variantId]?.trim() ?? ''
        if (!raw) return <span className="text-fg-muted">–</span>
        const parsed = parseNonNegativeQuantity(raw, item.allowsFraction)
        if (!parsed.ok) return <span className="text-fg-muted">–</span>
        const diff = parsed.milli - item.onHandMilli
        if (diff === 0) return <Badge tone="neutral">No change</Badge>
        return (
          <span className={diff > 0 ? 'font-medium text-success' : 'font-medium text-danger'}>
            {diff > 0 ? '+' : ''}
            {formatQuantity(diff)} {item.unitCode}
          </span>
        )
      }
    }
  ]

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Count stock"
      description="Enter the physical quantity on the shelf for the items you counted. StorePro calculates the difference and records a stock count adjustment."
      closeOnBackdrop={false}
    >
      {stockQuery.error ? (
        <Alert tone="danger">{describeError(stockQuery.error).message}</Alert>
      ) : !stockQuery.data ? (
        <Spinner label="Loading" />
      ) : (
        <form noValidate onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[2fr_1fr_2fr]">
            <Field label="Find on sheet" hint="Filter by name, SKU or barcode">
              <TextInput
                type="search"
                value={search}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  event.preventDefault()
                  if (matchedPack) {
                    countInputRefs.current.get(matchedPack.item.variantId)?.focus()
                  }
                }}
                onChange={(event) => {
                  setSearch(event.target.value)
                  setPage(0)
                }}
              />
            </Field>
            <Field label="Sort by">
              <Select
                value={sortBy}
                onChange={(event) => {
                  setSortBy(event.target.value as CountSortBy)
                  setPage(0)
                }}
                options={[
                  { value: 'name', label: 'Name' },
                  { value: 'location', label: 'Location' }
                ]}
              />
            </Field>
            <Field label="Note" hint="Optional">
              <TextInput
                value={notes}
                maxLength={300}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="e.g. Monthly shelf count"
              />
            </Field>
          </div>

          {matchedPack && (
            <Alert tone="info">
              {packFoundCountText(matchedPack.item.unitCode, matchedPack.pack)}
            </Alert>
          )}

          {sortedItems.length > COUNT_PAGE_SIZE && (
            <p className="text-sm text-fg-muted">
              Counts you type are kept when you change page or search.
            </p>
          )}

          <DataTable
            caption="Stock count sheet"
            columns={columns}
            rows={pageItems}
            getRowId={(item) => item.variantId}
            density="compact"
          />

          <Pager
            page={currentPage}
            pageSize={COUNT_PAGE_SIZE}
            total={sortedItems.length}
            onPage={setPage}
          />

          {serialEntry.section}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <p className="text-sm text-fg-muted" role="status">
              {summary.counted === 0
                ? 'Leave uncounted items blank.'
                : `${summary.counted} counted · ${summary.withVariance} with a difference`}
            </p>
            <span className="flex gap-3">
              <Button onClick={onClose}>Cancel</Button>
              <Button
                type="submit"
                variant="primary"
                icon={<ClipboardCheck />}
                loading={submitting}
              >
                Approve count
              </Button>
            </span>
          </div>
        </form>
      )}
    </Dialog>
  )
}

/** M14-07: stock movement history for one item, newest first. */
export function MovementHistoryDialog({
  variantId,
  packs,
  onClose,
  onAdjust
}: {
  variantId: number
  packs?: StockListPack[] | undefined
  onClose: () => void
  onAdjust?: (() => void) | undefined
}): React.JSX.Element {
  const canAdjust = useCan()('stock.adjust')
  const timeZone = useStoreTimeZone()
  const [movementType, setMovementType] = useState<MovementType | ''>('')
  const [page, setPage] = useState(0)

  const filter = useMemo(
    () => ({
      variantId,
      ...(movementType ? { movementType } : {}),
      offset: page * HISTORY_PAGE_SIZE,
      limit: HISTORY_PAGE_SIZE
    }),
    [variantId, movementType, page]
  )

  const history = useQuery({
    queryKey: ['inventory:movements', filter],
    queryFn: () => invoke('inventory:movements', filter),
    placeholderData: keepPreviousData
  })

  const data = history.data
  const total = data?.total ?? 0
  const first = total === 0 ? 0 : page * HISTORY_PAGE_SIZE + 1
  const last = Math.min(total, (page + 1) * HISTORY_PAGE_SIZE)
  const packStockText = data ? largestPackText(data.onHandMilli, data.unitCode, packs) : null

  const columns: Column<InventoryMovement>[] = [
    {
      id: 'when',
      header: 'When',
      cell: (m) => (
        <span className="tabular text-sm">{formatStoreTime(m.occurredAt, timeZone)}</span>
      )
    },
    {
      id: 'movement',
      header: 'Movement',
      cell: (m) => (
        <div>
          <span className="font-medium">
            {MOVEMENT_LABELS[m.movementType]}
            {m.reasonName ? ` · ${m.reasonName}` : ''}
          </span>
          {m.notes && <div className="text-sm text-fg-muted">{m.notes}</div>}
        </div>
      )
    },
    {
      id: 'document',
      header: 'Document',
      cell: (m) => <span className="tabular">{m.documentNumber}</span>
    },
    {
      id: 'by',
      header: 'By',
      cell: (m) => m.actorName ?? <span className="text-fg-muted">–</span>
    },
    {
      id: 'change',
      header: 'Change',
      align: 'right',
      cell: (m) => (
        <div>
          <span
            className={`tabular font-medium whitespace-nowrap ${m.quantityDeltaMilli > 0 ? 'text-success' : 'text-danger'}`}
          >
            {m.quantityDeltaMilli > 0 ? '+' : ''}
            {formatQuantity(m.quantityDeltaMilli)} {data?.unitCode ?? ''}
          </span>
          {m.pack && <div className="text-sm text-fg-muted">{movementPackText(m.pack)}</div>}
        </div>
      )
    },
    {
      id: 'balance',
      header: 'Balance after',
      align: 'right',
      cell: (m) => <Quantity milli={m.balanceAfterMilli} unit={data?.unitCode ?? ''} />
    }
  ]

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={data ? `${data.name} — Stock movements` : 'Stock movements'}
      description={
        data
          ? `${data.sku} · In stock: ${formatQuantity(data.onHandMilli)} ${data.unitCode}${
              packStockText ? ` · ${packStockText}` : ''
            }${
              data.reorderLevelMilli !== null
                ? ` · Low-stock level: ${formatQuantity(data.reorderLevelMilli)} ${data.unitCode}`
                : ''
            }`
          : undefined
      }
    >
      {history.error ? (
        <Alert tone="danger">{describeError(history.error).message}</Alert>
      ) : !data ? (
        <Spinner label="Loading" />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="w-64">
              <Field label="Movement type">
                <Select
                  value={movementType}
                  onChange={(event) => {
                    setMovementType(event.target.value as MovementType | '')
                    setPage(0)
                  }}
                  options={[
                    { value: '', label: 'All movements' },
                    { value: 'sale', label: 'Sales' },
                    { value: 'sale_void', label: 'Voided sales' },
                    { value: 'sale_return', label: 'Customer returns' },
                    { value: 'goods_receipt', label: 'Goods received' },
                    { value: 'purchase_return', label: 'Returned to suppliers' },
                    { value: 'purchase_return_void', label: 'Supplier returns reversed' },
                    { value: 'challan', label: 'Delivery challans' },
                    { value: 'challan_cancel', label: 'Delivery challans cancelled' },
                    { value: 'adjustment', label: 'Stock adjustments' }
                  ]}
                />
              </Field>
            </div>
            {canAdjust && onAdjust && (
              <Button icon={<Plus />} onClick={onAdjust}>
                Adjust this item
              </Button>
            )}
          </div>

          <DataTable
            caption={`Stock movements for ${data.name}`}
            columns={columns}
            rows={data.items}
            getRowId={(m) => `${m.movementType}-${m.sourceTable}-${m.sourceId}`}
            density="compact"
            empty={
              <EmptyState
                icon={<History />}
                title="No stock movements yet"
                description="Sales, goods receipts, returns and adjustments for this item will appear here."
              />
            }
          />

          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-fg-muted" role="status">
              {total === 0 ? '' : `Showing ${first}–${last} of ${total}`}
            </p>
            {total > HISTORY_PAGE_SIZE && (
              <span className="flex gap-2">
                <Button
                  size="sm"
                  icon={<ChevronLeft />}
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Newer
                </Button>
                <Button
                  size="sm"
                  icon={<ChevronRight />}
                  disabled={last >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Older
                </Button>
              </span>
            )}
          </div>
        </div>
      )}
    </Dialog>
  )
}

/** Past stock adjustments and stock counts (`stock_adjustments`). */
export function AdjustmentHistoryDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const reasons = useIpcQuery('inventory:list-reasons')
  const [reasonCode, setReasonCode] = useState<AdjustmentReasonCode | ''>('')
  const [page, setPage] = useState(0)

  const filter = useMemo(
    () => ({
      ...(reasonCode ? { reasonCode } : {}),
      offset: page * HISTORY_PAGE_SIZE,
      limit: HISTORY_PAGE_SIZE
    }),
    [reasonCode, page]
  )

  const adjustments = useQuery({
    queryKey: ['inventory:list-adjustments', filter],
    queryFn: () => invoke('inventory:list-adjustments', filter),
    placeholderData: keepPreviousData
  })

  const data = adjustments.data
  const total = data?.total ?? 0
  const first = total === 0 ? 0 : page * HISTORY_PAGE_SIZE + 1
  const last = Math.min(total, (page + 1) * HISTORY_PAGE_SIZE)

  const columns: Column<StockAdjustmentDetail>[] = [
    {
      id: 'number',
      header: 'Adjustment',
      cell: (a) => (
        <div>
          <span className="font-medium tabular">{a.adjustmentNumber}</span>
          <div className="text-sm text-fg-muted">{formatStoreTime(a.adjustedAt, timeZone)}</div>
        </div>
      )
    },
    {
      id: 'reason',
      header: 'Reason',
      cell: (a) => (
        <div>
          <span>{a.reasonName}</span>
          {a.notes && <div className="text-sm text-fg-muted">{a.notes}</div>}
        </div>
      )
    },
    {
      id: 'items',
      header: 'Items changed',
      cell: (a) => (
        <div className="space-y-0.5 text-sm">
          {a.items.map((item) => (
            <div key={item.variantId}>
              <span className="font-medium">{item.name}</span>:{' '}
              <span
                className={
                  item.quantityDeltaMilli > 0 ? 'tabular text-success' : 'tabular text-danger'
                }
              >
                {item.quantityDeltaMilli > 0 ? '+' : ''}
                {formatQuantity(item.quantityDeltaMilli)} {item.unitCode}
              </span>
            </div>
          ))}
        </div>
      )
    },
    {
      id: 'by',
      header: 'By',
      cell: (a) => a.adjustedByName
    }
  ]

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Stock adjustments"
      description="Every manual stock adjustment and physical stock count."
    >
      {adjustments.error ? (
        <Alert tone="danger">{describeError(adjustments.error).message}</Alert>
      ) : !data ? (
        <Spinner label="Loading" />
      ) : (
        <div className="space-y-4">
          <div className="w-64">
            <Field label="Reason">
              <Select
                value={reasonCode}
                onChange={(event) => {
                  setReasonCode(event.target.value as AdjustmentReasonCode | '')
                  setPage(0)
                }}
                options={[
                  { value: '', label: 'All reasons' },
                  ...(reasons.data ?? []).map((r) => ({
                    value: r.adjustmentReasonCode,
                    label: r.name
                  }))
                ]}
              />
            </Field>
          </div>

          <DataTable
            caption="Stock adjustments"
            columns={columns}
            rows={data.items}
            getRowId={(a) => a.stockAdjustmentId}
            density="compact"
            empty={
              <EmptyState
                icon={<History />}
                title="No adjustments yet"
                description="Opening stock, damage write-offs and stock counts will appear here."
              />
            }
          />

          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-fg-muted" role="status">
              {total === 0 ? '' : `Showing ${first}–${last} of ${total}`}
            </p>
            {total > HISTORY_PAGE_SIZE && (
              <span className="flex gap-2">
                <Button
                  size="sm"
                  icon={<ChevronLeft />}
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Newer
                </Button>
                <Button
                  size="sm"
                  icon={<ChevronRight />}
                  disabled={last >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Older
                </Button>
              </span>
            )}
          </div>
        </div>
      )}
    </Dialog>
  )
}
