import { useQueryClient } from '@tanstack/react-query'
import { Printer, Save, Scale } from 'lucide-react'
import { useState } from 'react'
import { STORE_LOGO_MAX_BYTES } from '@shared/a4Page'
import { TERMS_LABELS, TERMS_TYPES, type A4Extras } from '@shared/a4Extras'
import type {
  InvoicePrinterConfig,
  PrinterConfig,
  PrinterDeviceInfo,
  WeighBarcodeSettings
} from '@shared/ipc/contract'
import {
  invoicePrinterConfigSchema,
  printerConfigSchema,
  weighBarcodeSettingsSchema
} from '@shared/schemas/printing'
import {
  Alert,
  Button,
  Card,
  Field,
  Select,
  Spinner,
  TextArea,
  TextInput,
  useToast
} from '../components/ui'
import { invoke } from '../ipc/client'
import { useIpcQuery } from '../ipc/hooks'
import { describeError } from '../lib/describeError'
import { useStore } from '../store/storeContext'

/**
 * M21-03, M21-04: Receipt printer selection, thermal paper width (58 mm / 80 mm),
 * Windows driver vs. ESC/POS mode, auto-print toggle, cash drawer kick, and test print.
 */
export function ReceiptPrinterSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const printers = useIpcQuery('printers:list')
  const config = useIpcQuery('printers:get-config')

  return (
    <Card title="Receipt printer">
      {config.error ? (
        <Alert tone="danger">{describeError(config.error).message}</Alert>
      ) : !config.data ? (
        <Spinner label="Loading printer settings" />
      ) : (
        <ReceiptPrinterForm
          key={JSON.stringify(config.data)}
          current={config.data}
          devices={printers.data ?? []}
          canEdit={canEdit}
        />
      )}
      {config.data && <StoreLogoSection canEdit={canEdit} />}
      {config.data && <A4ExtrasSection canEdit={canEdit} />}
    </Card>
  )
}

function ReceiptPrinterForm({
  current,
  devices,
  canEdit
}: {
  current: PrinterConfig
  devices: readonly PrinterDeviceInfo[]
  canEdit: boolean
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [draft, setDraft] = useState<PrinterConfig>(current)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changed = JSON.stringify(draft) !== JSON.stringify(current)

  const printerOptions = [
    { value: '', label: 'System default printer' },
    ...devices.map((d) => ({
      value: d.name,
      label: d.isDefault ? `${d.displayName} (Default)` : d.displayName
    }))
  ]

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setError(null)
    const parsed = printerConfigSchema.safeParse(draft)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid printer settings')
      return
    }
    setSaving(true)
    try {
      const saved = await invoke('printers:set-config', parsed.data)
      queryClient.setQueryData(['printers:get-config'], saved)
      toast.success('Receipt printer settings saved.')
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  const handleTestPrint = async (): Promise<void> => {
    setError(null)
    setTesting(true)
    try {
      const result = await invoke('printers:test-print')
      toast.success(
        `Test receipt sent (${result.paperWidthMm} mm · ${
          result.printMode === 'escpos' ? 'ESC/POS' : 'Windows driver'
        }).`
      )
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setTesting(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSave(event)} className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}

      <fieldset disabled={!canEdit} className="grid grid-cols-1 gap-4 sm:grid-cols-3">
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

        <Field label="Thermal paper width" hint="58 mm (32 cols) or 80 mm (48 cols)">
          <Select
            value={String(draft.paperWidthMm)}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                paperWidthMm: Number(event.target.value) === 58 ? 58 : 80
              }))
            }
            options={[
              { value: '80', label: '80 mm (48 columns)' },
              { value: '58', label: '58 mm (32 columns)' }
            ]}
          />
        </Field>

        <Field label="Print mode" hint="Windows driver or raw ESC/POS commands">
          <Select
            value={draft.printMode}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                printMode: event.target.value === 'escpos' ? 'escpos' : 'driver'
              }))
            }
            options={[
              { value: 'driver', label: 'Windows printer driver' },
              { value: 'escpos', label: 'ESC/POS raw commands' }
            ]}
          />
        </Field>
      </fieldset>

      <fieldset disabled={!canEdit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex items-start gap-2.5 rounded-md border border-border p-3 text-sm cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-border"
            checked={draft.autoPrintReceipt}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, autoPrintReceipt: event.target.checked }))
            }
          />
          <span>
            <span className="font-medium text-fg block">
              Automatically print receipt after checkout
            </span>
            <span className="text-fg-muted">
              Sends the receipt to the printer as soon as payment is completed.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2.5 rounded-md border border-border p-3 text-sm cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-border"
            checked={draft.openCashDrawer}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, openCashDrawer: event.target.checked }))
            }
          />
          <span>
            <span className="font-medium text-fg block">
              Open cash drawer on cash sales (ESC/POS)
            </span>
            <span className="text-fg-muted">
              Sends an ESC/POS drawer kick pulse when a cash sale is printed in ESC/POS mode.
            </span>
          </span>
        </label>
      </fieldset>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Button icon={<Printer />} loading={testing} onClick={() => void handleTestPrint()}>
            Test print
          </Button>
          <div className="flex items-center gap-3">
            {changed && <span className="text-sm text-fg-muted">Unsaved changes</span>}
            <Button
              type="submit"
              variant="primary"
              icon={<Save />}
              loading={saving}
              disabled={!changed}
            >
              Save printer settings
            </Button>
          </div>
        </div>
      )}
    </form>
  )
}

