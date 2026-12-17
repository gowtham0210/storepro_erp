import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, PackageCheck, Tag, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type {
  GoodsReceiptDetail,
  PurchaseLineDetail,
  PurchaseOrderDetail
} from '@shared/ipc/contract'
import { multiplyByQuantity, parseMoney, toDecimalString } from '@shared/money'
import { MAX_PURCHASE_ROUND_OFF_MINOR, purchaseBillTotals } from '@shared/purchaseBill'
import { formatStoreTime } from '@shared/storeTime'
import { useCan } from '../auth/permissions'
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
  useConfirm,
  useCurrency,
  useToast,
  type Column
} from '../components/ui'
import { ReceiptSerialsSection, type SerialLineInfo } from '../electronics/ReceiptSerialsSection'
import {
  buildReceiptSerials,
  imeiWarningsFrom,
  parseSerialText,
  serialErrorsByLine
} from '../electronics/serialEntry'
import { invoke } from '../ipc/client'
import { PrintLabelsDialog } from '../printing/PrintLabelsDialog'
import { SupplierPicker } from './SupplierPicker'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { useEnabledModules, useStore, useStoreTimeZone } from '../store/storeContext'
import { useIpcQuery } from '../ipc/hooks'
import {
  draftBillTotals,
  draftTotal,
  ItemPicker,
  LineEditor,
  newDraftLine,
  parseLines,
  QuantityWithPack,
  withServerLineErrors,
  type DraftLine
} from './LineEditor'
import { labelsForReceipt } from './receiptLabels'
import { refreshPurchases } from './refresh'
import { RECEIPT_STATUS } from './status'

type ParsedRoundOff = { ok: true; minor: number } | { ok: false; message: string }

function parseRoundOff(text: string, minorUnits: number): ParsedRoundOff {
  const trimmed = text.trim()
  if (trimmed === '') return { ok: true, minor: 0 }
  if (trimmed === '-' || trimmed === '.' || trimmed === '-.') {
    return { ok: false, message: 'Enter a valid round-off, for example -0.40' }
  }
  const normalised = trimmed.startsWith('-.')
    ? `-0${trimmed.slice(1)}`
    : trimmed.startsWith('.')
      ? `0${trimmed}`
      : trimmed
  try {
    return { ok: true, minor: parseMoney(normalised, minorUnits) }
  } catch {
    return { ok: false, message: 'Enter a valid round-off, for example -0.40' }
  }
}

