import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  Minus,
  PauseCircle,
  Percent,
  FolderOpen,
  Plus,
  RotateCcw,
  ScanBarcode,
  ShoppingCart,
  SlidersHorizontal,
  Trash2,
  Wallet
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { HeldBillDetail, ItemLookup, SaleDetail } from '@shared/ipc/contract'
import { discountExceedsLimit, type PricingRules } from '@shared/pricing'
import { itemStockText } from '@shared/packs'
import { formatQuantity, parseQuantity, QUANTITY_SCALE } from '@shared/quantity'
import { ScannerBurstDetector } from '@shared/scanner'
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Kbd,
  Money,
  PageHeader,
  TextInput,
  TotalDisplay,
  useConfirm,
  useToast
} from '../components/ui'
import { CustomerBar, CustomerPickerDialog } from '../customers/CustomerPicker'
import { BillDetailsLine } from '../sales/BillDetailsLine'
import { SeriesPicker } from '../sales/SeriesPicker'
import { ShipToLine } from '../sales/ShipToLine'
import { SupplyLine } from '../sales/SupplyLine'
import { CartLineSerials } from '../electronics/CartLineSerials'
import { findDeviceForSale } from '../electronics/findDevice'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { useEnabledModules } from '../store/storeContext'
import { ShortcutScope, useShortcuts } from '../shortcuts/ShortcutProvider'
import {
  BillDiscountDialog,
  CompletedSaleDialog,
  HeldBillsDialog,
  HoldBillDialog,
  LineEditDialog,
  PaymentDialog
} from '../sales/BillingDialogs'
import { BillPreview } from '../sales/BillPreview'
import { FindItemsBar } from '../sales/FindItemsBar'
import { ScanBarcodeDialog } from '../sales/ScanBarcodeDialog'
import {
  addItemToCart,
  addSerialToCart,
  autoPriceMinor,
  createEmptyCart,
  documentsToCart,
  saleToCart,
  describePriceSource,
  priceCart,
  removeLineFromCart,
  removeSerialFromCart,
  resumeHeldBillToCart,
  serialGaps,
  serialOnBill,
  setBillDiscount,
  setCartCustomer,
  stockAfterBill,
  updateLineNote,
  updateLinePriceAndDiscount,
  updateLineQuantity,
  type CartLine,
  type CartState
} from '../sales/cart'
import { useResolvedCart } from '../sales/useResolvedCart'

type BillingModal =
  | { kind: 'scan' }
  | { kind: 'line-edit'; line: CartLine }
  | { kind: 'bill-discount' }
  | { kind: 'hold' }
  | { kind: 'held-list' }
  | { kind: 'payment' }
  | { kind: 'customer' }
  | { kind: 'completed'; sale: SaleDetail }
  | null

function formatRatePercent(rateBp: number): string {
  return `${(rateBp / 100).toFixed(rateBp % 100 === 0 ? 0 : 2)}%`
}

