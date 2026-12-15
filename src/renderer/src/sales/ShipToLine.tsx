import { useState } from 'react'
import { Button, TextArea } from '../components/ui'

/**
 * The two addresses of a bill. The billing address is the customer's saved address. The delivery
 * address is where the goods go: the customer's saved delivery address, or one typed for this bill,
 * or the billing address when neither is set. A delivery address typed here is kept on the sale and
 * printed on the A4 invoice. Left empty, the customer's saved delivery address (if there is one) is used.
 */
export function ShipToLine({
  value,
  onChange,
  billingAddress,
  savedDeliveryAddress
}: {
  value: string
  onChange: (next: string) => void
  billingAddress: string
  savedDeliveryAddress: string
}): React.JSX.Element {
  const [open, setOpen] = useState(value !== '')
  const delivery =
    value.trim() !== ''
      ? value.trim()
      : savedDeliveryAddress.trim() !== ''
        ? savedDeliveryAddress.trim()
        : null
  return (
    <div className="space-y-2 rounded-md border border-border bg-surface-subtle p-3 text-sm">
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <div className="font-medium text-fg">Billing address</div>
          <div className="whitespace-pre-line text-fg-muted">
            {billingAddress.trim() !== '' ? billingAddress.trim() : 'No address saved'}
          </div>
        </div>
        <div>
          <div className="font-medium text-fg">Delivery address</div>
          <div className="whitespace-pre-line text-fg-muted">
            {delivery ?? 'Same as the billing address'}
          </div>
        </div>
      </div>
      {open ? (
        <div className="space-y-1">
          <label className="block font-medium" htmlFor="ship-to">
            Delivery address for this bill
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
            <span id="ship-to-hint" className="text-fg-muted">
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
      ) : (
        <div>
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
            Deliver to a different address
          </Button>
        </div>
      )}
    </div>
  )
}
