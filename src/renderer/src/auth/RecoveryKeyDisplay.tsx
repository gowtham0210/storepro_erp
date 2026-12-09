import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'

/** A new recovery key shown once, with a Copy button and the advice to keep it on paper (FP-04). */
export function RecoveryKeyDisplay({ recoveryKey }: { recoveryKey: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(recoveryKey)
      setCopied(true)
    } catch {
      setError('Copying did not work. Write the key down instead.')
    }
  }

  return (
    <div className="space-y-4">
      <p
        aria-label="Recovery key"
        className="rounded-md border border-divider bg-surface-muted px-4 py-3 text-center font-mono text-lg tracking-wider select-all"
      >
        {recoveryKey}
      </p>
      <Button icon={copied ? <Check /> : <Copy />} onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy key'}
      </Button>
      <Alert tone="warning" title="Keep it safe">
        Write it on paper and keep it somewhere private, away from this computer. Anyone with this
        key and your username can choose a new password for your account. It works once. StorePro
        cannot show it again.
      </Alert>
      {error && <Alert tone="danger">{error}</Alert>}
    </div>
  )
}