/**
 * A4-02 and A4-18: the separate A4 invoice printer. It sits beside the receipt printer card and does
 * not change it. Shown to every store: a grocery store with wholesale customers can switch it on
 * too. Until it is switched on nothing changes anywhere else.
 */
export function InvoicePrinterSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  return <InvoicePrinterCard canEdit={canEdit} />
}

function InvoicePrinterCard({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const printers = useIpcQuery('printers:list')
  const config = useIpcQuery('printers:get-invoice-config')

  return (
    <Card title="Invoice printer (A4)">
      {config.error ? (
        <Alert tone="danger">{describeError(config.error).message}</Alert>
      ) : !config.data ? (
        <Spinner label="Loading invoice printer settings" />
      ) : (
        <InvoicePrinterForm
          key={JSON.stringify(config.data)}
          current={config.data}
          devices={printers.data ?? []}
          canEdit={canEdit}
        />
      )}
    </Card>
  )
}

/** The shop's logo, printed above the store name on every bill and A4 page. */
function StoreLogoSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const logo = useIpcQuery('invoices:get-logo')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dataUrl = logo.data?.dataUrl ?? null

  const save = async (value: string | null): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const saved = await invoke('invoices:set-logo', { dataUrl: value })
      queryClient.setQueryData(['invoices:get-logo'], saved)
      toast.success(value === null ? 'Logo removed.' : 'Logo saved.')
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return
    setError(null)
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      setError('Choose a PNG or JPEG picture.')
      return
    }
    if (file.size > STORE_LOGO_MAX_BYTES) {
      setError('That picture is too big. Choose one smaller than 150 KB.')
      return
    }
    const text = await new Promise<string | null>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(file)
    })
    if (text === null) {
      setError('That picture could not be read.')
      return
    }
    await save(text)
  }

  return (
    <div className="mt-4 border-t border-border pt-4">
      <h3 className="text-sm font-semibold text-fg">Store logo</h3>
      <p className="mt-1 text-sm text-fg-muted">
        Printed above the store name on every bill and A4 page. Use a PNG or JPEG picture smaller
        than 150 KB. A black and white picture prints best on a thermal receipt.
      </p>
      {error && (
        <div className="mt-2">
          <Alert tone="danger">{error}</Alert>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-4">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt="Store logo"
            className="max-h-20 max-w-[220px] rounded border border-border bg-white p-1 object-contain"
          />
        ) : (
          <span className="text-sm text-fg-muted">No logo yet.</span>
        )}
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex">
              <span className="sr-only">Choose a logo picture</span>
              <input
                type="file"
                accept="image/png,image/jpeg"
                aria-label="Choose a logo picture"
                disabled={busy}
                className="text-sm"
                onChange={(event) => {
                  const input = event.currentTarget
                  void handleFile(input.files?.[0]).finally(() => {
                    input.value = ''
                  })
                }}
              />
            </label>
            {dataUrl && (
              <Button disabled={busy} onClick={() => void save(null)}>
                Remove logo
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Terms and conditions for each kind of A4 page, and the signature block (A4-20). */
function A4ExtrasSection({ canEdit }: { canEdit: boolean }): React.JSX.Element {
  const extras = useIpcQuery('printers:get-a4-extras')
  return (
    <div className="mt-4 border-t border-border pt-4">
      <h3 className="text-sm font-semibold text-fg">Terms and signature on A4 pages</h3>
      <p className="mt-1 text-sm text-fg-muted">
        Terms print at the bottom of the A4 page. Each kind of page can have its own. Leave a box
        empty to print no terms on that page.
      </p>
      {extras.error ? (
        <div className="mt-2">
          <Alert tone="danger">{describeError(extras.error).message}</Alert>
        </div>
      ) : !extras.data ? (
        <Spinner label="Loading terms" />
      ) : (
        <A4ExtrasForm key={JSON.stringify(extras.data)} current={extras.data} canEdit={canEdit} />
      )}
    </div>
  )
}

function A4ExtrasForm({
  current,
  canEdit
}: {
  current: A4Extras
  canEdit: boolean
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [draft, setDraft] = useState<A4Extras>(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (next: A4Extras): Promise<void> => {
    setError(null)
    setBusy(true)
    try {
      const saved = await invoke('printers:set-a4-extras', next)
      queryClient.setQueryData(['printers:get-a4-extras'], saved)
      toast.success('Terms and signature saved.')
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return
    setError(null)
    if (file.type !== 'image/png' && file.type !== 'image/jpeg') {
      setError('Choose a PNG or JPEG picture.')
      return
    }
    if (file.size > STORE_LOGO_MAX_BYTES) {
      setError('That picture is too big. Choose one smaller than 150 KB.')
      return
    }
    const text = await new Promise<string | null>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => resolve(null)
      reader.readAsDataURL(file)
    })
    if (text === null) {
      setError('That picture could not be read.')
      return
    }
    setDraft((old) => ({ ...old, signatureImage: text }))
  }

  return (
    <div className="mt-3 grid gap-3">
      {error && <Alert tone="danger">{error}</Alert>}
      {TERMS_TYPES.map((type) => (
        <Field
          key={`${type}-title`}
          label={`${TERMS_LABELS[type]} heading`}
          hint="Printed at the top of the page. Empty: the standard heading."
        >
          <TextInput
            value={draft.titles[type]}
            maxLength={40}
            disabled={!canEdit}
            onChange={(event) => {
              const value = event.target.value
              setDraft((old) => ({ ...old, titles: { ...old.titles, [type]: value } }))
            }}
          />
        </Field>
      ))}
      {TERMS_TYPES.map((type) => (
        <Field key={type} label={`${TERMS_LABELS[type]} terms`}>
          <TextArea
            rows={3}
            value={draft.terms[type]}
            disabled={!canEdit}
            onChange={(event) => {
              const value = event.target.value
              setDraft((old) => ({ ...old, terms: { ...old.terms, [type]: value } }))
            }}
          />
        </Field>
      ))}
      <Field
        label="UPI id for the QR code"
        hint="For example shop@bank. An invoice with money still due shows a QR code to pay it."
      >
        <TextInput
          value={draft.upiId}
          maxLength={100}
          disabled={!canEdit}
          onChange={(event) => {
            const value = event.target.value
            setDraft((old) => ({ ...old, upiId: value }))
          }}
        />
      </Field>
      <Field
        label="Signatory title"
        hint="Printed under the signature line. Empty: Authorised signatory."
      >
        <TextInput
          value={draft.signatoryTitle}
          maxLength={60}
          disabled={!canEdit}
          onChange={(event) => {
            const value = event.target.value
            setDraft((old) => ({ ...old, signatoryTitle: value }))
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        {draft.signatureImage ? (
          <img
            src={draft.signatureImage}
            alt="Signature"
            className="max-h-16 max-w-[200px] rounded border border-border bg-white p-1 object-contain"
          />
        ) : (
          <span className="text-sm text-fg-muted">No signature picture yet.</span>
        )}
        {canEdit && (
          <>
            <input
              type="file"
              accept="image/png,image/jpeg"
              aria-label="Choose a signature picture"
              disabled={busy}
              className="text-sm"
              onChange={(event) => {
                const input = event.currentTarget
                void handleFile(input.files?.[0]).finally(() => {
                  input.value = ''
                })
              }}
            />
            {draft.signatureImage && (
              <Button
                disabled={busy}
                onClick={() => setDraft((old) => ({ ...old, signatureImage: null }))}
              >
                Remove signature picture
              </Button>
            )}
          </>
        )}
      </div>
      {canEdit && (
        <div>
          <Button variant="primary" disabled={busy} onClick={() => void save(draft)}>
            <Save aria-hidden className="size-4" /> Save terms and signature
          </Button>
        </div>
      )}
    </div>
  )
}

function InvoicePrinterForm({
  current,
  devices,
  canEdit
}: {
  current: InvoicePrinterConfig
  devices: readonly PrinterDeviceInfo[]
  canEdit: boolean
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [draft, setDraft] = useState<InvoicePrinterConfig>(current)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changed = JSON.stringify(draft) !== JSON.stringify(current)

  const printerOptions = [
    { value: '', label: 'Choose a printer' },
    ...devices.map((d) => ({
      value: d.name,
      label: d.isDefault ? `${d.displayName} (Default)` : d.displayName
    }))
  ]

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setError(null)
    const parsed = invoicePrinterConfigSchema.safeParse(draft)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid invoice printer settings')
      return
    }
    setSaving(true)
    try {
      const saved = await invoke('printers:set-invoice-config', parsed.data)
      queryClient.setQueryData(['printers:get-invoice-config'], saved)
      toast.success('Invoice printer settings saved.')
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  const handleTestPrint = async (): Promise<void> => {
    setError(null)
    setTesting(true)
    try {
      const result = await invoke('printers:test-invoice-print')
      toast.success(`Test page sent to ${result.printerName} (${result.paperSize}).`)
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setTesting(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSave(event)} className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}

      <p className="text-sm text-fg-muted">
        Print bills on A4 paper with a normal office printer. This does not change the receipt
        printer above.
      </p>

      <fieldset disabled={!canEdit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Invoice printer" hint="The printer that holds A4 paper">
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

        <Field label="Paper size">
          <Select
            value={draft.paperSize}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                paperSize: event.target.value === 'A5' ? 'A5' : 'A4'
              }))
            }
            options={[
              { value: 'A4', label: 'A4 (210 × 297 mm)' },
              { value: 'A5', label: 'A5 sideways, half a sheet (210 × 148 mm)' }
            ]}
          />
        </Field>

        <Field label="Copies of a new invoice">
          <Select
            value={String(draft.copies ?? 1)}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                copies: event.target.value === '3' ? 3 : event.target.value === '2' ? 2 : 1
              }))
            }
            options={[
              { value: '1', label: '1 copy' },
              { value: '2', label: '2 copies: original and duplicate' },
              { value: '3', label: '3 copies: original, duplicate and triplicate' }
            ]}
          />
        </Field>
      </fieldset>

      <fieldset disabled={!canEdit} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex items-start gap-2.5 rounded-md border border-border p-3 text-sm cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-border"
            checked={draft.enabled}
            onChange={(event) =>
              setDraft((prev) => {
                const enabled = event.target.checked
                return enabled
                  ? { ...prev, enabled }
                  : { ...prev, enabled, onlyPrinter: false, autoPrintAfterCheckout: 'none' }
              })
            }
          />
          <span>
            <span className="font-medium text-fg block">Print A4 invoices</span>
            <span className="text-fg-muted">
              Adds the A4 print buttons to bills. You must choose the invoice printer first.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2.5 rounded-md border border-border p-3 text-sm cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-border"
            checked={draft.onlyPrinter}
            disabled={!draft.enabled}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                onlyPrinter: event.target.checked,
                autoPrintAfterCheckout: event.target.checked
                  ? 'invoice'
                  : prev.autoPrintAfterCheckout
              }))
            }
          />
          <span>
            <span className="font-medium text-fg block">This is my only printer</span>
            <span className="text-fg-muted">
              Every bill and slip prints on A4 and the thermal receipt buttons are hidden. The cash
              drawer belongs to the receipt printer, so it will not open.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2.5 rounded-md border border-border p-3 text-sm cursor-pointer sm:col-span-2">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-border"
            checked={draft.autoPrintAfterCheckout === 'invoice'}
            disabled={!draft.enabled || draft.onlyPrinter}
            onChange={(event) =>
              setDraft((prev) => ({
                ...prev,
                autoPrintAfterCheckout: event.target.checked ? 'invoice' : 'none'
              }))
            }
          />
          <span>
            <span className="font-medium text-fg block">
              Automatically print the invoice after checkout
            </span>
            <span className="text-fg-muted">
              {draft.onlyPrinter
                ? 'Always on while this is your only printer.'
                : 'Sends the A4 invoice to the invoice printer as soon as payment is completed.'}
            </span>
          </span>
        </label>
      </fieldset>

      {canEdit && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <Button
            icon={<Printer />}
            loading={testing}
            disabled={current.printerName === null}
            onClick={() => void handleTestPrint()}
          >
            Test invoice print
          </Button>
          <div className="flex items-center gap-3">
            {changed && <span className="text-sm text-fg-muted">Unsaved changes</span>}
            <Button
              type="submit"
              variant="primary"
              icon={<Save />}
              loading={saving}
              disabled={!changed}
            >
              Save invoice printer settings
            </Button>
          </div>
        </div>
      )}
    </form>
  )
}

