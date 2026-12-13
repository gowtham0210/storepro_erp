import { Card } from '../components/ui'
import { UpdatePanel } from './UpdatePanel'
import { useUpdateStatus } from './useUpdateStatus'

/** Settings, Updates: check for updates, download and install, all inside StorePro. */
export function UpdateSection(): React.JSX.Element {
  const status = useUpdateStatus()
  return (
    <Card title="Updates">
      <p className="mb-4 text-fg-muted">
        {status ? `You are using StorePro ${status.currentVersion}. ` : ''}
        Updating keeps all your shop&apos;s data.
      </p>
      <UpdatePanel status={status} />
    </Card>
  )
}
