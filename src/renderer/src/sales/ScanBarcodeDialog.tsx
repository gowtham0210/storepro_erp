import { ScanBarcode } from 'lucide-react'
import type { RefObject } from 'react'
import { Alert, Button, Dialog, Field, TextInput } from '../components/ui'

/**
 * Scan a barcode or type an SKU: the same field and button the counter had before the search bar
 * took its place, now in a window that opens with F3 or the Scan barcode button. It stays open so
 * several codes can be entered one after another; Done closes it.
 */
export function ScanBarcodeDialog({
  inputRef,
  value,
  onChange,
  onSubmit,
  scanning,
  error,
  lastAdded,
  onClose
}: {
  inputRef: RefObject<HTMLInputElement | null>
  value: string
  onChange: (text: string) => void
  onSubmit: () => void
  scanning: boolean
  error: string | null
  /** The item the last scan put on the bill, so the person can see it worked. */
  lastAdded: string | null
  onClose: () => void
}): React.JSX.Element {
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title="Scan barcode"
      description="Scan a barcode, or type an SKU or serial number, and press Enter."
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
        className="space-y-4"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field label="Scan barcode or enter SKU">
              <TextInput
                ref={inputRef}
                value={value}
                onChange={(event) => onChange(event.target.value)}
                placeholder="Scan barcode or type SKU and press Enter…"
                autoFocus
              />
            </Field>
          </div>
          <Button type="submit" variant="primary" icon={<ScanBarcode />} loading={scanning}>
            Add item
          </Button>
        </div>

        {error && <Alert tone="danger">{error}</Alert>}
        {!error && lastAdded && (
          <p role="status" className="text-fg-muted">
            {`Added to the bill: ${lastAdded}`}
          </p>
        )}

        <div className="flex justify-end pt-2">
          <Button onClick={onClose}>Done</Button>
        </div>
      </form>
    </Dialog>
  )
}
