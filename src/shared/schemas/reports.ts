/**
 * Validation for report requests (M19), shared by the reports screen and the
 * main-process handlers. A report covers whole business dates at the store,
 * both ends included.
 */
import { z } from 'zod'
import { MAX_REPORT_DAYS } from '../reports'
import { MOVEMENT_TYPES, STOCK_LEVEL_FILTERS } from './inventory'
import { isBusinessDate } from '../storeTime'

export const TOP_PRODUCT_RANKS = ['quantity', 'value'] as const

const businessDate = z
  .string()
  .trim()
  .refine((value) => isBusinessDate(value), 'Enter a real date')

/** Whole days between two business dates (calendar arithmetic, so no time zone is involved). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** A period: `from` on or before `to`, and no longer than a report can show. */
function checkRange(value: { from: string; to: string }, ctx: z.RefinementCtx): void {
  if (!isBusinessDate(value.from) || !isBusinessDate(value.to)) return
  const days = daysBetween(value.from, value.to)
  if (days < 0) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'The end date is before the start date' })
  } else if (days + 1 > MAX_REPORT_DAYS) {
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: `Choose at most ${MAX_REPORT_DAYS} days at a time`
    })
  }
}

const SALES_BREAKDOWNS = ['cashier', 'category', 'customer'] as const

export const salesBreakdownSchema = z
  .object({
    by: z.enum(SALES_BREAKDOWNS, { message: 'Choose cashier, category or customer' }),
    from: businessDate,
    to: businessDate
  })
  .superRefine(checkRange)

export const reportRangeSchema = z
  .object({ from: businessDate, to: businessDate })
  .superRefine(checkRange)

export const topProductsSchema = z
  .object({
    from: businessDate,
    to: businessDate,
    rankBy: z.enum(TOP_PRODUCT_RANKS, { message: 'Choose how to rank products' }),
    limit: z.number().int().min(1).max(200).optional()
  })
  .superRefine(checkRange)

const id = z.number().int().positive()
const page = {
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(500).optional()
}

export const stockReportSchema = z.object({
  search: z.string().max(200).optional(),
  categoryId: id.optional(),
  level: z.enum(STOCK_LEVEL_FILTERS).optional(),
  ...page
})

export const stockMovementsReportSchema = z
  .object({
    from: businessDate,
    to: businessDate,
    movementType: z.enum(MOVEMENT_TYPES).optional(),
    ...page
  })
  .superRefine(checkRange)

export const PARTY_ITEM_SIDES = ['sales', 'purchases'] as const

export const stockDetailReportSchema = z
  .object({
    from: businessDate,
    to: businessDate,
    search: z.string().max(200).optional(),
    categoryId: id.optional(),
    movedOnly: z.boolean().optional(),
    ...page
  })
  .superRefine(checkRange)

export const partyItemsReportSchema = z
  .object({
    side: z.enum(PARTY_ITEM_SIDES),
    from: businessDate,
    to: businessDate,
    partySearch: z.string().max(200).optional(),
    itemSearch: z.string().max(200).optional(),
    ...page
  })
  .superRefine(checkRange)

export const returnsReportSchema = z
  .object({ from: businessDate, to: businessDate, ...page })
  .superRefine(checkRange)

const DEVICE_STATUSES = [
  'all',
  'IN_STOCK',
  'SOLD',
  'FAULTY',
  'WRITTEN_OFF',
  'WITH_SUPPLIER',
  'REPLACED'
] as const
const deviceSearch = z.string().max(200).optional()
/** The warranty report looks 30, 60 or 90 days ahead. */
const warrantyDays = z.union([z.literal(30), z.literal(60), z.literal(90)], {
  message: 'Choose 30, 60 or 90 days'
})

/** M19-16: devices in stock, or in another status. */
export const devicesInStockSchema = z.object({
  search: deviceSearch,
  status: z.enum(DEVICE_STATUSES).optional(),
  placeholdersOnly: z.boolean().optional(),
  ...page
})

/** M19-17: warranties ending soon. */
export const warrantyReportSchema = z.object({ withinDays: warrantyDays })

