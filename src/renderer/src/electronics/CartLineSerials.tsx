import { X } from 'lucide-react'
import { useState } from 'react'
import { Badge, Button, TextInput } from '../components/ui'
import type { CartLine } from '../sales/cart'

/**
 * M25-06: under a bill line of an item that tracks serial numbers: the devices picked, and a
 * box to scan or type the next serial or IMEI. Each unit on the line needs one device.
 */
export function CartLineSerials({
  line,
  onAdd,
  onRemove
}: {
  line: CartLine
  /** Looks the device up and adds it. Returns what went wrong, or null when it was added. */
  onAdd: (text: string) => Promise<string | null>
  onRemove: (serialUnitId: number) => void
}): React.JSX.Element {
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const units = Math.round(line.quantityMilli / 1000)
  const open = units - line.serials.length

  const submit = async (): Promise<void> => {
    const typed = text.trim()
    if (typed === '' || busy) return
    setBusy(true)
    setError(null)
    // Cleared at once: a scanner may send the next number while this one is looked up.
    setText((current) => (current.trim() === typed ? '' : current))
    const problem = await onAdd(typed)
    setBusy(false)
    if (problem) {
      setError(problem)
      setText((current) => (current === '' ? typed : current))
    }
  }

  return (
    <div className="mt-2 space-y-2">
      {line.serials.length > 0 && (
        <ul aria-label={`Serial numbers of ${line.item.name}`} className="flex flex-wrap gap-1.5">
          {line.serials.map((serial) => (
            <li key={serial.serialUnitId}>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-sm ${
                  serial.problem ? 'border-danger text-danger' : 'border-border bg-surface-subtle'
                }`}
              >
                {serial.serialPrimary}
                {serial.serialSecondary ? ` / ${serial.serialSecondary}` : ''}
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<X />}
                  aria-label={`Remove serial number ${serial.serialPrimary}`}
                  onClick={() => onRemove(serial.serialUnitId)}
                />
              </span>
              {serial.problem && <span className="ml-1 text-xs text-danger">{serial.problem}</span>}
            </li>
          ))}
        </ul>
      )}
      {open > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <TextInput
            aria-label={`Serial number for ${line.item.name}`}
            placeholder="Scan or type the serial number"
            spellCheck={false}
            autoComplete="off"
            className="max-w-64 font-mono"
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              if (error) setError(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void submit()
              }
            }}
          />
          <Badge tone="warning">{`${open} of ${units} still needed`}</Badge>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
