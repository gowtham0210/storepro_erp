import { LICENCE_CONTACT } from '@shared/licence'
import { TONE_SOFT } from '../components/ui/tones'
import { useIpcQuery } from '../ipc/hooks'
import { cx } from '../lib/cx'

/** A thin bar at the top while the shop is on its free trial: the days left, and who to call. */
export function TrialBanner(): React.JSX.Element | null {
  const status = useIpcQuery('licence:get-status')
  if (status.data?.state !== 'trial') return null
  const days = status.data.daysLeft ?? 0
  const soon = days <= 3
  return (
    <p
      role="status"
      className={cx(
        'shrink-0 border-b px-4 py-1 text-center text-sm',
        TONE_SOFT[soon ? 'warning' : 'info']
      )}
    >
      {days <= 1 ? 'Your free trial ends today.' : `Free trial: ${days} days left.`} To keep using
      StorePro, contact {LICENCE_CONTACT.company} on {LICENCE_CONTACT.phone}.
    </p>
  )
}
