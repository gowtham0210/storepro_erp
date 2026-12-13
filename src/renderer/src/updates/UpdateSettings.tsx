import { Download, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import type { UpdateCheck } from '@shared/updates'
import { Alert, Button, Card } from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'

/**
 * "Check for updates": asks the server for the latest StorePro version. Anyone can use it, so it is
 * not tied to the settings permission. StorePro does not install anything by itself: the link opens
 * the download, and the shop's data stays as it is when the new installer runs.
 */
export function UpdateSection(): React.JSX.Element {
  const info = useIpcQuery('app:get-info')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<UpdateCheck | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  async function check(): Promise<void> {
    setChecking(true)
    setFailure(null)
    try {
      setResult(await invoke('app:check-for-updates'))
    } catch (error) {
      setResult(null)
      setFailure(describeError(error).message)
    } finally {
      setChecking(false)
    }
  }

  return (
    <Card title="Updates">
      <p className="mb-4 text-fg-muted">
        {info.data ? `You are using StorePro ${info.data.version}. ` : ''}
        Check whether a newer version is ready. Your shop&apos;s data is kept when you update.
      </p>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          icon={<RefreshCw />}
          loading={checking}
          onClick={() => void check()}
        >
          Check for updates
        </Button>
      </div>
      <div className="mt-4" aria-live="polite">
        {failure && <Alert tone="danger">{failure}</Alert>}
        {result?.state === 'up_to_date' && <Alert tone="success">{result.message}</Alert>}
        {result?.state === 'unavailable' && <Alert tone="warning">{result.message}</Alert>}
        {result?.state === 'update_available' && (
          <Alert
            tone="info"
            title={`Version ${result.latestVersion ?? ''} is available`}
            action={
              result.downloadUrl ? (
                <a
                  href={result.downloadUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 font-semibold text-accent-fg underline"
                >
                  <Download className="size-4" aria-hidden="true" />
                  Download
                </a>
              ) : undefined
            }
          >
            {result.message}{' '}
            {result.downloadUrl
              ? 'Download it, close StorePro, and run the new installer.'
              : 'Please contact Deep Web Studio on 8883666063 for the new installer.'}
          </Alert>
        )}
      </div>
    </Card>
  )
}
