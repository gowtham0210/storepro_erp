/**
 * Validation for suppliers, purchase orders, goods receipts and cost history
 * (M15), shared by the purchasing screens and the main-process handlers.
 * Rules that need the database (the supplier is active, the item is tracked,
 * a unit's fraction rule, the order is still open) are checked again by
 * PurchaseService inside its transaction.
 */
import { z } from 'zod'
import { MAX_PURCHASE_ROUND_OFF_MINOR } from '../purchaseBill'
import { QUANTITY_SCALE } from '../quantity'
import { isBusinessDate } from '../storeTime'
import { optionalEmail, optionalText, requiredText } from '../validation'
import { receiptSerialsSchema } from './electronics'
import { overrideId } from './users'

const id = z.number().int().positive()
const MAX_QUANTITY_MILLI = 1_000_000 * QUANTITY_SCALE
const MAX_UNIT_COST_MINOR = 1_000_000_000

export const SUPPLIER_STATUS_FILTERS = ['active', 'archived', 'all'] as const
export const SUPPLIER_DUES_FILTERS = ['owed', 'overdue'] as const
export const PURCHASE_ORDER_STATUSES = ['draft', 'confirmed', 'closed', 'cancelled'] as const
export const PURCHASE_ORDER_STATUS_FILTERS = ['all', ...PURCHASE_ORDER_STATUSES] as const
export const GOODS_RECEIPT_STATUS_FILTERS = ['all', 'draft', 'posted'] as const

const optionalPhone = z.union([
  z.null(),
  z
    .string()
    .trim()
    .transform((value) => (value === '' ? null : value))
    .pipe(
      z
        .string()
        .refine((value) => /^[+()\d\s-]+$/.test(value), 'Use digits, spaces, + and - only')
        .refine((value) => {
          const digits = value.replace(/\D/g, '').length
          return digits >= 7 && digits <= 15
        }, 'Phone numbers have 7 to 15 digits')
        .nullable()
    )
])

export const MAX_PAYMENT_TERMS_DAYS = 365

/** M15-15: whole days to pay, as typed ('' = no terms) or as a number. */
const paymentTerms = z
  .union([z.null(), z.number(), z.string()])
  .optional()
  .transform((value, ctx): number | null | undefined => {
    if (value === undefined || value === null) return value
    const text = typeof value === 'string' ? value.trim() : String(value)
    if (text === '') return null
    if (!/^\d+$/.test(text)) {
      ctx.addIssue({ code: 'custom', message: 'Enter a whole number of days' })
      return z.NEVER
    }
    const days = Number(text)
    if (days > MAX_PAYMENT_TERMS_DAYS) {
      ctx.addIssue({
        code: 'custom',
        message: `Terms can be at most ${MAX_PAYMENT_TERMS_DAYS} days`
      })
      return z.NEVER
    }
    return days
  })

export const supplierInputSchema = z.object({
  name: requiredText('the supplier name', 120),
  contactPerson: optionalText('the contact person', 80),
  phone: optionalPhone,
  email: z.union([z.null(), optionalEmail()]),
  address: optionalText('the address', 300),
  taxRegistrationNumber: optionalText('the tax number', 30),
  paymentTermsDays: paymentTerms
})

export const supplierUpdateSchema = supplierInputSchema.extend({ supplierId: id })

export const supplierActiveSchema = z.object({ supplierId: id, active: z.boolean() })

export const supplierIdSchema = z.object({ supplierId: id })

const MAX_BALANCE_MINOR = 1_000_000_000_000

/** M15-09. Positive: the store owes the supplier. Negative: the supplier owes the store. */
export const supplierOpeningBalanceSchema = z.object({
  supplierId: id,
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

export const supplierOpeningBalanceReversalSchema = z.object({
  supplierId: id,
  reason: requiredText('a reason', 200)
})

/** R11-02: how suppliers are paid, with the names the screens show. */
export const SUPPLIER_PAYMENT_METHODS = ['cash', 'upi', 'bank_transfer', 'cheque'] as const
export const SUPPLIER_PAYMENT_METHOD_LABELS: Record<
  (typeof SUPPLIER_PAYMENT_METHODS)[number],
  string
> = { cash: 'Cash', upi: 'UPI', bank_transfer: 'Bank transfer', cheque: 'Cheque' }

const allocationList = z
  .array(
    z.object({
      goodsReceiptId: id,
      amountMinor: z
        .number()
        .int('Amount must be in whole minor units')
        .min(1, 'Enter an amount above zero')
        .max(MAX_BALANCE_MINOR, 'Amount is too large')
    })
  )
  .max(300, 'At most 300 bills can be paid at once')
  .superRefine((allocations, ctx) => {
    const seen = new Set<number>()
    allocations.forEach((allocation, index) => {
      if (seen.has(allocation.goodsReceiptId)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'goodsReceiptId'],
          message: 'This bill is listed twice'
        })
      }
      seen.add(allocation.goodsReceiptId)
    })
  })

