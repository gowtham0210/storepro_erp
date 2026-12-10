import { useState } from 'react'
import { Button } from '../components/ui/Button'
import { useConfirm } from '../components/ui/ConfirmDialog'
import { TONE_SOFT } from '../components/ui/tones'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'

/**
 * A bar at the top while the shop is the built-in sample shop: everything in it is made up, and one
 * button throws it away and starts the real set-up. The licence and the trial are kept. Only an
 * administrator can press it; the main process checks that, and refuses for a real shop.
 */
export function SampleBanner(): React.JSX.Element | null {
  const status = useIpcQuery('sample:get-status')
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!status.data?.isSample) return null

  const startRealShop = async (): Promise<void> => {
    setError(null)
    const ok = await confirm({
      title: 'Start your real shop?',
      description:
        'The sample products, customers and bills will be deleted. StorePro will restart and ask for your own shop details. Your free trial days are kept. This cannot be undone.',
      confirmLabel: 'Delete sample and start',
      tone: 'danger'
    })
    if (!ok) return
    setBusy(true)
    try {
      await invoke('sample:start-real-shop')
      // StorePro closes and opens again by itself; nothing more to do here.
    } catch (failure) {
      setBusy(false)
      setError(describeError(failure).message)
    }
  }

  return (
    <div
      role="status"
      className={`flex shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 border-b px-4 py-1 text-sm ${TONE_SOFT['info']}`}
    >
      <span>
        <strong>Sample shop.</strong> Everything here is made up, so try anything. If you sign out,
        sign in as <strong>{status.data.username}</strong> with password{' '}
        <strong>{status.data.password}</strong>.
      </span>
      <Button size="sm" onClick={() => void startRealShop()} disabled={busy}>
        {busy ? 'Restarting…' : 'Start my real shop'}
      </Button>
      {error && <span className="text-danger">{error}</span>}
    </div>
  )
}
