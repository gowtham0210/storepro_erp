import { Download, RefreshCw, RotateCw } from 'lucide-react'
import { useState } from 'react'
import { AppError } from '@shared/ipc/errors'
import { UPDATE_BACKUP_FAILED, type UpdateStatus } from '@shared/updates'
import { useCan } from '../auth/permissions'
import { Alert, Button, Card, useConfirm, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { setUpdateStatus, useUpdateStatus } from './useUpdateStatus'

/**
 * "Check for updates", download and install, all inside StorePro. Anyone can check; downloading and
 * installing change the program for the whole shop, so they are for an administrator
 * (`settings.edit`). Nothing downloads or installs until the owner presses the button.
 */
export function UpdateSection(): React.JSX.Element {
  const status = useUpdateStatus()
  const canEdit = useCan()('settings.edit')
  const confirm = useConfirm()
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  async function run(action: () => Promise<UpdateStatus>): Promise<void> {
    setBusy(true)
    try {
      setUpdateStatus(await action())
    } catch (failure) {
      toast.error(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  async function install(): Promise<void> {
    const ok = await confirm({
      title: 'Install the update now?',
      description:
        'StorePro will close, install the new version and open again by itself. Finish any bill you are making first. A safety copy of your data is made before it starts.',
      confirmLabel: 'Install now'
    })
    if (!ok) return
    setBusy(true)
    try {
      setUpdateStatus(await invoke('update:install', { withoutBackup: false }))
    } catch (failure) {
      if (failure instanceof AppError && isBackupFailure(failure)) {
        const goOn = await confirm({
          title: 'No safety copy could be made',
          description:
            'StorePro could not make a safety copy of your data. Updating keeps your data, but a safety copy is the way back if something goes wrong. Install anyway?',
          confirmLabel: 'Install anyway',
          tone: 'danger'
        })
        if (goOn) {
          try {
            setUpdateStatus(await invoke('update:install', { withoutBackup: true }))
          } catch (second) {
            toast.error(describeError(second).message)
          }
        }
      } else {
        toast.error(describeError(failure).message)
      }
    } finally {
      setBusy(false)
    }
  }

  const phase = status?.phase
  return (
    <Card title="Updates">
      <p className="mb-4 text-fg-muted">
        {status ? `You are using StorePro ${status.currentVersion}. ` : ''}
        Updating keeps all your shop&apos;s data.
      </p>
      <div aria-live="polite" className="grid gap-4">
        {phase === 'unsupported' && <Alert tone="info">{status?.message}</Alert>}
        {phase === 'up_to_date' && <Alert tone="success">{status?.message}</Alert>}
        {phase === 'error' && <Alert tone="danger">{status?.message}</Alert>}
        {phase === 'available' && status && <AvailableNotice status={status} canEdit={canEdit} />}
        {phase === 'downloading' && status && <DownloadProgress status={status} />}
        {phase === 'ready' && status && (
          <Alert tone="success" title={`Version ${status.latestVersion ?? ''} is ready to install`}>
            {status.message} It also installs by itself the next time you close StorePro.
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
              loading={busy || phase === 'downloading'}
              disabled={phase === 'downloading'}
              onClick={() => void run(() => invoke('update:download'))}
            >
              Download update
            </Button>
          )}
          {phase === 'ready' && canEdit && (
            <Button
              type="button"
              variant="primary"
              icon={<RotateCw />}
              loading={busy}
              onClick={() => void install()}
            >
              Restart and install
            </Button>
          )}
          {phase !== 'downloading' && phase !== 'ready' && phase !== 'installing' && (
            <Button
              type="button"
              variant="secondary"
              icon={<RefreshCw />}
              loading={busy || phase === 'checking'}
              onClick={() => void run(() => invoke('update:check'))}
            >
              Check for updates
            </Button>
          )}
        </div>
      )}
    </Card>
  )
}

function isBackupFailure(error: AppError): boolean {
  const details = error.details as { reason?: unknown } | null | undefined
  return details?.reason === UPDATE_BACKUP_FAILED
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
