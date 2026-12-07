import { useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useState } from 'react'
import type { ReturnPolicy } from '@shared/ipc/contract'
import { MAX_RETURN_WINDOW_DAYS } from '@shared/schemas/returns'
import {
  Alert,
  Button,
  Card,
  Field,
  NumberInput,
  RadioGroup,
  Spinner,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError, fieldErrorsFrom } from '../lib/describeError'

/**
 * M16-08: how long after a sale goods can come back, and whether a manager may
 * approve a late return. A product that can never come back is marked on the
 * product itself.
 */
export function ReturnPolicySection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const policy = useIpcQuery('returns:get-policy')
  return (
    <Card title="Returns">
      <p className="mb-4 text-fg-muted">
        These apply to every return. A product that cannot be returned at all is marked on the
        product, in Stock → Products.
      </p>
      {policy.error ? (
        <Alert tone="danger">{describeError(policy.error).message}</Alert>
      ) : !policy.data ? (
        <Spinner label="Loading" />
      ) : (
        <ReturnPolicyForm policy={policy.data} canEdit={canEdit} />
      )}
    </Card>
  )
}

function ReturnPolicyForm({
  policy,
  canEdit
}: {
  policy: ReturnPolicy
  canEdit: boolean
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const initial = {
    days: policy.windowDays === null ? '' : String(policy.windowDays),
    override: policy.managerCanOverride ? 'yes' : 'no'
  }
  const [days, setDays] = useState(initial.days)
  const [override, setOverride] = useState(initial.override)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const changed = days !== initial.days || override !== initial.override

  const save = async (): Promise<void> => {
    const found: Record<string, string> = {}
    const windowDays = days.trim() === '' ? null : Number(days)
    if (
      windowDays !== null &&
      (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > MAX_RETURN_WINDOW_DAYS)
    ) {
      found.windowDays = `Enter a whole number of days from 1 to ${MAX_RETURN_WINDOW_DAYS}, or leave it empty for no limit`
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      const saved = await invoke('returns:set-policy', {
        windowDays,
        managerCanOverride: override === 'yes'
      })
      queryClient.setQueryData(['returns:get-policy'], saved)
      toast.success('Return settings saved.')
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
        <legend className="sr-only">Returns</legend>
        <Field
          label="Return window"
          hint="Days after the sale that goods are taken back. Leave empty for no time limit."
          error={errors.windowDays}
        >
          <NumberInput value={days} onValueChange={setDays} decimals={0} suffix="days" />
        </Field>
        <RadioGroup
          legend="After the window"
          name="managerCanOverride"
          value={override}
          onChange={setOverride}
          hint="Only matters when there is a return window."
          options={[
            {
              value: 'yes',
              label: 'A manager can approve',
              description: 'The approval is recorded'
            },
            { value: 'no', label: 'Never accept' }
          ]}
        />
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
            Save return settings
          </Button>
        </div>
      )}
    </form>
  )
}
