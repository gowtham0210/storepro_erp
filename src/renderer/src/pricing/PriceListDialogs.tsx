import { useQueryClient } from '@tanstack/react-query'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { useState } from 'react'
import type {
  PriceListImportPreview,
  PriceListImportRowPreview,
  PriceListItem
} from '@shared/ipc/contract'
import { formatMoney, parseMoney, toDecimalString } from '@shared/money'
import { ROUNDING_STEPS } from '@shared/pricing'
import { formatQuantity } from '@shared/quantity'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  Field,
  Money,
  NumberInput,
  Select,
  TextArea,
  TextInput,
  useCurrency,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { LowPriceAlert, useLowPrice } from './lowPrice'

/** Everything about prices in lists changes together, so refresh them all. */
export async function refreshPriceLists(
  queryClient: ReturnType<typeof useQueryClient>
): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: ['price-lists:list'] })
  await queryClient.invalidateQueries({ queryKey: ['price-lists:items'] })
  await queryClient.invalidateQueries({ queryKey: ['price-lists:history'] })
}

/** When a price applies, in words: "Any quantity", "From 10", "25 Dec 2026 to 31 Dec 2026". */
export function describeApplies(item: {
  minQuantityMilli: number
  validFrom: string | null
  validTo: string | null
}): string {
  const parts: string[] = []
  if (item.minQuantityMilli > 0) parts.push(`From ${formatQuantity(item.minQuantityMilli)}`)
  if (item.validFrom && item.validTo) parts.push(`${item.validFrom} to ${item.validTo}`)
  else if (item.validFrom) parts.push(`From ${item.validFrom}`)
  else if (item.validTo) parts.push(`Until ${item.validTo}`)
  return parts.length === 0 ? 'Any quantity, any day' : parts.join(' · ')
}

