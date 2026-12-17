import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { SupplierReturnableLine, SupplierSummary } from '@shared/ipc/contract'
import { formatMoney, parseMoney } from '@shared/money'
import { packPiecesText } from '@shared/packs'
import { supplierReturnCredits, type SupplierReturnCreditLine } from '@shared/purchaseBill'
import { formatQuantity, parseQuantity } from '@shared/quantity'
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
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { useStore, useStoreTimeZone } from '../store/storeContext'
import { refreshSupplierReturns } from './refresh'

function newRequestKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `ret-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** The reasons a shop gives for sending goods back. "Other" needs a note. */
export const RETURN_REASONS = [
  'Damaged goods',
  'Expired or near expiry',
  'Wrong item sent',
  'Quality problem',
  'Other'
] as const

const GST_NOTE =
  'What you owe goes down by the goods and their GST. For your GST return, ask your accountant how to report this.'
const CREDIT_NOTE_GST_NOTE =
  'Enter the whole amount, GST included. For your GST return, ask your accountant how to report this.'

/**
 * M15-13: send goods back to a supplier. Pick the quantities from the supplier's received
 * bills; stock goes down and what you owe goes down by what the goods cost on the bill.
 */
export function SendGoodsBackDialog({
  supplier,
  onClose
}: {
  supplier: SupplierSummary
  onClose: () => void
}): React.JSX.Element {
  const currency = useCurrency()
  const store = useStore()
  const chargesGst = store.countryCode === 'IN' && Boolean(store.taxRegistrationNumber)
  const timeZone = useStoreTimeZone()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [requestKey] = useState(newRequestKey)
  const [today] = useState(() => businessDateOf(Date.now(), timeZone))
  const [returnedOn, setReturnedOn] = useState(today)
  const [bill, setBill] = useState('')
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  /** Devices ticked for each line that tracks serial numbers (M15-21). */
  const [picked, setPicked] = useState<Record<number, number[]>>({})
  const [reason, setReason] = useState<string>(RETURN_REASONS[0])
  const [note, setNote] = useState('')
  const [supplierReference, setSupplierReference] = useState('')
  const [settle, setSettle] = useState(true)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const lines = useQuery({
    queryKey: ['suppliers:list-returnable', { supplierId: supplier.supplierId }],
    queryFn: () => invoke('suppliers:list-returnable', { supplierId: supplier.supplierId })
  })
  const returnable = useMemo(
    () => (lines.data ?? []).filter((line) => line.returnableMilli > 0),
    [lines.data]
  )
  const bills = useMemo(() => {
    const seen = new Map<number, string>()
    for (const line of returnable) {
      if (!seen.has(line.goodsReceiptId)) {
        seen.set(
          line.goodsReceiptId,
          line.supplierInvoiceNumber
            ? `${line.receiptNumber} · Bill ${line.supplierInvoiceNumber}`
            : line.receiptNumber
        )
      }
    }
    return [...seen.entries()]
  }, [returnable])
  const shown =
    bill === '' ? returnable : returnable.filter((l) => String(l.goodsReceiptId) === bill)

  /** The quantity typed for a line: null if empty, an Error message if it can't be used. */
  const read = (line: SupplierReturnableLine): { milli: number } | { error: string } | null => {
    if (line.devices !== null) {
      const count = picked[line.goodsReceiptItemId]?.length ?? 0
      return count === 0 ? null : { milli: count * 1000 }
    }
    const text = quantities[line.goodsReceiptItemId]?.trim() ?? ''
    if (text === '') return null
    try {
      const milli = parseQuantity(text, { allowsFraction: line.allowsFraction })
      if (milli > line.returnableMilli) {
        return {
          error: `Only ${formatQuantity(line.returnableMilli)} ${line.unitCode} can go back`
        }
      }
      return { milli }
    } catch (failure) {
      return { error: failure instanceof RangeError ? failure.message : 'Enter a valid quantity' }
    }
  }

  const chosen = returnable.flatMap((line) => {
    const value = read(line)
    if (!value || !('milli' in value)) return []
    const left = line.receivedMilli - line.returnedMilli
    return value.milli <= left ? [{ line, milli: value.milli }] : []
  })
  const previewByItem = new Map<number, SupplierReturnCreditLine>()
  if (chosen.length > 0) {
    const byBill = new Map<number, SupplierReturnableLine[]>()
    for (const line of lines.data ?? []) {
      const list = byBill.get(line.goodsReceiptId) ?? []
      list.push(line)
      byBill.set(line.goodsReceiptId, list)
    }
    const chosenByBill = new Map<number, Map<number, number>>()
    for (const { line, milli } of chosen) {
      const map = chosenByBill.get(line.goodsReceiptId) ?? new Map<number, number>()
      map.set(line.goodsReceiptItemId, milli)
      chosenByBill.set(line.goodsReceiptId, map)
    }
    for (const [goodsReceiptId, billChosen] of chosenByBill) {
      const billLines = byBill.get(goodsReceiptId) ?? []
      const first = billLines[0]
      if (!first) continue
      try {
        const credits = supplierReturnCredits(
          {
            totalMinor: first.billTotalMinor,
            includesGst: first.billIncludesGst,
            creditedMinor: first.billCreditedMinor,
            lines: billLines
          },
          billChosen
        )
        for (const credit of credits) {
          previewByItem.set(credit.goodsReceiptItemId, credit)
        }
      } catch {
        // Invalid or inconsistent draft input produces no preview rather than breaking typing.
      }
    }
  }
  const totalMinor = [...previewByItem.values()].reduce((sum, c) => sum + c.creditMinor, 0)
  const totalGstMinor = [...previewByItem.values()].reduce((sum, c) => sum + c.gstMinor, 0)

  const linePreview = (preview: SupplierReturnCreditLine | undefined): React.JSX.Element | null =>
    preview === undefined ? null : (
      <>
        <Money minor={preview.creditMinor} />
        {chargesGst && preview.gstMinor > 0 && (
          <span className="block text-sm text-fg-muted tabular">
            includes GST {formatMoney(preview.gstMinor, currency)}
          </span>
        )}
      </>
    )

  const save = async (): Promise<void> => {
    setError(null)
    const found: Record<string, string> = {}
    if (!returnedOn) found.returnedOn = 'Enter the date'
    else if (returnedOn > today) found.returnedOn = "The date can't be in the future"
    if (reason === 'Other' && note.trim() === '') found.note = 'Say why the goods are going back'
    for (const line of returnable) {
      const value = read(line)
      if (value && 'error' in value) found[`qty-${line.goodsReceiptItemId}`] = value.error
    }
    if (chosen.length === 0 && Object.keys(found).length === 0) {
      setError('Enter how many of each item are going back.')
      return
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      const result = await invoke('suppliers:record-return', {
        requestKey,
        supplierId: supplier.supplierId,
        returnedOn,
        reason,
        note: note.trim() || null,
        supplierReference: supplierReference.trim() || null,
        items: chosen.map(({ line, milli }) => ({
          goodsReceiptItemId: line.goodsReceiptItemId,
          quantityMilli: milli,
          ...(line.devices !== null ? { serialUnitIds: picked[line.goodsReceiptItemId] ?? [] } : {})
        })),
        settleAgainstBills: settle
      })
      toast.success(
        `Return ${result.creditNote.creditNoteNumber} of ${formatMoney(result.creditNote.totalMinor, currency)} to ${supplier.name} was recorded. Stock and what you owe were updated.`
      )
      await refreshSupplierReturns(queryClient)
      onClose()
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      const quantityProblem = Object.entries(fields ?? {}).find(([path]) =>
        path.startsWith('items')
      )?.[1]
      if (quantityProblem) {
        setError(quantityProblem)
        // Stock or the bill changed meanwhile: show the fresh figures.
        await queryClient.invalidateQueries({ queryKey: ['suppliers:list-returnable'] })
      } else if (fields && Object.keys(fields).length > 0) {
        setErrors(fields)
      } else {
        setError(describeError(failure).message)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      size="lg"
      onClose={onClose}
      title={`Send goods back to ${supplier.name}`}
      description="Choose what is going back. It leaves your stock, and what you owe goes down by what it cost on the bill."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Record return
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
          <legend className="mb-2 font-medium">Goods to send back</legend>
          {lines.error ? (
            <Alert tone="danger">{describeError(lines.error).message}</Alert>
          ) : lines.data === undefined ? (
            <Spinner label="Loading received bills" />
          ) : returnable.length === 0 ? (
            <p className="text-fg-muted">
              Nothing can go back. Goods can only be sent back from a received bill, and only what
              is still in stock.
            </p>
          ) : (
            <>
              {bills.length > 1 && (
                <Field label="Show goods from">
                  <Select
                    value={bill}
                    onChange={(event) => setBill(event.target.value)}
                    options={[
                      { value: '', label: 'All received bills' },
                      ...bills.map(([id, label]) => ({ value: String(id), label }))
                    ]}
                  />
                </Field>
              )}
              <ul className="mt-2 divide-y divide-border rounded-md border border-border">
                {shown.map((line) => {
                  const value = read(line)
                  const preview = previewByItem.get(line.goodsReceiptItemId)
                  const fieldError = errors[`qty-${line.goodsReceiptItemId}`]
                  const inputId = `qty-${line.goodsReceiptItemId}`
                  const unit = line.pack ? ` ${line.unitCode}` : ''
                  return (
                    <li key={line.goodsReceiptItemId} className="flex items-start gap-3 p-2">
                      <label
                        htmlFor={line.devices !== null ? undefined : inputId}
                        className="min-w-0 flex-1"
                      >
                        <span className="font-medium">{line.name}</span>
                        <span className="text-fg-muted"> · {line.receiptNumber}</span>
                        <span className="block text-sm text-fg-muted">
                          Received {formatQuantity(line.receivedMilli)}
                          {unit}
                          {line.returnedMilli > 0 &&
                            ` · Already sent back ${formatQuantity(line.returnedMilli)}${unit}`}
                          {line.onHandMilli !== null &&
                            ` · In stock ${formatQuantity(line.onHandMilli)}${unit}`}{' '}
                          · <Money minor={line.unitCostMinor} /> each
                        </span>
                        {chargesGst && !line.billIncludesGst && (line.gstRateBp ?? 0) > 0 && (
                          <span className="block text-sm text-fg-muted">
                            GST not included in this bill
                          </span>
                        )}
                        {fieldError && (
                          <span role="alert" className="block text-sm text-danger">
                            {fieldError}
                          </span>
                        )}
                      </label>
                      {line.devices !== null ? (
                        <span className="flex items-start gap-2">
                          <fieldset className="min-w-48">
                            <legend className="sr-only">
                              Devices of {line.name} to send back from {line.receiptNumber}
                            </legend>
                            {line.devices.map((device) => {
                              const ticked = (picked[line.goodsReceiptItemId] ?? []).includes(
                                device.serialUnitId
                              )
                              return (
                                <label
                                  key={device.serialUnitId}
                                  className="flex items-center gap-2 py-0.5"
                                >
                                  <input
                                    type="checkbox"
                                    className="size-4"
                                    checked={ticked}
                                    onChange={(event) => {
                                      const now = picked[line.goodsReceiptItemId] ?? []
                                      setPicked({
                                        ...picked,
                                        [line.goodsReceiptItemId]: event.target.checked
                                          ? [...now, device.serialUnitId]
                                          : now.filter((id) => id !== device.serialUnitId)
                                      })
                                    }}
                                  />
                                  <span className="font-mono text-sm">{device.serialPrimary}</span>
                                  {device.serialSecondary && (
                                    <span className="font-mono text-sm text-fg-muted">
                                      {device.serialSecondary}
                                    </span>
                                  )}
                                  {device.status === 'FAULTY' && (
                                    <Badge tone="warning">Faulty</Badge>
                                  )}
                                </label>
                              )
                            })}
                          </fieldset>
                          <span className="w-36 shrink-0 text-right text-sm">
                            {linePreview(preview)}
                          </span>
                        </span>
                      ) : (
                        <span className="flex items-center gap-2">
                          {line.pack && value && 'milli' in value && (
                            <span className="whitespace-nowrap text-sm text-fg-muted">
                              {packPiecesText(value.milli, line.pack)}
                            </span>
                          )}
                          <input
                            id={inputId}
                            aria-label={`Quantity of ${line.name} to send back from ${line.receiptNumber}`}
                            className="w-24 rounded-md border border-border bg-surface px-2 py-1 text-right"
                            inputMode={line.allowsFraction ? 'decimal' : 'numeric'}
                            value={quantities[line.goodsReceiptItemId] ?? ''}
                            placeholder={`up to ${formatQuantity(line.returnableMilli)}`}
                            onChange={(event) =>
                              setQuantities({
                                ...quantities,
                                [line.goodsReceiptItemId]: event.target.value
                              })
                            }
                          />
                          <span className="w-36 shrink-0 text-right text-sm">
                            {linePreview(preview)}
                          </span>
                        </span>
                      )}
                    </li>
                  )
                })}
              </ul>
            </>
          )}
        </fieldset>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Why are they going back?" required>
            <Select
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              options={RETURN_REASONS.map((value) => ({ value, label: value }))}
            />
          </Field>
          <Field label="Sent back on" required error={errors.returnedOn}>
            <TextInput
              type="date"
              value={returnedOn}
              max={today}
              onChange={(event) => setReturnedOn(event.target.value)}
            />
          </Field>
          <Field
            label="Note"
            required={reason === 'Other'}
            error={errors.note}
            hint={reason === 'Other' ? undefined : 'Anything the supplier should know'}
          >
            <TextInput
              value={note}
              maxLength={150}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
          <Field
            label="Supplier’s credit note number"
            hint="If they have already sent one"
            error={errors.supplierReference}
          >
            <TextInput
              value={supplierReference}
              maxLength={60}
              onChange={(event) => setSupplierReference(event.target.value)}
            />
          </Field>
        </div>

        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4"
            checked={settle}
            onChange={(event) => setSettle(event.target.checked)}
          />
          Take it off the bills these goods came from
        </label>

        {totalMinor > 0 && (
          <p role="status" className="text-fg-muted">
            Lowers what you owe {supplier.name} by <Money minor={totalMinor} />
            {chargesGst && totalGstMinor > 0 && (
              <span> (includes GST {formatMoney(totalGstMinor, currency)})</span>
            )}
            .
          </p>
        )}
        {chargesGst && <p className="text-sm text-fg-muted">{GST_NOTE}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

interface NoteLine {
  key: number
  description: string
  amount: string
}

/**
 * M15-14: a credit from the supplier with no goods going back, such as a rate difference
 * or a discount. It lowers what you owe and never touches stock.
 */
export function SupplierCreditNoteDialog({
  supplier,
  onClose
}: {
  supplier: SupplierSummary
  onClose: () => void
}): React.JSX.Element {
  const currency = useCurrency()
  const store = useStore()
  const chargesGst = store.countryCode === 'IN' && Boolean(store.taxRegistrationNumber)
  const timeZone = useStoreTimeZone()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [requestKey] = useState(newRequestKey)
  const [today] = useState(() => businessDateOf(Date.now(), timeZone))
  const [issuedOn, setIssuedOn] = useState(today)
  const [supplierReference, setSupplierReference] = useState('')
  const [reason, setReason] = useState('')
  const [lines, setLines] = useState<NoteLine[]>([{ key: 1, description: '', amount: '' }])
  const [nextKey, setNextKey] = useState(2)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const amountOf = (line: NoteLine): number | null => {
    if (line.amount.trim() === '') return null
    try {
      return parseMoney(line.amount, currency.minorUnits)
    } catch {
      return null
    }
  }
  const totalMinor = lines.reduce((sum, line) => sum + (amountOf(line) ?? 0), 0)

  const update = (key: number, change: Partial<NoteLine>): void =>
    setLines(lines.map((line) => (line.key === key ? { ...line, ...change } : line)))

  const save = async (): Promise<void> => {
    setError(null)
    const found: Record<string, string> = {}
    if (!issuedOn) found.issuedOn = 'Enter the date'
    else if (issuedOn > today) found.issuedOn = "The date can't be in the future"
    if (reason.trim() === '') found.reason = 'Enter the reason for the credit'
    const parsed: { description: string; amountMinor: number }[] = []
    lines.forEach((line, index) => {
      const amountMinor = amountOf(line)
      if (line.description.trim() === '') found[`line-${index}-description`] = 'Enter a description'
      if (amountMinor === null || amountMinor <= 0) {
        found[`line-${index}-amount`] = 'Enter an amount above zero'
      }
      if (line.description.trim() !== '' && amountMinor !== null && amountMinor > 0) {
        parsed.push({ description: line.description.trim(), amountMinor })
      }
    })
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      const result = await invoke('suppliers:record-credit-note', {
        requestKey,
        supplierId: supplier.supplierId,
        issuedOn,
        supplierReference: supplierReference.trim() || null,
        reason: reason.trim(),
        lines: parsed
      })
      toast.success(
        `Credit note ${result.creditNote.creditNoteNumber} of ${formatMoney(result.creditNote.totalMinor, currency)} from ${supplier.name} was recorded.`
      )
      await refreshSupplierReturns(queryClient)
      onClose()
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      if (fields && Object.keys(fields).length > 0) setErrors(fields)
      else setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      size="md"
      onClose={onClose}
      title={`Credit note from ${supplier.name}`}
      description="Record a credit the supplier has given you where no goods are going back, such as a rate difference or a discount."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Record credit note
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Reason" required error={errors.reason} hint="For example, rate difference">
            <TextInput
              value={reason}
              maxLength={150}
              autoFocus
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <Field label="Date" required error={errors.issuedOn}>
            <TextInput
              type="date"
              value={issuedOn}
              max={today}
              onChange={(event) => setIssuedOn(event.target.value)}
            />
          </Field>
          <Field
            label="Supplier’s credit note number"
            hint="If they sent one"
            error={errors.supplierReference}
          >
            <TextInput
              value={supplierReference}
              maxLength={60}
              onChange={(event) => setSupplierReference(event.target.value)}
            />
          </Field>
        </div>

        <fieldset className="space-y-2">
          <legend className="font-medium">What the credit is for</legend>
          {lines.map((line, index) => (
            <div key={line.key} className="grid grid-cols-[1fr_9rem_auto] items-start gap-2">
              <Field label={`Description ${index + 1}`} error={errors[`line-${index}-description`]}>
                <TextInput
                  value={line.description}
                  maxLength={120}
                  onChange={(event) => update(line.key, { description: event.target.value })}
                />
              </Field>
              <Field label={`Amount ${index + 1}`} error={errors[`line-${index}-amount`]}>
                <NumberInput
                  value={line.amount}
                  onValueChange={(value) => update(line.key, { amount: value })}
                  decimals={currency.minorUnits}
                  inputMode="decimal"
                />
              </Field>
              {lines.length > 1 && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="mt-7"
                  icon={<Trash2 />}
                  aria-label={`Remove line ${index + 1}`}
                  onClick={() => setLines(lines.filter((l) => l.key !== line.key))}
                />
              )}
            </div>
          ))}
          <Button
            size="sm"
            icon={<Plus />}
            onClick={() => {
              setLines([...lines, { key: nextKey, description: '', amount: '' }])
              setNextKey(nextKey + 1)
            }}
          >
            Add another line
          </Button>
        </fieldset>

        {totalMinor > 0 && (
          <p role="status" className="text-fg-muted">
            Lowers what you owe {supplier.name} by <Money minor={totalMinor} />.
          </p>
        )}
        {chargesGst && <p className="text-sm text-fg-muted">{CREDIT_NOTE_GST_NOTE}</p>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
