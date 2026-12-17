import { useQuery } from '@tanstack/react-query'
import { Plus, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { ItemLookup, ProductDetail, PurchaseLineInput } from '@shared/ipc/contract'
import { useCan } from '../auth/permissions'
import { NewProductDialog } from '../catalog/ProductDialog'
import { fieldErrorsFrom } from '../lib/describeError'
import { multiplyByQuantity, parseMoney, toDecimalString } from '@shared/money'
import { itemStockText, packPiecesText, type PackConversion } from '@shared/packs'
import { purchaseBillTotals, type PurchaseBillTotals } from '@shared/purchaseBill'
import { formatQuantity, parseQuantity } from '@shared/quantity'
import {
  Button,
  Field,
  Money,
  NumberInput,
  Quantity,
  TextInput,
  useCurrency,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useSettled } from '../lib/useSettled'

/** One line of a purchase document as it is being typed. */
export interface DraftLine {
  variantId: number
  name: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  quantityText: string
  costText: string
  /** GST the supplier charged, as a percentage ("5", "2.5"). Left out on forms that do not take GST. */
  gstText?: string | undefined
  pack?: PackConversion | undefined
  error?: string | undefined
}

export interface LineItemInfo {
  variantId: number
  name: string
  sku: string
  unitCode: string
  allowsFraction: boolean
  packStock?: ItemLookup['packStock'] | undefined
  pack?: PackConversion | undefined
}

export function newDraftLine(
  item: LineItemInfo,
  minorUnits: number,
  quantityMilli?: number,
  unitCostMinor?: number | null,
  /** Give a rate (or null for none yet) on a form that takes GST; leave out on forms that do not. */
  gstRateBp?: number | null
): DraftLine {
  const pack: PackConversion | undefined =
    item.pack ??
    (item.packStock
      ? { factorMilli: item.packStock.factorMilli, stockUnitCode: item.packStock.stockUnitCode }
      : undefined)
  return {
    variantId: item.variantId,
    name: item.name,
    sku: item.sku,
    unitCode: item.unitCode,
    allowsFraction: item.allowsFraction,
    quantityText: quantityMilli === undefined ? '' : formatQuantity(quantityMilli),
    costText:
      unitCostMinor === undefined || unitCostMinor === null
        ? ''
        : toDecimalString(unitCostMinor, minorUnits),
    ...(gstRateBp === undefined
      ? {}
      : { gstText: gstRateBp === null ? '' : String(gstRateBp / 100) }),
    ...(pack === undefined ? {} : { pack })
  }
}

type Parsed =
  | { ok: true; quantityMilli: number; unitCostMinor: number; gstRateBp: number | null | undefined }
  | { ok: false; error: string }

/** "5" or "2.5" as basis points; blank is no rate; anything else is refused. */
function parseGst(text: string | undefined): number | null | undefined | 'invalid' {
  if (text === undefined) return undefined
  const trimmed = text.trim()
  if (trimmed === '') return null
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(trimmed)) return 'invalid'
  const bp = Math.round(Number(trimmed) * 100)
  return bp > 10_000 ? 'invalid' : bp
}

function parseQuantityField(
  line: DraftLine
): { ok: true; quantityMilli: number } | { ok: false; error: string } {
  try {
    if (line.quantityText.trim() === '') return { ok: false, error: 'Enter a quantity' }
    return {
      ok: true,
      quantityMilli: parseQuantity(line.quantityText, { allowsFraction: line.allowsFraction })
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof RangeError ? error.message : 'Enter a valid quantity'
    }
  }
}

function parseLine(line: DraftLine, minorUnits: number): Parsed {
  const qty = parseQuantityField(line)
  if (!qty.ok) return qty
  try {
    if (line.costText.trim() === '') return { ok: false, error: 'Enter the cost per unit' }
    const unitCostMinor = parseMoney(line.costText, minorUnits)
    if (unitCostMinor < 0) return { ok: false, error: "Cost can't be negative" }
    const gstRateBp = parseGst(line.gstText)
    if (gstRateBp === 'invalid')
      return { ok: false, error: 'Enter the GST rate as a percentage, like 5 or 18' }
    return { ok: true, quantityMilli: qty.quantityMilli, unitCostMinor, gstRateBp }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof RangeError ? error.message : 'Enter a valid cost'
    }
  }
}

