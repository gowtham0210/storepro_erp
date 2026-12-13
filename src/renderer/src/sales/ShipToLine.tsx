import { useState } from 'react'
import { Button, TextArea } from '../components/ui'

/**
 * Where this bill's goods are delivered, when it is not the customer's saved delivery address. It is
 * kept on the sale and printed on the A4 invoice. Left empty, the customer's saved delivery address
 * (if there is one) is used.
 */
export function ShipToLine({
  value,
  onChange
}: {
  value: string
  onChange: (next: string) => void
}): React.JSX.Element {
  const [open, setOpen] = useState(value !== '')
  if (!open) {
    return (
      <div>
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
          Deliver to a different address
        </Button>
      </div>
    )
  }
  return (
    <div className="space-y-1 rounded-md border border-border bg-surface-subtle p-3">
      <label className="block text-sm font-medium" htmlFor="ship-to">
        Deliver to
      </label>
      <TextArea
        id="ship-to"
        rows={2}
        maxLength={300}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby="ship-to-hint"
      />
      <div className="flex items-center justify-between gap-2">
        <span id="ship-to-hint" className="text-sm text-fg-muted">
          Printed on the A4 invoice. Leave empty to use the customer’s saved delivery address.
        </span>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onChange('')
            setOpen(false)
          }}
        >
          Remove
        </Button>
      </div>
    </div>
  )
}
