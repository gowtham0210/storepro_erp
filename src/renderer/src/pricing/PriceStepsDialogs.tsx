import { useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { PriceHistoryEntry, PriceHistoryState } from '@shared/ipc/contract'
import { formatMoney, parseMoney, toDecimalString } from '@shared/money'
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
  Spinner,
  TextInput,
  useCurrency,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { LowPriceAlert, useLowPrice } from './lowPrice'
import { describeApplies, refreshPriceLists } from './PriceListDialogs'

interface Product {
  variantId: number
  name: string
  catalogueMinor: number
}

/** A quantity as typed ("10", "2.5") in thousandths, or `null` when it is not a quantity. */
function parseQuantity(text: string): number | null {
  const match = /^(\d+)(?:\.(\d{0,3}))?$/.exec(text.trim())
  if (!match) return null
  const milli = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'))
  return milli > 0 ? milli : null
}

/** Today in the browser's clock, as the first day a scheduled price may start on. */
function todayText(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

interface SlabRow {
  key: number
  quantity: string
  price: string
}

/**
 * M10-12: "10 or more at ₹290, 50 or more at ₹270" for one product in one list. Saving replaces
 * the product's quantity prices in this list. The bill shows which step a line got.
 */
export function QuantityPricesDialog({
  priceListId,
  listName,
  product,
  onClose
}: {
  priceListId: number
  listName: string
  product: Product
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const currency = useCurrency()
  const { minorUnits } = currency
  const history = useIpcQuery('price-lists:history', { variantId: product.variantId })
  const [rows, setRows] = useState<SlabRow[] | null>(null)
  const [nextKey, setNextKey] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState(false)
  const low = useLowPrice()

  // Start from what the list already has, once it has arrived.
  const current = history.data
    ? history.data
        .filter(
          (entry) =>
            entry.priceListId === priceListId &&
            entry.state !== 'removed' &&
            entry.validFrom === null &&
            entry.validTo === null &&
            entry.minQuantityMilli > 0
        )
        .map((entry, index) => ({
          key: -(index + 1),
          quantity: formatQuantity(entry.minQuantityMilli),
          price: toDecimalString(entry.priceMinor, minorUnits)
        }))
    : null
  const shown = rows ?? current

  const save = async (): Promise<void> => {
    if (!shown) return
    const found: Record<number, string> = {}
    const slabs: { minQuantityMilli: number; priceMinor: number }[] = []
    for (const row of shown) {
      const minQuantityMilli = parseQuantity(row.quantity)
      let priceMinor: number | null
      try {
        priceMinor = parseMoney(row.price.replace(/[₹,\s]/g, ''), minorUnits)
      } catch {
        priceMinor = null
      }
      if (minQuantityMilli === null) found[row.key] = 'Enter a quantity above zero'
      else if (priceMinor === null) found[row.key] = 'Enter a price, like 290 or 290.50'
      else slabs.push({ minQuantityMilli, priceMinor })
    }
    setErrors(found)
    setError(null)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    const request = { priceListId, variantId: product.variantId, slabs }
    try {
      await invoke('price-lists:set-quantity-prices', { ...request, ...low.acknowledge(request) })
      await refreshPriceLists(queryClient)
      toast.success('Quantity prices saved.')
      onClose()
    } catch (failure) {
      if (!low.handle(failure, request)) setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  const change = (key: number, patch: Partial<SlabRow>): void =>
    setRows((shown ?? []).map((row) => (row.key === key ? { ...row, ...patch } : row)))

  return (
    <Dialog
      open
      onClose={onClose}
      title="Quantity prices"
      description={`${product.name} in ${listName}. The catalogue price is ${formatMoney(product.catalogueMinor, currency)}. A bigger quantity must not cost more for each unit.`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {low.warning ? 'Save anyway' : 'Save quantity prices'}
          </Button>
        </>
      }
    >
      {history.error ? (
        <Alert tone="danger">{describeError(history.error).message}</Alert>
      ) : !shown ? (
        <Spinner label="Loading quantity prices" />
      ) : (
        <div className="space-y-3">
          {error && <Alert tone="danger">{error}</Alert>}
          <LowPriceAlert warning={low.warning} />
          {shown.length === 0 && (
            <p className="text-sm text-fg-muted">
              No quantity prices yet. Add one, for example 10 or more at a lower price.
            </p>
          )}
          {shown.map((row, index) => (
            <div key={row.key} className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
              <Field
                label={`From quantity ${index + 1}`}
                {...(errors[row.key] ? { error: errors[row.key] } : {})}
              >
                <NumberInput
                  value={row.quantity}
                  decimals={3}
                  onValueChange={(quantity) => change(row.key, { quantity })}
                />
              </Field>
              <Field label={`Price for each, from quantity ${index + 1}`}>
                <NumberInput
                  value={row.price}
                  decimals={minorUnits}
                  onValueChange={(price) => change(row.key, { price })}
                />
              </Field>
              <Button
                icon={<Trash2 />}
                aria-label={`Remove quantity price ${index + 1}`}
                onClick={() => setRows(shown.filter((other) => other.key !== row.key))}
              />
            </div>
          ))}
          <Button
            icon={<Plus />}
            onClick={() => {
              setRows([...shown, { key: nextKey, quantity: '', price: '' }])
              setNextKey(nextKey + 1)
            }}
          >
            Add quantity price
          </Button>
        </div>
      )}
    </Dialog>
  )
}

/**
 * M10-13: a new price that starts on a later day. The price now in force ends the day before and
 * stays in the history; bills already made keep the price they were made at.
 */
export function SchedulePriceDialog({
  priceListId,
  listName,
  product,
  onClose
}: {
  priceListId: number
  listName: string
  product: Product
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const currency = useCurrency()
  const { minorUnits } = currency
  const [price, setPrice] = useState('')
  const [quantity, setQuantity] = useState('')
  const [from, setFrom] = useState('')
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
      found.price = 'Enter a price, like 335 or 335.50'
    }
    let minQuantityMilli = 0
    if (quantity.trim() !== '') {
      const parsed = parseQuantity(quantity)
      if (parsed === null) found.quantity = 'Enter a quantity above zero, or leave it empty'
      else minQuantityMilli = parsed
    }
    if (!from) found.from = 'Choose the day the new price starts'
    else if (from < todayText()) found.from = 'The day cannot be in the past'
    setErrors(found)
    setError(null)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    const request = {
      priceListId,
      variantId: product.variantId,
      priceMinor,
      minQuantityMilli,
      from
    }
    try {
      await invoke('price-lists:schedule', { ...request, ...low.acknowledge(request) })
      await refreshPriceLists(queryClient)
      toast.success('Price change scheduled.')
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
      title="Schedule a price change"
      description={`${product.name} in ${listName}. The catalogue price is ${formatMoney(product.catalogueMinor, currency)}. The price now in force ends the day before and stays in the history.`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {low.warning ? 'Save anyway' : 'Schedule price'}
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
        <Field label="New price" error={errors.price} required>
          <NumberInput autoFocus value={price} decimals={minorUnits} onValueChange={setPrice} />
        </Field>
        <Field label="Starts on" error={errors.from} required>
          <TextInput type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field
          label="From quantity"
          hint="Leave empty to change the price for any quantity."
          error={errors.quantity}
        >
          <NumberInput value={quantity} decimals={3} onValueChange={setQuantity} />
        </Field>
      </form>
    </Dialog>
  )
}

const STATE_LABEL: Record<PriceHistoryState, string> = {
  current: 'In force',
  upcoming: 'Starts later',
  ended: 'Ended',
  removed: 'Removed'
}

/** M10-13: every price a product has had, in every list. */
export function PriceHistoryDialog({
  product,
  onClose
}: {
  product: { variantId: number; name: string }
  onClose: () => void
}): React.JSX.Element {
  const history = useIpcQuery('price-lists:history', { variantId: product.variantId })
  const columns: Column<PriceHistoryEntry>[] = [
    { id: 'list', header: 'List', cell: (entry) => entry.listName },
    {
      id: 'price',
      header: 'Price',
      align: 'right',
      cell: (entry) => <Money minor={entry.priceMinor} className="font-medium" />
    },
    { id: 'applies', header: 'Applies', cell: (entry) => describeApplies(entry) },
    {
      id: 'state',
      header: 'Now',
      cell: (entry) => (
        <Badge tone={entry.state === 'current' ? 'success' : 'neutral'}>
          {STATE_LABEL[entry.state]}
        </Badge>
      )
    }
  ]
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Price history"
      description={`${product.name}. Bills already made keep the price they were made at.`}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {history.error ? (
        <Alert tone="danger">{describeError(history.error).message}</Alert>
      ) : (
        <DataTable
          caption={`Price history of ${product.name}`}
          columns={columns}
          rows={history.data ?? []}
          getRowId={(entry) => entry.priceListItemId}
          loading={history.isLoading}
          empty={<p className="p-4 text-sm text-fg-muted">No list price has been set yet.</p>}
        />
      )}
    </Dialog>
  )
}
