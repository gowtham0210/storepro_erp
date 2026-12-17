import { ArrowLeft, KeyRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { z } from 'zod'
import { AppError } from '@shared/ipc/errors'
import { LICENCE_CONTACT } from '@shared/licence'
import { passwordProblem } from '@shared/passwordPolicy'
import { formatRecoveryKey, normaliseRecoveryKey } from '@shared/recoveryKey'
import { helpCodeResetSchema, helpRequestSchema, recoveryKeyInput } from '@shared/schemas/users'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { PasswordInput } from '../components/ui/PasswordInput'
import { TextInput } from '../components/ui/TextInput'
import { useForm, type FieldBinding } from '../forms/useForm'
import { invoke } from '../ipc/client'
import { describeError, retryAfterFrom } from '../lib/describeError'
import { AuthLayout } from './AuthLayout'
import { PASSWORD_HINT } from './passwordFields'
import { formatWait, useCountdown } from './useCountdown'

function withConfirmedNewPassword<T extends z.ZodRawShape>(shape: T) {
  return z
    .object({ ...shape, newPassword: z.string(), confirmPassword: z.string() })
    .superRefine((raw, ctx) => {
      const value = raw as { newPassword: string; confirmPassword: string; username?: unknown }
      const name = typeof value.username === 'string' ? value.username : ''
      const problem = passwordProblem(value.newPassword, name)
      if (problem) ctx.addIssue({ code: 'custom', path: ['newPassword'], message: problem })
      else if (value.confirmPassword !== value.newPassword) {
        ctx.addIssue({
          code: 'custom',
          path: ['confirmPassword'],
          message: "The passwords don't match"
        })
      }
    })
}

const recoverySchema = withConfirmedNewPassword({
  username: z.string().trim().min(1, 'Enter your username').max(64),
  recoveryKey: recoveryKeyInput
})

const helpCodeSchema = withConfirmedNewPassword({
  username: helpCodeResetSchema.shape.username,
  helpCode: helpCodeResetSchema.shape.helpCode
})

interface ForgotPasswordScreenProps {
  /** Back to the sign-in screen. `reset` is true when the password was changed. */
  onBack: (reset: boolean, username?: string) => void
}

interface ResetFormProps {
  wait: number
  onWait: (ms: number) => void
  error: string | null
  onError: (message: string | null) => void
  onSuccess: (username: string) => void
  onSwitch: () => void
}

/**
 * Forgot password (FP-04). Staff are told to ask an administrator. An administrator uses either
 * the recovery key they kept or a one-time help code from Deep Web Studio. Nobody is signed in by
 * this: they go back to the sign-in screen and use the new password.
 */
export function ForgotPasswordScreen({ onBack }: ForgotPasswordScreenProps): React.JSX.Element {
  const [mode, setMode] = useState<'recovery-key' | 'help-code'>('recovery-key')
  const [error, setError] = useState<string | null>(null)
  const [wait, startWait] = useCountdown()

  const switchMode = (next: 'recovery-key' | 'help-code'): void => {
    setMode(next)
    setError(null)
  }

  return (
    <AuthLayout
      title={mode === 'recovery-key' ? 'Forgot your password?' : 'Get a help code'}
      description={
        mode === 'recovery-key'
          ? 'Choose a new password. Your username and recovery key are needed.'
          : 'Choose a new password with a one-time help code.'
      }
      footer={
        <Button variant="ghost" size="sm" icon={<ArrowLeft />} onClick={() => onBack(false)}>
          Back to sign in
        </Button>
      }
    >
      <Alert tone="info" title="Not an administrator?" className="mb-4">
        Ask an administrator to open Users and choose Reset password for you. Recovery keys are only
        for administrators.
      </Alert>
      {mode === 'recovery-key' ? (
        <RecoveryKeyForm
          wait={wait}
          onWait={startWait}
          error={error}
          onError={setError}
          onSuccess={(username) => onBack(true, username)}
          onSwitch={() => switchMode('help-code')}
        />
      ) : (
        <HelpCodeForm
          wait={wait}
          onWait={startWait}
          error={error}
          onError={setError}
          onSuccess={(username) => onBack(true, username)}
          onSwitch={() => switchMode('recovery-key')}
        />
      )}
    </AuthLayout>
  )
}

function RecoveryKeyForm({
  wait,
  onWait,
  error,
  onError,
  onSuccess,
  onSwitch
}: ResetFormProps): React.JSX.Element {
  const form = useForm({
    schema: recoverySchema,
    initialValues: { username: '', recoveryKey: '', newPassword: '', confirmPassword: '' },
    onSubmit: async ({ username, recoveryKey, newPassword }) => {
      onError(null)
      try {
        await invoke('auth:reset-with-recovery-key', {
          username,
          recoveryKey: normaliseRecoveryKey(recoveryKey),
          newPassword
        })
        onSuccess(username)
      } catch (failure) {
        onWait(retryAfterFrom(failure))
        if (!form.applyServerError(failure)) onError(describeError(failure).message)
      }
    }
  })

  const keyField = form.field('recoveryKey')

  return (
    <>
      <form noValidate onSubmit={(event) => void form.handleSubmit(event)} className="space-y-4">
        <ErrorAlert error={error} wait={wait} />
        <Field label="Username" error={form.errors['username']}>
          <TextInput
            {...form.field('username')}
            autoComplete="username"
            autoFocus
            spellCheck={false}
          />
        </Field>
        <Field
          label="Recovery key"
          hint="The 24 letters and numbers you saved, like 7KQM-2XWD-…. Dashes and spaces don't matter."
          error={form.errors['recoveryKey']}
        >
          <TextInput
            {...keyField}
            onChange={(event) =>
              keyField.onChange({ target: { value: formatRecoveryKey(event.target.value) } })
            }
            autoComplete="off"
            spellCheck={false}
            className="font-mono tracking-wider"
          />
        </Field>
        <NewPasswordFields errors={form.errors} field={form.field} />
        <SubmitResetButton submitting={form.submitting} wait={wait} />
      </form>
      <div className="mt-4 text-center">
        <Button variant="ghost" size="sm" onClick={onSwitch}>
          I don&apos;t have my recovery key
        </Button>
      </div>
    </>
  )
}

function HelpCodeForm({
  wait,
  onWait,
  error,
  onError,
  onSuccess,
  onSwitch
}: ResetFormProps): React.JSX.Element {
  const [requestCode, setRequestCode] = useState<string | null>(null)
  const [requesting, setRequesting] = useState(false)

  const form = useForm({
    schema: helpCodeSchema,
    initialValues: { username: '', helpCode: '', newPassword: '', confirmPassword: '' },
    onSubmit: async ({ username, helpCode, newPassword }) => {
      onError(null)
      try {
        await invoke('auth:reset-with-help-code', { username, helpCode, newPassword })
        onSuccess(username)
      } catch (failure) {
        onWait(retryAfterFrom(failure))
        if (!form.applyServerError(failure)) onError(describeError(failure).message)
      }
    }
  })

  const usernameField = form.field('username')

  const showRequestCode = async (): Promise<void> => {
    if (requesting) return
    onError(null)
    const parsed = helpRequestSchema.safeParse({ username: form.values.username })
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Enter your username'
      form.applyServerError(
        new AppError('VALIDATION_FAILED', message, [{ path: 'username', message }])
      )
      return
    }
    setRequesting(true)
    try {
      const result = await invoke('auth:get-help-request', { username: parsed.data.username })
      setRequestCode(result.requestCode)
    } catch (failure) {
      if (!form.applyServerError(failure)) onError(describeError(failure).message)
    } finally {
      setRequesting(false)
    }
  }

  const handleSubmit = (event: FormEvent): void => {
    if (requestCode === null) {
      event.preventDefault()
      void showRequestCode()
      return
    }
    void form.handleSubmit(event)
  }

  return (
    <>
      <form noValidate onSubmit={handleSubmit} className="space-y-4">
        <ErrorAlert error={error} wait={wait} />
        <Field label="Username" error={form.errors['username']}>
          <TextInput
            {...usernameField}
            onChange={(event) => {
              usernameField.onChange(event)
              if (requestCode !== null) {
                setRequestCode(null)
                onError(null)
              }
            }}
            autoComplete="username"
            autoFocus
            spellCheck={false}
          />
        </Field>
        <Button
          type={requestCode === null ? 'submit' : 'button'}
          variant={requestCode === null ? 'primary' : 'secondary'}
          size={requestCode === null ? 'lg' : 'md'}
          fullWidth
          loading={requesting}
          onClick={requestCode === null ? undefined : () => void showRequestCode()}
        >
          Show request code
        </Button>
        {requestCode !== null && (
          <>
            <div className="space-y-2 rounded-md border border-divider bg-surface-muted p-3 text-sm">
              <p>
                Request code:{' '}
                <strong className="font-mono tracking-wider" data-testid="help-request-code">
                  {requestCode}
                </strong>
              </p>
              <p className="text-fg-muted">
                Send this code to {LICENCE_CONTACT.company} ({LICENCE_CONTACT.phone}). After
                checking that the shop is yours, they send back a help code. It works once, for 24
                hours, on this computer only.
              </p>
            </div>
            <Field label="Help code" error={form.errors['helpCode']}>
              <textarea
                {...form.field('helpCode')}
                rows={3}
                spellCheck={false}
                autoComplete="off"
                className="w-full rounded-md border border-border bg-surface p-2 font-mono text-sm aria-invalid:border-2 aria-invalid:border-danger"
              />
            </Field>
            <NewPasswordFields errors={form.errors} field={form.field} />
            <SubmitResetButton submitting={form.submitting} wait={wait} />
          </>
        )}
      </form>
      <div className="mt-4 text-center">
        <Button variant="ghost" size="sm" onClick={onSwitch}>
          Use my recovery key instead
        </Button>
      </div>
    </>
  )
}

