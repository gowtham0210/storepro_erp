import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { StockSerialsInput } from '@shared/ipc/contract'
import { Field, TextArea, TextInput } from '../components/ui'
import { invoke } from '../ipc/client'
import { useEnabledModules } from '../store/storeContext'
import {
  buildStockSerials,
  hasNoSerial,
  parseSerialNames,
  parseSerialText,
  serialErrorsByLine
} from './serialEntry'

/** A stock change of an item, as far as the screen knows: which way, and how many units. */
export interface StockSerialCandidate {
  variantId: number
  name: string
  direction: 'in' | 'out'
  units: number
}

const keyOf = (line: { variantId: number; direction: 'in' | 'out' }): string =>
  `${line.variantId}:${line.direction}`

/**
 * M25-05: the serial numbers behind a stock adjustment or count correction. Items that track
 * serial numbers need one per unit: the devices that come in, or the devices that go out.
 * With the Electronics module off, or for items that do not track serials, it shows nothing
 * and asks for nothing.
 */
export function useStockSerialEntry(candidates: readonly StockSerialCandidate[]): {
  lines: StockSerialCandidate[]
  section: React.JSX.Element | null
  /** Whether the number typed for each line matches its units; shows what is missing if not. */
  check: () => boolean
  build: (confirmImeiWarnings: boolean) => StockSerialsInput | undefined
  /** Show the problems of a refused save under their lines. True if there were any. */
  showFailure: (failure: unknown) => boolean
  clearErrors: () => void
} {
  const electronics = useEnabledModules().includes('electronics')
  const wanted = candidates.filter((c) => c.units > 0)
  const variantIds = [...new Set(wanted.map((c) => c.variantId))]
  const tracked = useQuery({
    queryKey: ['serials:tracked-variants', variantIds],
    queryFn: () => invoke('serials:tracked-variants', { variantIds }),
    enabled: electronics && variantIds.length > 0
  })
  const lines = wanted.filter((c) => tracked.data?.includes(c.variantId))
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<number, string>>({})

  const countOf = (line: StockSerialCandidate): number => {
    const text = texts[keyOf(line)] ?? ''
    return line.direction === 'in' ? parseSerialText(text).length : parseSerialNames(text).length
  }

  const section =
    lines.length === 0 ? null : (
      <section aria-labelledby="stock-serials" className="space-y-3">
        <div>
          <h3 id="stock-serials" className="font-semibold">
            Serial numbers
          </h3>
          <p className="text-sm text-fg-muted">
            One line for each device. Paste a list, or scan them one after another. For a Dual-SIM
            phone put both IMEI numbers on one line, separated by a comma. A device with no serial
            number can be brought in by typing - on its line.
          </p>
        </div>
        {lines.map((line) => {
          const entered = countOf(line)
          const noun = line.units === 1 ? 'device' : 'devices'
          return (
            <Field
              key={keyOf(line)}
              label={`${line.name}: ${line.units} ${noun} ${line.direction === 'in' ? 'coming in' : 'going out'}`}
              hint={`${entered} of ${line.units} entered${entered === line.units ? ' ✓' : ''}`}
              error={errors[line.variantId]}
            >
              <TextArea
                rows={Math.min(8, Math.max(3, line.units + 1))}
                spellCheck={false}
                autoComplete="off"
                className="font-mono"
                value={texts[keyOf(line)] ?? ''}
                onChange={(event) => {
                  const text = event.target.value
                  setTexts((c) => ({ ...c, [keyOf(line)]: text }))
                }}
              />
            </Field>
          )
        })}
        {lines.some(
          (l) => l.direction === 'in' && hasNoSerial(parseSerialText(texts[keyOf(l)] ?? ''))
        ) && (
          <Field
            label="Why are some devices without a serial number?"
            hint="A manager's permission is needed. These devices get a temporary number to fill in later."
            required
          >
            <TextInput value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
      </section>
    )

  return {
    lines,
    section,
    check: () => {
      const wrong = lines.filter((l) => countOf(l) !== l.units)
      if (wrong.length === 0) return true
      setErrors(
        Object.fromEntries(
          wrong.map((l) => {
            const n = countOf(l)
            const noun = l.units === 1 ? 'device' : 'devices'
            const serial = l.units === 1 ? 'serial number' : 'serial numbers'
            return [
              l.variantId,
              `${l.units} ${noun} ${l.direction === 'in' ? 'coming in need' : 'going out need'} ${l.units} ${serial}, but ${n} ${n === 1 ? 'was' : 'were'} entered`
            ]
          })
        )
      )
      return false
    },
    build: (confirmImeiWarnings) =>
      buildStockSerials(
        lines.map((l) => ({
          variantId: l.variantId,
          direction: l.direction,
          text: texts[keyOf(l)] ?? ''
        })),
        { placeholderReason: reason, confirmImeiWarnings }
      ),
    showFailure: (failure) => {
      const found = serialErrorsByLine(failure)
      setErrors(found)
      return Object.keys(found).length > 0
    },
    clearErrors: () => setErrors({})
  }
}
