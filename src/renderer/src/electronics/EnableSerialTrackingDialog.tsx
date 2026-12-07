import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { formatQuantity } from '@shared/quantity'
import {
  Alert,
  Button,
  Dialog,
  Field,
  NumberInput,
  Spinner,
  TextArea,
  TextInput,
  useConfirm,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { describeError } from '../lib/describeError'
import { hasNoSerial, imeiWarningsFrom, parseSerialText, serialErrorsByLine } from './serialEntry'

/**
 * M25-05: switch serial tracking on for a product that already has stock. The units are
 * counted out, tracking is switched on, and the devices are counted back in with their serial
 * numbers, all in one step: if anything is refused, nothing changes.
 */
export function EnableSerialTrackingDialog({
  productId,
  warrantyMonths,
  onClose
}: {
  productId: number
  warrantyMonths: number
  onClose: () => void
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const confirm = useConfirm()
  const product = useQuery({
    queryKey: ['products:get', { productId }],
    queryFn: () => invoke('products:get', { productId })
  })
  const [texts, setTexts] = useState<Record<number, string>>({})
  const [months, setMonths] = useState(String(warrantyMonths))
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<number, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const variants = (product.data?.variants ?? []).flatMap((v) =>
    v.onHandMilli !== null && v.onHandMilli > 0 ? [{ ...v, onHandMilli: v.onHandMilli }] : []
  )
  const entriesOf = (variantId: number) => parseSerialText(texts[variantId] ?? '')
  const monthsValue = months === '' ? NaN : Number(months)
  const monthsError =
    Number.isInteger(monthsValue) && monthsValue >= 0 && monthsValue <= 120
      ? undefined
      : 'Enter 0 to 120 whole months'
  const anyNoSerial = variants.some((v) => hasNoSerial(entriesOf(v.variantId)))

  const submit = async (confirmImeiWarnings = false): Promise<void> => {
    setError(null)
    setErrors({})
    const missing = variants.filter((v) => entriesOf(v.variantId).length === 0)
    if (missing.length > 0) {
      setErrors(
        Object.fromEntries(
          missing.map((v) => [v.variantId, 'Enter the serial number of each device in stock'])
        )
      )
      return
    }
    if (monthsError) return
    setSaving(true)
    try {
      await invoke('serials:enable-tracking', {
        productId,
        warrantyMonths: monthsValue,
        lines: variants.map((v) => ({ variantId: v.variantId, entries: entriesOf(v.variantId) })),
        ...(anyNoSerial && reason.trim() !== '' ? { placeholderReason: reason.trim() } : {}),
        ...(confirmImeiWarnings ? { confirmImeiWarnings: true } : {})
      })
      toast.success('Serial tracking is on. The devices are in stock with their serial numbers.')
      await Promise.all(
        [
          'serials:get-settings',
          'products:get',
          'products:list',
          'inventory:list',
          'inventory:movements',
          'inventory:list-adjustments'
        ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
      )
      onClose()
    } catch (failure) {
      const warnings = imeiWarningsFrom(failure)
      if (warnings && !confirmImeiWarnings) {
        setSaving(false)
        const keep = await confirm({
          title: 'Keep these IMEI numbers?',
          description: `${warnings.join('. ')}. They may have been typed wrongly. Keep them only if you have checked the numbers on the devices.`,
          confirmLabel: 'Keep and switch on'
        })
        if (keep) await submit(true)
        return
      }
      const found = serialErrorsByLine(failure)
      setErrors(found)
      setError(Object.keys(found).length > 0 ? null : describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Enable serial tracking"
      description="Enter the serial number of each device now in stock. Stock is counted out, serial tracking is switched on, and the devices are counted back in. If anything is refused, nothing changes."
      closeOnBackdrop={false}
    >
      {product.error ? (
        <Alert tone="danger">{describeError(product.error).message}</Alert>
      ) : !product.data ? (
        <Spinner label="Loading" />
      ) : (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          className="space-y-4"
        >
          {error && <Alert tone="danger">{error}</Alert>}
          <p className="text-sm text-fg-muted">
            One line for each device. Paste a list, or scan them one after another. For a Dual-SIM
            phone put both IMEI numbers on one line, separated by a comma. A device with no serial
            number can be brought in by typing - on its line.
          </p>
          {variants.map((v) => {
            const entered = entriesOf(v.variantId).length
            const name = v.variantName ? `${product.data.name} ${v.variantName}` : product.data.name
            const stock = formatQuantity(v.onHandMilli)
            return (
              <div key={v.variantId} className="space-y-2">
                <Field
                  label={`${name}: ${stock} in stock`}
                  hint={`${entered} of ${stock} entered${entered === v.onHandMilli / 1000 ? ' ✓' : ''}`}
                  error={errors[v.variantId]}
                >
                  <TextArea
                    rows={Math.min(8, Math.max(3, Math.round(v.onHandMilli / 1000) + 1))}
                    spellCheck={false}
                    autoComplete="off"
                    className="font-mono"
                    value={texts[v.variantId] ?? ''}
                    onChange={(event) => {
                      const text = event.target.value
                      setTexts((c) => ({ ...c, [v.variantId]: text }))
                    }}
                  />
                </Field>
                {entered > 0 && entered !== v.onHandMilli / 1000 && (
                  <Alert tone="warning">
                    {`This is a count correction. Stock was ${stock}; with ${entered} serial ${entered === 1 ? 'number' : 'numbers'} it becomes ${entered}.`}
                  </Alert>
                )}
              </div>
            )
          })}
          {anyNoSerial && (
            <Field
              label="Why are some devices without a serial number?"
              hint="A manager's permission is needed. These devices get a temporary number to fill in later."
              required
            >
              <TextInput
                value={reason}
                maxLength={300}
                onChange={(event) => setReason(event.target.value)}
              />
            </Field>
          )}
          <Field label="Warranty (months)" hint="0 means no warranty." error={monthsError}>
            <NumberInput
              value={months}
              onValueChange={setMonths}
              decimals={0}
              min={0}
              suffix="months"
            />
          </Field>
          <div className="flex justify-end gap-3 pt-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="primary" loading={saving}>
              Switch on and count in
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
