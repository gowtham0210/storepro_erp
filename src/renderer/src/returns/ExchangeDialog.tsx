import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Search, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ExchangeDetail,
  ExchangeInput,
  ReturnableSale,
  ReturnInputSerial
} from '@shared/ipc/contract'
import { formatMoney } from '@shared/money'
import type { PricingRules } from '@shared/pricing'
import { formatQuantity, parseQuantity, QUANTITY_SCALE } from '@shared/quantity'
import {
  quoteReturn,
  RETURN_DISPOSITION_LABELS,
  RETURN_DISPOSITIONS,
  ReturnError,
  type ReturnDisposition,
  type ReturnLineRequest
} from '@shared/returns'
import { useManagerApproval } from '../auth/ManagerApproval'
import { useEnabledModules } from '../store/storeContext'
import {
  Alert,
  Badge,
  Button,
  Dialog,
  Field,
  Money,
  NumberInput,
  Select,
  Spinner,
  TextInput,
  useCurrency,
  useToast
} from '../components/ui'
import { CartLineSerials } from '../electronics/CartLineSerials'
import { findDeviceForSale } from '../electronics/findDevice'
import { ReturnDevicePicker } from '../electronics/ReturnDevicePicker'
import { groupDeviceChoices, type DeviceChoice } from '../electronics/returnDevices'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import {
  addItemToCart,
  addSerialToCart,
  createEmptyCart,
  priceCart,
  setCartCustomer,
  removeLineFromCart,
  removeSerialFromCart,
  serialGaps,
  serialOnBill,
  updateLineQuantity,
  type CartState
} from '../sales/cart'
import { useResolvedCart } from '../sales/useResolvedCart'
import { ProductSearchDialog } from '../sales/BillingDialogs'
import { ReasonSelect, REASON_REQUIRED } from './ReasonSelect'
import { refreshReturns } from './refresh'

const DISPOSITION_OPTIONS = RETURN_DISPOSITIONS.map((d) => ({
  value: d,
  label: RETURN_DISPOSITION_LABELS[d]
}))

interface BackRow {
  quantityText: string
  disposition: ReturnDisposition
  /** M16-14: why it is coming back; chosen for every line being returned. */
  reasonCode: string
  /** M25-14: for an item with serial numbers, what is chosen for each device. */
  devices: Record<number, DeviceChoice>
}

/**
 * M16-13: exchange in one step. Choose what comes back from an invoice and the
 * replacement items, see the difference, and settle it once. The return and the
 * new bill are saved together, linked. A cashier is asked for a manager's
 * approval when saving.
 */
