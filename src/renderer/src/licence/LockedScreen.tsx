import { useState } from 'react'
import { LICENCE_CONTACT, type LicenceStatus } from '@shared/licence'
import { AuthLayout } from '../auth/AuthLayout'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { ActivationCodeForm } from './ActivationCodeForm'

/**
 * Shown when the trial has ended, or the licence is not valid for this computer. The message says
 * what happened and gives Deep Web Studio's phone number. A shop that has paid can type its code.
 * Nothing the shop saved is lost or hidden from the shop: the data is still on this computer.
 */
export function LockedScreen({
  status,
  onChanged
}: {
  status: LicenceStatus
  onChanged: () => void
}): React.JSX.Element {
  const [withCode, setWithCode] = useState(false)
  if (withCode) {
    return (
      <ActivationCodeForm status={status} onChanged={onChanged} onBack={() => setWithCode(false)} />
    )
  }
  return (
    <AuthLayout
      title={status.state === 'expired' ? 'Your trial has ended' : 'StorePro is locked'}
      description="Your shop's data is safe on this computer."
      footer={
        <Button variant="ghost" size="sm" onClick={() => setWithCode(true)}>
          I have an activation code
        </Button>
      }
    >
      <Alert tone="warning" title={status.message}>
        <p className="mt-2 text-lg font-semibold">
          {LICENCE_CONTACT.company}:{' '}
          <a className="underline" href={`tel:${LICENCE_CONTACT.phone}`}>
            {LICENCE_CONTACT.phone}
          </a>
        </p>
      </Alert>
      <div className="mt-4">
        <Button onClick={onChanged}>Check again</Button>
      </div>
    </AuthLayout>
  )
}
