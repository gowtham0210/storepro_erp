import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Button, TextInput } from '../components/ui'
import type { CartReferences } from './cart'

const MAX_CUSTOM = 4

/**
 * The buyer's order number and date, and up to four details the shop wants on this bill (for
 * example "Vehicle no."). They are kept on the sale and printed on the A4 invoice.
 */
export function BillDetailsLine({
  value,
  onChange
}: {
  value: CartReferences
  onChange: (next: CartReferences) => void
}): React.JSX.Element {
  const filled = value.poNumber !== '' || value.poDate !== '' || value.custom.length > 0
  const [open, setOpen] = useState(filled)
  if (!open) {
    return (
      <div>
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
          Add order number or other details
        </Button>
      </div>
    )
  }
  return (
    <div className="space-y-2 rounded-md border border-border bg-surface-subtle p-3 text-sm">
      <div className="font-medium text-fg">Bill details</div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="font-medium">Buyer’s order number</span>
          <TextInput
            value={value.poNumber}
            maxLength={60}
            onChange={(event) => onChange({ ...value, poNumber: event.target.value })}
          />
        </label>
        <label className="block">
          <span className="font-medium">Buyer’s order date</span>
          <TextInput
            type="date"
            value={value.poDate}
            onChange={(event) => onChange({ ...value, poDate: event.target.value })}
          />
        </label>
      </div>
      {value.custom.map((item, index) => (
        <div key={index} className="grid items-end gap-2 sm:grid-cols-[1fr_2fr_auto]">
          <label className="block">
            <span className="font-medium">Detail name</span>
            <TextInput
              value={item.label}
              maxLength={40}
              onChange={(event) =>
                onChange({
                  ...value,
                  custom: value.custom.map((c, i) =>
                    i === index ? { ...c, label: event.target.value } : c
                  )
                })
              }
            />
          </label>
          <label className="block">
            <span className="font-medium">Detail</span>
            <TextInput
              value={item.value}
              maxLength={120}
              onChange={(event) =>
                onChange({
                  ...value,
                  custom: value.custom.map((c, i) =>
                    i === index ? { ...c, value: event.target.value } : c
                  )
                })
              }
            />
          </label>
          <Button
            size="sm"
            variant="ghost"
            icon={<X />}
            aria-label={`Remove detail ${index + 1}`}
            onClick={() =>
              onChange({ ...value, custom: value.custom.filter((_, i) => i !== index) })
            }
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {value.custom.length < MAX_CUSTOM ? (
          <Button
            size="sm"
            variant="ghost"
            icon={<Plus />}
            onClick={() =>
              onChange({ ...value, custom: [...value.custom, { label: '', value: '' }] })
            }
          >
            Add a detail
          </Button>
        ) : (
          <span className="text-fg-muted">At most 4 extra details.</span>
        )}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onChange({ poNumber: '', poDate: '', custom: [] })
            setOpen(false)
          }}
        >
          Remove all
        </Button>
      </div>
      <div className="text-fg-muted">Printed on the A4 invoice.</div>
    </div>
  )
}
