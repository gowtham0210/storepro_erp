import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { ItemLookup, SalesDocumentDetail, SalesDocumentKind } from '@shared/ipc/contract'
import { calculateBill, type PricingRules } from '@shared/pricing'
import { formatMoney, multiplyByQuantity, parseMoney } from '@shared/money'
import { formatQuantity, parseQuantity } from '@shared/quantity'
import { businessDateOf } from '@shared/storeTime'
import {
  Alert,
  Button,
  Dialog,
  Field,
  Money,
  TextArea,
  TextInput,
  useCurrency,
  useToast
} from '../components/ui'
import { CustomerBar, CustomerPickerDialog, type PickedCustomer } from '../customers/CustomerPicker'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { FindItemsBar } from '../sales/FindItemsBar'
import { SupplyLine } from '../sales/SupplyLine'
import { useStoreTimeZone } from '../store/storeContext'
import { DOCUMENT_WORDS } from './documentWords'

interface Line {
  item: ItemLookup
  quantityText: string
  priceText: string
}

const refresh = (queryClient: ReturnType<typeof useQueryClient>): Promise<void> =>
  queryClient.invalidateQueries({ queryKey: ['documents:list'] })

/**
 * Phase C, M31-02: make or change a quotation. It prices the goods the way a bill does, so the tax is
 * what the invoice will carry; it never touches stock or money.
 */
