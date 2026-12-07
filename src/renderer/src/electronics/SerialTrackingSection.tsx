import { useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useState } from 'react'
import type { SerialSettings } from '@shared/ipc/contract'
import { useCan } from '../auth/permissions'
import { Alert, Button, Field, NumberInput, RadioGroup, Spinner, useToast } from '../components/ui'
import { EnableSerialTrackingDialog } from './EnableSerialTrackingDialog'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'

/**
 * M25-03: on a product's screen, whether it carries serial numbers (one per device)
 * and how long its warranty is. Shown only while the Electronics module is on.
 */
export function SerialTrackingSection({
  productId,
  canManage
}: {
  productId: number
  canManage: boolean
}): React.JSX.Element {
  const settings = useIpcQuery('serials:get-settings', { productId })
  return (
    <section aria-labelledby="serial-tracking" className="space-y-3">
      <h3 id="serial-tracking" className="font-semibold">
        Serial numbers and warranty
      </h3>
      {settings.error ? (
        <Alert tone="danger">{describeError(settings.error).message}</Alert>
      ) : !settings.data ? (
        <Spinner label="Loading" />
      ) : (
        <TrackingForm
          // A fresh form after each save, so "unsaved changes" starts clean.
          key={`${settings.data.tracksSerials}-${settings.data.warrantyMonths}`}
          settings={settings.data}
          canManage={canManage}
        />
      )}
    </section>
  )
}

function TrackingForm({
  settings,
  canManage
}: {
  settings: SerialSettings
  canManage: boolean
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [tracks, setTracks] = useState(settings.tracksSerials ? 'yes' : 'no')
  const [months, setMonths] = useState(String(settings.warrantyMonths))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [enabling, setEnabling] = useState(false)
  const can = useCan()
  // M25-05: a product that has stock is switched on by counting its devices in.
  const canEnableFlow = canManage && can('stock.adjust') && settings.needsEnableFlow

  const monthsValue = months === '' ? NaN : Number(months)
  const monthsError =
    Number.isInteger(monthsValue) && monthsValue >= 0 && monthsValue <= 120
      ? undefined
      : 'Enter 0 to 120 whole months'
  const changed =
    (tracks === 'yes') !== settings.tracksSerials || monthsValue !== settings.warrantyMonths
  // Switching on is blocked now: say why, and keep the choice from being saved.
  const blocked = tracks === 'yes' && !settings.tracksSerials && settings.cannotEnableReason

  const save = async (): Promise<void> => {
    setError(null)
    setSaving(true)
    try {
      await invoke('serials:set-tracking', {
        productId: settings.productId,
        tracksSerials: tracks === 'yes',
        warrantyMonths: monthsValue
      })
      toast.success('Serial number settings saved.')
      await Promise.all(
        ['serials:get-settings', 'products:get', 'products:list'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] })
        )
      )
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}
      <fieldset disabled={!canManage} className="grid gap-4 sm:grid-cols-2">
        <legend className="sr-only">Serial number settings</legend>
        <RadioGroup
          legend="Serial numbers"
          name="tracksSerials"
          inline
          value={tracks}
          onChange={setTracks}
          options={[
            { value: 'no', label: "Don't track" },
            { value: 'yes', label: 'Track each device', description: 'Phones, TVs, laptops' }
          ]}
        />
        <Field
          label="Warranty (months)"
          hint="0 means no warranty. Devices already sold keep the months they were sold with."
          error={monthsError}
        >
          <NumberInput
            value={months}
            onValueChange={setMonths}
            decimals={0}
            min={0}
            suffix="months"
          />
        </Field>
      </fieldset>
      {blocked && (
        <Alert tone="warning" title="Can't switch on yet">
          {settings.cannotEnableReason}
        </Alert>
      )}
      {canEnableFlow && !settings.tracksSerials && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-surface-raised p-3">
          <p className="text-sm">
            This product has stock. Enter the serial number of each device to switch tracking on.
          </p>
          <Button onClick={() => setEnabling(true)}>Enable serial tracking</Button>
        </div>
      )}
      {enabling && (
        <EnableSerialTrackingDialog
          productId={settings.productId}
          warrantyMonths={Number.isInteger(monthsValue) ? monthsValue : settings.warrantyMonths}
          onClose={() => setEnabling(false)}
        />
      )}
      {canManage && (
        <div className="flex items-center justify-end gap-3">
          {changed && <span className="text-sm text-fg-muted">Unsaved changes</span>}
          <Button
            variant="primary"
            icon={<Save />}
            loading={saving}
            disabled={!changed || Boolean(monthsError) || Boolean(blocked)}
            onClick={() => void save()}
          >
            Save serial settings
          </Button>
        </div>
      )}
    </div>
  )
}
