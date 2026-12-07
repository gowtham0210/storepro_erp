import type { ReceiptSerialsInput, SerialEntryInput, StockSerialsInput } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { fieldErrorsFrom } from '../lib/describeError'

/**
 * Turns what was typed, pasted or scanned into one entry per device (M25-04).
 * One device per line. A Dual-SIM phone has both IMEI numbers on its line, separated by a
 * comma, a semicolon or a tab. A line holding only `-` is a device with no serial number.
 * Blank lines are ignored. Cleaning and checking are done by the main process.
 */
export function parseSerialText(text: string): SerialEntryInput[] {
  const entries: SerialEntryInput[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '') continue
    if (line === '-') {
      entries.push({ serialPrimary: null })
      continue
    }
    const parts = line.split(/[,;\t]/).map((part) => part.trim())
    // More than two parts is a mistake: keep the whole line so it is refused, never dropped.
    if (parts.length > 2) entries.push({ serialPrimary: line })
    else if (parts[1]) entries.push({ serialPrimary: parts[0] ?? '', serialSecondary: parts[1] })
    else entries.push({ serialPrimary: parts[0] ?? '' })
  }
  return entries
}

export function hasNoSerial(entries: readonly SerialEntryInput[]): boolean {
  return entries.some((entry) => entry.serialPrimary === null)
}

/** What the main process is sent for the serial lines of a receipt. */
export function buildReceiptSerials(
  texts: Readonly<Record<number, string>>,
  lineNumbers: readonly number[],
  options: { placeholderReason: string; confirmImeiWarnings: boolean }
): ReceiptSerialsInput | undefined {
  if (lineNumbers.length === 0) return undefined
  const lines = lineNumbers.map((lineNumber) => ({
    lineNumber,
    entries: parseSerialText(texts[lineNumber] ?? '')
  }))
  const reason = options.placeholderReason.trim()
  return {
    lines,
    ...(lines.some((l) => hasNoSerial(l.entries)) && reason !== ''
      ? { placeholderReason: reason }
      : {}),
    ...(options.confirmImeiWarnings ? { confirmImeiWarnings: true } : {})
  }
}

/** The first problem for each receipt line, from a refused save: keyed by line number. */
export function serialErrorsByLine(failure: unknown): Record<number, string> {
  const result: Record<number, string> = {}
  for (const [path, message] of Object.entries(fieldErrorsFrom(failure) ?? {})) {
    const match = /^serials\.lines\.(\d+)/.exec(path)
    if (match) {
      const lineNumber = Number(match[1])
      if (!(lineNumber in result)) result[lineNumber] = message
    }
  }
  return result
}

/** The IMEI check-digit warnings of a save that needs a confirmation, or null. */
export function imeiWarningsFrom(failure: unknown): string[] | null {
  if (
    failure instanceof AppError &&
    failure.code === 'CONFLICT' &&
    typeof failure.details === 'object' &&
    failure.details !== null &&
    'requiresConfirmation' in failure.details &&
    'warnings' in failure.details &&
    Array.isArray(failure.details.warnings)
  ) {
    return failure.details.warnings.filter((w): w is string => typeof w === 'string')
  }
  return null
}

/** One serial or IMEI per line, for devices that go out of stock. Blank lines are ignored. */
export function parseSerialNames(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/** What the main process is sent for the devices behind a stock adjustment or count. */
export function buildStockSerials(
  lines: readonly { variantId: number; direction: 'in' | 'out'; text: string }[],
  options: { placeholderReason: string; confirmImeiWarnings: boolean }
): StockSerialsInput | undefined {
  if (lines.length === 0) return undefined
  const built = lines.map((l) =>
    l.direction === 'in'
      ? { variantId: l.variantId, add: parseSerialText(l.text) }
      : { variantId: l.variantId, remove: parseSerialNames(l.text) }
  )
  const reason = options.placeholderReason.trim()
  const anyNoSerial = built.some((l) => l.add !== undefined && hasNoSerial(l.add))
  return {
    lines: built,
    ...(anyNoSerial && reason !== '' ? { placeholderReason: reason } : {}),
    ...(options.confirmImeiWarnings ? { confirmImeiWarnings: true } : {})
  }
}
