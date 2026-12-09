import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { SerialLookupDevice, WarrantyClaim } from '@shared/ipc/contract'
import { useManagerApproval } from '../auth/ManagerApproval'
import { Alert, Button, Dialog, Field, TextArea, TextInput, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError, fieldErrorsFrom } from '../lib/describeError'

/**
 * M25-15: open a warranty claim on a sold device, from its card on the lookup screen. Anyone who
 * can sell may open one (D3). A device out of warranty needs a reason and a manager (D2).
 */
export function OpenClaimDialog({
  device,
  onClose,
  onOpened
}: {
  device: SerialLookupDevice
  onClose: () => void
  onOpened: (claim: WarrantyClaim) => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const withApproval = useManagerApproval()
  // One key for this form: pressing Save twice, or again after a lost reply, opens one claim.
  const [requestKey] = useState(() => crypto.randomUUID())
  const [problem, setProblem] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const outOfWarranty = device.warranty?.state !== 'in_warranty'

  const submit = async (): Promise<void> => {
    setError(null)
    setFieldErrors({})
    setSaving(true)
    try {
      const claim = await withApproval((overrideId) =>
        invoke('warranty:open', {
          serialUnitId: device.serialUnitId,
          problem,
          requestKey,
          ...(reason.trim() === '' ? {} : { reason: reason.trim() }),
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (!claim) return
      toast.success(`Warranty claim ${claim.claimNumber} is open.`)
      await queryClient.invalidateQueries({ queryKey: ['warranty:list'] })
      onOpened(claim)
    } catch (failure) {
      const found = fieldErrorsFrom(failure)
      if (found) setFieldErrors(found)
      else setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title="Open a warranty claim"
      description={`${device.productName}${device.variantName ? ` ${device.variantName}` : ''}, ${device.serialPrimary}. The device stays the customer's: stock does not change.`}
      closeOnBackdrop={false}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        className="space-y-4"
      >
        {error && <Alert tone="danger">{error}</Alert>}
        {outOfWarranty && (
          <Alert tone="warning">
            {device.warranty?.state === 'expired'
              ? 'The warranty on this device has ended.'
              : 'This device has no active warranty.'}{' '}
            A claim can still be opened, with a reason and a manager's approval.
          </Alert>
        )}
        <Field
          label="Problem"
          hint="What the customer says is wrong."
          error={fieldErrors.problem}
          required
        >
          <TextArea
            value={problem}
            rows={3}
            maxLength={500}
            autoFocus
            onChange={(event) => setProblem(event.target.value)}
          />
        </Field>
        {outOfWarranty && (
          <Field label="Reason for a claim out of warranty" error={fieldErrors.reason} required>
            <TextInput
              value={reason}
              maxLength={300}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
        )}
        <div className="flex justify-end gap-3 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>
            Open claim
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