/** M11: Point of Sale (Billing) counter screen. */
export default function BillingPage(): React.JSX.Element {
  const toast = useToast()
  const confirm = useConfirm()
  // The search bar on the counter, and the field in the scan window (there only while it is open).
  const findInputRef = useRef<HTMLInputElement | null>(null)
  const scanInputRef = useRef<HTMLInputElement | null>(null)
  /** Puts the cursor back where the next item is entered: the scan window if open, else the search bar. */
  const focusEntry = useCallback((): void => {
    ;(scanInputRef.current ?? findInputRef.current)?.focus()
  }, [])
  const [typedCart, setCart] = useState<CartState>(() => createEmptyCart())
  // Phase C: "Make invoice" on a quotation, order or challan (or on several of one customer) brings
  // their lines to the counter.
  const location = useLocation()
  const navigate = useNavigate()
  const fromState = location.state as { fromDocumentIds?: number[]; copySaleId?: number } | null
  const fromKey = (fromState?.fromDocumentIds ?? []).join(',')
  useEffect(() => {
    const ids = fromKey === '' ? [] : fromKey.split(',').map(Number)
    if (ids.length === 0) return
    let cancelled = false
    void (async () => {
      try {
        const documents = []
        for (const id of ids) documents.push(await invoke('documents:get', { salesDocumentId: id }))
        const customers = new Set(documents.map((d) => d.customerId ?? -1))
        if (customers.size > 1) {
          toast.error('These documents are for different customers. Make a bill for each customer.')
          return
        }
        const items = new Map<number, ItemLookup>()
        for (const document of documents) {
          for (const line of document.lines) {
            if (items.has(line.variantId)) continue
            const matches = await invoke('products:search', {
              query: line.sku || line.description,
              limit: 20
            })
            const found = matches.find((m) => m.variantId === line.variantId)
            if (found) items.set(line.variantId, found)
          }
        }
        if (cancelled) return
        const next = documentsToCart(documents, items)
        const names = documents.map((d) => d.documentNumber).join(', ')
        if (next.lines.length === 0) {
          toast.info(`Nothing is left to invoice on ${names}.`)
        } else {
          setCart(next)
          toast.info(
            `${names} ${documents.length === 1 ? 'is' : 'are'} on the bill. Change anything, then take payment.`
          )
        }
      } catch (failure) {
        toast.error(describeError(failure).message)
      } finally {
        // Forget it, so a reload or a back step does not load it again.
        if (!cancelled) navigate('.', { replace: true, state: null })
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each set of documents sent here
  }, [fromKey])
  // M11-21: an old invoice sent here to be copied into a new bill.
  const copySaleId = fromState?.copySaleId ?? null
  useEffect(() => {
    if (copySaleId === null) return
    let cancelled = false
    void (async () => {
      try {
        const sale = await invoke('sales:get', { saleId: copySaleId })
        const items = new Map<number, ItemLookup>()
        for (const line of sale.lines) {
          if (items.has(line.variantId)) continue
          const matches = await invoke('products:search', {
            query: line.sku || line.description,
            limit: 20
          })
          const found = matches.find((m) => m.variantId === line.variantId)
          if (found) items.set(line.variantId, found)
        }
        let customer: Parameters<typeof setCartCustomer>[1] = null
        if (sale.customerId !== null && sale.customerName) {
          const page = await invoke('customers:list', { search: sale.customerName, limit: 20 })
          const found = page.items.find((c) => c.customerId === sale.customerId)
          customer = found
            ? {
                customerId: found.customerId,
                name: found.name,
                allowCredit: found.allowCredit,
                priceListName: found.priceListName,
                address: found.address,
                shippingAddress: found.shippingAddress
              }
            : { customerId: sale.customerId, name: sale.customerName }
        }
        if (cancelled) return
        const { cart: next, missing } = saleToCart(sale, items, customer)
        if (next.lines.length === 0) {
          toast.error('None of the items on that invoice can be sold now.')
          return
        }
        setCart(next)
        toast.info(
          missing.length === 0
            ? `Items of ${sale.invoiceNumber} are on the bill, at today’s prices. Change anything, then take payment.`
            : `Items of ${sale.invoiceNumber} are on the bill. Not added: ${missing.join(', ')}.`
        )
      } catch (failure) {
        toast.error(describeError(failure).message)
      } finally {
        if (!cancelled) navigate('.', { replace: true, state: null })
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each invoice sent here
  }, [copySaleId])
  // The bill as it is now, for checks made after a lookup (a device may already be on it).
  const cartRef = useRef(typedCart)
  useEffect(() => {
    cartRef.current = typedCart
  }, [typedCart])
  // M10-11: the bill as the price lists price it for this customer. Edits go to `typedCart`.
  const { cart, resolving } = useResolvedCart(typedCart)
  const [barcodeText, setBarcodeText] = useState('')
  const [scanError, setScanError] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [lastAdded, setLastAdded] = useState<string | null>(null)
  const [modal, setModal] = useState<BillingModal>(null)

  // M25-06: with Electronics on, items that track serial numbers need one device per unit.
  const electronics = useEnabledModules().includes('electronics')
  const lineVariantIds = typedCart.lines.map((line) => line.variantId)
  const trackedQuery = useQuery({
    queryKey: ['serials:tracked-variants', lineVariantIds],
    queryFn: () => invoke('serials:tracked-variants', { variantIds: lineVariantIds }),
    enabled: electronics && lineVariantIds.length > 0
  })
  const tracked = useMemo(() => trackedQuery.data ?? [], [trackedQuery.data])

  const pricingSettings = useIpcQuery('pricing:get-settings')
  const taxClasses = useIpcQuery('tax:list-classes')
  const paymentMethods = useIpcQuery('payments:list-methods')
  const heldBills = useQuery({
    queryKey: ['sales:list-held'],
    queryFn: () => invoke('sales:list-held')
  })

  // GST phase C: which tax the bill carries. The main program decides again at checkout.
  const supplyPreview = useQuery({
    queryKey: ['sales:preview-supply', cart.customerId, cart.supply],
    queryFn: () =>
      invoke('sales:preview-supply', { customerId: cart.customerId, supply: cart.supply }),
    enabled: cart.customerId !== null,
    placeholderData: keepPreviousData
  })
  const supply = cart.customerId === null ? 'intra' : (supplyPreview.data?.supply ?? 'intra')

  const rules: PricingRules = useMemo(
    () => ({
      pricesIncludeTax: pricingSettings.data?.pricesIncludeTax ?? true,
      regime: pricingSettings.data?.regime ?? 'gst',
      roundingMinor: pricingSettings.data?.roundingMinor ?? 1,
      supply
    }),
    [pricingSettings.data, supply]
  )

  const maxDiscountBp = pricingSettings.data?.maxDiscountBp ?? 10_000

  const calculated = useMemo(
    () => priceCart(cart, rules, taxClasses.data ?? []),
    [cart, rules, taxClasses.data]
  )

  const afterLineDiscountsMinor = useMemo(
    () =>
      calculated.lines.reduce((sum, line) => sum + (line.grossMinor - line.lineDiscountMinor), 0),
    [calculated.lines]
  )

  const exceedsDiscountCap =
    cart.lines.length > 0 && discountExceedsLimit(calculated, maxDiscountBp)

  const gaps = useMemo(() => serialGaps(cart, tracked), [cart, tracked])
  const hasPlaceholder = cart.lines.some((line) => line.serials.some((s) => s.isPlaceholder))
  const needsSerialReason = hasPlaceholder && cart.serialReason.trim() === ''
  // A tracked item still being looked up cannot be paid yet.
  const serialsPending = electronics && cart.lines.length > 0 && trackedQuery.isPending

  const breakdown = useMemo(() => {
    const rows: { label: string; minor: number }[] = [
      { label: 'Gross amount', minor: calculated.grossMinor }
    ]
    if (calculated.discountMinor > 0) {
      rows.push({ label: 'Discount', minor: -calculated.discountMinor })
    }
    for (const tax of calculated.taxSummary) {
      rows.push({
        label: `${tax.code} ${formatRatePercent(tax.rateBp)}${
          rules.pricesIncludeTax ? ' (incl.)' : ''
        }`,
        minor: tax.amountMinor
      })
    }
    if (calculated.roundOffMinor !== 0) {
      rows.push({ label: 'Round off', minor: calculated.roundOffMinor })
    }
    return rows
  }, [calculated, rules.pricesIncludeTax])

  /** Put a device found by its serial number on the bill. Returns what went wrong, or null. */
  const addDeviceByText = useCallback(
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

  const lookupAndAddBarcode = useCallback(
    async (rawCode: string): Promise<void> => {
      const code = rawCode.trim()
      if (!code) return
      setScanError(null)
      setScanning(true)
      // Clear the field now, not when the lookup finishes: a scanner can send the next
      // barcode while this one is still being looked up, and it must not be glued onto
      // this one or wiped by it. Anything else already typed is left alone.
      setBarcodeText((current) => (current.trim() === code ? '' : current))
      try {
        const found = await invoke('products:find-by-barcode', { barcode: code })
        if (!found && electronics) {
          // M25-06: not a barcode or SKU: it may be a device's serial number or IMEI.
          const problem = await addDeviceByText(code)
          if (problem === null) {
            setLastAdded(`device ${code}`)
            focusEntry()
            return
          }
          setScanError(
            problem.startsWith('No serial number matches')
              ? `No product or serial number matches “${code}”.`
              : problem
          )
          setBarcodeText((current) => (current === '' ? code : current))
          return
        }
        if (!found) {
          setScanError(`No product matches barcode or SKU “${code}”.`)
          // Put an unknown code back so it can be corrected, unless something new is being typed.
          setBarcodeText((current) => (current === '' ? code : current))
          return
        }
        setCart((prev) => addItemToCart(prev, found, found.scannedQuantityMilli))
        setLastAdded(found.name)
        focusEntry()
      } catch (failure) {
        setScanError(describeError(failure).message)
      } finally {
        setScanning(false)
      }
    },
    [electronics, addDeviceByText, focusEntry]
  )

  /**
   * Enter in the search bar. A code that is exactly a barcode, SKU or serial number is added as
   * the scan window would add it (so a scanner typing into the bar works, weigh-scale codes
   * included); otherwise the best match for the words typed is added.
   */
  const addFromSearchText = useCallback(
    async (text: string): Promise<string | null> => {
      const found = await invoke('products:find-by-barcode', { barcode: text })
      if (found) {
        setCart((prev) => addItemToCart(prev, found, found.scannedQuantityMilli))
        return null
      }
      if (electronics) {
        const problem = await addDeviceByText(text)
        if (problem === null) return null
        if (!problem.startsWith('No serial number matches')) return problem
      }
      const [best] = await invoke('products:search', { query: text, limit: 1 })
      if (!best) return `Nothing matches “${text}”.`
      setCart((prev) => addItemToCart(prev, best))
      return null
    },
    [electronics, addDeviceByText]
  )

  const handleBarcodeSubmit = async (): Promise<void> => {
    await lookupAndAddBarcode(barcodeText)
  }

  // M21-01: Capture rapid keyboard-wedge barcode scanner bursts even when focus
  // is outside the barcode input (as long as no modal dialog is open).
  useEffect(() => {
    if (modal !== null) return
    const detector = new ScannerBurstDetector()
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return
      }
      const result = detector.feed({
        key: event.key,
        timestampMs: event.timeStamp,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        metaKey: event.metaKey
      })
      if (result.barcode !== null) {
        event.preventDefault()
        void lookupAndAddBarcode(result.barcode)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modal, lookupAndAddBarcode])

  const handleResumeHeld = (detail: HeldBillDetail): void => {
    setCart(resumeHeldBillToCart(detail))
    setModal(null)
  }

  const handleCancelBill = async (): Promise<void> => {
    if (cart.lines.length === 0) return
    const ok = await confirm({
      title: 'Cancel this bill?',
      description:
        cart.heldBillId === null
          ? 'All items and discounts on the current unfinished bill will be cleared.'
          : 'The bill is cleared from the counter. The held bill it came from stays in Held bills.',
      confirmLabel: 'Clear bill',
      tone: 'danger'
    })
    if (!ok) return
    setCart(createEmptyCart())
    toast.info('Current bill cleared.')
    focusEntry()
  }

  const heldCount = heldBills.data?.length ?? 0

  return (
    <ShortcutScope name="Billing">
      <BillingCounterShortcuts
        hasItems={cart.lines.length > 0}
        onOpenModal={setModal}
        onFocusSearch={() => findInputRef.current?.focus()}
        onCancelBill={() => void handleCancelBill()}
      />
      <div className="space-y-5">
        <PageHeader
          title="Billing"
          description="Find items, adjust quantities or discounts, and take payment."
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button
                icon={<ScanBarcode />}
                onClick={() => {
                  setScanError(null)
                  setLastAdded(null)
                  setModal({ kind: 'scan' })
                }}
              >
                Scan barcode <Kbd>F3</Kbd>
              </Button>
              <Button icon={<FolderOpen />} onClick={() => setModal({ kind: 'held-list' })}>
                Held bills {heldCount > 0 ? `(${heldCount})` : ''} <Kbd>F8</Kbd>
              </Button>
              <Button
                icon={<RotateCcw />}
                disabled={cart.lines.length === 0}
                onClick={() => void handleCancelBill()}
              >
                Cancel bill <Kbd>F2</Kbd>
              </Button>
            </div>
          }
        />

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left column: Search bar + Cart lines */}
          <div className="lg:col-span-8 space-y-4">
            {cart.documentNotes.length > 0 && (
              <Alert tone="warning" title="Check before you take payment">
                <ul className="list-disc pl-5">
                  {cart.documentNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </Alert>
            )}
            <CustomerBar
              customer={
                cart.customerId === null
                  ? null
                  : {
                      customerId: cart.customerId,
                      name: cart.customerName ?? 'Customer',
                      allowCredit: cart.customerAllowsCredit,
                      priceListName: cart.customerPriceListName
                    }
              }
              onChoose={() => setModal({ kind: 'customer' })}
              onClear={() => setCart((prev) => setCartCustomer(prev, null))}
            />
            <SupplyLine
              preview={cart.customerId === null ? undefined : supplyPreview.data}
              onChoose={(choice) => setCart((prev) => ({ ...prev, supply: choice }))}
            />
            {cart.customerId !== null && (
              <ShipToLine
                // A new customer starts with the delivery address closed again.
                key={cart.customerId}
                value={cart.shippingAddress}
                billingAddress={cart.customerAddress}
                savedDeliveryAddress={cart.customerDeliveryAddress}
                onChange={(next) => setCart((prev) => ({ ...prev, shippingAddress: next }))}
              />
            )}
            <SeriesPicker
              key={`series-${cart.checkoutKey}`}
              value={cart.seriesId ?? null}
              onChange={(seriesId) => setCart((prev) => ({ ...prev, seriesId }))}
            />
            <BillDetailsLine
              key={cart.checkoutKey}
              value={cart.references}
              onChange={(next) => setCart((prev) => ({ ...prev, references: next }))}
            />
            <Card>
              <FindItemsBar
                inputRef={findInputRef}
                onAdd={(item) => setCart((prev) => addItemToCart(prev, item))}
                onEnter={addFromSearchText}
              />
            </Card>

            {cart.lines.length === 0 ? (
              <EmptyState
                icon={<ShoppingCart />}
                title="No items on this bill yet"
                description="Search for an item above (F4), or scan a barcode (F3)."
                action={
                  <Button
                    variant="primary"
                    icon={<ScanBarcode />}
                    onClick={() => {
                      setScanError(null)
                      setLastAdded(null)
                      setModal({ kind: 'scan' })
                    }}
                  >
                    Scan barcode (F3)
                  </Button>
                }
              />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border bg-surface">
                <table
                  aria-label="Current bill items"
                  className="w-full border-collapse text-left text-base"
                >
                  <thead className="border-b border-border bg-surface-subtle text-sm font-medium text-fg-muted">
                    <tr>
                      <th className="px-4 py-3">Item</th>
                      <th className="px-2 py-3">Quantity</th>
                      <th className="px-2 py-3 text-right">Unit price</th>
                      <th className="px-2 py-3 text-right">Discount</th>
                      <th className="px-2 py-3 text-right">Total</th>
                      <th className="px-2 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {cart.lines.map((line, index) => {
                      const calc = calculated.lines[index]
                      const step = line.item.allowsFraction ? QUANTITY_SCALE : QUANTITY_SCALE
                      // Typed over the price the lists give (a price list price is not an override).
                      const priceOverridden = line.unitPriceMinor !== autoPriceMinor(line)
                      return (
                        <CartLineRow
                          key={line.variantId}
                          line={line}
                          lines={cart.lines}
                          lineDiscountMinor={calc?.lineDiscountMinor ?? 0}
                          totalMinor={calc?.totalMinor ?? 0}
                          priceOverridden={priceOverridden}
                          step={step}
                          tracked={tracked.includes(line.variantId)}
                          onAddSerial={(text) => addDeviceByText(text, line.variantId)}
                          onRemoveSerial={(serialUnitId) =>
                            setCart((prev) =>
                              removeSerialFromCart(prev, line.variantId, serialUnitId)
                            )
                          }
                          onQuantityChange={(nextMilli) =>
                            setCart((prev) => updateLineQuantity(prev, line.variantId, nextMilli))
                          }
                          onEdit={() => setModal({ kind: 'line-edit', line })}
                          onRemove={() =>
                            setCart((prev) => removeLineFromCart(prev, line.variantId))
                          }
                        />
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Right column: TotalDisplay + Action buttons. A container, so what is inside fits the
            column's own width: it is a third of the page, narrow on a laptop screen. */}
          <div className="@container lg:col-span-4 space-y-4">
            <TotalDisplay
              label="Total payable"
              minor={calculated.payableMinor}
              breakdown={breakdown}
            />

            {exceedsDiscountCap && (
              <Alert tone="warning" title="Manager approval needed at checkout">
                Total discount exceeds the cashier limit ({formatRatePercent(maxDiscountBp)}). A
                manager will be asked to approve when you complete the sale.
              </Alert>
            )}

            {gaps.length > 0 && (
              <Alert tone="warning" title="Serial numbers needed before payment">
                <ul className="list-disc pl-5">
                  {gaps.map((gap) => (
                    <li key={gap.variantId}>
                      {gap.name}: {gap.message}
                    </li>
                  ))}
                </ul>
              </Alert>
            )}

            {hasPlaceholder && (
              <Field
                label="Why is a device sold without a serial number?"
                hint="A manager's permission is needed. Fill in the real serial number later."
                required
              >
                <TextInput
                  value={cart.serialReason}
                  maxLength={300}
                  onChange={(event) =>
                    setCart((prev) => ({ ...prev, serialReason: event.target.value }))
                  }
                />
              </Field>
            )}

            <Card>
              <div className="space-y-3">
                <Button
                  variant="primary"
                  className="w-full justify-center py-3 text-lg whitespace-nowrap"
                  icon={<Wallet />}
                  disabled={
                    cart.lines.length === 0 ||
                    resolving ||
                    gaps.length > 0 ||
                    needsSerialReason ||
                    serialsPending
                  }
                  onClick={() => setModal({ kind: 'payment' })}
                >
                  Take payment <Kbd>F12</Kbd>
                </Button>

                {/* Side by side only when both labels fit on one line; stacked otherwise. */}
                <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-2">
                  <Button
                    icon={<Percent />}
                    className="whitespace-nowrap"
                    disabled={cart.lines.length === 0}
                    onClick={() => setModal({ kind: 'bill-discount' })}
                  >
                    Bill discount <Kbd>F6</Kbd>
                  </Button>
                  <Button
                    icon={<PauseCircle />}
                    className="whitespace-nowrap"
                    disabled={cart.lines.length === 0}
                    onClick={() => setModal({ kind: 'hold' })}
                  >
                    Hold bill <Kbd>F9</Kbd>
                  </Button>
                </div>
              </div>
            </Card>

            <BillPreview
              cart={cart}
              totals={{
                lines: calculated.lines,
                breakdown,
                payableMinor: calculated.payableMinor
              }}
            />
          </div>
        </div>

        {modal?.kind === 'scan' && (
          <ScanBarcodeDialog
            inputRef={scanInputRef}
            value={barcodeText}
            onChange={(text) => {
              setBarcodeText(text)
              if (scanError) setScanError(null)
            }}
            onSubmit={() => void handleBarcodeSubmit()}
            scanning={scanning}
            error={scanError}
            lastAdded={lastAdded}
            onClose={() => {
              setModal(null)
              setScanError(null)
              findInputRef.current?.focus()
            }}
          />
        )}

        {modal?.kind === 'customer' && (
          <CustomerPickerDialog
            onPick={(customer) => {
              setCart((prev) => setCartCustomer(prev, customer))
              setModal(null)
              focusEntry()
            }}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === 'line-edit' && (
          <LineEditDialog
            line={modal.line}
            customerId={cart.customerId}
            onSave={(unitPriceMinor, discount, note) =>
              setCart((prev) =>
                updateLineNote(
                  updateLinePriceAndDiscount(
                    prev,
                    modal.line.variantId,
                    unitPriceMinor,
                    discount,
                    autoPriceMinor(modal.line)
                  ),
                  modal.line.variantId,
                  note
                )
              )
            }
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === 'bill-discount' && (
          <BillDiscountDialog
            current={cart.billDiscount}
            afterLineDiscountsMinor={afterLineDiscountsMinor}
            maxDiscountBp={maxDiscountBp}
            onSave={(discount) => setCart((prev) => setBillDiscount(prev, discount))}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === 'hold' && (
          <HoldBillDialog
            cart={cart}
            calculated={calculated}
            onHeld={() => {
              setCart(createEmptyCart())
              setModal(null)
              focusEntry()
            }}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === 'held-list' && (
          <HeldBillsDialog
            onCounterHeldBillId={cart.heldBillId}
            onResume={handleResumeHeld}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === 'payment' && (
          <PaymentDialog
            cart={cart}
            calculated={calculated}
            methods={paymentMethods.data ?? []}
            onCompleted={(sale) => {
              setCart(createEmptyCart())
              setModal({ kind: 'completed', sale })
            }}
            onClose={() => setModal(null)}
          />
        )}

        {modal?.kind === 'completed' && (
          <CompletedSaleDialog
            sale={modal.sale}
            onDone={() => {
              setModal(null)
              focusEntry()
            }}
          />
        )}
      </div>
    </ShortcutScope>
  )
}

function BillingCounterShortcuts({
  hasItems,
  onOpenModal,
  onFocusSearch,
  onCancelBill
}: {
  hasItems: boolean
  onOpenModal: (modal: BillingModal) => void
  onFocusSearch: () => void
  onCancelBill: () => void
}): null {
  useShortcuts([
    {
      combo: 'F2',
      description: 'Cancel current bill',
      enabled: hasItems,
      handler: onCancelBill
    },
    {
      combo: 'F3',
      description: 'Scan a barcode or SKU',
      handler: () => onOpenModal({ kind: 'scan' })
    },
    {
      combo: 'F4',
      description: 'Find item to add to bill',
      handler: onFocusSearch
    },
    {
      combo: 'F6',
      description: 'Bill discount',
      enabled: hasItems,
      handler: () => onOpenModal({ kind: 'bill-discount' })
    },
    {
      combo: 'F8',
      description: 'Held bills',
      handler: () => onOpenModal({ kind: 'held-list' })
    },
    {
      combo: 'F9',
      description: 'Hold current bill',
      enabled: hasItems,
      handler: () => onOpenModal({ kind: 'hold' })
    },
    {
      combo: 'F12',
      description: 'Take payment',
      enabled: hasItems,
      handler: () => onOpenModal({ kind: 'payment' })
    }
  ])
  return null
}

function CartLineRow({
  line,
  lines,
  lineDiscountMinor,
  totalMinor,
  priceOverridden,
  step,
  tracked,
  onAddSerial,
  onRemoveSerial,
  onQuantityChange,
  onEdit,
  onRemove
}: {
  line: CartLine
  lines: readonly CartLine[]
  lineDiscountMinor: number
  totalMinor: number
  priceOverridden: boolean
  step: number
  tracked: boolean
  onAddSerial: (text: string) => Promise<string | null>
  onRemoveSerial: (serialUnitId: number) => void
  onQuantityChange: (nextMilli: number) => void
  onEdit: () => void
  onRemove: () => void
}): React.JSX.Element {
  const [draftQty, setDraftQty] = useState<string | null>(null)
  const qtyText = draftQty ?? formatQuantity(line.quantityMilli)
  const priceNote = describePriceSource(line.price)
  const afterBill = stockAfterBill(line, lines)
  const stockText = line.item.tracksInventory ? itemStockText(line.item) : null
  const isPackFamily =
    line.item.packStock !== undefined ||
    lines.some((other) => other.item.packStock?.stockVariantId === line.variantId)

  const commitQty = (raw: string): void => {
    setDraftQty(null)
    try {
      const parsed = parseQuantity(raw, { allowsFraction: line.item.allowsFraction })
      if (parsed > 0) {
        onQuantityChange(parsed)
      }
    } catch {
      // Fall back to current quantity on invalid input
    }
  }

  return (
    <tr>
      <td className="px-4 py-3">
        <div className="font-medium text-fg">{line.item.name}</div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
          <span className="font-mono">{line.item.sku}</span>
          {afterBill !== null && stockText !== null && (
            <>
              <Badge tone={afterBill.short ? 'warning' : 'neutral'}>{`Stock: ${stockText}`}</Badge>
              {afterBill.low && (
                <Badge tone="warning">
                  {isPackFamily
                    ? `Low: ${formatQuantity(afterBill.leftMilli)} ${afterBill.unitCode} left`
                    : `Low: ${formatQuantity(afterBill.leftMilli)} left`}
                </Badge>
              )}
            </>
          )}
        </div>
        {line.note && <div className="text-sm text-fg-muted">Note: {line.note}</div>}
        {tracked && <CartLineSerials line={line} onAdd={onAddSerial} onRemove={onRemoveSerial} />}
      </td>

      <td className="px-2 py-3">
        <div className="inline-flex items-center gap-1.5">
          <Button
            size="sm"
            icon={<Minus />}
            aria-label={`Decrease quantity of ${line.item.name}`}
            onClick={() => onQuantityChange(line.quantityMilli - step)}
          />
          <TextInput
            aria-label={`Quantity of ${line.item.name}`}
            value={qtyText}
            onChange={(event) => setDraftQty(event.target.value)}
            onBlur={() => commitQty(qtyText)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commitQty(qtyText)
              }
            }}
            className="w-20 min-w-14 text-center"
            inputMode="decimal"
          />
          <Button
            size="sm"
            icon={<Plus />}
            aria-label={`Increase quantity of ${line.item.name}`}
            onClick={() => onQuantityChange(line.quantityMilli + step)}
          />
        </div>
      </td>

      <td className="px-2 py-3 text-right">
        <div className="font-medium text-fg">
          <Money minor={line.unitPriceMinor} />
        </div>
        {priceOverridden ? (
          <div className="text-xs text-warning">Overridden</div>
        ) : (
          priceNote && <div className="text-xs text-fg-muted">{priceNote}</div>
        )}
      </td>

      <td className="px-2 py-3 text-right">
        {lineDiscountMinor > 0 ? (
          <span className="font-medium text-fg">
            -<Money minor={lineDiscountMinor} />
          </span>
        ) : (
          <span className="text-fg-subtle">—</span>
        )}
      </td>

      <td className="px-2 py-3 text-right font-semibold text-fg">
        <Money minor={totalMinor} />
      </td>

      <td className="px-2 py-3 text-right">
        <div className="inline-flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            icon={<SlidersHorizontal />}
            aria-label={`Edit ${line.item.name}`}
            onClick={onEdit}
          />
          <Button
            size="sm"
            variant="ghost"
            icon={<Trash2 />}
            aria-label={`Remove ${line.item.name}`}
            onClick={onRemove}
          />
        </div>
      </td>
    </tr>
  )
}
