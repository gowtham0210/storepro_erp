import { useQuery } from '@tanstack/react-query'
import { useEffect, type ReactNode } from 'react'
import { isUsable } from '@shared/licence'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { Spinner } from '../components/ui/Spinner'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ActivationScreen } from './ActivationScreen'
import { LockedScreen } from './LockedScreen'

/** How often a running copy asks again, so a trial that ends while StorePro is open still locks it. */
const RECHECK_MS = 10 * 60 * 1000

/**
 * Release 1.3: in front of everything else. A shop that has not started its trial sees the
 * activation screen; a trial that has ended (or a licence that is not valid) sees a message with
 * Deep Web Studio's phone number. Only an active trial or licence shows the rest of StorePro. The
 * main process refuses every other request in these states too, so this is not the only guard.
 */
export function LicenceGate({ children }: { children: ReactNode }): React.JSX.Element {
  const status = useQuery({
    queryKey: ['licence:get-status'],
    queryFn: () => invoke('licence:get-status'),
    refetchInterval: RECHECK_MS,
    refetchOnWindowFocus: true
  })
  const usable = status.data ? isUsable(status.data.state) : false

  // Quietly pick up a paid licence or an extension from the server while the internet is there.
  useEffect(() => {
    if (!usable) return
    void invoke('licence:refresh')
      .then(() => status.refetch())
      .catch(() => undefined)
    // Once per time StorePro opens; the status query repeats on its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable])

  if (status.error) {
    const { title, message } = describeError(status.error)
    return (
      <div className="flex h-screen items-center justify-center p-6">
        <Alert tone="danger" title={title}>
          {message}
          <div className="mt-3">
            <Button onClick={() => void status.refetch()}>Try again</Button>
          </div>
        </Alert>
      </div>
    )
  }
  if (!status.data) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Spinner label="Checking your licence" />
      </div>
    )
  }
  if (usable) return <>{children}</>
  if (status.data.state === 'not_activated') {
    return <ActivationScreen status={status.data} onChanged={() => void status.refetch()} />
  }
  return <LockedScreen status={status.data} onChanged={() => void status.refetch()} />
}
