import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { CustomerSummary } from '@shared/ipc/contract'
import { formatMoney, parseMoney, toDecimalString } from '@shared/money'
import { useManagerApproval } from '../auth/ManagerApproval'
import { useCan } from '../auth/permissions'
import {
  Alert,
  Button,
  Dialog,
  Field,
  NumberInput,
  RadioGroup,
  Spinner,
  useCurrency,
  useToast
} from '../components/ui'
import { refreshCustomers } from '../customers/CustomerDialog'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError, fieldErrorsFrom } from '../lib/describeError'

/**
 * M17-05: whether a customer may buy on credit, and up to what limit: their
 * own, or the store's default. Changing it needs `credit.override`; anyone
 * else is asked for a manager's approval of this one change.
 */
export function CustomerCreditDialog({
  customer,
  onClose
}: {
  customer: CustomerSummary
  onClose: () => void
}): React.JSX.Element {
  const currency = useCurrency()
  const toast = useToast()
  const queryClient = useQueryClient()
  const withApproval = useManagerApproval()
  const needsApproval = !useCan()('credit.override')
  const settings = useIpcQuery('credit:get-settings')
  const defaultLimit = settings.data?.defaultLimitMinor ?? null

  const [allow, setAllow] = useState(customer.allowCredit)
  const [which, setWhich] = useState(customer.creditLimitMinor === null ? 'default' : 'own')
  const [limit, setLimit] = useState(
    customer.creditLimitMinor === null
      ? ''
      : toDecimalString(customer.creditLimitMinor, currency.minorUnits)
  )
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const useDefault = which === 'default' && defaultLimit !== null

  const save = async (): Promise<void> => {
    setError(null)
    const found: Record<string, string> = {}
    // Stopping credit keeps the limit as it was, ready for next time.
    let creditLimitMinor = customer.creditLimitMinor
    if (allow && useDefault) {
      creditLimitMinor = null
    } else if (allow) {
      try {
        creditLimitMinor = limit.trim() === '' ? 0 : parseMoney(limit, currency.minorUnits)
        if (creditLimitMinor <= 0) found.creditLimitMinor = 'Enter a limit above zero'
      } catch (failure) {
        found.creditLimitMinor =
          failure instanceof RangeError ? failure.message : 'Enter a valid amount'
      }
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setBusy(true)
    try {
      const saved = await withApproval((overrideId) =>
        invoke('customers:set-credit', {
          customerId: customer.customerId,
          allowCredit: allow,
          creditLimitMinor,
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (saved === null) return
      toast.success(
        saved.allowCredit
          ? `${customer.name} can now buy on credit.`
          : `${customer.name} can no longer buy on credit.`
      )
      await refreshCustomers(queryClient)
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
      title={`Credit for ${customer.name}`}
      description="Whether this customer may buy now and pay later, and up to how much they may owe."
      closeOnBackdrop={false}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            Save credit
          </Button>
        </>
      }
    >
      {settings.error ? (
        <Alert tone="danger">{describeError(settings.error).message}</Alert>
      ) : !settings.data ? (
        <Spinner label="Loading" />
      ) : (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
          className="space-y-4"
        >
          {error && <Alert tone="danger">{error}</Alert>}
          <label className="flex items-center gap-2 font-medium">
            <input
              type="checkbox"
              className="size-4"
              checked={allow}
              onChange={(event) => setAllow(event.target.checked)}
            />
            Allow {customer.name} to buy on credit
          </label>
          {allow && (
            <>
              {defaultLimit !== null && (
                <RadioGroup
                  legend="Credit limit"
                  name="credit-limit"
                  value={which}
                  onChange={setWhich}
                  options={[
                    {
                      value: 'default',
                      label: `The store default: ${formatMoney(defaultLimit, currency)}`,
                      description: 'Changes when the default changes in Settings.'
                    },
                    { value: 'own', label: 'A limit of their own' }
                  ]}
                />
              )}
              {!useDefault && (
                <Field
                  label="Credit limit"
                  required
                  hint="The most they may owe. A sale above it needs a manager’s approval."
                  error={errors.creditLimitMinor}
                >
                  <NumberInput
                    value={limit}
                    onValueChange={setLimit}
                    decimals={currency.minorUnits}
                    inputMode="decimal"
                  />
                </Field>
              )}
            </>
          )}
          {needsApproval && (
            <p className="text-sm text-fg-muted">A manager will be asked to approve this change.</p>
          )}
          <button type="submit" hidden />
        </form>
      )}
    </Dialog>
  )
}
