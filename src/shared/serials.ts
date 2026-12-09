/**
 * Serial and IMEI numbers: how a typed value is cleaned and checked (M25-02).
 *
 * The rules are decided in docs/electronics.md §2.1.1. These pure functions are
 * the only place they are written down, so the screen, the CSV import and the
 * service all agree. Runtime-dependency free: used by both processes.
 */

import type { SaleDetail } from './ipc/contract'
import { businessDateOf, type BusinessDate } from './storeTime'

/** Only StorePro makes a value starting like this, for a device with no serial (§7). */
export const PLACEHOLDER_PREFIX = 'PENDING-SERIAL-'

export const SERIAL_MIN_LENGTH = 3
export const SERIAL_MAX_LENGTH = 64

const ALLOWED = /^[A-Z0-9\-/._]+$/

export type CleanedIdentifier = { ok: true; value: string } | { ok: false; message: string }

/**
 * Clean one typed or scanned identifier. It is trimmed and made upper-case. If, after
 * removing spaces and hyphens, it is exactly 15 digits, those 15 digits are the value
 * (people type IMEIs as `35-693803-564380-9`). Anything else is kept as typed, and a
 * space inside it is refused.
 */
export function cleanIdentifier(raw: string): CleanedIdentifier {
  const trimmed = raw.trim().toUpperCase()
  if (trimmed === '') return { ok: false, message: 'Enter a serial number' }
  const squeezed = trimmed.replace(/[\s-]/g, '')
  if (/^\d{15}$/.test(squeezed)) return { ok: true, value: squeezed }
  if (/\s/.test(trimmed)) return { ok: false, message: 'A serial number cannot contain spaces' }
  if (trimmed.length < SERIAL_MIN_LENGTH || trimmed.length > SERIAL_MAX_LENGTH) {
    return {
      ok: false,
      message: `A serial number is ${SERIAL_MIN_LENGTH} to ${SERIAL_MAX_LENGTH} characters`
    }
  }
  if (!ALLOWED.test(trimmed)) {
    return { ok: false, message: 'Use only letters, digits and - / . _ in a serial number' }
  }
  if (trimmed.startsWith(PLACEHOLDER_PREFIX)) {
    return { ok: false, message: `A serial number cannot start with ${PLACEHOLDER_PREFIX}` }
  }
  return { ok: true, value: trimmed }
}

/** Exactly 15 digits. Only these are checked with Luhn and kept unique across the store. */
export function isImeiShaped(value: string): boolean {
  return /^\d{15}$/.test(value)
}

export function isPlaceholder(value: string): boolean {
  return value.startsWith(PLACEHOLDER_PREFIX)
}

/** The Luhn check digit test. Only meaningful for a 15-digit value. */
export function luhnValid(digits: string): boolean {
  if (!/^\d+$/.test(digits)) return false
  let sum = 0
  let double = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48
    if (double) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    double = !double
  }
  return sum % 10 === 0
}

export interface CheckedIdentifiers {
  serialPrimary: string
  serialSecondary: string | null
  /** An IMEI-shaped value that fails the check digit. A warning, never an error (§2.1). */
  warnings: string[]
}

export type IdentifierCheck =
  | ({ ok: true } & CheckedIdentifiers)
  | { ok: false; field: 'serialPrimary' | 'serialSecondary'; message: string }

/**
 * Clean and check the identifiers of one device. The second identifier (a Dual-SIM
 * phone) is allowed only when the first is an IMEI, must be an IMEI itself, and must
 * differ from the first.
 */