/** M19-18: devices sold in a period. */
export const devicesSoldSchema = z
  .object({ from: businessDate, to: businessDate, search: deviceSearch, ...page })
  .superRefine(checkRange)

const exportFilters = {
  search: z.string().max(200).optional(),
  categoryId: id.optional(),
  level: z.enum(STOCK_LEVEL_FILTERS).optional()
}

/** What to export: a report and the choices on its screen, without paging. */
export const reportExportSchema = z.discriminatedUnion('report', [
  z
    .object({ report: z.literal('sales'), from: businessDate, to: businessDate })
    .superRefine(checkRange),
  z
    .object({
      report: z.literal('top-products'),
      from: businessDate,
      to: businessDate,
      rankBy: z.enum(TOP_PRODUCT_RANKS, { message: 'Choose how to rank products' })
    })
    .superRefine(checkRange),
  z.object({ report: z.literal('stock'), ...exportFilters }),
  z
    .object({
      report: z.literal('stock-detail'),
      from: businessDate,
      to: businessDate,
      search: z.string().max(200).optional(),
      categoryId: id.optional(),
      movedOnly: z.boolean().optional()
    })
    .superRefine(checkRange),
  z
    .object({
      report: z.literal('party-items'),
      side: z.enum(PARTY_ITEM_SIDES),
      from: businessDate,
      to: businessDate,
      partySearch: z.string().max(200).optional(),
      itemSearch: z.string().max(200).optional()
    })
    .superRefine(checkRange),
  z
    .object({
      report: z.literal('stock-movements'),
      from: businessDate,
      to: businessDate,
      movementType: z.enum(MOVEMENT_TYPES).optional()
    })
    .superRefine(checkRange),
  z
    .object({
      report: z.literal('purchases'),
      from: businessDate,
      to: businessDate,
      supplierId: id.optional()
    })
    .superRefine(checkRange),
  z
    .object({ report: z.literal('expenses'), from: businessDate, to: businessDate })
    .superRefine(checkRange),
  z.object({ report: z.literal('credit-reminders'), olderThanDays: z.lazy(() => olderThanDays) }),
  z
    .object({ report: z.literal('returns'), from: businessDate, to: businessDate })
    .superRefine(checkRange),
  z
    .object({ report: z.literal('profit'), from: businessDate, to: businessDate })
    .superRefine(checkRange),
  z
    .object({ report: z.literal('day-book'), from: businessDate, to: businessDate })
    .superRefine(checkRange),
  z
    .object({ report: z.literal('discounts'), from: businessDate, to: businessDate })
    .superRefine(checkRange),
  z
    .object({ report: z.literal('profit-and-loss'), from: businessDate, to: businessDate })
    .superRefine(checkRange),
  z
    .object({
      report: z.literal('sales-by'),
      by: z.enum(SALES_BREAKDOWNS, { message: 'Choose cashier, category or customer' }),
      from: businessDate,
      to: businessDate
    })
    .superRefine(checkRange),
  z.object({ report: z.literal('receivables') }),
  z.object({ report: z.literal('payables') }),
  z.object({
    report: z.literal('devices-in-stock'),
    search: deviceSearch,
    status: z.enum(DEVICE_STATUSES).optional(),
    placeholdersOnly: z.boolean().optional()
  }),
  z.object({ report: z.literal('warranty'), withinDays: warrantyDays }),
  z.object({ report: z.literal('open-claims') }),
  z.object({ report: z.literal('open-documents') }),
  z
    .object({
      report: z.literal('devices-sold'),
      from: businessDate,
      to: businessDate,
      search: deviceSearch
    })
    .superRefine(checkRange)
])

/** M17-16: owed for longer than this many days. */
const olderThanDays = z
  .number()
  .int('Enter a whole number of days')
  .min(1, 'Enter at least 1 day')
  .max(365, 'Enter at most 365 days')

export const creditRemindersSchema = z.object({ olderThanDays: z.lazy(() => olderThanDays) })

export const purchasesReportSchema = z
  .object({ from: businessDate, to: businessDate, supplierId: id.optional(), ...page })
  .superRefine(checkRange)