/** M15-11: replaces the bills a payment is set against; [] leaves it on account. */
export const supplierPaymentAllocationSchema = z.object({
  supplierPaymentId: id,
  allocations: allocationList
})

export const supplierPaymentIdSchema = z.object({ supplierPaymentId: id })
/** A4-14: the A4 voucher can also be saved as a PDF file. */
export const supplierPaymentA4Schema = supplierPaymentIdSchema.extend({
  pdf: z.boolean().optional()
})

/** M15-12. Needs `supplier.pay`, or a manager's approval for someone without it. */
export const supplierPaymentReversalSchema = z.object({
  supplierPaymentId: id,
  reason: requiredText('a reason', 200),
  overrideId
})

export const supplierBillListFilterSchema = z.object({
  supplierId: id,
  status: z.enum(['outstanding', 'all']).optional()
})

/** M15-10. Paying more than is owed is allowed: the rest is an advance. */
export const supplierPaymentSchema = z
  .object({
    requestKey: z
      .string()
      .trim()
      .min(1, 'A request key is required')
      .max(120, 'Request key is too long'),
    supplierId: id,
    amountMinor: z
      .number()
      .int('Amount must be in whole minor units')
      .min(1, 'Enter an amount above zero')
      .max(MAX_BALANCE_MINOR, 'Amount is too large'),
    method: z.enum(SUPPLIER_PAYMENT_METHODS, 'Choose how it was paid'),
    paidOn: z
      .string()
      .trim()
      .refine((value) => isBusinessDate(value), 'Enter a real date'),
    reference: optionalText('the reference', 60),
    note: optionalText('a note', 200),
    allocations: z.lazy(() => allocationList).optional()
  })
  .superRefine((payment, ctx) => {
    if (payment.method === 'cheque' && payment.reference === null) {
      ctx.addIssue({ code: 'custom', path: ['reference'], message: 'Enter the cheque number' })
    }
    const allocated = (payment.allocations ?? []).reduce((sum, a) => sum + a.amountMinor, 0)
    if (allocated > payment.amountMinor) {
      ctx.addIssue({
        code: 'custom',
        path: ['allocations'],
        message: 'The bills add up to more than the payment'
      })
    }
  })

