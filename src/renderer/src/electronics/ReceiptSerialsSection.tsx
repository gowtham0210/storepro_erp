import { Field, TextArea, TextInput } from '../components/ui'
import { hasNoSerial, parseSerialText } from './serialEntry'

/** A receipt line that carries serial numbers: one per unit. */
export interface SerialLineInfo {
  lineNumber: number
  variantId: number
  name: string
  units: number
}

/**
 * M25-04: where the serial numbers of a goods receipt are entered. One box per tracked
 * line: paste a list, or scan one at a time (a scanner types the number and presses Enter,
 * which starts the next line). Saved when the receipt is posted.
 */
export function ReceiptSerialsSection({
  lines,
  texts,
  onText,
  reason,
  onReason,
  errors
}: {
  lines: readonly SerialLineInfo[]
  /** What was typed, by item (variant id): it stays with the item if lines are removed. */
  texts: Readonly<Record<number, string>>
  onText: (variantId: number, text: string) => void
  reason: string
  onReason: (reason: string) => void
  /** The first problem the main process found for each line, by line number. */
  errors: Readonly<Record<number, string>>
}): React.JSX.Element | null {
  if (lines.length === 0) return null
  const anyNoSerial = lines.some((l) => hasNoSerial(parseSerialText(texts[l.variantId] ?? '')))
  return (
    <section aria-labelledby="receipt-serials" className="space-y-3">
      <div>
        <h3 id="receipt-serials" className="font-semibold">
          Serial numbers
        </h3>
        <p className="text-sm text-fg-muted">
          One line for each device. Paste a list, or scan them one after another. For a Dual-SIM
          phone put both IMEI numbers on one line, separated by a comma. Type - for a device with no
          serial number.
        </p>
      </div>
      {lines.map((line) => {
        const entered = parseSerialText(texts[line.variantId] ?? '').length
        const matches = entered === line.units
        return (
          <Field
            key={line.lineNumber}
            label={`${line.name}: ${line.units} ${line.units === 1 ? 'serial number' : 'serial numbers'}`}
            hint={`${entered} of ${line.units} entered${matches ? ' ✓' : ''}`}
            error={errors[line.lineNumber]}
          >
            <TextArea
              rows={Math.min(8, Math.max(3, line.units + 1))}
              spellCheck={false}
              autoComplete="off"
              className="font-mono"
              value={texts[line.variantId] ?? ''}
              onChange={(event) => onText(line.variantId, event.target.value)}
            />
          </Field>
        )
      })}
      {anyNoSerial && (
        <Field
          label="Why are some devices without a serial number?"
          hint="A manager's permission is needed. These devices get a temporary number to fill in later."
          required
        >
          <TextInput value={reason} maxLength={300} onChange={(e) => onReason(e.target.value)} />
        </Field>
      )}
    </section>
  )
}
