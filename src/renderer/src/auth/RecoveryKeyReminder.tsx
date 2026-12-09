import { useState } from 'react'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { useIpcQuery } from '../ipc/hooks'
import { RecoveryKeyDialog } from './RecoveryKeyDialog'

/**
 * Tells an administrator without a recovery key to make one (FP-04). Without it, a forgotten
 * password can't be recovered. Shows nothing for other roles. It can be closed for this session.
 *
 * The dialog stays mounted when the reminder goes away: making the key removes the reminder,
 * and the new key must stay on screen until the person says they saved it.
 */
export function RecoveryKeyReminder(): React.JSX.Element {
  const status = useIpcQuery('auth:get-recovery-key-status')
  const [dismissed, setDismissed] = useState(false)
  const [making, setMaking] = useState(false)
  const needed = status.data?.available === true && !status.data.hasKey && !dismissed
  return (
    <>
      {needed && (
        <Alert
          tone="warning"
          title="Make a recovery key"
          onDismiss={() => setDismissed(true)}
          className="mb-6"
          action={
            <Button size="sm" onClick={() => setMaking(true)}>
              Make recovery key
            </Button>
          }
        >
          If you forget your password, nobody can get you back in without one. It takes a minute:
          you write the key on paper and keep it safe.
        </Alert>
      )}
      <RecoveryKeyDialog open={making} onClose={() => setMaking(false)} />
    </>
  )
}
