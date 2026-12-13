import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { SalesDocumentSummary } from '@shared/ipc/contract'
import { formatMoney, parseMoney } from '@shared/money'
import {
  Alert,
  Button,
  Dialog,
  Field,
  NumberInput,
  Select,
  TextInput,
  useCurrency,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError, fieldErrorsFrom } from '../lib/describeError'

function newRequestKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `adv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Phase C, M31-03: money a customer pays before the goods go. It is kept on their account, and the
 * invoice made from the order spends it by taking the payment "On account".
 */
export function AdvanceDialog({
  document,
  onClose
}: {
  document: SalesDocumentSummary
  onClose: () => void
}): React.JSX.Element {
  const currency = useCurrency()
  const toast = useToast()
  const queryClient = useQueryClient()
  const methods = useIpcQuery('payments:list-methods')
  const [requestKey] = useState(newRequestKey)
  const [amount, setAmount] = useState('')
  const [methodId, setMethodId] = useState('')
  const [reference, setReference] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Real money only: the method for "On account" is not one of them.
  const real = (methods.data ?? []).filter((m) => m.active && m.kind !== 'credit')
  const chosen = methodId === '' ? (real[0]?.paymentMethodId ?? null) : Number(methodId)

  const save = async (): Promise<void> => {
    setError(null)
    const amountMinor = (() => {
      try {
        return parseMoney(amount, currency.minorUnits)
      } catch {
        return 0
      }
    })()
    if (amountMinor <= 0) {
      setErrors({ amount: 'Enter an amount above zero' })
      return
    }
    if (chosen === null) {
      setError('Choose how it was paid.')
      return
    }
    setErrors({})
    setBusy(true)
    try {
      await invoke('documents:record-advance', {
        salesDocumentId: document.salesDocumentId,
        requestKey,
        amountMinor,
        paymentMethodId: chosen,
        reference: reference.trim() === '' ? null : reference.trim(),
        note: null
      })
      toast.success(
        `${formatMoney(amountMinor, currency)} was taken in advance for ${document.documentNumber}.`
      )
      await queryClient.invalidateQueries({ queryKey: ['documents:list'] })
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
      onClose={onClose}
      title={`Take an advance for ${document.documentNumber}`}
      description={`${document.customerName ?? 'The customer'} pays now. It is kept on their account, and the invoice for this order uses it.`}
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Take advance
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
        <Field label="Amount" required error={errors.amount ?? errors.amountMinor}>
          <NumberInput
            value={amount}
            onValueChange={setAmount}
            decimals={currency.minorUnits}
            inputMode="decimal"
            autoFocus
          />
        </Field>
        <Field label="Paid by" required>
          <Select
            value={chosen === null ? '' : String(chosen)}
            onChange={(event) => setMethodId(event.target.value)}
            options={real.map((m) => ({ value: String(m.paymentMethodId), label: m.name }))}
          />
        </Field>
        <Field label="Reference" hint="UPI reference, cheque number or the like (optional)">
          <TextInput
            value={reference}
            maxLength={100}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}
