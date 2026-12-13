import { LICENCE_CONTACT } from '@shared/licence'
import type { UpdateStatus } from '@shared/updates'
import { PageHeader } from '../components/ui'
import { UpdatePanel } from './UpdatePanel'

/**
 * Shown instead of the page when the signed update list says this version is too old to keep
 * using. Everything the shop saved stays; only the program needs to be updated. The sidebar and
 * sign out still work, so nobody is trapped.
 */
export function RequiredUpdateScreen({ status }: { status: UpdateStatus }): React.JSX.Element {
  return (
    <div className="max-w-2xl">
      <PageHeader
        title="StorePro needs to be updated"
        description={`This version (${status.currentVersion}) is too old to keep working. Update to ${status.latestVersion ?? 'the new version'} and carry on. All your shop's data is kept.`}
      />
      <div className="mt-4">
        <UpdatePanel status={status} />
        <p className="mt-6 text-sm text-fg-muted">
          Need help? Call {LICENCE_CONTACT.company} on {LICENCE_CONTACT.phone}.
        </p>
      </div>
    </div>
  )
}
