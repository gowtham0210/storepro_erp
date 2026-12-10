import { useState } from 'react'
import { LICENCE_CONTACT, type LicenceStatus } from '@shared/licence'
import { AuthLayout } from '../auth/AuthLayout'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'

/**
 * Typing an activation code that Deep Web Studio gave: for a computer with no internet, or to
 * move to a paid licence. The computer's own code is shown so the shop can read it out.
 */
export function ActivationCodeForm({
  status,
  onChanged,
  onBack
}: {
  status: LicenceStatus
  onChanged: () => void
  onBack?: (() => void) | undefined
}): React.JSX.Element {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const apply = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await invoke('licence:apply-code', { code })
      onChanged()
    } catch (failure) {
      setError(
        failure instanceof Error && failure.message
          ? failure.message
          : describeError(failure).message
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      title="Enter your activation code"
      description={`Give ${LICENCE_CONTACT.company} (${LICENCE_CONTACT.phone}) this computer's code, and they will send you an activation code.`}
      footer={
        onBack ? (
          <Button variant="ghost" size="sm" onClick={onBack}>
            Back
          </Button>
        ) : undefined
      }
    >
      <form noValidate onSubmit={(event) => void apply(event)} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <p>
          This computer&apos;s code:{' '}
          <strong className="font-mono tracking-wider" data-testid="machine-code">
            {status.machineCode}
          </strong>
        </p>
        <Field label="Activation code">
          <textarea
            value={code}
            onChange={(event) => setCode(event.target.value)}
            rows={4}
            spellCheck={false}
            autoComplete="off"
            className="w-full rounded-md border border-border bg-surface p-2 font-mono text-sm"
          />
        </Field>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          loading={busy}
          disabled={code.trim().length < 20}
        >
          Activate
        </Button>
      </form>
    </AuthLayout>
  )
}