/** Add a list, or rename one. */
export function ListNameDialog({
  list,
  onClose,
  onSaved
}: {
  list: { priceListId: number; name: string } | null
  onClose: () => void
  onSaved: (priceListId: number) => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState(list?.name ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const saved = list
        ? await invoke('price-lists:rename', { priceListId: list.priceListId, name })
        : await invoke('price-lists:create', { name })
      await refreshPriceLists(queryClient)
      toast.success(list ? 'List renamed.' : 'List added.')
      onSaved(saved.priceListId)
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={list ? 'Rename price list' : 'New price list'}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {list ? 'Save name' : 'Add list'}
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
        className="space-y-3"
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Name" hint="For example Wholesale or Staff" required>
          <TextInput
            autoFocus
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  )
}

/** Add a price for a chosen product, or change one in the list. */
export function PriceDialog({
  priceListId,
  listName,
  product,
  item,
  onClose
}: {
  priceListId: number
  listName: string
  product: { variantId: number; name: string; catalogueMinor: number }
  item: PriceListItem | null
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const currency = useCurrency()
  const { minorUnits } = currency
  const [price, setPrice] = useState(item ? toDecimalString(item.priceMinor, minorUnits) : '')
  const [quantity, setQuantity] = useState(
    item && item.minQuantityMilli > 0 ? formatQuantity(item.minQuantityMilli) : ''
  )
  const [from, setFrom] = useState(item?.validFrom ?? '')
  const [to, setTo] = useState(item?.validTo ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const low = useLowPrice()

  const save = async (): Promise<void> => {
    const found: Record<string, string> = {}
    let priceMinor = 0
    try {
      priceMinor = parseMoney(price.replace(/[₹,\s]/g, ''), minorUnits)
    } catch {
      found.price = 'Enter a price, like 305 or 305.50'
    }
    let minQuantityMilli = 0
    if (quantity.trim() !== '') {
      const match = /^(\d+)(?:\.(\d{0,3}))?$/.exec(quantity.trim())
      minQuantityMilli = match
        ? Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'))
        : 0
      if (!match || minQuantityMilli <= 0)
        found.quantity = 'Enter a quantity above zero, or leave it empty'
    }
    if (from && to && from > to) found.to = 'The last day cannot be before the first day'
    setErrors(found)
    setError(null)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      const rule = {
        priceMinor,
        minQuantityMilli,
        validFrom: from || null,
        validTo: to || null
      }
      const request = item
        ? { priceListItemId: item.priceListItemId, ...rule }
        : { priceListId, variantId: product.variantId, ...rule }
      try {
        if (item) {
          await invoke('price-lists:update-item', {
            ...(request as { priceListItemId: number } & typeof rule),
            ...low.acknowledge(request)
          })
        } else {
          await invoke('price-lists:add-item', {
            ...(request as { priceListId: number; variantId: number } & typeof rule),
            ...low.acknowledge(request)
          })
        }
      } catch (failure) {
        if (low.handle(failure, request)) return
        throw failure
      }
      await refreshPriceLists(queryClient)
      toast.success(item ? 'Price changed.' : 'Price added.')
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={item ? 'Change price' : 'Add price'}
      description={`${product.name} in ${listName}. The catalogue price is ${formatMoney(product.catalogueMinor, currency)}.`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {low.warning ? 'Save anyway' : item ? 'Save price' : 'Add price'}
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
        className="space-y-3"
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <LowPriceAlert warning={low.warning} />
        <Field label="Price" error={errors.price} required>
          <NumberInput autoFocus value={price} decimals={minorUnits} onValueChange={setPrice} />
        </Field>
        <Field
          label="From quantity"
          hint="Leave empty to apply at any quantity. A quantity price like “10 or more” goes here."
          error={errors.quantity}
        >
          <NumberInput value={quantity} decimals={3} onValueChange={setQuantity} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="First day" hint="Empty means no start">
            <TextInput type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </Field>
          <Field label="Last day" hint="Empty means no end" error={errors.to}>
            <TextInput type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </Field>
        </div>
      </form>
    </Dialog>
  )
}

/** Set a plain price for many products from the catalogue price. */
export function BulkDialog({
  priceListId,
  listName,
  onClose
}: {
  priceListId: number
  listName: string
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const currency = useCurrency()
  const categories = useIpcQuery('catalog:list-categories')
  const [direction, setDirection] = useState<'under' | 'over'>('under')
  const [percent, setPercent] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [rounding, setRounding] = useState('1')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const low = useLowPrice()

  const save = async (): Promise<void> => {
    setError(null)
    const match = /^(\d{1,3})(?:\.(\d{0,2}))?$/.exec(percent.trim())
    if (!match) {
      setError('Enter a percentage, like 10 or 7.5')
      return
    }
    const bp = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
    if (bp === 0) {
      setError('Enter a percentage above zero')
      return
    }
    setBusy(true)
    const request = {
      priceListId,
      percentBp: direction === 'under' ? -bp : bp,
      categoryId: categoryId === '' ? null : Number(categoryId),
      roundingMinor: Number(rounding)
    }
    try {
      const result = await invoke('price-lists:bulk-set', {
        ...request,
        ...low.acknowledge(request)
      })
      await refreshPriceLists(queryClient)
      toast.success(`${result.added} added, ${result.updated} changed.`)
      onClose()
    } catch (failure) {
      if (!low.handle(failure, request)) setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Set prices from the catalogue price"
      description={`Sets one plain price for each product in ${listName}. A plain price already in the list is changed. Quantity prices and dated prices are left alone.`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {low.warning ? 'Save anyway' : 'Set prices'}
          </Button>
        </>
      }
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
        className="space-y-3"
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <LowPriceAlert warning={low.warning} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Percentage" required>
            <NumberInput
              autoFocus
              value={percent}
              decimals={2}
              suffix="%"
              onValueChange={setPercent}
            />
          </Field>
          <Field label="Compared with the catalogue price">
            <Select
              value={direction}
              onChange={(event) => setDirection(event.target.value as 'under' | 'over')}
              options={[
                { value: 'under', label: 'Under (cheaper)' },
                { value: 'over', label: 'Over (dearer)' }
              ]}
            />
          </Field>
        </div>
        <Field label="Products">
          <Select
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
            placeholder="All products"
            options={(categories.data ?? [])
              .filter((c) => c.active)
              .map((c) => ({ value: String(c.categoryId), label: c.name }))}
          />
        </Field>
        <Field label="Round each price to">
          <Select
            value={rounding}
            onChange={(event) => setRounding(event.target.value)}
            options={ROUNDING_STEPS.map((step) => ({
              value: String(step),
              label: step === 1 ? 'No rounding' : formatMoney(step, currency)
            }))}
          />
        </Field>
      </form>
    </Dialog>
  )
}

function downloadCsv(filename: string, csvText: string): void {
  const url = URL.createObjectURL(new Blob([csvText], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

const IMPORT_COLUMNS: Column<PriceListImportRowPreview>[] = [
  { id: 'row', header: 'Row', align: 'right', cell: (r) => r.rowNumber },
  {
    id: 'item',
    header: 'Product',
    cell: (r) => (
      <div>
        <span className="font-medium">{r.productName ?? r.sku}</span>
        {r.productName && <div className="text-sm text-fg-muted">{r.sku}</div>}
      </div>
    )
  },
  {
    id: 'price',
    header: 'Price',
    align: 'right',
    cell: (r) => (r.priceMinor === null ? '–' : <Money minor={r.priceMinor} />)
  },
  { id: 'applies', header: 'Applies', cell: (r) => describeApplies(r) },
  {
    id: 'check',
    header: 'Check',
    cell: (r) =>
      r.valid ? (
        <Badge tone="success">Ready</Badge>
      ) : (
        <ul className="text-sm text-danger">
          {r.issues.map((issue) => (
            <li key={`${issue.field}-${issue.message}`}>{issue.message}</li>
          ))}
        </ul>
      )
  }
]

/** Import prices into a list from a CSV file. Nothing is saved until every row is right. */
export function PriceImportDialog({
  priceListId,
  listName,
  onClose
}: {
  priceListId: number
  listName: string
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [csvText, setCsvText] = useState('')
  const [preview, setPreview] = useState<PriceListImportPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [importing, setImporting] = useState(false)
  const low = useLowPrice()

  const check = async (text: string): Promise<void> => {
    setError(null)
    setPreview(null)
    if (!text.trim()) return
    setChecking(true)
    try {
      setPreview(await invoke('price-lists:import-preview', { priceListId, csvText: text }))
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setChecking(false)
    }
  }

  const importAll = async (): Promise<void> => {
    setImporting(true)
    const request = { priceListId, csvText }
    try {
      const result = await invoke('price-lists:import-commit', {
        ...request,
        ...low.acknowledge(request)
      })
      await refreshPriceLists(queryClient)
      toast.success(`${result.added} added, ${result.updated} changed.`)
      onClose()
    } catch (failure) {
      if (!low.handle(failure, request)) setError(describeError(failure).message)
    } finally {
      setImporting(false)
    }
  }

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title="Import prices"
      description={`Add prices to ${listName} from a CSV file. A row for a price already in the list changes that price. Nothing is saved until every row is right.`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            icon={<Upload />}
            loading={importing}
            disabled={!preview || preview.totalRows === 0 || preview.errorRowCount > 0}
            onClick={() => void importAll()}
          >
            {low.warning ? 'Save anyway' : 'Import prices'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-fg-muted">Columns: sku, price, min_quantity, from, to.</p>
          <Button
            size="sm"
            icon={<Download />}
            onClick={() =>
              void invoke('price-lists:import-template')
                .then((template) => downloadCsv(template.filename, template.csvText))
                .catch((failure: unknown) => toast.error(describeError(failure).message))
            }
          >
            Download CSV template
          </Button>
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {error && <LowPriceAlert warning={low.warning} />}
        <Field label="Choose CSV file (.csv)">
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="Choose CSV file"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (!file) return
              void file.text().then((text) => {
                setCsvText(text)
                return check(text)
              })
            }}
            className="block w-full text-sm text-fg file:mr-3 file:rounded-md file:border file:border-border file:bg-bg-subtle file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-fg"
          />
        </Field>
        <Field label="Or paste the CSV">
          <TextArea rows={4} value={csvText} onChange={(event) => setCsvText(event.target.value)} />
        </Field>
        <Button
          icon={<FileSpreadsheet />}
          loading={checking}
          disabled={!csvText.trim()}
          onClick={() => void check(csvText)}
        >
          Check the file
        </Button>
        {preview && (
          <section aria-label="Import check" className="space-y-3">
            <p role="status">
              {preview.errorRowCount > 0
                ? `${preview.errorRowCount} of ${preview.totalRows} rows need fixing. Fix them in the file and check it again.`
                : `All ${preview.totalRows} rows are ready.`}
            </p>
            <DataTable
              caption="Prices in the file"
              columns={IMPORT_COLUMNS}
              rows={preview.rows}
              getRowId={(r) => r.rowNumber}
            />
          </section>
        )}
      </div>
    </Dialog>
  )
}
