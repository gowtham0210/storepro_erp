import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import type {
  CustomerInvoice,
  CustomerReceiptAllocationInput,
  CustomerSummary
} from '@shared/ipc/contract'
import { formatMoney, parseMoney, toDecimalString } from '@shared/money'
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
import { refreshCustomerCredit } from './refresh'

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
  return `rcp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * The repayment shared out over the ticked invoices, oldest first. The last
 * invoice reached may be part-paid; whatever is left stays on account.
 */
export function shareOut(
  amountMinor: number,
  invoices: readonly CustomerInvoice[],
  ticked: ReadonlySet<number>
): CustomerReceiptAllocationInput[] {
  let left = amountMinor
  const allocations: CustomerReceiptAllocationInput[] = []
  for (const invoice of invoices) {
    if (!ticked.has(invoice.saleId) || left <= 0) continue
    const share = Math.min(invoice.outstandingMinor, left)
    allocations.push({ saleId: invoice.saleId, amountMinor: share })
    left -= share
  }
  return allocations
}

/**
 * M17-14: record money a customer pays back, and choose the invoices it
 * settles. Invoices are listed oldest first. Ticking invoices fills in the
 * amount; a smaller amount pays the oldest ticked invoices first, and anything
 * over them stays on account (credit for later invoices).
 */
export function CollectPaymentDialog({
  customer,
  onClose
}: {
  customer: CustomerSummary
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
  const [methodId, setMethodId] = useState('')
  const [receivedOn, setReceivedOn] = useState(today)
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [printReceipt, setPrintReceipt] = useState(true)
  // A4-10: when the A4 printer is the only printer, the receipt prints there.
  const a4 = useInvoicePrinting()
  const receiptOnA4 = a4.enabled && a4.onlyPrinter

  // Real money only: never "On account".
  const methods = useQuery({
    queryKey: ['payments:list-methods'],
    queryFn: () => invoke('payments:list-methods')
  })
  const moneyMethods = (methods.data ?? []).filter((m) => m.active && m.kind !== 'credit')
  const chosenMethodId = methodId || String(moneyMethods[0]?.paymentMethodId ?? '')

  const invoices = useQuery({
    queryKey: ['customers:list-invoices', { customerId: customer.customerId }],
    queryFn: () => invoke('customers:list-invoices', { customerId: customer.customerId })
  })
  const outstanding = useMemo(() => invoices.data ?? [], [invoices.data])

  const amountMinor = useMemo(() => {
    try {
      return amount.trim() === '' ? 0 : parseMoney(amount, currency.minorUnits)
    } catch {
      return 0
    }
  }, [amount, currency.minorUnits])
  const allocations = shareOut(amountMinor, outstanding, ticked)
  const allocatedMinor = allocations.reduce((sum, a) => sum + a.amountMinor, 0)
  const shareOf = new Map(allocations.map((a) => [a.saleId, a.amountMinor]))

  const toggle = (invoice: CustomerInvoice, on: boolean): void => {
    const next = new Set(ticked)
    if (on) next.add(invoice.saleId)
    else next.delete(invoice.saleId)
    setTicked(next)
    // Until an amount is typed, it follows the ticked invoices.
    if (!amountTyped) {
      const total = outstanding
        .filter((i) => next.has(i.saleId))
        .reduce((sum, i) => sum + i.outstandingMinor, 0)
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
    if (!receivedOn) found.receivedOn = 'Enter the date'
    else if (receivedOn > today) found.receivedOn = "The date can't be in the future"
    if (!chosenMethodId) found.paymentMethodId = 'Choose how it was paid'
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      const result = await invoke('customers:record-repayment', {
        requestKey,
        customerId: customer.customerId,
        amountMinor: parsed,
        paymentMethodId: Number(chosenMethodId),
        receivedOn,
        reference: reference.trim() || null,
        note: note.trim() || null,
        ...(allocations.length > 0 ? { allocations } : {})
      })
      toast.success(
        `Repayment ${result.receipt.receiptNumber} of ${formatMoney(parsed, currency)} from ${customer.name} was recorded.`
      )
      await refreshCustomerCredit(queryClient)
      onClose()
      // M17-15: the repayment is saved whatever the printer does.
      if (printReceipt) {
        try {
          await invoke(
            receiptOnA4
              ? 'customers:print-repayment-receipt-a4'
              : 'customers:print-repayment-receipt',
            {
              customerReceiptId: result.receipt.customerReceiptId
            }
          )
        } catch (failure) {
          toast.error(
            `The repayment is saved, but its receipt did not print: ${describeError(failure).message} Print it again from the customer's account.`
          )
        }
      }
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      const simple = Object.fromEntries(
        Object.entries(fields ?? {}).filter(([path]) => !path.startsWith('allocations'))
      )
      if (Object.keys(simple).length > 0) setErrors(simple)
      // An invoice that changed meanwhile: show why, and the fresh list.
      const invoiceProblem = Object.entries(fields ?? {}).find(([path]) =>
        path.startsWith('allocations')
      )?.[1]
      if (invoiceProblem) {
        setError(invoiceProblem)
        await queryClient.invalidateQueries({ queryKey: ['customers:list-invoices'] })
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
      title={`Collect payment from ${customer.name}`}
      description="Record money the customer pays back. Tick the invoices it pays; anything left over stays on account for later invoices."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Record repayment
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
          <legend className="mb-2 font-medium">Invoices to pay</legend>
          {invoices.error ? (
            <Alert tone="danger">{describeError(invoices.error).message}</Alert>
          ) : invoices.data === undefined ? (
            <Spinner label="Loading invoices" />
          ) : outstanding.length === 0 ? (
            <p className="text-fg-muted">
              No unpaid invoices. The repayment will be kept on account as credit.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-md border border-border">
              {outstanding.map((invoice) => {
                const share = shareOf.get(invoice.saleId) ?? 0
                const isTicked = ticked.has(invoice.saleId)
                return (
                  <li key={invoice.saleId} className="flex items-start gap-3 p-2">
                    <input
                      id={`invoice-${invoice.saleId}`}
                      type="checkbox"
                      className="mt-1 size-4"
                      checked={isTicked}
                      onChange={(event) => toggle(invoice, event.target.checked)}
                    />
                    <label htmlFor={`invoice-${invoice.saleId}`} className="min-w-0 flex-1">
                      <span className="font-medium">{invoice.invoiceNumber}</span>{' '}
                      {invoice.overdue && <Badge tone="danger">Overdue</Badge>}
                      <span className="block text-sm text-fg-muted">
                        Sold {formatDate(businessDateOf(invoice.completedAt, timeZone))} · Still
                        owed <Money minor={invoice.outstandingMinor} />
                      </span>
                    </label>
                    <span className="text-right text-sm">
                      {isTicked &&
                        (share === 0 ? (
                          <span className="text-fg-muted">Not covered</span>
                        ) : share < invoice.outstandingMinor ? (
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
          <Field label="Amount received" required error={errors.amountMinor}>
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
          <Field label="Received on" required error={errors.receivedOn}>
            <TextInput
              type="date"
              value={receivedOn}
              max={today}
              onChange={(event) => setReceivedOn(event.target.value)}
            />
          </Field>
          <Field label="Paid by" required error={errors.paymentMethodId}>
            <Select
              value={chosenMethodId}
              onChange={(event) => setMethodId(event.target.value)}
              options={moneyMethods.map((m) => ({
                value: String(m.paymentMethodId),
                label: m.name
              }))}
            />
          </Field>
          <Field
            label="Reference"
            hint="UPI reference or slip number, if any"
            error={errors.reference}
          >
            <TextInput
              value={reference}
              maxLength={100}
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
            checked={printReceipt}
            onChange={(event) => setPrintReceipt(event.target.checked)}
          />
          Print a receipt for the customer
        </label>

        {amountMinor > 0 && (
          <p role="status" className="text-fg-muted">
            {allocatedMinor > 0 ? (
              <>
                Pays <Money minor={allocatedMinor} /> of invoices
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
