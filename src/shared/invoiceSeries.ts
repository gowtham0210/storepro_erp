/**
 * Invoice number series (Phase E, M13-07). The standard series is the shop's invoice prefix. Other
 * series can be added; any series can start again at 1 each financial year (1 April to 31 March).
 */
import { z } from 'zod'
import type { BusinessDate } from './storeTime'

export const SERIES_PREFIX_MAX = 8
export const SERIES_MIN_DIGITS = 6
export const GST_INVOICE_NUMBER_MAX = 16

export interface InvoiceSeries {
  /** Null for the standard series. */
  seriesId: number | null
  prefix: string
  isStandard: boolean
  /** The number the next bill gets, as it will print. */
  nextNumberText: string
  resetsYearly: boolean
  active: boolean
  /** True when the store charges GST and the series' next number is longer than 16. */
  tooLongForGst: boolean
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

/** Length of an invoice number for a prefix, digit width and yearly-restart setting. */
export function invoiceNumberLength(
  prefix: string,
  minDigits: number,
  resetsYearly: boolean
): number {
  return formatInvoiceNumber(prefix, 1, minDigits, resetsYearly ? '26-27' : null).length
}

/** Reason a series breaks the GST 16-character invoice-number limit, or null when it fits. */
export function seriesLengthProblem(
  prefix: string,
  minDigits: number,
  resetsYearly: boolean
): string | null {
  const example = formatInvoiceNumber(prefix, 1, minDigits, resetsYearly ? '26-27' : null)
  if (example.length <= GST_INVOICE_NUMBER_MAX) return null
  const maxPrefix = GST_INVOICE_NUMBER_MAX - invoiceNumberLength('', minDigits, resetsYearly)
  return `GST allows at most ${GST_INVOICE_NUMBER_MAX} characters in an invoice number, and ${example} has ${example.length}. Use a prefix of at most ${maxPrefix} characters.`
}
