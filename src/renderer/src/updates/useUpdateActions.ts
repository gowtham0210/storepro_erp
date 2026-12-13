import { useState } from 'react'
import { AppError } from '@shared/ipc/errors'
import { UPDATE_BACKUP_FAILED, type UpdateStatus } from '@shared/updates'
import { useConfirm, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { setUpdateStatus } from './useUpdateStatus'

function isBackupFailure(error: AppError): boolean {
  const details = error.details as { reason?: unknown } | null | undefined
  return details?.reason === UPDATE_BACKUP_FAILED
}

/**
 * The things a person can do about an update: check, download, and install. Shared by the Settings
 * card, the bar at the top and the screen for a required update, so they all behave the same.
 */
export function useUpdateActions(): {
  busy: boolean
  check(): Promise<void>
  download(): Promise<void>
  install(): Promise<void>
} {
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

  return {
    busy,
    check: () => run(() => invoke('update:check')),
    download: () => run(() => invoke('update:download')),
    install
  }
}
