import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Printer, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type {
  ItemLookup,
  NoInvoiceReturnDetail,
  NoInvoiceReturnListItem
} from '@shared/ipc/contract'
import { formatMoney, parseMoney, toDecimalString } from '@shared/money'
import { parseQuantity } from '@shared/quantity'
import {
  catalogueReturnCredit,
  RETURN_DISPOSITION_LABELS,
  RETURN_DISPOSITIONS,
  type ReturnDisposition
} from '@shared/returns'
import { formatStoreTime } from '@shared/storeTime'
import { useManagerApproval } from '../auth/ManagerApproval'
import {
  Alert,
  Badge,
  Button,
  DataTable,
  Dialog,
  Field,
  Money,
  NumberInput,
  Quantity,
  Select,
  Spinner,
  TextInput,
  useCurrency,
  useToast,
  type Column
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { CreditNotePreviewSection, useCreditNoteA4 } from '../printing/creditNoteA4'
import { useInvoicePrinting } from '../printing/invoiceA4'
import { useStoreTimeZone } from '../store/storeContext'
import { ItemPicker } from '../purchasing/LineEditor'
import { ReasonSelect, REASON_REQUIRED } from './ReasonSelect'
import { refreshReturns } from './refresh'

const DISPOSITION_OPTIONS = RETURN_DISPOSITIONS.map((d) => ({
  value: d,
  label: RETURN_DISPOSITION_LABELS[d]
}))

interface Row {
  key: number
  item: ItemLookup
  quantityText: string
  disposition: ReturnDisposition
  /** M16-14: why it is coming back; chosen for every line. */
  reasonCode: string
  /** Null until changed: the catalogue price times the quantity is used. */
  creditText: string | null
}

/**
 * M16-12: take goods back with no invoice. Choose each product by hand, say
 * why, and refund the catalogue price or an amount entered instead. Off until
 * the owner sets a limit; a cashier is asked for a manager's approval.
 */
export function NewNoInvoiceReturnDialog({
  onClose,
  onDone
}: {
  onClose: () => void
  onDone: (made: NoInvoiceReturnDetail) => void
}): React.JSX.Element {
  const { minorUnits, currencyCode } = useCurrency()
  const currency = useMemo(() => ({ currencyCode, minorUnits }), [currencyCode, minorUnits])
  const queryClient = useQueryClient()
  const toast = useToast()
  const withApproval = useManagerApproval()
  const policy = useQuery({
    queryKey: ['returns:get-policy'],
    queryFn: () => invoke('returns:get-policy')
  })
  const methods = useQuery({
    queryKey: ['payments:list-methods'],
    queryFn: () => invoke('payments:list-methods')
  })
  const customers = useQuery({
    queryKey: ['customers:list', 'no-invoice-return'],
    queryFn: () => invoke('customers:list', { status: 'active', limit: 200 })
  })

  const nextKey = useRef(1)
  const [rows, setRows] = useState<Row[]>([])
  const [customerId, setCustomerId] = useState('')
  const [reason, setReason] = useState('')
  const [methodId, setMethodId] = useState('')
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [reasonMissing, setReasonMissing] = useState(false)

  const limit = policy.data?.noInvoiceLimitMinor ?? null
  const creditMethod = (methods.data ?? []).find((m) => m.kind === 'credit' && m.active)
  const choices = (methods.data ?? []).filter((m) => m.active && m.kind !== 'credit')
  const methodChoices = [
    ...choices.map((m) => ({ value: String(m.paymentMethodId), label: m.name })),
    ...(customerId !== '' && creditMethod
      ? [{ value: String(creditMethod.paymentMethodId), label: 'Store credit (on account)' }]
      : [])
  ]
  const chosenMethodId = methodChoices.some((m) => m.value === methodId)
    ? methodId
    : (methodChoices[0]?.value ?? '')
  const chosenKind = (methods.data ?? []).find(
    (m) => String(m.paymentMethodId) === chosenMethodId
  )?.kind

  // Each row's quantity and credit, using the same catalogue calculation as the main process.
  const analysed = rows.map((row) => {
    let quantityMilli: number | null = null
    let quantityError: string | null = null
    if (row.quantityText.trim() !== '') {
      try {
        quantityMilli = parseQuantity(row.quantityText, {
          allowsFraction: row.item.allowsFraction
        })
      } catch (failure) {
        quantityError = failure instanceof RangeError ? failure.message : 'Enter a quantity'
      }
    }
    const catalogueMinor =
      quantityMilli === null
        ? null
        : catalogueReturnCredit(quantityMilli, row.item.sellingPriceMinor)
    let creditMinor = catalogueMinor
    let creditError: string | null = null
    if (row.creditText !== null) {
      try {
        creditMinor = row.creditText.trim() === '' ? null : parseMoney(row.creditText, minorUnits)
      } catch {
        creditMinor = null
        creditError = 'Enter an amount, like 120.50'
      }
    }
    return { row, quantityMilli, quantityError, catalogueMinor, creditMinor, creditError }
  })
  const totalMinor = analysed.reduce((sum, a) => sum + (a.creditMinor ?? 0), 0)
  const overLimit = limit !== null && totalMinor > limit

  const update = (key: number, patch: Partial<Row>): void => {
    setFieldErrors({})
    setRows((current) => current.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  const submit = async (): Promise<void> => {
    setError(null)
    setFieldErrors({})
    if (rows.length === 0) {
      setError('Choose at least one item that is coming back.')
      return
    }
    if (
      analysed.some(
        (a) => a.quantityMilli === null || a.quantityError || a.creditError || !a.creditMinor
      )
    ) {
      setError('Enter a quantity and an amount for every item.')
      return
    }
    if (rows.some((r) => r.reasonCode === '')) {
      setReasonMissing(true)
      setError('Choose why each item is coming back.')
      return
    }
    if (reason.trim() === '') {
      setFieldErrors({ reason: 'Enter the reason' })
      return
    }
    if (overLimit) {
      setError(
        `This return is worth ${formatMoney(totalMinor, currency)}, over the ${formatMoney(limit, currency)} limit.`
      )
      return
    }
    setSaving(true)
    try {
      const made = await withApproval((overrideId) =>
        invoke('returns:create-no-invoice', {
          customerId: customerId === '' ? null : Number(customerId),
          reason: reason.trim(),
          lines: analysed.map((a) => ({
            variantId: a.row.item.variantId,
            quantityMilli: a.quantityMilli ?? 0,
            disposition: a.row.disposition,
            creditMinor: a.creditMinor ?? 0,
            returnReasonCode: a.row.reasonCode
          })),
          refunds: [
            {
              paymentMethodId: Number(chosenMethodId),
              amountMinor: totalMinor,
              ...(chosenKind === 'upi' && reference.trim() !== ''
                ? { reference: reference.trim() }
                : {})
            }
          ],
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (!made) return
      toast.success(`Return ${made.returnNumber} was recorded.`)
      await refreshReturns(queryClient)
      await queryClient.invalidateQueries({ queryKey: ['returns:list-no-invoice'] })
      onDone(made)
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      if (fields && Object.keys(fields).length > 0) setFieldErrors(fields)
      setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  const off = policy.data && limit === null
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Return without an invoice"
      description="For goods brought back with no bill. A manager must approve, and the reason is recorded."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {policy.data && !off && (
            <Button
              variant="primary"
              loading={saving}
              disabled={rows.length === 0}
              onClick={() => void submit()}
            >
              Record return and refund
            </Button>
          )}
        </>
      }
    >
      {policy.isPending ? (
        <Spinner label="Loading" />
      ) : off ? (
        <Alert tone="warning" title="Returns without an invoice are switched off">
          The owner turns them on by setting a limit in Settings → Returns.
        </Alert>
      ) : (
        <div className="space-y-5">
          {error && <Alert tone="danger">{error}</Alert>}
          <p className="text-sm text-fg-muted">
            Most that can be refunded on one return: {formatMoney(limit ?? 0, currency)}. No tax is
            recorded, because there is no invoice to take it from.
          </p>
          <ItemPicker
            excluded={new Set(rows.map((r) => r.item.variantId))}
            label="Add an item coming back"
            onPick={(item) =>
              setRows((current) => [
                ...current,
                {
                  key: nextKey.current++,
                  item,
                  quantityText: item.allowsFraction ? '' : '1',
                  disposition: 'restock',
                  reasonCode: '',
                  creditText: null
                }
              ])
            }
          />
          {analysed.map(({ row, quantityError, catalogueMinor, creditMinor, creditError }) => (
            <div key={row.key} className="space-y-2 rounded-md border border-border-subtle p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium">{row.item.name}</div>
                  <div className="text-sm text-fg-muted">
                    Catalogue price {formatMoney(row.item.sellingPriceMinor, currency)} per{' '}
                    {row.item.unitCode}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Trash2 />}
                  aria-label={`Remove ${row.item.name}`}
                  onClick={() => setRows((current) => current.filter((r) => r.key !== row.key))}
                />
              </div>
              <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4">
                <Field label={`Quantity returned (${row.item.unitCode})`} error={quantityError}>
                  <NumberInput
                    value={row.quantityText}
                    onValueChange={(value) => update(row.key, { quantityText: value })}
                    decimals={row.item.allowsFraction ? 3 : 0}
                    inputMode="decimal"
                    aria-label={`Quantity of ${row.item.name} to return`}
                  />
                </Field>
                <Field label="The goods">
                  <Select
                    value={row.disposition}
                    onChange={(event) =>
                      update(row.key, { disposition: event.target.value as ReturnDisposition })
                    }
                    options={DISPOSITION_OPTIONS}
                    aria-label={`What happens to ${row.item.name}`}
                  />
                </Field>
                <ReasonSelect
                  value={row.reasonCode}
                  itemName={row.item.name}
                  onChange={(code) => update(row.key, { reasonCode: code })}
                  error={reasonMissing && row.reasonCode === '' ? REASON_REQUIRED : undefined}
                />
                <Field
                  label="Amount credited"
                  error={creditError}
                  hint={
                    creditMinor !== null &&
                    catalogueMinor !== null &&
                    creditMinor !== catalogueMinor
                      ? `Catalogue price would be ${formatMoney(catalogueMinor, currency)}`
                      : undefined
                  }
                >
                  <NumberInput
                    value={
                      row.creditText ??
                      (catalogueMinor === null ? '' : toDecimalString(catalogueMinor, minorUnits))
                    }
                    onValueChange={(value) => update(row.key, { creditText: value })}
                    decimals={minorUnits}
                    inputMode="decimal"
                    aria-label={`Amount credited for ${row.item.name}`}
                  />
                </Field>
              </div>
            </div>
          ))}

          <Field label="Reason" required error={fieldErrors.reason} hint="Why there is no invoice">
            <TextInput
              value={reason}
              maxLength={200}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <Field
            label="Customer"
            hint="Optional. Needed only to refund as store credit."
            error={fieldErrors.customerId}
          >
            <Select
              value={customerId}
              onChange={(event) => setCustomerId(event.target.value)}
              placeholder="No customer"
              options={(customers.data?.items ?? []).map((c) => ({
                value: String(c.customerId),
                label: c.name
              }))}
              aria-label="Customer"
            />
          </Field>

          <section
            aria-label="Refund"
            className="space-y-3 rounded-md border border-border-subtle p-3"
          >
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="font-medium">Refund to the customer</h3>
              <p className="text-lg" role="status">
                Due <Money minor={totalMinor} className="font-semibold" />
              </p>
            </div>
            {overLimit && (
              <Alert tone="danger">
                Over the {formatMoney(limit ?? 0, currency)} limit for returns without an invoice.
              </Alert>
            )}
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2">
              <Field label="Refund by" error={fieldErrors.refunds}>
                <Select
                  value={chosenMethodId}
                  onChange={(event) => setMethodId(event.target.value)}
                  options={methodChoices}
                  aria-label="Refund method"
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
          </section>
        </div>
      )}
    </Dialog>
  )
}

/** M16-12: one return without an invoice, with a button to print its receipt. */
export function NoInvoiceReturnDetailDialog({
  noInvoiceReturnId,
  justCreated = false,
  onClose
}: {
  noInvoiceReturnId: number
  justCreated?: boolean
  onClose: () => void
}): React.JSX.Element {
  const timeZone = useStoreTimeZone()
  const toast = useToast()
  const withApproval = useManagerApproval()
  const [printing, setPrinting] = useState(false)
  const [printedOriginal, setPrintedOriginal] = useState(false)
  const [printError, setPrintError] = useState<string | null>(null)
  const detail = useQuery({
    queryKey: ['returns:get-no-invoice', { noInvoiceReturnId }],
    queryFn: () => invoke('returns:get-no-invoice', { noInvoiceReturnId })
  })
  const ret = detail.data
  const asReprint = !(justCreated && !printedOriginal)
  // A4-08: with the A4 printer on there is a credit note on A4; as the only printer it is the only one.
  const a4 = useInvoicePrinting()
  const receiptsOff = a4.enabled && a4.onlyPrinter
  const note = useCreditNoteA4({
    target: { noInvoiceReturnId },
    returnNumber: ret?.returnNumber,
    asReprint,
    onOriginalPrinted: () => setPrintedOriginal(true)
  })

  const print = async (): Promise<void> => {
    if (!ret) return
    setPrintError(null)
    setPrinting(true)
    try {
      const result = await withApproval((overrideId) =>
        invoke('returns:print-no-invoice-receipt', {
          noInvoiceReturnId,
          isReprint: asReprint,
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (!result) return
      if (!asReprint) setPrintedOriginal(true)
      toast.success(
        asReprint ? `Reprinted ${ret.returnNumber} (Duplicate).` : `Printed ${ret.returnNumber}.`
      )
    } catch (failure) {
      setPrintError(
        `The return is saved, but the receipt did not print. ${describeError(failure).message}`
      )
    } finally {
      setPrinting(false)
    }
  }

  const columns: Column<NoInvoiceReturnDetail['lines'][number]>[] = [
    {
      id: 'item',
      header: 'Item',
      cell: (l) => (
        <div>
          <span className="font-medium">{l.description}</span>
          <div className="text-sm text-fg-muted">{l.sku}</div>
        </div>
      )
    },
    {
      id: 'qty',
      header: 'Returned',
      align: 'right',
      cell: (l) => <Quantity milli={l.quantityMilli} unit={l.unitCode} />
    },
    {
      id: 'goods',
      header: 'The goods',
      cell: (l) => (
        <Badge tone={l.disposition === 'restock' ? 'success' : 'warning'}>
          {RETURN_DISPOSITION_LABELS[l.disposition]}
        </Badge>
      )
    },
    {
      id: 'why',
      header: 'Why',
      cell: (l) => l.returnReasonName ?? <span className="text-fg-muted">Not recorded</span>
    },
    {
      id: 'credit',
      header: 'Credited',
      align: 'right',
      cell: (l) => (
        <div>
          <Money minor={l.creditMinor} className="font-medium" />
          {l.priceEntered && <div className="text-sm text-fg-muted">Amount entered</div>}
        </div>
      )
    }
  ]

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={ret ? `Return ${ret.returnNumber}` : 'Return'}
      description="Taken without an invoice."
      footer={
        <>
          <Button onClick={onClose}>Close window</Button>
          {!receiptsOff && (
            <Button
              variant="primary"
              icon={<Printer />}
              loading={printing}
              disabled={!ret}
              onClick={() => void print()}
            >
              {asReprint ? 'Reprint receipt' : 'Print receipt'}
            </Button>
          )}
          {a4.enabled && (
            <Button
              variant={receiptsOff ? 'primary' : 'secondary'}
              icon={<Printer />}
              loading={note.printing}
              disabled={!ret}
              onClick={() => void note.print()}
            >
              {receiptsOff
                ? asReprint
                  ? 'Reprint'
                  : 'Print'
                : asReprint
                  ? 'Reprint A4 credit note'
                  : 'Print A4 credit note'}
            </Button>
          )}
          {a4.enabled && (
            <Button
              variant="secondary"
              loading={note.savingPdf}
              disabled={!ret}
              aria-label="Save credit note as PDF"
              onClick={() => void note.savePdf()}
            >
              Save as PDF
            </Button>
          )}
        </>
      }
    >
      {detail.error ? (
        <Alert tone="danger">{describeError(detail.error).message}</Alert>
      ) : !ret ? (
        <Spinner label="Loading" />
      ) : (
        <div className="space-y-4">
          {justCreated && <Alert tone="success" title="Return recorded" />}
          {printError && !receiptsOff && <Alert tone="danger">{printError}</Alert>}
          {note.error && <Alert tone="danger">{note.error}</Alert>}
          <p className="text-sm text-fg-muted">
            {formatStoreTime(ret.returnedAt, timeZone)} · handled by {ret.processedByName}
            {ret.customerName ? ` · ${ret.customerName}` : ''}
          </p>
          <p>
            <span className="font-medium">Reason:</span> {ret.reason}
          </p>
          <DataTable
            caption="Items returned"
            columns={columns}
            rows={ret.lines}
            getRowId={(l) => l.noInvoiceReturnItemId}
            density="compact"
          />
          <ul aria-label="Refunds" className="space-y-1">
            {ret.refunds.map((refund, index) => (
              <li key={index} className="flex justify-between">
                <span>
                  {refund.kind === 'credit'
                    ? 'Credited to account'
                    : `Refunded: ${refund.methodName}${refund.reference ? ` (${refund.reference})` : ''}`}
                </span>
                <Money minor={refund.amountMinor} className="font-medium" />
              </li>
            ))}
          </ul>
          <p className="text-lg">
            Total refund <Money minor={ret.refundDueMinor} className="font-semibold" />
          </p>
          {a4.enabled && <CreditNotePreviewSection state={note} />}
        </div>
      )}
    </Dialog>
  )
}

/** M16-12: past returns without an invoice, shown under the returns on invoices. */
export function NoInvoiceReturnsTable({
  search,
  onOpen
}: {
  search: string
  onOpen: (noInvoiceReturnId: number) => void
}): React.JSX.Element | null {
  const timeZone = useStoreTimeZone()
  const filter = { ...(search ? { search } : {}), limit: 25 }
  const list = useQuery({
    queryKey: ['returns:list-no-invoice', filter],
    queryFn: () => invoke('returns:list-no-invoice', filter)
  })
  if (!list.data || list.data.items.length === 0) return null
  const columns: Column<NoInvoiceReturnListItem>[] = [
    {
      id: 'number',
      header: 'Return #',
      cell: (r) => <span className="font-mono font-semibold">{r.returnNumber}</span>
    },
    {
      id: 'date',
      header: 'Date',
      cell: (r) => <span className="text-fg-muted">{formatStoreTime(r.returnedAt, timeZone)}</span>
    },
    {
      id: 'customer',
      header: 'Customer',
      cell: (r) => r.customerName ?? <span className="text-fg-muted">Walk-in</span>
    },
    { id: 'reason', header: 'Reason', cell: (r) => r.reason },
    { id: 'items', header: 'Lines', align: 'right', cell: (r) => r.itemCount },
    {
      id: 'refund',
      header: 'Refunded',
      align: 'right',
      cell: (r) => <Money minor={r.refundDueMinor} className="font-medium" />
    }
  ]
  return (
    <div className="space-y-2">
      <h3 className="font-medium">Returns without an invoice</h3>
      <DataTable
        caption="Returns without an invoice"
        columns={columns}
        rows={list.data.items}
        getRowId={(r) => r.noInvoiceReturnId}
        density="compact"
        onRowActivate={(r) => onOpen(r.noInvoiceReturnId)}
      />
    </div>
  )
}