/** Every line as the main process expects it, or the lines marked with what to fix. */
export function parseLines(
  lines: readonly DraftLine[],
  minorUnits: number
): { ok: true; lines: PurchaseLineInput[] } | { ok: false; lines: DraftLine[] } {
  const parsed = lines.map((line) => parseLine(line, minorUnits))
  if (parsed.every((p) => p.ok)) {
    return {
      ok: true,
      lines: lines.map((line, index) => {
        const p = parsed[index]
        if (!p?.ok) throw new Error('unreachable')
        return {
          variantId: line.variantId,
          quantityMilli: p.quantityMilli,
          unitCostMinor: p.unitCostMinor,
          ...(p.gstRateBp === undefined ? {} : { gstRateBp: p.gstRateBp })
        }
      })
    }
  }
  return {
    ok: false,
    lines: lines.map((line, index) => {
      const p = parsed[index]
      return { ...line, error: p && !p.ok ? p.error : undefined }
    })
  }
}

/** Marks lines with the line-level errors a failed save reported (`lines.N.field`). */
export function withServerLineErrors(lines: readonly DraftLine[], failure: unknown): DraftLine[] {
  const found = fieldErrorsFrom(failure) ?? {}
  return lines.map((line, index) => {
    const message = Object.entries(found).find(([path]) => path.startsWith(`lines.${index}.`))?.[1]
    return message ? { ...line, error: message } : line
  })
}

/** Total of the lines that are filled in correctly so far. */
export function draftTotal(lines: readonly DraftLine[], minorUnits: number): number {
  return lines.reduce((sum, line) => {
    const p = parseLine(line, minorUnits)
    return p.ok ? sum + multiplyByQuantity(p.unitCostMinor, p.quantityMilli) : sum
  }, 0)
}

/** Goods, GST, round-off and bill total for the lines filled in correctly so far. */
export function draftBillTotals(
  lines: readonly DraftLine[],
  minorUnits: number,
  roundOffMinor: number
): PurchaseBillTotals {
  const parsedLines = lines.flatMap((line) => {
    const p = parseLine(line, minorUnits)
    if (!p.ok) return []
    return [
      {
        goodsMinor: multiplyByQuantity(p.unitCostMinor, p.quantityMilli),
        rateBp: p.gstRateBp ?? null
      }
    ]
  })
  return purchaseBillTotals(parsedLines, roundOffMinor)
}

/** Find an item by name, SKU or barcode and pick it. Only active, stock-tracked items can be bought. */
export function ItemPicker({
  excluded,
  onPick,
  label = 'Add an item',
  allowNew = false
}: {
  excluded: ReadonlySet<number>
  onPick: (item: ItemLookup) => void
  label?: string
  /** Show "New product", so a product that does not exist yet can be added without leaving the form. */
  allowNew?: boolean
}): React.JSX.Element {
  const canAddProduct = useCan()('product.manage')
  const toast = useToast()
  const [creating, setCreating] = useState(false)
  const [text, setText] = useState('')
  const query = useSettled(text.trim())
  const results = useQuery({
    queryKey: ['products:search', 'purchasing', query],
    queryFn: () => invoke('products:search', { query, limit: 12 }),
    enabled: query.length > 0
  })
  const choices = (results.data ?? []).filter((item) => item.tracksInventory)
  const available = choices.filter((item) => !excluded.has(item.variantId))

  const pick = (item: ItemLookup): void => {
    onPick(item)
    setText('')
  }

  /** A product just added: find its first pack size the way a search would, then pick it. */
  const pickCreated = async (product: ProductDetail): Promise<void> => {
    setCreating(false)
    const first = product.variants[0]
    if (!first) return
    const found = await invoke('products:search', { query: first.sku, limit: 5 })
    const item = found.find((f) => f.variantId === first.variantId)
    if (item?.tracksInventory) pick(item)
    else
      toast.info(`${product.name} was added, but it does not track stock, so it cannot be bought.`)
  }

  return (
    <div>
      <Field label={label} hint="Search by name, SKU or scan a barcode, then press Enter">
        <TextInput
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            const first = available[0]
            if (first) pick(first)
          }}
        />
      </Field>
      {allowNew && canAddProduct && (
        <div className="mt-2">
          <Button size="sm" icon={<Plus />} onClick={() => setCreating(true)}>
            New product
          </Button>
        </div>
      )}
      {creating && (
        <NewProductDialog
          onClose={() => setCreating(false)}
          onCreated={(product) => void pickCreated(product)}
        />
      )}
      {query.length > 0 && !results.isPending && (
        <ul
          aria-label="Matching items"
          className="mt-1 max-h-48 divide-y divide-border-subtle overflow-auto rounded-md border border-border-subtle"
        >
          {available.length === 0 ? (
            <li className="px-3 py-2 text-sm text-fg-muted">
              {choices.length > 0
                ? 'Those items are already on this document.'
                : 'No stock-tracked items match.'}
            </li>
          ) : (
            available.map((item) => {
              const stockText = itemStockText(item)
              return (
                <li key={item.variantId}>
                  <button
                    type="button"
                    onClick={() => pick(item)}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-surface-muted"
                  >
                    <span>
                      <Search aria-hidden className="mr-2 inline size-4 text-fg-subtle" />
                      {item.name}
                      <span className="ml-2 text-sm text-fg-muted">{item.sku}</span>
                    </span>
                    <span className="text-sm text-fg-muted">
                      {stockText === null ? '' : `${stockText} in stock`}
                    </span>
                  </button>
                </li>
              )
            })
          )}
        </ul>
      )}
    </div>
  )
}

