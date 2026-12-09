import { useQueryClient } from '@tanstack/react-query'
import { Check, Copy, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { enteredPassword } from '@shared/schemas/users'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { Dialog } from '../components/ui/Dialog'
import { Field } from '../components/ui/Field'
import { PasswordInput } from '../components/ui/PasswordInput'
import { useForm } from '../forms/useForm'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

export const RECOVERY_STATUS_KEY = ['auth:get-recovery-key-status'] as const

const schema = z.object({ currentPassword: enteredPassword })

interface RecoveryKeyDialogProps {
  open: boolean
  onClose: () => void
  /** True when the administrator already has a key, which this will replace. */
  replacing?: boolean
}

/**
 * Makes a recovery key for the signed-in administrator (FP-04). Asks for the current password,
 * then shows the key once. Only a hash is kept, so a lost key can't be shown again, only replaced.
 */
export function RecoveryKeyDialog({
  open,
  onClose,
  replacing = false
}: RecoveryKeyDialogProps): React.JSX.Element {
  const queryClient = useQueryClient()
  const [key, setKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const form = useForm({
    schema,
    initialValues: { currentPassword: '' },
    onSubmit: async ({ currentPassword }) => {
      setError(null)
      try {
        const made = await invoke('auth:create-recovery-key', { currentPassword })
        setKey(made.recoveryKey)
        await queryClient.invalidateQueries({ queryKey: RECOVERY_STATUS_KEY })
      } catch (failure) {
        if (!form.applyServerError(failure)) setError(describeError(failure).message)
        form.setValue('currentPassword', '')
      }
    }
  })

  const close = (): void => {
    setKey(null)
    setCopied(false)
    setError(null)
    form.setValue('currentPassword', '')
    onClose()
  }

  const copy = async (): Promise<void> => {
    if (!key) return
    try {
      await navigator.clipboard.writeText(key)
      setCopied(true)
    } catch {
      setError('Copying did not work. Write the key down instead.')
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={key ? 'Your recovery key' : 'Make a recovery key'}
      description={
        key
          ? undefined
          : 'If you forget your password, this key lets you choose a new one. You will see it only once.'
      }
      closeOnBackdrop={false}
      footer={
        key ? (
          <Button variant="primary" onClick={close}>
            I have saved it
          </Button>
        ) : undefined
      }
    >
      {key ? (
        <div className="space-y-4">
          <p
            aria-label="Recovery key"
            className="rounded-md border border-divider bg-surface-muted px-4 py-3 text-center font-mono text-lg tracking-wider select-all"
          >
            {key}
          </p>
          <Button icon={copied ? <Check /> : <Copy />} onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy key'}
          </Button>
          <Alert tone="warning" title="Keep it safe">
            Write it on paper and keep it somewhere private, away from this computer. Anyone with
            this key and your username can choose a new password for your account. It works once.
            StorePro cannot show it again.
          </Alert>
          {error && <Alert tone="danger">{error}</Alert>}
        </div>
      ) : (
        <form noValidate onSubmit={(event) => void form.handleSubmit(event)} className="space-y-4">
          {replacing && (
            <Alert tone="warning">
              You already have a recovery key. A new one stops the old one from working.
            </Alert>
          )}
          {error && <Alert tone="danger">{error}</Alert>}
          <Field label="Your password" required error={form.errors['currentPassword']}>
            <PasswordInput
              {...form.field('currentPassword')}
              autoComplete="current-password"
              autoFocus
            />
          </Field>
          <div className="flex justify-end gap-3">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary" icon={<KeyRound />} loading={form.submitting}>
              Make recovery key
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
