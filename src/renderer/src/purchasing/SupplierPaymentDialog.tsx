import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import type {
  SupplierBill,
  SupplierPaymentAllocationInput,
  SupplierPaymentMethod,
  SupplierSummary
} from '@shared/ipc/contract'
import { formatMoney, parseMoney, toDecimalString } from '@shared/money'
import {
  SUPPLIER_PAYMENT_METHOD_LABELS,
  SUPPLIER_PAYMENT_METHODS
} from '@shared/schemas/purchasing'
import { businessDateOf } from '@shared/storeTime'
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
import { invoke } from '../ipc/client'
import { useInvoicePrinting } from '../printing/invoiceA4'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'
import { refreshSupplierDues } from './refresh'

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

function newRequestKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * The payment shared out over the ticked bills, oldest first. The last bill
 * reached may be part-paid; whatever is left stays on account.
 */
export function shareOut(
  amountMinor: number,
  bills: readonly SupplierBill[],
  ticked: ReadonlySet<number>
): SupplierPaymentAllocationInput[] {
  let left = amountMinor
  const allocations: SupplierPaymentAllocationInput[] = []
  for (const bill of bills) {
    if (!ticked.has(bill.goodsReceiptId) || left <= 0) continue
    const share = Math.min(bill.outstandingMinor, left)
    allocations.push({ goodsReceiptId: bill.goodsReceiptId, amountMinor: share })
    left -= share
  }
  return allocations
}

/**
 * M15-17: record money paid to a supplier, and choose the bills it settles.
 * Bills are listed oldest first. Ticking bills fills in the amount; a
 * smaller amount pays the oldest ticked bills first, and anything over the
 * ticked bills stays on account.
 */
