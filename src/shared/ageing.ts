/**
 * How old the money on an account is (M19-10, M19-11).
 *
 * Both the receivables and payables reports work out ageing the same way, so
 * the rule is written once, here.
 *
 *  - Every entry on the account is either a **charge** (it raises the balance:
 *    a credit sale, a purchase bill, an opening balance) or a **credit** (it
 *    lowers it: a repayment, a payment, a refund, a credit note).
 *  - Credits settle the **oldest charges first**. What is left of the charges
 *    after that is the money still owed, and each part keeps its own date.
 *  - A charge's age is the number of store days from its date to today.
 *  - The parts add up to the balance exactly. An account whose credits are more
 *    than its charges owes nothing, so it has no ageing.
 *
 * Runtime-dependency free: used by both processes.
 */
import { addDays, type BusinessDate } from './storeTime'

/** The ageing groups, oldest last. `from`/`to` are whole days; the last has no end. */
export const AGEING_BUCKETS = [
  { key: 'days0to30', label: '0–30 days', from: 0, to: 30 },
  { key: 'days31to60', label: '31–60 days', from: 31, to: 60 },
  { key: 'days61to90', label: '61–90 days', from: 61, to: 90 },
  { key: 'over90', label: 'Over 90 days', from: 91, to: null }
] as const

export type AgeingBucketKey = (typeof AGEING_BUCKETS)[number]['key']

/** What is owed in each ageing group, in minor units. */
export type Ageing = Record<AgeingBucketKey, number>

export function emptyAgeing(): Ageing {
  return { days0to30: 0, days31to60: 0, days61to90: 0, over90: 0 }
}

export function addAgeing(a: Ageing, b: Ageing): Ageing {
  return {
    days0to30: a.days0to30 + b.days0to30,
    days31to60: a.days31to60 + b.days31to60,
    days61to90: a.days61to90 + b.days61to90,
    over90: a.over90 + b.over90
  }
}

export function ageingTotal(ageing: Ageing): number {
  return ageing.days0to30 + ageing.days31to60 + ageing.days61to90 + ageing.over90
}

/** Whole days from `from` to `to` (both business dates); 0 when `from` is later. */
export function daysBetween(from: BusinessDate, to: BusinessDate): number {
  const ms = (date: BusinessDate): number => {
    const [year, month, day] = date.split('-').map(Number)
    return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1)
  }
  return Math.max(0, Math.round((ms(to) - ms(from)) / 86_400_000))
}

export function ageingBucketOf(days: number): AgeingBucketKey {
  for (const bucket of AGEING_BUCKETS) {
    if (bucket.to === null || days <= bucket.to) return bucket.key
  }
  return 'over90'
}

/** One entry on an account: its store date and signed amount (positive raises what is owed). */
export interface AgeingEntry {
  date: BusinessDate
  amountMinor: number
}

/**
 * Split what is owed into ageing groups as at `today`. `entries` need not be in
 * order. Returns all zeros when nothing is owed.
 */
export function ageEntries(entries: readonly AgeingEntry[], today: BusinessDate): Ageing {
  let credits = 0
  const charges: AgeingEntry[] = []
  for (const entry of entries) {
    if (entry.amountMinor > 0) charges.push(entry)
    else credits -= entry.amountMinor
  }
  charges.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const ageing = emptyAgeing()
  for (const charge of charges) {
    const settled = Math.min(credits, charge.amountMinor)
    credits -= settled
    const left = charge.amountMinor - settled
    if (left > 0) ageing[ageingBucketOf(daysBetween(charge.date, today))] += left
  }
  return ageing
}

/** The last day of "due this week": today and the next six days. */
export function dueThisWeekEnd(today: BusinessDate): BusinessDate {
  return addDays(today, 6)
}