export const supplierPaymentListFilterSchema = z.object({
  supplierId: id,
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

const statementDate = z
  .string()
  .trim()
  .refine((value) => isBusinessDate(value), 'Enter a real date')

/** M15-16: a supplier statement for a range of business dates, both ends included. */
const supplierStatementBase = z.object({
  supplierId: id,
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
export const supplierStatementSchema = supplierStatementBase.superRefine(checkStatementRange)
/** A4-14: the A4 statement can also be saved as a PDF file. */
export const supplierStatementA4Schema = supplierStatementBase
  .extend({ pdf: z.boolean().optional() })
  .superRefine(checkStatementRange)

export const supplierListFilterSchema = z.object({
  search: z.string().max(200).optional(),
  status: z.enum(SUPPLIER_STATUS_FILTERS).optional(),
  dues: z.enum(SUPPLIER_DUES_FILTERS).optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

export const purchaseLineSchema = z.object({
  variantId: id,
  quantityMilli: z
    .number()
    .int('Quantity must be in whole thousandths')
    .min(1, 'Enter a quantity above zero')
    .max(MAX_QUANTITY_MILLI, 'Quantity is too large'),
  unitCostMinor: z
    .number()
    .int('Cost must be in whole minor units')
    .min(0, "Cost can't be negative")
    .max(MAX_UNIT_COST_MINOR, 'Cost is too large'),
  /** The GST the supplier charged on this line, in basis points. Used on receipts only. */
  gstRateBp: z
    .number()
    .int('The GST rate must be in whole basis points')
    .min(0, "The GST rate can't be negative")
    .max(10_000, 'The GST rate is too large')
    .nullable()
    .optional()
})

const purchaseLines = z
  .array(purchaseLineSchema)
  .min(1, 'Add at least one item')
  .max(300, 'At most 300 items fit on one document')
  .superRefine((lines, ctx) => {
    const seen = new Set<number>()
    lines.forEach((line, index) => {
      if (seen.has(line.variantId)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'variantId'],
          message: 'This item is listed twice'
        })
      }
      seen.add(line.variantId)
    })
  })

export const purchaseOrderInputSchema = z.object({
  purchaseOrderId: id.optional(),
  supplierId: id,
  notes: optionalText('a note', 300),
  lines: purchaseLines,
  confirm: z.boolean().optional()
})

export const purchaseOrderIdSchema = z.object({ purchaseOrderId: id })

export const purchaseOrderCancelSchema = z.object({
  purchaseOrderId: id,
  reason: optionalText('the reason', 200).optional()
})

/** A calendar date as people enter it: YYYY-MM-DD, and a real day. */
const calendarDate = z
  .string()
  .trim()
  .transform((value) => (value === '' ? null : value))
  .pipe(
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date as day, month and year')
      .refine((value) => {
        const parsed = new Date(`${value}T00:00:00Z`)
        return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)
      }, 'Enter a real date')
      .nullable()
  )

export const goodsReceiptInputSchema = z.object({
  goodsReceiptId: id.optional(),
  supplierId: id,
  purchaseOrderId: id.nullable(),
  supplierInvoiceNumber: optionalText('the supplier bill number', 40),
  supplierInvoiceDate: calendarDate.nullable(),
  lines: purchaseLines,
  roundOffMinor: z
    .number()
    .int('Round-off must be in whole minor units')
    .min(-MAX_PURCHASE_ROUND_OFF_MINOR, 'Round-off can be at most 10.00 either way')
    .max(MAX_PURCHASE_ROUND_OFF_MINOR, 'Round-off can be at most 10.00 either way')
    .optional(),
  /** Post now: adds the goods to stock. Otherwise the receipt is saved as a draft. */
  post: z.boolean(),
  /** On posting, set each item's cost price to what was paid. */
  updateCosts: z.boolean().optional(),
  serials: receiptSerialsSchema.optional()
})

export const goodsReceiptPostSchema = z.object({
  goodsReceiptId: id,
  updateCosts: z.boolean().optional(),
  serials: receiptSerialsSchema.optional()
})

export const goodsReceiptIdSchema = z.object({ goodsReceiptId: id })

export const purchaseOrderListFilterSchema = z.object({
  search: z.string().max(200).optional(),
  status: z.enum(PURCHASE_ORDER_STATUS_FILTERS).optional(),
  supplierId: id.optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

export const goodsReceiptListFilterSchema = z.object({
  search: z.string().max(200).optional(),
  status: z.enum(GOODS_RECEIPT_STATUS_FILTERS).optional(),
  supplierId: id.optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

export const costHistorySchema = z.object({
  variantId: id,
  limit: z.number().int().min(1).max(200).optional()
})

// ---- Goods sent back to a supplier, and supplier credit notes (M15-13, M15-14) -------------------

const requestKey = z
  .string()
  .trim()
  .min(1, 'A request key is required')
  .max(120, 'Request key is too long')

const businessDate = z
  .string()
  .trim()
  .refine((value) => isBusinessDate(value), 'Enter a real date')

export const supplierReturnableFilterSchema = z.object({
  supplierId: id,
  goodsReceiptId: id.optional()
})

/** M15-13. The quantity rules that need the database are checked again when it is saved. */
export const supplierReturnSchema = z
  .object({
    requestKey,
    supplierId: id,
    returnedOn: businessDate,
    reason: requiredText('a reason', 200),
    note: optionalText('a note', 200),
    supplierReference: optionalText('the supplier’s credit note number', 60),
    items: z
      .array(
        z.object({
          goodsReceiptItemId: id,
          quantityMilli: z
            .number()
            .int('Quantity must be in whole thousandths')
            .min(1, 'Enter a quantity above zero')
            .max(MAX_QUANTITY_MILLI, 'Quantity is too large'),
          serialUnitIds: z.array(id).max(1000, 'Too many devices on one line').optional()
        })
      )
      .min(1, 'Choose at least one item to send back')
      .max(200, 'At most 200 items can go back at once'),
    settleAgainstBills: z.boolean().optional()
  })
  .superRefine((value, ctx) => {
    const seen = new Set<number>()
    value.items.forEach((item, index) => {
      if (seen.has(item.goodsReceiptItemId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'goodsReceiptItemId'],
          message: 'This item is listed twice'
        })
      }
      seen.add(item.goodsReceiptItemId)
    })
  })

/** M15-14: a credit with no goods going back. */
export const supplierCreditNoteSchema = z.object({
  requestKey,
  supplierId: id,
  issuedOn: businessDate,
  supplierReference: optionalText('the supplier’s credit note number', 60),
  reason: requiredText('a reason', 200),
  lines: z
    .array(
      z.object({
        description: requiredText('a description', 120),
        amountMinor: z
          .number()
          .int('Amount must be in whole minor units')
          .min(1, 'Enter an amount above zero')
          .max(MAX_BALANCE_MINOR, 'Amount is too large')
      })
    )
    .min(1, 'Add at least one line')
    .max(20, 'At most 20 lines')
})

export const supplierCreditNoteIdSchema = z.object({ supplierCreditNoteId: id })

export const supplierCreditNoteListFilterSchema = z.object({
  supplierId: id,
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

export const supplierCreditNoteAllocationSchema = z.object({
  supplierCreditNoteId: id,
  allocations: allocationList
})

export const supplierCreditNoteReversalSchema = z.object({
  supplierCreditNoteId: id,
  reason: requiredText('a reason', 200),
  overrideId
})
