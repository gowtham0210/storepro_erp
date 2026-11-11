import { useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useState } from 'react'
import type { CreditSettings } from '@shared/ipc/contract'
import { parseMoney, toDecimalString } from '@shared/money'
import { MAX_OVERDUE_DAYS } from '@shared/schemas/credit'
import {
  Alert,
  Button,
  Card,
  Field,
  NumberInput,
  Spinner,
  useCurrency,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError, fieldErrorsFrom } from '../lib/describeError'

/**
 * M17-05: the store-wide credit settings: the limit for customers allowed
 * credit who have no limit of their own, and when money owed counts as overdue.
 */
export function CreditSettingsSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const settings = useIpcQuery('credit:get-settings')
  return (
    <Card title="Customer credit">
      <p className="mb-4 text-fg-muted">
        Customers can buy on credit only once you allow it for each one, in Customers. These apply
        to all of them.
      </p>
      {settings.error ? (
        <Alert tone="danger">{describeError(settings.error).message}</Alert>
      ) : !settings.data ? (
        <Spinner label="Loading" />
      ) : (
        <CreditSettingsForm settings={settings.data} canEdit={canEdit} />
      )}
    </Card>
  )
}

function CreditSettingsForm({
  settings,
  canEdit
}: {
  settings: CreditSettings
  canEdit: boolean
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const { minorUnits } = useCurrency()
  const initial = {
    limit:
      settings.defaultLimitMinor === null
        ? ''
        : toDecimalString(settings.defaultLimitMinor, minorUnits),
    days: String(settings.overdueDays)
  }
  const [limit, setLimit] = useState(initial.limit)
  const [days, setDays] = useState(initial.days)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const changed = limit !== initial.limit || days !== initial.days

  const save = async (): Promise<void> => {
    const found: Record<string, string> = {}
    let defaultLimitMinor: number | null = null
    try {
      defaultLimitMinor = limit.trim() === '' ? null : parseMoney(limit, minorUnits)
      if (defaultLimitMinor !== null && defaultLimitMinor <= 0) {
        found.defaultLimitMinor = 'Enter a limit above zero, or leave it empty'
      }
    } catch (failure) {
      found.defaultLimitMinor =
        failure instanceof RangeError ? failure.message : 'Enter a valid amount'
    }
    const overdueDays = Number(days)
    if (!Number.isInteger(overdueDays) || overdueDays < 1 || overdueDays > MAX_OVERDUE_DAYS) {
      found.overdueDays = `Enter a whole number of days from 1 to ${MAX_OVERDUE_DAYS}`
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      const saved = await invoke('credit:set-settings', { defaultLimitMinor, overdueDays })
      queryClient.setQueryData(['credit:get-settings'], saved)
      await queryClient.invalidateQueries({ queryKey: ['customers:list'] })
      toast.success('Credit settings saved.')
    } catch (failure) {
      const fields = fieldErrorsFrom(failure)
      if (fields && Object.keys(fields).length > 0) setErrors(fields)
      else toast.error(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <fieldset disabled={!canEdit} className="grid gap-4 sm:grid-cols-2">
        <legend className="sr-only">Customer credit</legend>
        <Field
          label="Default credit limit"
          hint="For customers allowed credit without a limit of their own. Leave empty for none."
          error={errors.defaultLimitMinor}
        >
          <NumberInput
            value={limit}
            onValueChange={setLimit}
            decimals={minorUnits}
            inputMode="decimal"
          />
        </Field>
        <Field
          label="Overdue after"
          hint="Money owed for longer shows as overdue in lists and reminders. No interest or fee is added."
          error={errors.overdueDays}
        >
          <NumberInput value={days} onValueChange={setDays} decimals={0} suffix="days" />
        </Field>
      </fieldset>
      {canEdit && (
        <div className="mt-5 flex items-center justify-end gap-3">
          {changed && <span className="text-sm text-fg-muted">Unsaved changes</span>}
          <Button
            type="submit"
            variant="primary"
            icon={<Save />}
            loading={busy}
            disabled={!changed}
          >
            Save credit settings
          </Button>
        </div>
      )}
    </form>
  )
}