/**
 * M24-02: Variable-weight and embedded-price EAN-13 barcode prefix settings
 * for grocery weighing scales.
 */
export function WeighBarcodeSection({ canEdit }: { canEdit: boolean }): React.JSX.Element | null {
  const store = useStore()
  const groceryEnabled = store.enabledModules.includes('grocery')
  const config = useIpcQuery('grocery:get-weigh-barcode')

  if (!groceryEnabled) return null

  return (
    <Card title="Scale barcodes (Grocery)">
      {config.error ? (
        <Alert tone="danger">{describeError(config.error).message}</Alert>
      ) : !config.data ? (
        <Spinner label="Loading scale barcode settings" />
      ) : (
        <WeighBarcodeForm
          key={JSON.stringify(config.data)}
          current={config.data}
          canEdit={canEdit}
        />
      )}
    </Card>
  )
}

function WeighBarcodeForm({
  current,
  canEdit
}: {
  current: WeighBarcodeSettings
  canEdit: boolean
}): React.JSX.Element {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [draft, setDraft] = useState<WeighBarcodeSettings>(current)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changed = JSON.stringify(draft) !== JSON.stringify(current)

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setError(null)
    const parsed = weighBarcodeSettingsSchema.safeParse(draft)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid scale barcode settings')
      return
    }
    setSaving(true)
    try {
      const saved = await invoke('grocery:set-weigh-barcode', parsed.data)
      queryClient.setQueryData(['grocery:get-weigh-barcode'], saved)
      toast.success('Scale barcode settings saved.')
    } catch (failure) {
      setError(describeError(failure).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSave(event)} className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}

      <fieldset disabled={!canEdit} className="space-y-4">
        <label className="flex items-start gap-2.5 rounded-md border border-border p-3 text-sm cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-border"
            checked={draft.enabled}
            onChange={(event) => setDraft((prev) => ({ ...prev, enabled: event.target.checked }))}
          />
          <span>
            <span className="font-medium text-fg block">Enable variable-weight scale barcodes</span>
            <span className="text-fg-muted">
              Parses 13-digit EAN-13 scale barcodes (`PP IIIII VVVVV C`) into item code and weight
              in grams or total price.
            </span>
          </span>
        </label>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Weight barcode prefix (2 digits)"
            hint="Default 20 — 5-digit value is weight in grams (e.g. 00750 = 0.75 kg)"
          >
            <TextInput
              value={draft.weightPrefix}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, weightPrefix: event.target.value }))
              }
              maxLength={2}
              inputMode="numeric"
            />
          </Field>

          <Field
            label="Price barcode prefix (2 digits)"
            hint="Default 21 — 5-digit value is total price in minor units / paise"
          >
            <TextInput
              value={draft.pricePrefix}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, pricePrefix: event.target.value }))
              }
              maxLength={2}
              inputMode="numeric"
            />
          </Field>
        </div>
      </fieldset>

      {canEdit && (
        <div className="flex items-center justify-end gap-3 pt-1">
          {changed && <span className="text-sm text-fg-muted">Unsaved changes</span>}
          <Button
            type="submit"
            variant="primary"
            icon={<Scale />}
            loading={saving}
            disabled={!changed}
          >
            Save scale barcode settings
          </Button>
        </div>
      )}
    </form>
  )
}