export function DocumentDialog({
  kind,
  quotation,
  onClose
}: {
  kind: SalesDocumentKind
  quotation?: SalesDocumentDetail | undefined
  onClose: () => void
}): React.JSX.Element {
  const words = DOCUMENT_WORDS[kind]
  const currency = useCurrency()
  const timeZone = useStoreTimeZone()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [today] = useState(() => businessDateOf(Date.now(), timeZone))
  const findRef = useRef<HTMLInputElement | null>(null)
  const customerLocked = quotation?.advances.some((a) => !a.reversed) ?? false
  const [customer, setCustomer] = useState<PickedCustomer | null>(
    quotation?.customerId
      ? { customerId: quotation.customerId, name: quotation.customerName ?? 'Customer' }
      : null
  )
  const [picking, setPicking] = useState(false)
  const [supply, setSupply] = useState<'intra' | 'inter' | null>(null)
  const [dueOn, setDueOn] = useState(quotation?.dueOn ?? '')
  const [notes, setNotes] = useState(quotation?.notes ?? '')
  const [lines, setLines] = useState<Line[]>([])
  const [loadedFor, setLoadedFor] = useState<number | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const pricing = useIpcQuery('pricing:get-settings')
  const taxClasses = useIpcQuery('tax:list-classes')
  const preview = useQuery({
    queryKey: ['sales:preview-supply', customer?.customerId ?? null, supply],
    queryFn: () =>
      invoke('sales:preview-supply', { customerId: customer?.customerId ?? null, supply }),
    enabled: customer !== null
  })

  // When changing a quotation, find each of its items again so its tax class is known.
  useQuery({
    queryKey: ['documents:lines-for-edit', quotation?.salesDocumentId],
    enabled: quotation !== undefined && loadedFor !== quotation.salesDocumentId,
    queryFn: async () => {
      if (!quotation) return null
      const found: Line[] = []
      for (const line of quotation.lines) {
        const matches = await invoke('products:search', {
          query: line.sku || line.description,
          limit: 20
        })
        const item = matches.find((m) => m.variantId === line.variantId)
        if (item) {
          found.push({
            item,
            quantityText: formatQuantity(line.quantityMilli),
            priceText: (line.unitPriceMinor / 10 ** currency.minorUnits).toFixed(
              currency.minorUnits
            )
          })
        }
      }
      setLines(found)
      setLoadedFor(quotation.salesDocumentId)
      return null
    }
  })

  const inter = customer !== null && (preview.data?.supply ?? 'intra') === 'inter'
  const rules: PricingRules = useMemo(
    () => ({
      pricesIncludeTax: pricing.data?.pricesIncludeTax ?? true,
      regime: pricing.data?.regime ?? 'gst',
      roundingMinor: pricing.data?.roundingMinor ?? 1,
      supply: inter ? 'inter' : 'intra'
    }),
    [pricing.data, inter]
  )

  const read = (line: Line): { quantityMilli: number; unitPriceMinor: number } | null => {
    try {
      return {
        quantityMilli: parseQuantity(line.quantityText, {
          allowsFraction: line.item.allowsFraction
        }),
        unitPriceMinor: parseMoney(line.priceText, currency.minorUnits)
      }
    } catch {
      return null
    }
  }
  const readable = lines.map((l) => ({ line: l, values: read(l) }))
  const total = useMemo(() => {
    const usable = readable.flatMap((r) => (r.values ? [{ ...r.values, item: r.line.item }] : []))
    if (usable.length === 0) return null
    try {
      const classes = new Map((taxClasses.data ?? []).map((t) => [t.taxClassId, t]))
      return calculateBill(
        {
          lines: usable.map((u) => ({
            quantityMilli: u.quantityMilli,
            unitPriceMinor: u.unitPriceMinor,
            discount: null,
            tax: {
              rateBp: classes.get(u.item.taxClassId)?.rateBp ?? 0,
              cessRateBp: classes.get(u.item.taxClassId)?.cessRateBp ?? 0
            }
          })),
          billDiscount: null
        },
        rules
      )
    } catch {
      return null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recalculated when the lines change
  }, [lines, taxClasses.data, rules])

  const add = (item: ItemLookup): void =>
    setLines((prev) => {
      const at = prev.findIndex((l) => l.item.variantId === item.variantId)
      if (at >= 0) {
        return prev.map((l, i) =>
          i === at ? { ...l, quantityText: String(Number(l.quantityText || '0') + 1) } : l
        )
      }
      return [
        ...prev,
        {
          item,
          quantityText: '1',
          priceText: (item.sellingPriceMinor / 10 ** currency.minorUnits).toFixed(
            currency.minorUnits
          )
        }
      ]
    })

  const addFromText = async (text: string): Promise<string | null> => {
    const exact = await invoke('products:find-by-barcode', { barcode: text })
    const found = exact ?? (await invoke('products:search', { query: text, limit: 1 }))[0] ?? null
    if (!found) return `Nothing matches “${text}”.`
    add(found)
    return null
  }

  const save = async (): Promise<void> => {
    setError(null)
    const found: Record<string, string> = {}
    if (words.dueLabel !== null && dueOn !== '' && dueOn < today) {
      found.dueOn = "The date can't be in the past"
    }
    if (words.needsCustomer && customer === null) {
      setError(`Choose the customer for this ${words.singular.toLowerCase()}.`)
      return
    }
    lines.forEach((l, index) => {
      if (read(l) === null) found[`line-${index}`] = 'Check the quantity and the price'
    })
    setErrors(found)
    if (lines.length === 0) {
      setError('Add at least one item.')
      return
    }
    if (Object.keys(found).length > 0) return
    const body = {
      customerId: customer?.customerId ?? null,
      dueOn: words.dueLabel === null || dueOn === '' ? null : dueOn,
      notes: notes.trim() === '' ? null : notes.trim(),
      supply,
      lines: lines.flatMap((l) => {
        const values = read(l)
        return values ? [{ variantId: l.item.variantId, ...values }] : []
      })
    }
    setBusy(true)
    try {
      const saved = quotation
        ? await invoke('documents:update', { salesDocumentId: quotation.salesDocumentId, ...body })
        : await invoke('documents:create', { kind, ...body })
      toast.success(
        `${words.singular} ${saved.documentNumber} of ${formatMoney(saved.grandTotalMinor, currency)} was saved.`
      )
      await refresh(queryClient)
      onClose()
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      if (fields && Object.keys(fields).length > 0) {
        setErrors(fields)
        // Some of them (the customer, an item) have no field of their own on this form.
        setError([...new Set(Object.values(fields))].join(' '))
      } else setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Dialog
        open
        size="lg"
        onClose={onClose}
        title={
          quotation
            ? `Change ${words.singular.toLowerCase()} ${quotation.documentNumber}`
            : words.newLabel
        }
        description={words.effect}
        closeOnBackdrop={false}
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={() => void save()}>
              Save {words.singular.toLowerCase()}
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
          className="space-y-4"
        >
          {error && <Alert tone="danger">{error}</Alert>}
          <CustomerBar
            customer={customer}
            readOnly={customerLocked}
            onChoose={() => setPicking(true)}
            onClear={() => {
              setCustomer(null)
              setSupply(null)
            }}
          />
          {customerLocked && (
            <p className="text-sm text-fg-muted">
              {"The customer can't be changed while the order has an advance."}
            </p>
          )}
          <SupplyLine preview={customer ? preview.data : undefined} onChoose={setSupply} />
          <FindItemsBar inputRef={findRef} onAdd={add} onEnter={addFromText} />

          {lines.length === 0 ? (
            <p className="text-fg-muted">No items yet. Search above to add one.</p>
          ) : (
            <table aria-label="Items" className="w-full text-left">
              <thead className="text-sm text-fg-muted">
                <tr>
                  <th className="py-1">Item</th>
                  <th className="py-1">Quantity</th>
                  <th className="py-1">Price</th>
                  <th className="py-1 text-right">Amount</th>
                  <th className="py-1" />
                </tr>
              </thead>
              <tbody>
                {readable.map(({ line, values }, index) => (
                  <tr key={line.item.variantId} className="border-t border-border align-top">
                    <td className="py-1">
                      <span className="font-medium">{line.item.name}</span>
                      <span className="block text-sm text-fg-muted">{line.item.sku}</span>
                      {errors[`line-${index}`] && (
                        <span role="alert" className="block text-sm text-danger">
                          {errors[`line-${index}`]}
                        </span>
                      )}
                    </td>
                    <td className="py-1">
                      <input
                        aria-label={`Quantity of ${line.item.name}`}
                        className="w-20 rounded-md border border-border bg-surface px-2 py-1 text-right"
                        inputMode="decimal"
                        value={line.quantityText}
                        onChange={(event) =>
                          setLines(
                            lines.map((l, i) =>
                              i === index ? { ...l, quantityText: event.target.value } : l
                            )
                          )
                        }
                      />
                    </td>
                    <td className="py-1">
                      <input
                        aria-label={`Price of ${line.item.name}`}
                        className="w-28 rounded-md border border-border bg-surface px-2 py-1 text-right"
                        inputMode="decimal"
                        value={line.priceText}
                        onChange={(event) =>
                          setLines(
                            lines.map((l, i) =>
                              i === index ? { ...l, priceText: event.target.value } : l
                            )
                          )
                        }
                      />
                    </td>
                    <td className="py-1 text-right">
                      {values ? (
                        <Money
                          minor={multiplyByQuantity(values.unitPriceMinor, values.quantityMilli)}
                        />
                      ) : null}
                    </td>
                    <td className="py-1 text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Trash2 />}
                        aria-label={`Remove ${line.item.name}`}
                        onClick={() => setLines(lines.filter((_, i) => i !== index))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {total && (
            <div role="status" className="space-y-1 text-right">
              {total.taxSummary.map((t) => (
                <div key={`${t.code}-${t.rateBp}`} className="text-sm text-fg-muted">
                  {t.code} {t.rateBp / 100}%: <Money minor={t.amountMinor} />
                </div>
              ))}
              <div className="font-medium">
                Total <Money minor={total.payableMinor} />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field
              label="Valid until"
              error={errors.dueOn}
              hint="Leave empty if it has no end date"
            >
              <TextInput
                type="date"
                value={dueOn}
                min={today}
                onChange={(event) => setDueOn(event.target.value)}
              />
            </Field>
            <Field label="Note" hint="Kept with the document">
              <TextArea
                rows={2}
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
          </div>
          <button type="submit" hidden />
        </form>
      </Dialog>
      {picking && (
        <CustomerPickerDialog
          onPick={(picked) => {
            setCustomer(picked)
            setSupply(null)
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
