import { useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useState } from 'react'
import type { LabelPrinterConfig, PrinterDeviceInfo } from '@shared/ipc/contract'
import { LABEL_FIELD_OPTIONS, LABEL_SIZES, type LabelSizeId } from '@shared/labelSheet'
import { labelPrinterConfigSchema } from '@shared/schemas/printing'
import { Alert, Button, Card, Field, Select, Spinner, useToast } from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'

/** Default printer, label size, and fields shown on price and barcode labels. */
export function LabelPrinterSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const printers = useIpcQuery('printers:list')
  const config = useIpcQuery('printers:get-label-config')

  return (
    <Card title="Label printer">
      <p className="mb-4 text-sm text-fg-muted">For price and barcode labels.</p>
      {config.error ? (
        <Alert tone="danger">{describeError(config.error).message}</Alert>
      ) : !config.data ? (
        <Spinner label="Loading label printer settings" />
      ) : (
        <LabelPrinterForm
          key={JSON.stringify(config.data)}
          current={config.data}
          devices={printers.data ?? []}
          canEdit={canEdit}
        />
      )}
    </Card>
  )
}

function LabelPrinterForm({
  current,
  devices,
  canEdit
}: {
  current: LabelPrinterConfig
  devices: readonly PrinterDeviceInfo[]
  canEdit: boolean
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [draft, setDraft] = useState<LabelPrinterConfig>(current)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changed =
    draft.printerName !== current.printerName ||
    draft.sizeId !== current.sizeId ||
    LABEL_FIELD_OPTIONS.some(({ key }) => draft.fields[key] !== current.fields[key])

  const savedMissing =
    current.printerName !== null && !devices.some((d) => d.name === current.printerName)

  const printerOptions = [
    { value: '', label: 'Same as the receipt printer' },
    ...devices.map((d) => ({
      value: d.name,
      label: d.isDefault ? `${d.displayName} (Default)` : d.displayName
    })),
    ...(savedMissing && current.printerName !== null
      ? [{ value: current.printerName, label: `${current.printerName} (not connected)` }]
      : [])
  ]

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setError(null)
    const parsed = labelPrinterConfigSchema.safeParse(draft)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid label printer settings')
      return
    }
    setSaving(true)
    try {
      const saved = await invoke('printers:set-label-config', parsed.data)
      queryClient.setQueryData(['printers:get-label-config'], saved)
      toast.success('Label printer settings saved.')
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSave(event)} className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}

      <fieldset disabled={!canEdit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Printer">
          <Select
            value={draft.printerName ?? ''}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                printerName: event.target.value ? event.target.value : null
              }))
            }
            options={printerOptions}
          />
        </Field>

        <Field label="Label size">
          <Select
            value={draft.sizeId}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                sizeId: event.target.value as LabelSizeId
              }))
            }
            options={LABEL_SIZES.map((entry) => ({ value: entry.id, label: entry.name }))}
          />
        </Field>
      </fieldset>

      <fieldset disabled={!canEdit} className="space-y-2">
        <legend className="text-sm font-medium text-fg">Print on the label</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {LABEL_FIELD_OPTIONS.map(({ key, label }) => (
            <label key={key} className="flex cursor-pointer items-center gap-2 text-sm text-fg">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-input"
                checked={draft.fields[key]}
                onChange={(event) =>
                  setDraft((prev) => ({
                    ...prev,
                    fields: { ...prev.fields, [key]: event.target.checked }
                  }))
                }
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {canEdit && (
        <div className="flex items-center justify-end gap-3 pt-1">
          {changed && <span className="text-sm text-fg-muted">Unsaved changes</span>}
          <Button
            type="submit"
            variant="primary"
            icon={<Save />}
            loading={saving}
            disabled={!changed}
          >
            Save label printer settings
          </Button>
        </div>
      )}
    </form>
  )
}
