import { Rocket } from 'lucide-react'
import { useState } from 'react'
import { LICENCE_CONTACT, LICENCE_TRIAL_DAYS, type LicenceStatus } from '@shared/licence'
import { activateLicenceSchema } from '@shared/schemas/licence'
import { AuthLayout } from '../auth/AuthLayout'
import { Alert } from '../components/ui/Alert'
import { Button } from '../components/ui/Button'
import { Field } from '../components/ui/Field'
import { TextInput } from '../components/ui/TextInput'
import { useForm } from '../forms/useForm'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { ActivationCodeForm } from './ActivationCodeForm'

/**
 * The first screen of a new install: the shop starts its free trial. The server decides whether
 * this shop may have one; the screen only collects the shop's name, phone and email.
 */
export function ActivationScreen({
  status,
  onChanged
}: {
  status: LicenceStatus
  onChanged: () => void
}): React.JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const [withCode, setWithCode] = useState(false)

  const form = useForm({
    schema: activateLicenceSchema,
    initialValues: { businessName: '', phone: '', email: '' },
    onSubmit: async (values) => {
      setError(null)
      try {
        await invoke('licence:activate', values)
        onChanged()
      } catch (failure) {
        if (!form.applyServerError(failure)) {
          // The server's own words ("A trial was already started...") are written for the shop.
          setError(
            failure instanceof Error && failure.message
              ? failure.message
              : describeError(failure).message
          )
        }
      }
    }
  })

  if (withCode) {
    return (
      <ActivationCodeForm status={status} onChanged={onChanged} onBack={() => setWithCode(false)} />
    )
  }

  return (
    <AuthLayout
      title={`Start your ${LICENCE_TRIAL_DAYS}-day free trial`}
      description="Billing, stock, GST, customers and, for electronics shops, serial numbers and warranty. No card needed."
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={() => setWithCode(true)}>
            I have an activation code
          </Button>
          <p className="mt-2">
            Need help? Contact {LICENCE_CONTACT.company} on {LICENCE_CONTACT.phone}.
          </p>
        </>
      }
    >
      <form noValidate onSubmit={(event) => void form.handleSubmit(event)} className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Shop name" error={form.errors['businessName']}>
          <TextInput {...form.field('businessName')} autoComplete="organization" autoFocus />
        </Field>
        <Field label="Phone number" error={form.errors['phone']}>
          <TextInput {...form.field('phone')} type="tel" autoComplete="tel" inputMode="tel" />
        </Field>
        <Field
          label="Email"
          hint="Needs the internet once. We use these only to give you the trial."
          error={form.errors['email']}
        >
          <TextInput {...form.field('email')} type="email" autoComplete="email" />
        </Field>
        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          icon={<Rocket />}
          loading={form.submitting}
        >
          Start free trial
        </Button>
      </form>
    </AuthLayout>
  )
}
