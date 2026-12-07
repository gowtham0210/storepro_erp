import { useQueryClient } from '@tanstack/react-query'
import { Plus, Save } from 'lucide-react'
import { useState } from 'react'
import type { ReturnPolicy } from '@shared/ipc/contract'
import { parseMoney, toDecimalString } from '@shared/money'
import { MAX_NO_INVOICE_LIMIT_MINOR, MAX_RETURN_WINDOW_DAYS } from '@shared/schemas/returns'
import {
  Alert,
  Button,
  Card,
  Field,
  NumberInput,
  RadioGroup,
  Spinner,
  TextInput,
  useCurrency,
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
  const { minorUnits } = useCurrency()
  const initial = {
    days: policy.windowDays === null ? '' : String(policy.windowDays),
    override: policy.managerCanOverride ? 'yes' : 'no',
    limit:
      policy.noInvoiceLimitMinor === null
        ? ''
        : toDecimalString(policy.noInvoiceLimitMinor, minorUnits)
  }
  const [days, setDays] = useState(initial.days)
  const [limit, setLimit] = useState(initial.limit)
  const [override, setOverride] = useState(initial.override)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const changed = days !== initial.days || override !== initial.override || limit !== initial.limit

  const save = async (): Promise<void> => {
    const found: Record<string, string> = {}
    const windowDays = days.trim() === '' ? null : Number(days)
    if (
      windowDays !== null &&
      (!Number.isInteger(windowDays) || windowDays < 1 || windowDays > MAX_RETURN_WINDOW_DAYS)
    ) {
      found.windowDays = `Enter a whole number of days from 1 to ${MAX_RETURN_WINDOW_DAYS}, or leave it empty for no limit`
    }
    let noInvoiceLimitMinor: number | null = null
    if (limit.trim() !== '') {
      try {
        noInvoiceLimitMinor = parseMoney(limit, minorUnits)
        if (noInvoiceLimitMinor < 1 || noInvoiceLimitMinor > MAX_NO_INVOICE_LIMIT_MINOR) {
          found.noInvoiceLimitMinor =
            'Enter an amount above zero, or leave it empty to switch it off'
        }
      } catch {
        found.noInvoiceLimitMinor = 'Enter an amount like 500 or 500.50, or leave it empty'
      }
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return
    setBusy(true)
    try {
      const saved = await invoke('returns:set-policy', {
        windowDays,
        managerCanOverride: override === 'yes',
        noInvoiceLimitMinor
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
        <Field
          label="Returns without an invoice: most per return"
          hint="Leave empty to switch them off. A manager must approve each one."
          error={errors.noInvoiceLimitMinor}
        >
          <NumberInput value={limit} onValueChange={setLimit} decimals={minorUnits} />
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
            Save return settings
          </Button>
        </div>
      )}
    </form>
  )
}

/**
 * M16-14: the reasons a returned line can be for. A reason that has been used is
 * archived, not deleted, so old returns still show it.
 */
export function ReturnReasonsSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const reasons = useIpcQuery('returns:list-reasons')
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ code: string; name: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (action: () => Promise<unknown>, done: string): Promise<boolean> => {
    setError(null)
    setBusy(true)
    try {
      await action()
      await queryClient.invalidateQueries({ queryKey: ['returns:list-reasons'] })
      toast.success(done)
      return true
    } catch (failure) {
      setError(describeError(failure).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title="Return reasons">
      <p className="mb-4 text-fg-muted">
        Each returned item is given one of these reasons. The returns report counts them.
      </p>
      {error && (
        <Alert tone="danger" className="mb-3">
          {error}
        </Alert>
      )}
      {reasons.error ? (
        <Alert tone="danger">{describeError(reasons.error).message}</Alert>
      ) : !reasons.data ? (
        <Spinner label="Loading" />
      ) : (
        <ul aria-label="Return reasons" className="divide-y divide-border-subtle">
          {reasons.data.map((reason) => (
            <li
              key={reason.returnReasonCode}
              className="flex items-center justify-between gap-3 py-2"
            >
              {editing?.code === reason.returnReasonCode ? (
                <form
                  noValidate
                  className="flex flex-1 items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void run(
                      () =>
                        invoke('returns:update-reason', {
                          returnReasonCode: reason.returnReasonCode,
                          name: editing.name
                        }),
                      'Reason renamed.'
                    ).then((ok) => ok && setEditing(null))
                  }}
                >
                  <TextInput
                    value={editing.name}
                    maxLength={40}
                    aria-label={`New name for ${reason.name}`}
                    onChange={(event) =>
                      setEditing({ code: editing.code, name: event.target.value })
                    }
                  />
                  <Button type="submit" variant="primary" loading={busy}>
                    Save name
                  </Button>
                  <Button onClick={() => setEditing(null)}>Cancel</Button>
                </form>
              ) : (
                <>
                  <span className={reason.active ? '' : 'text-fg-muted line-through'}>
                    {reason.name}
                    {!reason.active && (
                      <span className="ml-2 text-sm no-underline">(archived)</span>
                    )}
                  </span>
                  {canEdit && (
                    <span className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={() =>
                          setEditing({ code: reason.returnReasonCode, name: reason.name })
                        }
                      >
                        Rename
                      </Button>
                      {reason.returnReasonCode !== 'other' && (
                        <Button
                          size="sm"
                          disabled={busy}
                          aria-label={`${reason.active ? 'Archive' : 'Restore'} ${reason.name}`}
                          onClick={() =>
                            void run(
                              () =>
                                invoke('returns:set-reason-active', {
                                  returnReasonCode: reason.returnReasonCode,
                                  active: !reason.active
                                }),
                              reason.active ? 'Reason archived.' : 'Reason restored.'
                            )
                          }
                        >
                          {reason.active ? 'Archive' : 'Restore'}
                        </Button>
                      )}
                    </span>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form
          noValidate
          className="mt-4 flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (name.trim() === '') {
              setError('Enter the reason')
              return
            }
            void run(
              () => invoke('returns:create-reason', { name: name.trim() }),
              'Reason added.'
            ).then((ok) => ok && setName(''))
          }}
        >
          <Field label="Add a reason" className="flex-1">
            <TextInput
              value={name}
              maxLength={40}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Button type="submit" icon={<Plus />} loading={busy}>
            Add reason
          </Button>
        </form>
      )}
    </Card>
  )
}
