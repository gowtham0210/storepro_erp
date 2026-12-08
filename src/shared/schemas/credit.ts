/**
 * Validation for customer credit (M17, Release 1.1), shared by the screens
 * and the main-process handlers. The policy is in docs/customers.md §6.
 */
import { z } from 'zod'
import { isBusinessDate } from '../storeTime'
import { optionalText, requiredText } from '../validation'
import { overrideId } from './users'

const id = z.number().int().positive()

export const MAX_CREDIT_LIMIT_MINOR = 1_000_000_000_000
export const DEFAULT_OVERDUE_DAYS = 30
export const MAX_OVERDUE_DAYS = 365

const creditLimit = z
  .number()
  .int('Enter the limit in whole minor units')
  .min(1, 'Enter a limit above zero')
  .max(MAX_CREDIT_LIMIT_MINOR, 'The limit is too large')

/** M17-05: the store-wide credit settings. */
export const creditSettingsSchema = z.object({
  /** The limit for customers who have none of their own; null for no default. */
  defaultLimitMinor: creditLimit.nullable(),
  /** Money older than this many days counts as overdue (lists, ageing, reminders). */
  overdueDays: z
    .number()
    .int('Enter a whole number of days')
    .min(1, 'Enter at least 1 day')
    .max(MAX_OVERDUE_DAYS, `Enter at most ${MAX_OVERDUE_DAYS} days`)
})

/** M17-05: whether a customer may buy on credit, and their own limit (null: the store default). */
export const customerCreditSchema = z.object({
  customerId: id,
  allowCredit: z.boolean(),
  creditLimitMinor: creditLimit.nullable(),
  overrideId
})

export const customerIdSchema = z.object({ customerId: id })

const MAX_BALANCE_MINOR = 1_000_000_000_000

/** M17-06. Positive: the customer owes the store. Negative: the store holds credit for them. */
export const customerOpeningBalanceSchema = z.object({
  customerId: id,
  amountMinor: z
    .number()
    .int('Amount must be in whole minor units')
    .min(-MAX_BALANCE_MINOR, 'Amount is too large')
    .max(MAX_BALANCE_MINOR, 'Amount is too large')
    .refine((value) => value !== 0, 'Enter an amount above zero'),
  asOfDate: z
    .string()
    .trim()
    .refine((value) => isBusinessDate(value), 'Enter a real date')
})

export const customerOpeningBalanceReversalSchema = z.object({
  customerId: id,
  reason: requiredText('a reason', 200)
})

/** M17-09: money received from a customer. */
export const customerReceiptSchema = z
  .object({
    requestKey: z
      .string()
      .trim()
      .min(1, 'A request key is required')
      .max(120, 'Request key is too long'),
    customerId: id,
    amountMinor: z
      .number()
      .int('Amount must be in whole minor units')
      .min(1, 'Enter an amount above zero')
      .max(MAX_BALANCE_MINOR, 'Amount is too large'),
    paymentMethodId: z.number().int().positive('Choose how it was paid'),
    receivedOn: z
      .string()
      .trim()
      .refine((value) => isBusinessDate(value), 'Enter a real date'),
    reference: optionalText('the reference', 100),
    note: optionalText('a note', 200),
    allocations: z.lazy(() => allocationList).optional()
  })
  .superRefine((receipt, ctx) => {
    const allocated = (receipt.allocations ?? []).reduce((sum, a) => sum + a.amountMinor, 0)
    if (allocated > receipt.amountMinor) {
      ctx.addIssue({
        code: 'custom',
        path: ['allocations'],
        message: 'The invoices add up to more than the repayment'
      })
    }
  })

export const customerReceiptListFilterSchema = z.object({
  customerId: id,
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

/** M17-10: invoices a repayment settles; each invoice once. */
const allocationList = z
  .array(
    z.object({
      saleId: id,
      amountMinor: z
        .number()
        .int('Amount must be in whole minor units')
        .min(1, 'Enter an amount above zero')
        .max(MAX_BALANCE_MINOR, 'Amount is too large')
    })
  )
  .max(300, 'At most 300 invoices can be paid at once')
  .superRefine((allocations, ctx) => {
    const seen = new Set<number>()
    allocations.forEach((allocation, index) => {
      if (seen.has(allocation.saleId)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'saleId'],
          message: 'This invoice is listed twice'
        })
      }
      seen.add(allocation.saleId)
    })
  })

export const customerReceiptIdSchema = z.object({ customerReceiptId: id })
/** A4-14: the A4 receipt can also be saved as a PDF file. */
export const customerReceiptA4Schema = customerReceiptIdSchema.extend({
  pdf: z.boolean().optional()
})

export const customerReceiptAllocationSchema = z.object({
  customerReceiptId: id,
  allocations: allocationList
})

export const customerInvoiceListFilterSchema = z.object({
  customerId: id,
  status: z.enum(['outstanding', 'all']).optional()
})

/** M17-11. Needs `credit.override`, or a manager's approval for someone without it. */
export const customerReceiptReversalSchema = z.object({
  customerReceiptId: id,
  reason: requiredText('a reason', 200),
  overrideId
})

const statementDate = z
  .string()
  .trim()
  .refine((value) => isBusinessDate(value), 'Enter a real date')

/** M17-13: a customer's account for a range of business dates, both ends included. */
const customerStatementBase = z.object({
  customerId: id,
  from: statementDate.optional(),
  to: statementDate.optional()
})
const checkStatementRange = (
  range: { from?: string | undefined; to?: string | undefined },
  ctx: z.RefinementCtx
): void => {
  if (range.from !== undefined && range.to !== undefined && range.from > range.to) {
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'The end date is before the start date'
    })
  }
}
export const customerStatementSchema = customerStatementBase.superRefine(checkStatementRange)
/** A4-14: the A4 statement can also be saved as a PDF file. */
export const customerStatementA4Schema = customerStatementBase
  .extend({ pdf: z.boolean().optional() })
  .superRefine(checkStatementRange)