/** The lines of a purchase document: quantity and cost per unit for each item. */
export function LineEditor({
  lines,
  onChange,
  allowRemove = true,
  showGst = false
}: {
  lines: readonly DraftLine[]
  onChange: (lines: DraftLine[]) => void
  allowRemove?: boolean
  /** Show the GST rate the supplier charged on each line (goods receipts of a GST store). */
  showGst?: boolean
}): React.JSX.Element {
  const { minorUnits } = useCurrency()
  const update = (variantId: number, patch: Partial<DraftLine>): void =>
    onChange(
      lines.map((line) =>
        line.variantId === variantId ? { ...line, ...patch, error: undefined } : line
      )
    )

  if (lines.length === 0) {
    return <p className="text-sm text-fg-muted">No items yet. Search above to add one.</p>
  }
  return (
    <div className="space-y-3">
      {lines.map((line) => {
        const parsed = parseLine(line, minorUnits)
        const qty = line.pack ? parseQuantityField(line) : null
        const piecesText =
          line.pack && qty?.ok ? packPiecesText(qty.quantityMilli, line.pack) : null
        return (
          <div
            key={line.variantId}
            className="space-y-2 rounded-md border border-border-subtle bg-surface-raised p-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-medium">{line.name}</div>
                <div className="text-sm text-fg-muted">{line.sku}</div>
              </div>
              {allowRemove && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 />}
                  aria-label={`Remove ${line.name}`}
                  onClick={() => onChange(lines.filter((l) => l.variantId !== line.variantId))}
                />
              )}
            </div>
            <div
              className={`grid grid-cols-1 items-end gap-3 sm:gap-y-1 ${showGst ? 'sm:grid-cols-[1fr_1fr_8rem_auto]' : 'sm:grid-cols-[1fr_1fr_auto]'}`}
            >
              <Field
                label={`Quantity (${line.unitCode})`}
                error={line.error}
                className="sm:col-start-1 sm:row-start-1"
              >
                <NumberInput
                  value={line.quantityText}
                  onValueChange={(value) => update(line.variantId, { quantityText: value })}
                  decimals={line.allowsFraction ? 3 : 0}
                  suffix={line.unitCode}
                  inputMode="decimal"
                />
              </Field>
              {line.pack && (
                <div className="min-h-5 text-sm text-fg-muted sm:col-start-1 sm:row-start-2">
                  {piecesText}
                </div>
              )}
              <Field
                label={`Cost per ${line.unitCode}`}
                hint={showGst ? 'Before GST' : undefined}
                className="sm:col-start-2 sm:row-start-1"
              >
                <NumberInput
                  value={line.costText}
                  onValueChange={(value) => update(line.variantId, { costText: value })}
                  decimals={minorUnits}
                  inputMode="decimal"
                />
              </Field>
              {showGst && (
                <Field
                  label="GST %"
                  hint="Charged by supplier"
                  className="sm:col-start-3 sm:row-start-1"
                >
                  <NumberInput
                    value={line.gstText ?? ''}
                    onValueChange={(value) => update(line.variantId, { gstText: value })}
                    decimals={2}
                    suffix="%"
                    inputMode="decimal"
                  />
                </Field>
              )}
              <div
                className={`pb-2 text-right sm:row-start-1 ${showGst ? 'sm:col-start-4' : 'sm:col-start-3'}`}
              >
                <div className="text-sm text-fg-muted">{showGst ? 'Before GST' : 'Line total'}</div>
                {parsed.ok ? (
                  <Money
                    minor={multiplyByQuantity(parsed.unitCostMinor, parsed.quantityMilli)}
                    className="font-medium"
                  />
                ) : (
                  <span className="text-fg-muted">–</span>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** Quantity with smaller-pack piece count underneath when linked. */
export function QuantityWithPack({
  milli,
  unit,
  pack,
  className
}: {
  milli: number
  unit: string
  pack?: PackConversion | undefined
  className?: string | undefined
}): React.JSX.Element {
  const qty = <Quantity milli={milli} unit={unit} {...(className ? { className } : {})} />
  if (!pack) return qty
  return (
    <div>
      {qty}
      <div className="text-sm text-fg-muted">{packPiecesText(milli, pack)}</div>
    </div>
  )
}
