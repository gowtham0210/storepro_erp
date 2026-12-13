import { useState } from 'react'
import { Link } from 'react-router'
import { useCan } from '../auth/permissions'
import { Button } from '../components/ui/Button'
import { TONE_SOFT } from '../components/ui/tones'
import { useUpdateActions } from './useUpdateActions'
import { useUpdateStatus } from './useUpdateStatus'

/**
 * A thin bar at the top when a new version has been found or downloaded. It never interrupts: "Later"
 * hides it until StorePro is opened again. A required update has its own screen instead.
 */
export function UpdateBar(): React.JSX.Element | null {
  const status = useUpdateStatus()
  const canEdit = useCan()('settings.edit')
  const actions = useUpdateActions()
  const [dismissed, setDismissed] = useState<string | null>(null)

  if (!status || status.required) return null
  if (status.phase !== 'available' && status.phase !== 'ready') return null
  const key = `${status.phase}:${status.latestVersion ?? ''}`
  if (dismissed === key) return null

  const version = status.latestVersion ?? ''
  return (
    <div
      role="status"
      className={`flex shrink-0 items-center justify-center gap-3 border-b px-4 py-1 text-sm ${TONE_SOFT.info}`}
    >
      {status.phase === 'available' ? (
        <>
          <span>StorePro {version} is ready to download.</span>
          <Link to="/settings" className="font-semibold underline">
            See details
          </Link>
        </>
      ) : (
        <>
          <span>
            StorePro {version} is downloaded. Install it when you finish today&apos;s work.
          </span>
          {canEdit ? (
            <Button
              size="sm"
              variant="secondary"
              loading={actions.busy}
              onClick={() => void actions.install()}
            >
              Install now
            </Button>
          ) : (
            <span>Ask an administrator to install it.</span>
          )}
        </>
      )}
      <Button size="sm" variant="ghost" onClick={() => setDismissed(key)}>
        Later
      </Button>
    </div>
  )
}
