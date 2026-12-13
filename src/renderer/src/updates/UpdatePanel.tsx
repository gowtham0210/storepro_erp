import { Download, RefreshCw, RotateCw } from 'lucide-react'
import type { UpdateStatus } from '@shared/updates'
import { useCan } from '../auth/permissions'
import { Alert, Button } from '../components/ui'
import { useUpdateActions } from './useUpdateActions'

/**
 * What is happening with the update and the buttons for the next step. Anyone can check; downloading
 * and installing change the program for the whole shop, so they are for an administrator
 * (`settings.edit`). Nothing downloads or installs until a button is pressed.
 */
export function UpdatePanel({ status }: { status: UpdateStatus | undefined }): React.JSX.Element {
  const canEdit = useCan()('settings.edit')
  const actions = useUpdateActions()
  const phase = status?.phase

  return (
    <>
      <div aria-live="polite" className="grid gap-4">
        {phase === 'unsupported' && <Alert tone="info">{status?.message}</Alert>}
        {phase === 'up_to_date' && <Alert tone="success">{status?.message}</Alert>}
        {phase === 'error' && <Alert tone="danger">{status?.message}</Alert>}
        {phase === 'available' && status && <AvailableNotice status={status} canEdit={canEdit} />}
        {phase === 'downloading' && status && <DownloadProgress status={status} />}
        {phase === 'ready' && status && (
          <Alert tone="success" title={`Version ${status.latestVersion ?? ''} is ready to install`}>
            {status.message} It also installs by itself the next time you close StorePro.
            {!canEdit && ' Ask an administrator to install it.'}
          </Alert>
        )}
        {phase === 'installing' && <Alert tone="info">{status?.message}</Alert>}
      </div>
      {phase !== 'unsupported' && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {(phase === 'available' || phase === 'downloading') && canEdit && (
            <Button
              type="button"
              variant="primary"
              icon={<Download />}
              loading={actions.busy || phase === 'downloading'}
              disabled={phase === 'downloading'}
              onClick={() => void actions.download()}
            >
              Download update
            </Button>
          )}
          {phase === 'ready' && canEdit && (
            <Button
              type="button"
              variant="primary"
              icon={<RotateCw />}
              loading={actions.busy}
              onClick={() => void actions.install()}
            >
              Restart and install
            </Button>
          )}
          {phase !== 'downloading' && phase !== 'ready' && phase !== 'installing' && (
            <Button
              type="button"
              variant="secondary"
              icon={<RefreshCw />}
              loading={actions.busy || phase === 'checking'}
              onClick={() => void actions.check()}
            >
              Check for updates
            </Button>
          )}
        </div>
      )}
    </>
  )
}

function AvailableNotice({
  status,
  canEdit
}: {
  status: UpdateStatus
  canEdit: boolean
}): React.JSX.Element {
  return (
    <Alert tone="info" title={`Version ${status.latestVersion ?? ''} is available`}>
      <p>{status.message}</p>
      {status.notes && <p className="mt-2 whitespace-pre-line">{status.notes}</p>}
      {!canEdit && <p className="mt-2">Ask an administrator to download and install it.</p>}
    </Alert>
  )
}

function DownloadProgress({ status }: { status: UpdateStatus }): React.JSX.Element {
  const percent = status.percent ?? 0
  return (
    <div>
      <p className="mb-2">{status.message}</p>
      <div
        role="progressbar"
        aria-label="Update download"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 w-full overflow-hidden rounded-full bg-surface-sunken"
      >
        <div className="h-full bg-accent transition-[width]" style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