export function checkIdentifiers(
  primaryRaw: string,
  secondaryRaw?: string | null
): IdentifierCheck {
  const primary = cleanIdentifier(primaryRaw)
  if (!primary.ok) return { ok: false, field: 'serialPrimary', message: primary.message }
  const warnings: string[] = []
  if (isImeiShaped(primary.value) && !luhnValid(primary.value)) {
    warnings.push(`${primary.value} does not pass the IMEI check digit test`)
  }
  if (secondaryRaw === undefined || secondaryRaw === null || secondaryRaw.trim() === '') {
    return { ok: true, serialPrimary: primary.value, serialSecondary: null, warnings }
  }
  const secondary = cleanIdentifier(secondaryRaw)
  if (!secondary.ok) return { ok: false, field: 'serialSecondary', message: secondary.message }
  if (!isImeiShaped(primary.value)) {
    return {
      ok: false,
      field: 'serialSecondary',
      message: 'A second IMEI needs a 15-digit IMEI as the first'
    }
  }
  if (!isImeiShaped(secondary.value)) {
    return { ok: false, field: 'serialSecondary', message: 'The second IMEI must be 15 digits' }
  }
  if (secondary.value === primary.value) {
    return { ok: false, field: 'serialSecondary', message: 'The two IMEI numbers must differ' }
  }
  if (!luhnValid(secondary.value)) {
    warnings.push(`${secondary.value} does not pass the IMEI check digit test`)
  }
  return { ok: true, serialPrimary: primary.value, serialSecondary: secondary.value, warnings }
}

/** The text of a placeholder serial for a device id (§7). */
export function placeholderSerial(serialUnitId: number): string {
  return `${PLACEHOLDER_PREFIX}${serialUnitId}`
}

/**
 * The last day a warranty covers (docs/electronics.md §2.2): the sale date on the store's
 * calendar, that many whole months later. If that month is shorter, its last day is used, so
 * a sale on 31 January with 1 month ends on 28 February. 0 months gives no warranty: null.
 */
export function warrantyEndDate(
  soldAt: number,
  warrantyMonths: number,
  timeZone: string
): BusinessDate | null {
  if (warrantyMonths <= 0) return null
  const [year = 0, month = 1, day = 1] = businessDateOf(soldAt, timeZone).split('-').map(Number)
  const index = year * 12 + (month - 1) + warrantyMonths
  const endYear = Math.floor(index / 12)
  const endMonth = (index % 12) + 1
  const lastDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate()
  const pad = (n: number, width = 2): string => String(n).padStart(width, '0')
  return `${pad(endYear, 4)}-${pad(endMonth)}-${pad(Math.min(day, lastDay))}`
}

/**
 * The last day a device's warranty covers: the date written on its warranty claim for a
 * replacement device (M25-20, D4), otherwise worked out from the sale. Null with no warranty.
 */
export function deviceWarrantyEnd(
  sale: { soldAt: number; warrantyMonths: number; warrantyEndsOn: string | null },
  timeZone: string
): string | null {
  return sale.warrantyEndsOn ?? warrantyEndDate(sale.soldAt, sale.warrantyMonths, timeZone)
}

/** One device sold on a sale line, before its warranty end date is worked out. */
export interface SoldDevice {
  saleItemId: number
  serialPrimary: string
  serialSecondary: string | null
  warrantyMonths: number
}

/** M25-08: put the devices sold on each line, and their warranty end dates, on a sale. */
export function withSaleSerials(
  sale: SaleDetail,
  devices: readonly SoldDevice[],
  timeZone: string
): SaleDetail {
  if (devices.length === 0) return sale
  return {
    ...sale,
    lines: sale.lines.map((line) => {
      const own = devices.filter((d) => d.saleItemId === line.saleItemId)
      if (own.length === 0) return line
      return {
        ...line,
        serials: own.map((d) => ({
          serialPrimary: d.serialPrimary,
          serialSecondary: d.serialSecondary,
          warrantyMonths: d.warrantyMonths,
          warrantyEndsOn: warrantyEndDate(sale.completedAt, d.warrantyMonths, timeZone)
        }))
      }
    })
  }
}

/** Whether a warranty still covers the device on `today` (a business date). The end day counts. */
export function warrantyStatus(
  endsOn: BusinessDate,
  today: BusinessDate
): 'in_warranty' | 'expired' {
  return today <= endsOn ? 'in_warranty' : 'expired'
}
