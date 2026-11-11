import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { CustomerOpeningBalance, CustomerSummary } from '@shared/ipc/contract'
import { parseMoney } from '@shared/money'
import { businessDateOf } from '@shared/storeTime'
import {
  Alert,
  Button,
  Dialog,
  Field,
  Money,
  NumberInput,
  RadioGroup,
  Spinner,
  TextInput,
  useCurrency,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { useStoreTimeZone } from '../store/storeContext'
import { refreshCustomers } from '../customers/CustomerDialog'

function formatDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  })
}

/**
 * M17-06: what a customer already owed when the store started recording credit
 * purchases here. Entered once; to correct it, remove it and enter it again.
 */
export function CustomerOpeningBalanceDialog({
  customer,
  onClose
}: {
  customer: CustomerSummary
  onClose: () => void
}): React.JSX.Element {
  const opening = useQuery({
    queryKey: ['customers:get-opening-balance', customer.customerId],
    queryFn: () => invoke('customers:get-opening-balance', { customerId: customer.customerId })
  })

  if (opening.error || opening.data === undefined) {
    return (
      <Dialog
        open
        onClose={onClose}
        title={`Opening balance for ${customer.name}`}
        footer={<Button onClick={onClose}>Close</Button>}
      >
        {opening.error ? (
          <Alert tone="danger">{describeError(opening.error).message}</Alert>
        ) : (
          <Spinner label="Loading" />
        )}
      </Dialog>
    )
  }
  return opening.data ? (
    <RemoveOpeningBalance customer={customer} opening={opening.data} onClose={onClose} />
  ) : (
    <EnterOpeningBalance customer={customer} onClose={onClose} />
  )
}

/** The opening balance itself, and everything that shows the account (the list, the statement). */
function useRefresh(): () => Promise<void> {
  const queryClient = useQueryClient()
  return async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['customers:get-opening-balance'] }),
      refreshCustomers(queryClient)
    ])
  }
}

function EnterOpeningBalance({
  customer,
  onClose
}: {
  customer: CustomerSummary
  onClose: () => void
}): React.JSX.Element {
  const { minorUnits } = useCurrency()
  const timeZone = useStoreTimeZone()
  const toast = useToast()
  const refresh = useRefresh()
  const [amount, setAmount] = useState('')
  const [owedBy, setOwedBy] = useState('customer')
  const [date, setDate] = useState(() => businessDateOf(Date.now(), timeZone))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async (): Promise<void> => {
    setError(null)
    const found: Record<string, string> = {}
    if (!date) found.asOfDate = 'Enter the date'
    let amountMinor = 0
    try {
      amountMinor = amount.trim() === '' ? 0 : parseMoney(amount, minorUnits)
      if (amountMinor <= 0) found.amountMinor = 'Enter an amount above zero'
    } catch (failure) {
      found.amountMinor = failure instanceof RangeError ? failure.message : 'Enter a valid amount'
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      await invoke('customers:set-opening-balance', {
        customerId: customer.customerId,
        amountMinor: owedBy === 'customer' ? amountMinor : -amountMinor,
        asOfDate: date
      })
      toast.success(`The opening balance for ${customer.name} was saved.`)
      await refresh()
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
      title={`Opening balance for ${customer.name}`}
      description="What this customer already owed on the day you started recording credit in StorePro. Leave out sales you have billed here on credit."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Save opening balance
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
        <RadioGroup
          legend="Who owes money?"
          name="owed-by"
          value={owedBy}
          onChange={setOwedBy}
          options={[
            { value: 'customer', label: `${customer.name} owes us` },
            {
              value: 'store',
              label: `We hold credit for ${customer.name}`,
              description: 'For example, an advance they have already paid.'
            }
          ]}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Amount" required error={errors.amountMinor}>
            <NumberInput
              value={amount}
              onValueChange={setAmount}
              decimals={minorUnits}
              inputMode="decimal"
              autoFocus
            />
          </Field>
          <Field label="Owed as of" required error={errors.asOfDate}>
            <TextInput type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
        </div>
        <p className="text-sm text-fg-muted">
          This can be entered once. To correct it later, remove it and enter it again.
        </p>
        <button type="submit" hidden />
      </form>
    </Dialog>
  )
}

function RemoveOpeningBalance({
  customer,
  opening,
  onClose
}: {
  customer: CustomerSummary
  opening: CustomerOpeningBalance
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const refresh = useRefresh()
  const [removing, setRemoving] = useState(false)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | undefined>()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const remove = async (): Promise<void> => {
    setError(null)
    if (reason.trim() === '') {
      setReasonError('Enter a reason')
      return
    }
    setReasonError(undefined)
    setBusy(true)
    try {
      await invoke('customers:reverse-opening-balance', {
        customerId: customer.customerId,
        reason: reason.trim()
      })
      toast.success(`The opening balance for ${customer.name} was removed.`)
      await refresh()
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Opening balance for ${customer.name}`}
      closeOnBackdrop={false}
      footer={
        removing ? (
          <>
            <Button onClick={() => setRemoving(false)}>Keep it</Button>
            <Button variant="danger" loading={busy} onClick={() => void remove()}>
              Remove opening balance
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => setRemoving(true)}>Remove…</Button>
            <Button variant="primary" onClick={onClose}>
              Close
            </Button>
          </>
        )
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <p>
          {opening.amountMinor > 0
            ? `${customer.name} owed us `
            : `We held credit for ${customer.name} `}
          <Money minor={Math.abs(opening.amountMinor)} className="font-semibold" /> as of{' '}
          {formatDate(opening.asOfDate)}.
        </p>
        <p className="text-sm text-fg-muted">Entered by {opening.recordedByName}.</p>
        {removing && (
          <>
            <Alert tone="warning">
              Removing it takes this amount off what is owed. The entry stays in the customer’s
              statement, marked as reversed. You can then enter the right amount.
            </Alert>
            <Field label="Reason" required error={reasonError}>
              <TextInput
                value={reason}
                maxLength={200}
                autoFocus
                onChange={(event) => setReason(event.target.value)}
              />
            </Field>
          </>
        )}
      </div>
    </Dialog>
  )
}