function CostUpdateOption({
  checked,
  onChange
}: {
  checked: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  return (
    <label className="flex items-start gap-2 text-base">
      <input
        type="checkbox"
        className="mt-1 size-4"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        Update each item&apos;s cost price to what was paid
        <span className="block text-sm text-fg-muted">
          Changes the cost price on the product, which profit reports use. Selling prices stay as
          they are.
        </span>
      </span>
    </label>
  )
}

/**
 * M15-03, M15-04: record goods arriving, against an order or as a direct
 * purchase. Saved as a draft it changes nothing; posting adds the goods to stock.
 */
export function GoodsReceiptDialog({
  receipt,
  order,
  onClose,
  onSaved
}: {
  /** A draft being changed. */
  receipt?: GoodsReceiptDetail | undefined
  /** The order the goods are for, when receiving against one. */
  order?: PurchaseOrderDetail | undefined
  onClose: () => void
  onSaved: (saved: GoodsReceiptDetail) => void
}): React.JSX.Element {
  const can = useCan()
  const { minorUnits } = useCurrency()
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  // A store that charges GST also records the GST its suppliers charged, for tax credit.
  const store = useStore()
  const takesGst = store.countryCode === 'IN' && Boolean(store.taxRegistrationNumber)
  const taxClasses = useIpcQuery('tax:list-classes')
  const taxRates = new Map((taxClasses.data ?? []).map((t) => [t.taxClassId, t.rateBp]))
  const suppliers = useQuery({
    queryKey: ['suppliers:list', 'active-for-documents'],
    queryFn: () => invoke('suppliers:list', { status: 'active', limit: 200 })
  })

  const purchaseOrderId = receipt?.purchaseOrderId ?? order?.purchaseOrderId ?? null
  const orderNumber = receipt?.orderNumber ?? order?.orderNumber ?? null
  const [supplierId, setSupplierId] = useState(
    String(receipt?.supplierId ?? order?.supplierId ?? '')
  )
  const [billNumber, setBillNumber] = useState(receipt?.supplierInvoiceNumber ?? '')
  const [billDate, setBillDate] = useState(receipt?.supplierInvoiceDate ?? '')
  const [roundOffText, setRoundOffText] = useState(() =>
    receipt && receipt.roundOffMinor !== 0 ? toDecimalString(receipt.roundOffMinor, minorUnits) : ''
  )
  const [updateCosts, setUpdateCosts] = useState(false)
  const [lines, setLines] = useState<DraftLine[]>(() => {
    if (receipt) {
      return receipt.lines.map((l) =>
        newDraftLine(
          l,
          minorUnits,
          l.quantityMilli,
          l.unitCostMinor,
          takesGst ? (l.gstRateBp ?? null) : undefined
        )
      )
    }
    return (order?.lines ?? [])
      .filter((l) => l.outstandingMilli > 0)
      .map((l) =>
        newDraftLine(
          l,
          minorUnits,
          l.outstandingMilli,
          l.unitCostMinor,
          takesGst ? (l.gstRateBp ?? null) : undefined
        )
      )
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'draft' | 'post' | null>(null)

  // M25-04: with Electronics on, lines of a tracked item need one serial number per unit.
  const electronics = useEnabledModules().includes('electronics')
  const variantIds = lines.map((l) => l.variantId)
  const tracked = useQuery({
    queryKey: ['serials:tracked-variants', variantIds],
    queryFn: () => invoke('serials:tracked-variants', { variantIds }),
    enabled: electronics && variantIds.length > 0
  })
  const [serialTexts, setSerialTexts] = useState<Record<number, string>>({})
  const [serialReason, setSerialReason] = useState('')
  const [serialErrors, setSerialErrors] = useState<Record<number, string>>({})
  const serialLines: SerialLineInfo[] = lines.flatMap((l, index) =>
    tracked.data?.includes(l.variantId)
      ? [
          {
            lineNumber: index + 1,
            variantId: l.variantId,
            name: l.name,
            units: Math.max(0, Math.round(Number(l.quantityText) || 0))
          }
        ]
      : []
  )

  const save = async (post: boolean, confirmImeiWarnings = false): Promise<void> => {
    setError(null)
    setErrors({})
    setSerialErrors({})
    if (!supplierId) {
      setErrors({ supplierId: 'Choose a supplier' })
      return
    }
    if (lines.length === 0) {
      setError('Add at least one item.')
      return
    }
    const parsed = parseLines(lines, minorUnits)
    if (!parsed.ok) {
      setLines(parsed.lines)
      return
    }
    const parsedRoundOff = takesGst
      ? parseRoundOff(roundOffText, minorUnits)
      : { ok: true as const, minor: 0 }
    if (!parsedRoundOff.ok) {
      setErrors({ roundOffMinor: parsedRoundOff.message })
      return
    }
    if (takesGst) {
      if (
        parsedRoundOff.minor < -MAX_PURCHASE_ROUND_OFF_MINOR ||
        parsedRoundOff.minor > MAX_PURCHASE_ROUND_OFF_MINOR
      ) {
        setErrors({ roundOffMinor: 'Round-off can be at most 10.00 either way' })
        return
      }
      const submitTotals = purchaseBillTotals(
        parsed.lines.map((l) => ({
          goodsMinor: multiplyByQuantity(l.unitCostMinor, l.quantityMilli),
          rateBp: l.gstRateBp ?? null
        })),
        parsedRoundOff.minor
      )
      if (submitTotals.totalMinor < 0) {
        setErrors({ roundOffMinor: "Round-off can't make the bill total negative" })
        return
      }
    }
    if (
      post &&
      !(await confirm({
        title: 'Add these goods to stock?',
        description: `${lines.length} ${lines.length === 1 ? 'item' : 'items'} will be added to stock now. A posted receipt cannot be edited or deleted; correct a mistake with a stock adjustment.`,
        confirmLabel: 'Add to stock'
      }))
    ) {
      return
    }
    // Counts are checked before anything is sent; the main process checks everything again.
    const serialLinesToSend = post ? serialLines : []
    const typed = Object.fromEntries(
      serialLinesToSend.map((l) => [l.lineNumber, serialTexts[l.variantId] ?? ''])
    )
    const wrong = serialLinesToSend.filter(
      (l) => parseSerialText(typed[l.lineNumber] ?? '').length !== l.units
    )
    if (wrong.length > 0) {
      setSerialErrors(
        Object.fromEntries(
          wrong.map((l) => {
            const n = parseSerialText(typed[l.lineNumber] ?? '').length
            return [
              l.lineNumber,
              `${l.units} ${l.units === 1 ? 'device needs' : 'devices need'} ${l.units} serial ${l.units === 1 ? 'number' : 'numbers'}, but ${n} ${n === 1 ? 'was' : 'were'} entered`
            ]
          })
        )
      )
      return
    }
    const serials = buildReceiptSerials(
      typed,
      serialLinesToSend.map((l) => l.lineNumber),
      { placeholderReason: serialReason, confirmImeiWarnings }
    )
    setBusy(post ? 'post' : 'draft')
    try {
      const saved = await invoke('purchases:save-receipt', {
        ...(receipt ? { goodsReceiptId: receipt.goodsReceiptId } : {}),
        supplierId: Number(supplierId),
        purchaseOrderId,
        supplierInvoiceNumber: billNumber.trim() === '' ? null : billNumber.trim(),
        supplierInvoiceDate: billDate === '' ? null : billDate,
        lines: parsed.lines,
        ...(takesGst ? { roundOffMinor: parsedRoundOff.minor } : {}),
        post,
        updateCosts: post && updateCosts,
        ...(serials ? { serials } : {})
      })
      toast.success(
        post
          ? `${saved.receiptNumber} was posted and the goods are in stock.`
          : `${saved.receiptNumber} was saved as a draft.`
      )
      await refreshPurchases(queryClient)
      onSaved(saved)
    } catch (failure) {
      const warnings = imeiWarningsFrom(failure)
      if (warnings && !confirmImeiWarnings) {
        setBusy(null)
        const keep = await confirm({
          title: 'Keep these IMEI numbers?',
          description: `${warnings.join('. ')}. They may have been typed wrongly. Keep them only if you have checked the numbers on the devices.`,
          confirmLabel: 'Keep and post'
        })
        if (keep) await save(post, true)
        return
      }
      setLines(withServerLineErrors(lines, failure))
      const bySerialLine = serialErrorsByLine(failure)
      setSerialErrors(bySerialLine)
      const fields = fieldErrorsFrom(failure) ?? {}
      const own = Object.fromEntries(
        Object.entries(fields).filter(([k]) => !k.startsWith('lines.') && !k.startsWith('serials.'))
      )
      setErrors(own)
      const shown = Object.keys(own).length > 0 || Object.keys(bySerialLine).length > 0
      setError(shown ? null : describeError(failure).message)
    } finally {
      setBusy(null)
    }
  }

  const parsedRoundOff = parseRoundOff(roundOffText, minorUnits)
  const billTotals = draftBillTotals(
    lines,
    minorUnits,
    parsedRoundOff.ok ? parsedRoundOff.minor : 0
  )
  const total = draftTotal(lines, minorUnits)
  const title = receipt
    ? `Edit receipt ${receipt.receiptNumber}`
    : order
      ? `Receive goods for ${order.orderNumber}`
      : 'Receive goods without an order'

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={title}
      description="Enter what actually arrived and what you paid. Saved as a draft nothing changes; posting adds the goods to stock."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            loading={busy === 'draft'}
            disabled={busy !== null}
            onClick={() => void save(false)}
          >
            Save draft
          </Button>
          <Button
            variant="primary"
            icon={<PackageCheck />}
            loading={busy === 'post'}
            disabled={busy !== null}
            onClick={() => void save(true)}
          >
            Post and add to stock
          </Button>
        </>
      }
    >
      {suppliers.error ? (
        <Alert tone="danger">{describeError(suppliers.error).message}</Alert>
      ) : !suppliers.data ? (
        <Spinner label="Loading" />
      ) : (
        <div className="space-y-5">
          {error && <Alert tone="danger">{error}</Alert>}
          {orderNumber && (
            <Alert tone="info">
              Against order {orderNumber}. Items you leave off stay outstanding on the order.
            </Alert>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Supplier" required error={errors.supplierId}>
              {purchaseOrderId === null ? (
                <SupplierPicker
                  value={supplierId}
                  onChange={setSupplierId}
                  suppliers={suppliers.data.items}
                />
              ) : (
                <TextInput readOnly value={receipt?.supplierName ?? order?.supplierName ?? ''} />
              )}
            </Field>
            <Field
              label="Supplier bill number"
              hint="Optional"
              error={errors.supplierInvoiceNumber}
            >
              <TextInput
                value={billNumber}
                maxLength={40}
                onChange={(event) => setBillNumber(event.target.value)}
              />
            </Field>
            <Field label="Supplier bill date" hint="Optional" error={errors.supplierInvoiceDate}>
              <TextInput
                type="date"
                value={billDate}
                onChange={(event) => setBillDate(event.target.value)}
              />
            </Field>
          </div>
          {purchaseOrderId === null && (
            <ItemPicker
              allowNew
              excluded={new Set(lines.map((l) => l.variantId))}
              onPick={(item) =>
                setLines((current) => [
                  ...current,
                  newDraftLine(
                    item,
                    minorUnits,
                    undefined,
                    undefined,
                    takesGst ? (taxRates.get(item.taxClassId) ?? null) : undefined
                  )
                ])
              }
            />
          )}
          <LineEditor lines={lines} onChange={setLines} showGst={takesGst} />
          <ReceiptSerialsSection
            lines={serialLines}
            texts={serialTexts}
            onText={(variantId, text) => setSerialTexts((c) => ({ ...c, [variantId]: text }))}
            reason={serialReason}
            onReason={setSerialReason}
            errors={serialErrors}
          />
          {serialLines.length > 0 && (
            <Alert tone="info">
              Serial numbers are saved when you post. A draft keeps none, so enter them again before
              posting.
            </Alert>
          )}
          {lines.length > 0 &&
            (takesGst ? (
              <div className="ml-auto w-full max-w-sm space-y-2">
                <dl className="space-y-1 text-base">
                  <div className="flex justify-between gap-4">
                    <dt className="text-fg-muted">Goods</dt>
                    <dd>
                      <Money minor={billTotals.goodsMinor} />
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-fg-muted">GST</dt>
                    <dd>
                      <Money minor={billTotals.gstMinor} />
                    </dd>
                  </div>
                </dl>
                <Field
                  label="Round-off"
                  hint="To match the supplier's bill, for example -0.40"
                  error={errors.roundOffMinor}
                >
                  <NumberInput
                    value={roundOffText}
                    onValueChange={(value) => {
                      setRoundOffText(value)
                      setErrors((current) => {
                        if (!current.roundOffMinor) return current
                        const { roundOffMinor: _, ...rest } = current
                        return rest
                      })
                    }}
                    decimals={minorUnits}
                    allowNegative
                    inputMode="decimal"
                  />
                </Field>
                {billTotals.gstMissingLines > 0 && (
                  <p className="text-right text-sm text-fg-muted">
                    GST % missing on {billTotals.gstMissingLines}{' '}
                    {billTotals.gstMissingLines === 1 ? 'line' : 'lines'}
                  </p>
                )}
                <div className="flex items-baseline justify-between gap-4 border-t border-border-subtle pt-2 text-lg">
                  <span className="font-medium">Bill total</span>
                  <Money minor={billTotals.totalMinor} className="font-semibold" />
                </div>
              </div>
            ) : (
              <p className="text-right text-lg">
                Receipt total <Money minor={total} className="font-semibold" />
              </p>
            ))}
          {can('product.manage') && (
            <CostUpdateOption checked={updateCosts} onChange={setUpdateCosts} />
          )}
        </div>
      )}
    </Dialog>
  )
}

/** M15-06: one receipt, with posting and deleting for a draft. */
export function GoodsReceiptDetailDialog({
  goodsReceiptId,
  onClose,
  onEdit,
  onOpenOrder
}: {
  goodsReceiptId: number
  onClose: () => void
  onEdit: (receipt: GoodsReceiptDetail) => void
  onOpenOrder: (purchaseOrderId: number) => void
}): React.JSX.Element {
  const can = useCan()
  const store = useStore()
  const takesGst = store.countryCode === 'IN' && Boolean(store.taxRegistrationNumber)
  const timeZone = useStoreTimeZone()
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [updateCosts, setUpdateCosts] = useState(false)
  const [printLabelsOpen, setPrintLabelsOpen] = useState(false)
  const detail = useQuery({
    queryKey: ['purchases:get-receipt', { goodsReceiptId }],
    queryFn: () => invoke('purchases:get-receipt', { goodsReceiptId })
  })
  const receipt = detail.data
  // M25-04: a draft with devices needs their serial numbers, which are entered when editing.
  const electronics = useEnabledModules().includes('electronics')
  const trackedLines = useQuery({
    queryKey: ['serials:tracked-variants', receipt?.lines.map((l) => l.variantId) ?? []],
    queryFn: () =>
      invoke('serials:tracked-variants', {
        variantIds: receipt?.lines.map((l) => l.variantId) ?? []
      }),
    enabled: electronics && receipt?.status === 'draft' && receipt.lines.length > 0
  })
  const needsSerials = (trackedLines.data?.length ?? 0) > 0

  const post = async (r: GoodsReceiptDetail): Promise<void> => {
    if (needsSerials) {
      onEdit(r)
      return
    }
    if (
      !(await confirm({
        title: `Add ${r.receiptNumber} to stock?`,
        description:
          'The goods are added to stock now. A posted receipt cannot be edited or deleted; correct a mistake with a stock adjustment.',
        confirmLabel: 'Add to stock'
      }))
    ) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await invoke('purchases:post-receipt', { goodsReceiptId, updateCosts })
      toast.success(`${r.receiptNumber} was posted and the goods are in stock.`)
      await refreshPurchases(queryClient)
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (r: GoodsReceiptDetail): Promise<void> => {
    if (
      !(await confirm({
        title: `Delete draft ${r.receiptNumber}?`,
        description: 'The draft is removed. Nothing was added to stock. This cannot be undone.',
        confirmLabel: 'Delete draft',
        tone: 'danger'
      }))
    ) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await invoke('purchases:delete-receipt', { goodsReceiptId })
      toast.success(`Draft ${r.receiptNumber} was deleted.`)
      await refreshPurchases(queryClient)
      onClose()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  const columns: Column<PurchaseLineDetail>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: (l) => (
        <div>
          <span className="font-medium">{l.name}</span>
          <div className="text-sm text-fg-muted">{l.sku}</div>
        </div>
      )
    },
    {
      id: 'qty',
      header: 'Quantity',
      align: 'right',
      cell: (l) => <QuantityWithPack milli={l.quantityMilli} unit={l.unitCode} pack={l.pack} />
    },
    {
      id: 'cost',
      header: 'Cost each',
      align: 'right',
      cell: (l) => <Money minor={l.unitCostMinor} />
    },
    {
      id: 'total',
      header: takesGst ? 'Before GST' : 'Total',
      align: 'right',
      cell: (l) => <Money minor={l.totalMinor} />
    },
    ...(takesGst
      ? [
          {
            id: 'gstRate',
            header: 'GST %',
            align: 'right' as const,
            cell: (l: PurchaseLineDetail) =>
              l.gstRateBp === undefined || l.gstRateBp === null ? (
                <span className="text-fg-muted">–</span>
              ) : (
                <span className="tabular">{`${l.gstRateBp / 100}%`}</span>
              )
          },
          {
            id: 'gst',
            header: 'GST',
            align: 'right' as const,
            cell: (l: PurchaseLineDetail) => <Money minor={l.gstMinor ?? 0} />
          }
        ]
      : [])
  ]

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        size="lg"
        title={receipt ? `Receipt ${receipt.receiptNumber}` : 'Goods receipt'}
        footer={
          receipt && receipt.status === 'draft' && can('purchase.manage') ? (
            <>
              <Button onClick={onClose}>Close window</Button>
              <Button
                variant="danger"
                icon={<Trash2 />}
                disabled={busy}
                onClick={() => void remove(receipt)}
              >
                Delete draft
              </Button>
              <Button icon={<Pencil />} disabled={busy} onClick={() => onEdit(receipt)}>
                Edit
              </Button>
              <Button
                variant="primary"
                icon={<PackageCheck />}
                loading={busy}
                onClick={() => void post(receipt)}
              >
                {needsSerials ? 'Enter serial numbers and post' : 'Post and add to stock'}
              </Button>
            </>
          ) : receipt && receipt.status === 'posted' && can('product.view') ? (
            <>
              <Button onClick={onClose}>Close window</Button>
              <Button icon={<Tag />} onClick={() => setPrintLabelsOpen(true)}>
                Print labels
              </Button>
            </>
          ) : undefined
        }
      >
        {detail.error ? (
          <Alert tone="danger">{describeError(detail.error).message}</Alert>
        ) : !receipt ? (
          <Spinner label="Loading" />
        ) : (
          <div className="space-y-5">
            {error && <Alert tone="danger">{error}</Alert>}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              <div>
                <dt className="text-sm text-fg-muted">Supplier</dt>
                <dd className="font-medium">{receipt.supplierName}</dd>
              </div>
              <div>
                <dt className="text-sm text-fg-muted">Status</dt>
                <dd>
                  <Badge tone={RECEIPT_STATUS[receipt.status].tone}>
                    {RECEIPT_STATUS[receipt.status].label}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="text-sm text-fg-muted">Order</dt>
                <dd>
                  {receipt.purchaseOrderId !== null && receipt.orderNumber ? (
                    <button
                      type="button"
                      className="font-mono font-semibold text-accent-fg underline"
                      onClick={() => onOpenOrder(receipt.purchaseOrderId as number)}
                    >
                      {receipt.orderNumber}
                    </button>
                  ) : (
                    <span className="text-fg-muted">Direct purchase</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-fg-muted">Supplier bill</dt>
                <dd>
                  {receipt.supplierInvoiceNumber ?? <span className="text-fg-muted">–</span>}
                  {receipt.supplierInvoiceDate && ` · ${receipt.supplierInvoiceDate}`}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-fg-muted">Entered by</dt>
                <dd>
                  {receipt.createdByName} · {formatStoreTime(receipt.createdAt, timeZone)}
                </dd>
              </div>
              {receipt.postedAt !== null && (
                <div>
                  <dt className="text-sm text-fg-muted">Posted</dt>
                  <dd>
                    {receipt.postedByName} · {formatStoreTime(receipt.postedAt, timeZone)}
                  </dd>
                </div>
              )}
              {receipt.paymentDueDate !== null && (
                <div>
                  <dt className="text-sm text-fg-muted">Payment due</dt>
                  <dd className="tabular">{receipt.paymentDueDate}</dd>
                </div>
              )}
            </dl>
            <DataTable
              caption={`Items on receipt ${receipt.receiptNumber}`}
              columns={columns}
              rows={receipt.lines}
              getRowId={(l) => l.variantId}
              density="compact"
            />
            {takesGst ? (
              <div className="ml-auto w-full max-w-sm space-y-2">
                <dl className="space-y-1 text-base">
                  <div className="flex justify-between gap-4">
                    <dt className="text-fg-muted">Goods</dt>
                    <dd>
                      <Money minor={receipt.goodsMinor} />
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-fg-muted">GST</dt>
                    <dd>
                      <Money minor={receipt.gstMinor} />
                    </dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-fg-muted">Round-off</dt>
                    <dd>
                      <Money minor={receipt.roundOffMinor} />
                    </dd>
                  </div>
                </dl>
                {receipt.gstNotIncluded && (
                  <p className="text-right text-sm text-fg-muted">
                    GST not included. This bill was received before StorePro added GST to supplier
                    bills.
                  </p>
                )}
                {!receipt.gstNotIncluded && receipt.gstMissingLines > 0 && (
                  <p className="text-right text-sm text-fg-muted">
                    GST % missing on {receipt.gstMissingLines}{' '}
                    {receipt.gstMissingLines === 1 ? 'line' : 'lines'}
                  </p>
                )}
                <div className="flex items-baseline justify-between gap-4 border-t border-border-subtle pt-2 text-lg">
                  <span className="font-medium">Bill total</span>
                  <Money minor={receipt.totalMinor} className="font-semibold" />
                </div>
              </div>
            ) : (
              <p className="text-right text-lg">
                Receipt total <Money minor={receipt.totalMinor} className="font-semibold" />
              </p>
            )}
            {receipt.status === 'draft' && can('purchase.manage') && can('product.manage') && (
              <CostUpdateOption checked={updateCosts} onChange={setUpdateCosts} />
            )}
          </div>
        )}
      </Dialog>
      {receipt && printLabelsOpen && (
        <PrintLabelsDialog
          title={`Print labels · ${receipt.receiptNumber}`}
          items={labelsForReceipt(receipt.lines)}
          onClose={() => setPrintLabelsOpen(false)}
        />
      )}
    </>
  )
}