function ErrorAlert({
  error,
  wait
}: {
  error: string | null
  wait: number
}): React.JSX.Element | null {
  if (!error) return null
  return (
    <Alert tone="danger">
      {error}
      {wait > 0 && ` You can try again in ${formatWait(wait)}.`}
    </Alert>
  )
}

function NewPasswordFields({
  errors,
  field
}: {
  errors: Record<string, string>
  field: (name: string) => FieldBinding
}): React.JSX.Element {
  return (
    <>
      <Field label="New password" hint={PASSWORD_HINT} error={errors['newPassword']}>
        <PasswordInput {...field('newPassword')} autoComplete="new-password" />
      </Field>
      <Field label="Confirm new password" error={errors['confirmPassword']}>
        <PasswordInput {...field('confirmPassword')} autoComplete="new-password" />
      </Field>
    </>
  )
}

function SubmitResetButton({
  submitting,
  wait
}: {
  submitting: boolean
  wait: number
}): React.JSX.Element {
  return (
    <Button
      type="submit"
      variant="primary"
      size="lg"
      fullWidth
      icon={<KeyRound />}
      loading={submitting}
      disabled={wait > 0}
    >
      {wait > 0 ? `Try again in ${formatWait(wait)}` : 'Set new password'}
    </Button>
  )
}
