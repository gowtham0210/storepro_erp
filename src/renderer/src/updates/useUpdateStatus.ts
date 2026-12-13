import { useEffect, useSyncExternalStore } from 'react'
import type { UpdateStatus } from '@shared/updates'
import { invoke } from '../ipc/client'

/**
 * What the update service is doing, as the screens see it: read once, then kept current by
 * 'update:changed' events (progress, a finished download, a new version found by the background
 * check). Shared by every screen that shows it.
 */
let latest: UpdateStatus | undefined
const subscribers = new Set<() => void>()

export function setUpdateStatus(status: UpdateStatus): void {
  latest = status
  for (const notify of subscribers) notify()
}

function subscribe(onChange: () => void): () => void {
  subscribers.add(onChange)
  return () => subscribers.delete(onChange)
}

/** The current update status; undefined until the first answer arrives. */
export function useUpdateStatus(): UpdateStatus | undefined {
  useEffect(() => {
    const stop = window.storepro.on('update:changed', setUpdateStatus)
    invoke('update:get-status').then(
      (status) => {
        // An event that arrived while asking is newer than this answer.
        latest ??= status
        setUpdateStatus(latest)
      },
      () => {
        // Not knowing is fine: the card just waits for the next event.
      }
    )
    return stop
  }, [])
  return useSyncExternalStore(subscribe, () => latest)
}

/** For tests: forget what is known, as on a fresh start. */
export function resetUpdateStatus(): void {
  latest = undefined
}
