import { ArrowLeft, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { passwordProblem } from '@shared/passwordPolicy'
import { formatRecoveryKey, normaliseRecoveryKey } from '@shared/recoveryKey'
import { recoveryKeyInput } from '@shared/schemas/users'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { PasswordInput } from '../components/ui/PasswordInput'
import { TextInput } from '../components/ui/TextInput'
import { useForm } from '../forms/useForm'
import { invoke } from '../ipc/client'
import { describeError, retryAfterFrom } from '../lib/describeError'
import { AuthLayout } from './AuthLayout'
import { PASSWORD_HINT } from './passwordFields'
import { formatWait, useCountdown } from './useCountdown'

const schema = z
  .object({
    username: z.string().trim().min(1, 'Enter your username').max(64),
    recoveryKey: recoveryKeyInput,
    newPassword: z.string(),
    confirmPassword: z.string()
  })
  .superRefine((value, ctx) => {
    const problem = passwordProblem(value.newPassword, value.username)
    if (problem) ctx.addIssue({ code: 'custom', path: ['newPassword'], message: problem })
    else if (value.confirmPassword !== value.newPassword) {
      ctx.addIssue({
        code: 'custom',
        path: ['confirmPassword'],
        message: "The passwords don't match"
      })
    }
  })

interface ForgotPasswordScreenProps {
  /** Back to the sign-in screen. `reset` is true when the password was changed. */
  onBack: (reset: boolean, username?: string) => void
}

/**
 * Forgot password (FP-04). Staff are told to ask an administrator. An administrator types the
 * recovery key they kept, with a new password. Nobody is signed in by this: they go back to the
 * sign-in screen and use the new password.
 */
export function ForgotPasswordScreen({ onBack }: ForgotPasswordScreenProps): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [wait, startWait] = useCountdown()

  const form = useForm({
    schema,
    initialValues: { username: '', recoveryKey: '', newPassword: '', confirmPassword: '' },
    onSubmit: async ({ username, recoveryKey, newPassword }) => {
      setError(null)
      try {
        await invoke('auth:reset-with-recovery-key', {
          username,
          recoveryKey: normaliseRecoveryKey(recoveryKey),
          newPassword
        })
        onBack(true, username)
      } catch (failure) {
        startWait(retryAfterFrom(failure))
        if (!form.applyServerError(failure)) setError(describeError(failure).message)
      }
    }
  })

  const keyField = form.field('recoveryKey')

  return (
    <AuthLayout
      title="Forgot your password?"
      description="Choose a new password. Your username and recovery key are needed."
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
      <form noValidate onSubmit={(event) => void form.handleSubmit(event)} className="space-y-4">
        {error && (
          <Alert tone="danger">
            {error}
            {wait > 0 && ` You can try again in ${formatWait(wait)}.`}
          </Alert>
        )}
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
          hint="The 24 letters and numbers you saved, like 7KQM-2XWD-…, or the code from Deep Web Studio. Dashes and spaces don't matter."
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
        <Field label="New password" hint={PASSWORD_HINT} error={form.errors['newPassword']}>
          <PasswordInput {...form.field('newPassword')} autoComplete="new-password" />
        </Field>
        <Field label="Confirm new password" error={form.errors['confirmPassword']}>
          <PasswordInput {...form.field('confirmPassword')} autoComplete="new-password" />
        </Field>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          icon={<KeyRound />}
          loading={form.submitting}
          disabled={wait > 0}
        >
          {wait > 0 ? `Try again in ${formatWait(wait)}` : 'Set new password'}
        </Button>
      </form>
    </AuthLayout>
  )
}
