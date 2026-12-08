import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import type { SerialLookupDevice } from '@shared/ipc/contract'
import { useManagerApproval } from '../auth/ManagerApproval'
import { Alert, Button, Dialog, Field, TextInput, useConfirm, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError, fieldErrorsFrom } from '../lib/describeError'
import { imeiWarningsFrom } from './serialEntry'

/**
 * M25-09: fix a mistyped serial number, or give a device with a temporary number its real
 * one. The old value stays in the device's history. A cashier needs a manager's approval.
 */
export function CorrectSerialDialog({
  device,
  onClose
}: {
  device: SerialLookupDevice
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const withApproval = useManagerApproval()
  const [primary, setPrimary] = useState(device.isPlaceholder ? '' : device.serialPrimary)
  const [secondary, setSecondary] = useState(device.serialSecondary ?? '')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const submit = async (confirmImeiWarnings = false): Promise<void> => {
    setError(null)
    setFieldErrors({})
    setSaving(true)
    try {
      const done = await withApproval((overrideId) =>
        invoke('serials:correct', {
          serialUnitId: device.serialUnitId,
          serialPrimary: primary,
          serialSecondary: secondary.trim() === '' ? null : secondary,
          ...(reason.trim() === '' ? {} : { reason: reason.trim() }),
          ...(confirmImeiWarnings ? { confirmImeiWarnings: true } : {}),
          ...(overrideId === undefined ? {} : { overrideId })
        })
      )
      if (!done) return
      toast.success(
        done.wasPlaceholder
          ? 'The device now has its real serial number.'
          : 'The serial number was corrected.'
      )
      await queryClient.invalidateQueries({ queryKey: ['serials:lookup'] })
      onClose()
    } catch (failure) {
      const warnings = imeiWarningsFrom(failure)
      if (warnings && !confirmImeiWarnings) {
        setSaving(false)
        const keep = await confirm({
          title: 'Keep this IMEI number?',
          description: `${warnings.join('. ')}. It may have been typed wrongly. Keep it only if you have checked the number on the device.`,
          confirmLabel: 'Keep and save'
        })
        if (keep) await submit(true)
        return
      }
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
      title={device.isPlaceholder ? 'Fill in the serial number' : 'Correct the serial number'}
      description="The old number stays in the device's history. Nothing else about the device changes."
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
        <Field label="Serial number or IMEI" error={fieldErrors.serialPrimary} required>
          <TextInput
            value={primary}
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setPrimary(event.target.value)}
          />
        </Field>
        <Field
          label="Second IMEI (Dual-SIM phones)"
          hint="Leave empty if there is none."
          error={fieldErrors.serialSecondary}
        >
          <TextInput
            value={secondary}
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setSecondary(event.target.value)}
          />
        </Field>
        <Field
          label="Reason"
          hint={device.isPlaceholder ? 'Optional. It is saved as a backfill.' : undefined}
          error={fieldErrors.reason}
          required={!device.isPlaceholder}
        >
          <TextInput
            value={reason}
            maxLength={300}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <div className="flex justify-end gap-3 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={saving}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