export function SupplierPaymentDialog({
  supplier,
  onClose
}: {
  supplier: SupplierSummary
  onClose: () => void
}): React.JSX.Element {
  const currency = useCurrency()
  const timeZone = useStoreTimeZone()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [requestKey] = useState(newRequestKey)
  const [today] = useState(() => businessDateOf(Date.now(), timeZone))
  const [amount, setAmount] = useState('')
  const [amountTyped, setAmountTyped] = useState(false)
  const [method, setMethod] = useState<SupplierPaymentMethod>('cash')
  const [paidOn, setPaidOn] = useState(today)
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [printVoucher, setPrintVoucher] = useState(true)
  // A4-10: when the A4 printer is the only printer, the voucher prints there.
  const a4 = useInvoicePrinting()
  const voucherOnA4 = a4.enabled && a4.onlyPrinter

  const bills = useQuery({
    queryKey: ['suppliers:list-bills', { supplierId: supplier.supplierId }],
    queryFn: () => invoke('suppliers:list-bills', { supplierId: supplier.supplierId })
  })
  const outstanding = useMemo(() => bills.data ?? [], [bills.data])

  const amountMinor = useMemo(() => {
    try {
      return amount.trim() === '' ? 0 : parseMoney(amount, currency.minorUnits)
    } catch {
      return 0
    }
  }, [amount, currency.minorUnits])
  const allocations = shareOut(amountMinor, outstanding, ticked)
  const allocatedMinor = allocations.reduce((sum, a) => sum + a.amountMinor, 0)
  const shareOf = new Map(allocations.map((a) => [a.goodsReceiptId, a.amountMinor]))

  const toggle = (bill: SupplierBill, on: boolean): void => {
    const next = new Set(ticked)
    if (on) next.add(bill.goodsReceiptId)
    else next.delete(bill.goodsReceiptId)
    setTicked(next)
    // Until an amount is typed, it follows the ticked bills.
    if (!amountTyped) {
      const total = outstanding
        .filter((b) => next.has(b.goodsReceiptId))
        .reduce((sum, b) => sum + b.outstandingMinor, 0)
      setAmount(total === 0 ? '' : toDecimalString(total, currency.minorUnits))
    }
  }

  const save = async (): Promise<void> => {
    setError(null)
    const found: Record<string, string> = {}
    let parsed = 0
    try {
      parsed = amount.trim() === '' ? 0 : parseMoney(amount, currency.minorUnits)
      if (parsed <= 0) found.amountMinor = 'Enter an amount above zero'
    } catch (failure) {
      found.amountMinor = failure instanceof RangeError ? failure.message : 'Enter a valid amount'
    }
    if (!paidOn) found.paidOn = 'Enter the date'
    else if (paidOn > today) found.paidOn = "The date can't be in the future"
    if (method === 'cheque' && reference.trim() === '') found.reference = 'Enter the cheque number'
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      const result = await invoke('suppliers:record-payment', {
        requestKey,
        supplierId: supplier.supplierId,
        amountMinor: parsed,
        method,
        paidOn,
        reference: reference.trim() || null,
        note: note.trim() || null,
        ...(allocations.length > 0 ? { allocations } : {})
      })
      toast.success(
        `Payment ${result.payment.paymentNumber} of ${formatMoney(parsed, currency)} to ${supplier.name} was recorded.`
      )
      await refreshSupplierDues(queryClient)
      onClose()
      // M15-18: the payment is saved whatever the printer does.
      if (printVoucher) {
        try {
          await invoke(
            voucherOnA4 ? 'suppliers:print-payment-voucher-a4' : 'suppliers:print-payment-voucher',
            {
              supplierPaymentId: result.payment.supplierPaymentId
            }
          )
        } catch (failure) {
          toast.error(
            `The payment is saved, but its voucher did not print: ${describeError(failure).message} Print it again from the supplier's statement.`
          )
        }
      }
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      const simple = Object.fromEntries(
        Object.entries(fields ?? {}).filter(([path]) => !path.startsWith('allocations'))
      )
      if (Object.keys(simple).length > 0) setErrors(simple)
      // A bill that changed meanwhile: show why, and the fresh list.
      const billProblem = Object.entries(fields ?? {}).find(([path]) =>
        path.startsWith('allocations')
      )?.[1]
      if (billProblem) {
        setError(billProblem)
        await queryClient.invalidateQueries({ queryKey: ['suppliers:list-bills'] })
      } else if (Object.keys(simple).length === 0) {
        setError(describeError(failure).message)
      }
    } finally {
      setBusy(false)
    }
  }

  const onAccountMinor = amountMinor - allocatedMinor

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={`Pay ${supplier.name}`}
      description="Record money you have paid. Tick the bills it pays; anything left over stays on account for later bills."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Record payment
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

        <fieldset>
          <legend className="mb-2 font-medium">Bills to pay</legend>
          {bills.error ? (
            <Alert tone="danger">{describeError(bills.error).message}</Alert>
          ) : bills.data === undefined ? (
            <Spinner label="Loading bills" />
          ) : outstanding.length === 0 ? (
            <p className="text-fg-muted">
              No unpaid bills. The payment will be kept on account as an advance.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {outstanding.map((bill) => {
                const share = shareOf.get(bill.goodsReceiptId) ?? 0
                const isTicked = ticked.has(bill.goodsReceiptId)
                return (
                  <li key={bill.goodsReceiptId} className="flex items-start gap-3 p-2">
                    <input
                      id={`bill-${bill.goodsReceiptId}`}
                      type="checkbox"
                      className="mt-1 size-4"
                      checked={isTicked}
                      onChange={(event) => toggle(bill, event.target.checked)}
                    />
                    <label htmlFor={`bill-${bill.goodsReceiptId}`} className="min-w-0 flex-1">
                      <span className="font-medium">{bill.receiptNumber}</span>
                      {bill.supplierInvoiceNumber && (
                        <span className="text-fg-muted"> · Bill {bill.supplierInvoiceNumber}</span>
                      )}{' '}
                      {bill.overdue && <Badge tone="danger">Overdue</Badge>}
                      <span className="block text-sm text-fg-muted">
                        Received {formatDate(businessDateOf(bill.postedAt, timeZone))}
                        {bill.dueDate && ` · Due ${formatDate(bill.dueDate)}`} · Still owed{' '}
                        <Money minor={bill.outstandingMinor} />
                        {bill.gstNotIncluded && (
                          <>
                            {' '}
                            · <span>GST not included</span>
                          </>
                        )}
                      </span>
                    </label>
                    <span className="text-right text-sm">
                      {isTicked &&
                        (share === 0 ? (
                          <span className="text-fg-muted">Not covered</span>
                        ) : share < bill.outstandingMinor ? (
                          <>
                            <Money minor={share} />
                            <span className="block text-fg-muted">part</span>
                          </>
                        ) : (
                          <Money minor={share} />
                        ))}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Amount paid" required error={errors.amountMinor}>
            <NumberInput
              value={amount}
              onValueChange={(value) => {
                setAmount(value)
                setAmountTyped(value.trim() !== '')
              }}
              decimals={currency.minorUnits}
              inputMode="decimal"
            />
          </Field>
          <Field label="Paid on" required error={errors.paidOn}>
            <TextInput
              type="date"
              value={paidOn}
              max={today}
              onChange={(event) => setPaidOn(event.target.value)}
            />
          </Field>
          <Field label="Paid by" required>
            <Select
              value={method}
              onChange={(event) => setMethod(event.target.value as SupplierPaymentMethod)}
              options={SUPPLIER_PAYMENT_METHODS.map((value) => ({
                value,
                label: SUPPLIER_PAYMENT_METHOD_LABELS[value]
              }))}
            />
          </Field>
          <Field
            label={method === 'cheque' ? 'Cheque number' : 'Reference'}
            required={method === 'cheque'}
            hint={method === 'cheque' ? undefined : 'UPI or bank reference, if any'}
            error={errors.reference}
          >
            <TextInput
              value={reference}
              maxLength={60}
              onChange={(event) => setReference(event.target.value)}
            />
          </Field>
        </div>
        <Field label="Note" error={errors.note}>
          <TextInput
            value={note}
            maxLength={200}
            onChange={(event) => setNote(event.target.value)}
          />
        </Field>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4"
            checked={printVoucher}
            onChange={(event) => setPrintVoucher(event.target.checked)}
          />
          Print a payment voucher for the supplier to sign
        </label>

        {amountMinor > 0 && (
          <p role="status" className="text-fg-muted">
            {allocatedMinor > 0 ? (
              <>
                Pays <Money minor={allocatedMinor} /> of bills
                {onAccountMinor > 0 && (
                  <>
                    {' '}
                    and keeps <Money minor={onAccountMinor} /> on account
                  </>
                )}
                .
              </>
            ) : (
              <>
                All <Money minor={amountMinor} /> stays on account.
              </>
            )}
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
