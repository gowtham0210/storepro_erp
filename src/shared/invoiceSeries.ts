/**
 * Invoice number series (Phase E, M13-07). The standard series is the shop's invoice prefix. Other
 * series can be added; any series can start again at 1 each financial year (1 April to 31 March).
 */
import { z } from 'zod'
import type { BusinessDate } from './storeTime'

export const SERIES_PREFIX_MAX = 8

export interface InvoiceSeries {
  /** Null for the standard series. */
  seriesId: number | null
  prefix: string
  isStandard: boolean
  /** The number the next bill gets, as it will print. */
  nextNumberText: string
  resetsYearly: boolean
  active: boolean
}

export interface InvoiceSeriesInput {
  /** Left out to add a new series. */
  seriesId?: number | undefined
  prefix: string
  resetsYearly: boolean
  active: boolean
}

export const invoiceSeriesInputSchema = z.object({
  seriesId: z.number().int().positive().optional(),
  prefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      new RegExp(`^[A-Z0-9]{1,${SERIES_PREFIX_MAX}}$`),
      `Use 1 to ${SERIES_PREFIX_MAX} letters or numbers`
    ),
  resetsYearly: z.boolean(),
  active: z.boolean()
})

/** The financial year a date falls in, as "26-27" (1 April 2026 to 31 March 2027). */
export function financialYearOf(date: BusinessDate): string {
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(5, 7))
  const start = month >= 4 ? year : year - 1
  const two = (n: number): string => String(n % 100).padStart(2, '0')
  return `${two(start)}-${two(start + 1)}`
}

/** A number as it prints: the prefix, the financial year when the series restarts each year, then the count. */
export function formatInvoiceNumber(
  prefix: string,
  count: number,
  minDigits: number,
  fy: string | null
): string {
  return `${prefix}${fy === null ? '' : fy + '-'}${String(count).padStart(minDigits, '0')}`
}