export function ExchangeDialog({
  onClose,
  onDone
}: {
  onClose: () => void
  onDone: (made: ExchangeDetail) => void
}): React.JSX.Element {
  const { minorUnits, currencyCode } = useCurrency()
  const currency = useMemo(() => ({ currencyCode, minorUnits }), [currencyCode, minorUnits])
  const queryClient = useQueryClient()
  const toast = useToast()
  const withApproval = useManagerApproval()
  const methods = useQuery({
    queryKey: ['payments:list-methods'],
    queryFn: () => invoke('payments:list-methods')
  })
  const pricingSettings = useIpcQuery('pricing:get-settings')
  const taxClasses = useIpcQuery('tax:list-classes')

  const [invoiceText, setInvoiceText] = useState('')
  const [looking, setLooking] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [sale, setSale] = useState<ReturnableSale | null>(null)
  const [back, setBack] = useState<Record<number, BackRow>>({})
  const [typedCart, setCart] = useState<CartState>(() => createEmptyCart())
  // M10-11: replacement goods are priced for the invoice's customer, like any other bill.
  const { cart } = useResolvedCart(typedCart)
  const [searching, setSearching] = useState(false)
  // What was typed for each replacement quantity, and what is wrong with it.
  const [billTexts, setBillTexts] = useState<Record<number, string>>({})
  const [billErrors, setBillErrors] = useState<Record<number, string>>({})
  const [reason, setReason] = useState('')
  const [reasonMissing, setReasonMissing] = useState(false)
  const [acceptLate, setAcceptLate] = useState(false)
  const [methodId, setMethodId] = useState('')
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [serialText, setSerialText] = useState('')
  const [serialError, setSerialError] = useState<string | null>(null)

  // M25-14: with Electronics on, replacement items that track serial numbers need one device
  // per unit, and what comes back from the invoice can be chosen device by device.
  const electronics = useEnabledModules().includes('electronics')
  const replacementIds = typedCart.lines.map((line) => line.variantId)
  const trackedQuery = useQuery({
    queryKey: ['serials:tracked-variants', replacementIds],
    queryFn: () => invoke('serials:tracked-variants', { variantIds: replacementIds }),
    enabled: electronics && replacementIds.length > 0
  })
  const tracked = useMemo(() => trackedQuery.data ?? [], [trackedQuery.data])
  const gaps = useMemo(() => serialGaps(cart, tracked), [cart, tracked])
  const serialsPending = electronics && cart.lines.length > 0 && trackedQuery.isPending
  const hasPlaceholder = cart.lines.some((line) => line.serials.some((s) => s.isPlaceholder))
  const [serialReason, setSerialReason] = useState('')

  const cartRef = useRef(typedCart)
  useEffect(() => {
    cartRef.current = typedCart
  }, [typedCart])

  /** Put a device found by its serial number on the replacement bill. Returns what went wrong. */
  const addDevice = useCallback(
    async (text: string, onlyVariantId?: number): Promise<string | null> => {
      const found = await findDeviceForSale(text, onlyVariantId)
      if (found === null) return `No serial number matches “${text}”.`
      if ('error' in found) return found.error
      if (serialOnBill(cartRef.current, found.serial.serialUnitId)) {
        return `${found.serial.serialPrimary} is already on this bill.`
      }
      setCart((prev) =>
        serialOnBill(prev, found.serial.serialUnitId)
          ? prev
          : addSerialToCart(prev, found.item, found.serial)
      )
      return null
    },
    []
  )

  const find = async (): Promise<void> => {
    const invoiceNumber = invoiceText.trim()
    if (invoiceNumber === '') {
      setLookupError('Enter an invoice number')
      return
    }
    setLooking(true)
    setLookupError(null)
    try {
      const found = await invoke('returns:find-sale', { invoiceNumber })
      if (!found) {
        setLookupError(`No invoice ${invoiceNumber} was found.`)
        return
      }
      setSale(found)
      setCart((c) =>
        setCartCustomer(
          c,
          found.customerId === null
            ? null
            : { customerId: found.customerId, name: found.customerName ?? 'Customer' }
        )
      )
      setBack({})
      setAcceptLate(false)
      setError(null)
    } catch (failure) {
      setLookupError(describeError(failure).message)
    } finally {
      setLooking(false)
    }
  }

  // ---- The goods coming back, with the same calculation as the main process ----
  const returned = useMemo(() => {
    const errors = new Map<number, string>()
    const requests: ReturnLineRequest[] = []
    /** The devices behind each request, in the same order as `requests`. */
    const requestSerials: (ReturnInputSerial[] | undefined)[] = []
    if (!sale) {
      return {
        requests,
        requestSerials,
        errors,
        refundDueMinor: 0,
        quoteError: null as string | null
      }
    }
    for (const line of sale.lines) {
      const row = back[line.saleItemId]
      if (line.serials) {
        // An item with serial numbers: the chosen devices set the quantity and the goods.
        if (!row) continue
        for (const group of groupDeviceChoices(line.serials, row.devices)) {
          requests.push({
            saleItemId: line.saleItemId,
            quantityMilli: group.serials.length * 1000,
            disposition: group.disposition,
            returnReasonCode: row.reasonCode === '' ? null : row.reasonCode
          })
          requestSerials.push(group.serials)
        }
        continue
      }
      const text = row?.quantityText.trim() ?? ''
      if (!row || text === '' || Number(text) === 0) continue
      try {
        requests.push({
          saleItemId: line.saleItemId,
          quantityMilli: parseQuantity(text, { allowsFraction: line.allowsFraction }),
          disposition: row.disposition,
          returnReasonCode: row.reasonCode === '' ? null : row.reasonCode
        })
        requestSerials.push(undefined)
      } catch (failure) {
        errors.set(
          line.saleItemId,
          failure instanceof RangeError ? failure.message : 'Enter a quantity'
        )
      }
    }
    if (requests.length === 0) {
      return { requests, requestSerials, errors, refundDueMinor: 0, quoteError: null }
    }
    try {
      const quote = quoteReturn(
        sale.lines.map((l) => ({
          saleItemId: l.saleItemId,
          soldMilli: l.soldMilli,
          netMinor: l.netMinor,
          taxes: l.taxes,
          priorReturnedMilli: l.returnedMilli
        })),
        requests,
        sale.pricesIncludeTax
      )
      return {
        requests,
        requestSerials,
        errors,
        refundDueMinor: quote.refundDueMinor,
        quoteError: null
      }
    } catch (failure) {
      if (failure instanceof ReturnError) {
        const line = failure.line === null ? undefined : requests[failure.line]
        if (line) errors.set(line.saleItemId, failure.message)
        return { requests, requestSerials, errors, refundDueMinor: 0, quoteError: failure.message }
      }
      throw failure
    }
  }, [back, sale])

  // ---- The replacement bill ----
  const rules: PricingRules = useMemo(
    () => ({
      pricesIncludeTax: pricingSettings.data?.pricesIncludeTax ?? true,
      regime: pricingSettings.data?.regime ?? 'gst',
      roundingMinor: pricingSettings.data?.roundingMinor ?? 1
    }),
    [pricingSettings.data]
  )
  const billMinor = useMemo(
    () =>
      cart.lines.length === 0 ? 0 : priceCart(cart, rules, taxClasses.data ?? []).payableMinor,
    [cart, rules, taxClasses.data]
  )

  const goodsMinor = returned.refundDueMinor
  const differenceMinor = billMinor - goodsMinor
  const ready =
    returned.requests.length > 0 &&
    returned.errors.size === 0 &&
    cart.lines.length > 0 &&
    gaps.length === 0 &&
    !serialsPending &&
    !(hasPlaceholder && serialReason.trim() === '') &&
    Object.values(billErrors).every((message) => message === '')

  // ---- How the difference is settled, once ----
  const allMethods = (methods.data ?? []).filter((m) => m.active)
  const moneyMethods = allMethods.filter((m) => m.kind !== 'credit')
  const creditMethod = allMethods.find((m) => m.kind === 'credit')
  // Store credit when refunding (needs a customer); On account when charging is left to Billing.
  const settleChoices = [
    ...moneyMethods.map((m) => ({ value: String(m.paymentMethodId), label: m.name })),
    ...(differenceMinor < 0 && sale?.customerName && creditMethod
      ? [{ value: String(creditMethod.paymentMethodId), label: 'Store credit (on account)' }]
      : [])
  ]
  const chosenMethodId = settleChoices.some((c) => c.value === methodId)
    ? methodId
    : (settleChoices.find((c) => c.label === 'Cash')?.value ?? settleChoices[0]?.value ?? '')
  const chosenKind = allMethods.find((m) => String(m.paymentMethodId) === chosenMethodId)?.kind

  const lateBlocked = Boolean(sale?.window.expired && !sale.window.canOverride)

  const submit = async (): Promise<void> => {
    if (!sale) return
    setError(null)
    setFieldErrors({})
    if (!ready) {
      setError(
        returned.requests.length === 0
          ? 'Enter how much of at least one item is coming back.'
          : cart.lines.length === 0
            ? 'Add the replacement items.'
            : gaps.length > 0
              ? `${gaps[0]?.name}: ${gaps[0]?.message}.`
              : hasPlaceholder && serialReason.trim() === ''
                ? 'Say why a device is sold without a serial number.'
                : 'Fix the items marked below.'
      )
      return
    }
    if (
      sale.lines.some((l) => {
        const r = back[l.saleItemId]
        return (
          r && r.reasonCode === '' && returned.requests.some((q) => q.saleItemId === l.saleItemId)
        )
      })
    ) {
      setReasonMissing(true)
      setError('Choose why each item is coming back.')
      return
    }
    if (sale.window.expired && !acceptLate) {
      setError(
        'This invoice is past the return window. Tick “Accept this return after the return window” to go on.'
      )
      return
    }
    const settlement: ExchangeInput['settlement'] =
      differenceMinor === 0
        ? []
        : [
            {
              paymentMethodId: Number(chosenMethodId),
              amountMinor: Math.abs(differenceMinor),
              ...(chosenKind === 'upi' && reference.trim() !== ''
                ? { reference: reference.trim() }
                : {})
            }
          ]
    setSaving(true)
    try {
      const made = await withApproval((overrideId) =>
        invoke('exchanges:create', {
          checkoutKey: cart.checkoutKey,
          saleId: sale.saleId,
          reason: reason.trim() === '' ? null : reason.trim(),
          returnLines: returned.requests.map((request, i) => {
            const serials = returned.requestSerials[i]
            return serials ? { ...request, serials } : request
          }),
          ...(sale.window.expired && acceptLate ? { acceptLate: true } : {}),
          replacementLines: cart.lines.map((l) => ({
            variantId: l.variantId,
            quantityMilli: l.quantityMilli,
            unitPriceMinor: l.unitPriceMinor,
            ...(l.serials.length > 0 ? { serialUnitIds: l.serials.map((d) => d.serialUnitId) } : {})
          })),
          ...(hasPlaceholder && serialReason.trim() !== ''
            ? { serialReason: serialReason.trim() }
            : {}),
          settlement,
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (!made) return
      toast.success(
        `Exchange recorded: ${made.returned.returnNumber} and ${made.sale.invoiceNumber}.`
      )
      await refreshReturns(queryClient)
      await queryClient.invalidateQueries({ queryKey: ['sales:list'] })
      onDone(made)
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      if (fields && Object.keys(fields).length > 0) setFieldErrors(fields)
      setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Exchange goods"
      description="Take goods back and bill the replacement in one step. The customer pays or is paid only the difference."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {sale && !sale.isVoided && !lateBlocked && (
            <Button
              variant="primary"
              loading={saving}
              disabled={!ready}
              onClick={() => void submit()}
            >
              Record exchange
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void find()
          }}
          className="flex items-start gap-2"
        >
          <Field label="Invoice number" error={lookupError} className="flex-1">
            <TextInput
              value={invoiceText}
              autoFocus
              placeholder="INV000123"
              onChange={(event) => setInvoiceText(event.target.value)}
            />
          </Field>
          <Button type="submit" icon={<Search />} loading={looking} className="mt-6">
            Find invoice
          </Button>
        </form>
        {looking && !sale && <Spinner label="Looking up the invoice" />}

        {sale &&
          (sale.isVoided ? (
            <Alert tone="danger" title="This invoice was voided">
              Nothing can be exchanged against a voided invoice.
            </Alert>
          ) : sale.lines.every((l) => l.returnableMilli === 0) ? (
            <Alert tone="info" title="Everything on this invoice has already been returned" />
          ) : (
            <>
              <p className="text-sm text-fg-muted">
                <span className="font-mono font-semibold text-fg">{sale.invoiceNumber}</span>
                {sale.customerName ? ` · ${sale.customerName}` : ''}
              </p>
              {sale.window.expired &&
                (sale.window.canOverride ? (
                  <Alert tone="warning" title="This invoice is past the return window">
                    <label className="mt-1 flex items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={acceptLate}
                        onChange={(event) => setAcceptLate(event.target.checked)}
                      />
                      Accept this return after the return window
                    </label>
                  </Alert>
                ) : (
                  <Alert tone="danger" title="This invoice is past the return window">
                    This store does not accept returns this late, so it cannot be exchanged.
                  </Alert>
                ))}
              {error && <Alert tone="danger">{error}</Alert>}

              <section aria-label="Goods coming back" className="space-y-3">
                <h3 className="font-medium">Goods coming back</h3>
                {sale.lines.map((line) => {
                  const row: BackRow = back[line.saleItemId] ?? {
                    quantityText: '',
                    disposition: 'restock',
                    reasonCode: '',
                    devices: {}
                  }
                  const chosen = line.serials
                    ? Object.values(row.devices).some((choice) => choice !== '')
                    : row.quantityText.trim() !== ''
                  const set = (patch: Partial<BackRow>): void =>
                    setBack((current) => ({ ...current, [line.saleItemId]: { ...row, ...patch } }))
                  return (
                    <div
                      key={line.saleItemId}
                      className={`grid grid-cols-1 items-end gap-3 rounded-md border border-border-subtle p-3 ${
                        line.serials ? '' : 'sm:grid-cols-[2fr_1fr_1.5fr]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2 font-medium">
                          {line.description}
                          {!line.returnable && <Badge tone="danger">Cannot be returned</Badge>}
                        </div>
                        <div className="text-sm text-fg-muted">
                          {formatQuantity(line.returnableMilli)} {line.unitCode} can come back
                        </div>
                      </div>
                      {line.serials ? (
                        <div className="space-y-1">
                          <div className="text-sm font-medium text-fg">
                            Choose the devices coming back
                          </div>
                          <ReturnDevicePicker
                            itemName={line.description}
                            devices={line.serials}
                            choices={row.devices}
                            onChange={(serialUnitId, choice) =>
                              set({ devices: { ...row.devices, [serialUnitId]: choice } })
                            }
                          />
                          {returned.errors.get(line.saleItemId) && (
                            <p className="text-sm text-danger-fg">
                              {returned.errors.get(line.saleItemId)}
                            </p>
                          )}
                        </div>
                      ) : (
                        <>
                          <Field
                            label={`Quantity (${line.unitCode})`}
                            error={returned.errors.get(line.saleItemId)}
                          >
                            <NumberInput
                              value={row.quantityText}
                              disabled={line.returnableMilli === 0 || !line.returnable}
                              onValueChange={(value) => set({ quantityText: value })}
                              decimals={line.allowsFraction ? 3 : 0}
                              inputMode="decimal"
                              aria-label={`Quantity of ${line.description} coming back`}
                            />
                          </Field>
                          <Field label="The goods">
                            <Select
                              value={row.disposition}
                              onChange={(event) =>
                                set({ disposition: event.target.value as ReturnDisposition })
                              }
                              options={DISPOSITION_OPTIONS}
                              aria-label={`What happens to ${line.description}`}
                            />
                          </Field>
                        </>
                      )}
                      <ReasonSelect
                        value={row.reasonCode}
                        itemName={line.description}
                        onChange={(code) => set({ reasonCode: code })}
                        error={
                          reasonMissing && row.reasonCode === '' && chosen
                            ? REASON_REQUIRED
                            : undefined
                        }
                      />
                    </div>
                  )
                })}
              </section>

              <section aria-label="Replacement items" className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-medium">Replacement items</h3>
                  <Button icon={<Plus />} onClick={() => setSearching(true)}>
                    Add an item
                  </Button>
                </div>
                {cart.lines.length === 0 && (
                  <p className="text-sm text-fg-muted">No replacement items yet.</p>
                )}
                {electronics && (
                  <Field label="Add a device by serial number" error={serialError}>
                    <TextInput
                      value={serialText}
                      spellCheck={false}
                      autoComplete="off"
                      placeholder="Scan or type the serial number"
                      className="max-w-72 font-mono"
                      onChange={(event) => {
                        setSerialText(event.target.value)
                        setSerialError(null)
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter') return
                        event.preventDefault()
                        const typed = serialText.trim()
                        if (typed === '') return
                        void addDevice(typed).then((problem) => {
                          setSerialError(problem)
                          if (problem === null) setSerialText('')
                        })
                      }}
                    />
                  </Field>
                )}
                {cart.lines.map((line) => (
                  <div
                    key={line.variantId}
                    className="grid grid-cols-1 items-end gap-3 rounded-md border border-border-subtle p-3 sm:grid-cols-[2fr_1fr_auto]"
                  >
                    <div>
                      <div className="font-medium">{line.item.name}</div>
                      <div className="text-sm text-fg-muted">
                        {formatMoney(line.unitPriceMinor, currency)} per {line.item.unitCode}
                      </div>
                    </div>
                    <Field
                      label={`Quantity (${line.item.unitCode})`}
                      error={billErrors[line.variantId]}
                    >
                      <NumberInput
                        value={billTexts[line.variantId] ?? formatQuantity(line.quantityMilli)}
                        onValueChange={(value) => {
                          setBillTexts((t) => ({ ...t, [line.variantId]: value }))
                          try {
                            const milli = parseQuantity(value, {
                              allowsFraction: line.item.allowsFraction
                            })
                            if (milli <= 0) throw new RangeError('Enter a quantity above zero')
                            setBillErrors((e) => ({ ...e, [line.variantId]: '' }))
                            setCart((c) => updateLineQuantity(c, line.variantId, milli))
                          } catch (failure) {
                            setBillErrors((e) => ({
                              ...e,
                              [line.variantId]:
                                failure instanceof RangeError ? failure.message : 'Enter a quantity'
                            }))
                          }
                        }}
                        decimals={line.item.allowsFraction ? 3 : 0}
                        inputMode="decimal"
                        aria-label={`Quantity of ${line.item.name} to bill`}
                      />
                    </Field>
                    <Button
                      variant="ghost"
                      icon={<Trash2 />}
                      aria-label={`Remove ${line.item.name}`}
                      onClick={() => {
                        setCart((c) => removeLineFromCart(c, line.variantId))
                        setBillErrors((e) => ({ ...e, [line.variantId]: '' }))
                        setBillTexts((t) => {
                          const { [line.variantId]: _gone, ...rest } = t
                          return rest
                        })
                      }}
                    />
                    {tracked.includes(line.variantId) && (
                      <div className="sm:col-span-3">
                        <CartLineSerials
                          line={line}
                          onAdd={(text) => addDevice(text, line.variantId)}
                          onRemove={(serialUnitId) =>
                            setCart((c) => removeSerialFromCart(c, line.variantId, serialUnitId))
                          }
                        />
                      </div>
                    )}
                  </div>
                ))}
              </section>

              {hasPlaceholder && (
                <Field
                  label="Why is a device sold without a serial number?"
                  hint="A manager's permission is needed. Fill in the real serial number later."
                  required
                >
                  <TextInput
                    value={serialReason}
                    maxLength={300}
                    onChange={(event) => setSerialReason(event.target.value)}
                  />
                </Field>
              )}

              <Field label="Reason" hint="Optional">
                <TextInput
                  value={reason}
                  maxLength={200}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Field>

              <section
                aria-label="The difference"
                className="space-y-3 rounded-md border border-border-subtle p-3"
              >
                <dl className="space-y-1">
                  <div className="flex justify-between">
                    <dt>Goods coming back</dt>
                    <dd>
                      <Money minor={goodsMinor} />
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt>New bill</dt>
                    <dd>
                      <Money minor={billMinor} />
                    </dd>
                  </div>
                </dl>
                <p className="text-lg" role="status">
                  {!ready ? (
                    'Choose the goods and the replacement to see the difference.'
                  ) : differenceMinor > 0 ? (
                    <>
                      Customer pays <Money minor={differenceMinor} className="font-semibold" />
                    </>
                  ) : differenceMinor < 0 ? (
                    <>
                      Refund to the customer{' '}
                      <Money minor={-differenceMinor} className="font-semibold" />
                    </>
                  ) : (
                    'Even exchange: nothing to pay or refund.'
                  )}
                </p>
                {ready && differenceMinor !== 0 && (
                  <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
                    <Field
                      label={differenceMinor > 0 ? 'Paid by' : 'Refunded by'}
                      error={fieldErrors.settlement}
                    >
                      <Select
                        value={chosenMethodId}
                        onChange={(event) => setMethodId(event.target.value)}
                        options={settleChoices}
                        aria-label="Payment method"
                      />
                    </Field>
                    {chosenKind === 'upi' && (
                      <Field label="UPI reference (optional)">
                        <TextInput
                          value={reference}
                          maxLength={60}
                          onChange={(event) => setReference(event.target.value)}
                        />
                      </Field>
                    )}
                  </div>
                )}
              </section>
            </>
          ))}
      </div>

      {searching && (
        <ProductSearchDialog
          onClose={() => setSearching(false)}
          onSelect={(item) => {
            setCart((c) => addItemToCart(c, item, QUANTITY_SCALE))
            setSearching(false)
          }}
        />
      )}
    </Dialog>
  )
}

/** M16-13: what was made, with a way to open each document. */
export function ExchangeDoneDialog({
  made,
  onViewReturn,
  onViewInvoice,
  onClose
}: {
  made: ExchangeDetail
  onViewReturn: () => void
  onViewInvoice: () => void
  onClose: () => void
}): React.JSX.Element {
  return (
    <Dialog
      open
      onClose={onClose}
      title="Exchange recorded"
      footer={
        <>
          <Button onClick={onViewReturn}>View return {made.returned.returnNumber}</Button>
          <Button onClick={onViewInvoice}>View invoice {made.sale.invoiceNumber}</Button>
          <Button variant="primary" onClick={onClose}>
            Close window
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <Alert tone="success" title="Both documents are saved">
          Return <span className="font-mono">{made.returned.returnNumber}</span> and invoice{' '}
          <span className="font-mono">{made.sale.invoiceNumber}</span> are linked.
        </Alert>
        <p className="text-lg">
          {made.differenceMinor > 0 ? (
            <>
              Customer paid <Money minor={made.differenceMinor} className="font-semibold" />
            </>
          ) : made.differenceMinor < 0 ? (
            <>
              Refunded <Money minor={-made.differenceMinor} className="font-semibold" />
            </>
          ) : (
            'Even exchange: nothing was paid or refunded.'
          )}
        </p>
      </div>
    </Dialog>
  )
}
