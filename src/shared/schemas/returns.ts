/**
 * Validation for customer returns and refunds (M16), shared by the return
 * screen and the main-process handlers. Rules that need the database (the
 * invoice isn't voided, how much can still be returned, the refund methods
 * are active, the refund adds up) are checked again by ReturnService inside
 * its transaction, using the same `quoteReturn` the screen shows.
 */
import { z } from 'zod'
import { QUANTITY_SCALE } from '../quantity'
import { RETURN_DISPOSITIONS } from '../returns'
import { optionalText, requiredText } from '../validation'
import { checkoutLineSchema, checkoutPaymentSchema, discountSchema } from './sales'
import { overrideId } from './users'

const id = z.number().int().positive()
const reasonCodeSchema = z.string().trim().min(1).max(40)
const MAX_QUANTITY_MILLI = 1_000_000 * QUANTITY_SCALE

export const returnLineSchema = z.object({
  saleItemId: id,
  quantityMilli: z
    .number()
    .int('Quantity must be in whole thousandths')
    .min(1, 'Enter a quantity above zero')
    .max(MAX_QUANTITY_MILLI, 'Quantity is too large'),
  disposition: z.enum(RETURN_DISPOSITIONS, { message: 'Choose what happens to the goods' }),
  /** M16-14: why the goods are coming back. */
  returnReasonCode: reasonCodeSchema.nullable().optional(),
  /** M25-13: the devices coming back, for a product that tracks serial numbers. */
  serials: z
    .array(
      z.object({
        serialUnitId: id,
        condition: z.enum(['sealed', 'opened', 'faulty'], {
          message: 'Choose the condition of the device'
        })
      })
    )
    .max(500)
    .optional()
})

export const returnRefundSchema = z.object({
  paymentMethodId: id,
  amountMinor: z
    .number()
    .int('Amount must be in whole minor units')
    .min(1, 'Enter an amount above zero')
    .max(100_000_000_000, 'Amount is too large'),
  reference: optionalText('the reference', 60).optional()
})

export const returnInputSchema = z.object({
  saleId: id,
  reason: optionalText('the reason', 200),
  lines: z
    .array(returnLineSchema)
    .min(1, 'Choose at least one item to return')
    .max(200, 'At most 200 lines fit on one return'),
  refunds: z.array(returnRefundSchema).max(6, 'At most 6 refund methods'),
  acceptLate: z.boolean().optional(),
  overrideId
})

export const MAX_RETURN_WINDOW_DAYS = 3650
export const MAX_NO_INVOICE_LIMIT_MINOR = 1_000_000_000_000
export const DEFAULT_RETURN_WINDOW_DAYS = 7

/** M16-08: the store's return policy. */
export const returnPolicySchema = z.object({
  /** Days after the sale a return is accepted; null for no time limit. */
  windowDays: z
    .number()
    .int('Enter a whole number of days')
    .min(1, 'Enter at least 1 day, or leave it empty for no limit')
    .max(MAX_RETURN_WINDOW_DAYS, `Enter at most ${MAX_RETURN_WINDOW_DAYS} days`)
    .nullable(),
  /** Whether a manager may approve a return after the window has passed. */
  managerCanOverride: z.boolean(),
  /** M16-12: the most one return without an invoice may refund; null means they are off. */
  noInvoiceLimitMinor: z
    .number()
    .int('Enter the limit in whole minor units')
    .min(1, 'Enter a limit above zero, or leave it empty to switch these returns off')
    .max(MAX_NO_INVOICE_LIMIT_MINOR, 'The limit is too large')
    .nullable()
    .default(null)
})

export const findReturnSaleSchema = z.object({
  invoiceNumber: z.string().trim().min(1, 'Enter an invoice number').max(40)
})

export const returnListFilterSchema = z.object({
  search: z.string().max(200).optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})

export const returnIdSchema = z.object({ saleReturnId: id })

export const returnReceiptSchema = z.object({
  saleReturnId: id,
  isReprint: z.boolean().optional()
})

export const returnReceiptPrintSchema = returnReceiptSchema.extend({ overrideId })

/** A4-08: the A4 credit note of a return on an invoice, or of one without. Exactly one id. */
const creditNoteBase = z.object({
  saleReturnId: id.optional(),
  noInvoiceReturnId: id.optional(),
  isReprint: z.boolean().optional()
})
const namesOneReturn = (input: {
  saleReturnId?: number | undefined
  noInvoiceReturnId?: number | undefined
}): boolean => (input.saleReturnId === undefined) !== (input.noInvoiceReturnId === undefined)
const NAME_ONE_RETURN = {
  message: 'Name the return: either one on an invoice or one without an invoice'
}

export const creditNoteSchema = creditNoteBase.refine(namesOneReturn, NAME_ONE_RETURN)
export const creditNotePrintSchema = creditNoteBase
  .extend({ overrideId, pdf: z.boolean().optional() })
  .refine(namesOneReturn, NAME_ONE_RETURN)

/** M16-12: goods taken back with no invoice. The rules that need the database are checked again by ReturnService. */
export const noInvoiceReturnLineSchema = z.object({
  variantId: id,
  quantityMilli: z
    .number()
    .int('Quantity must be in whole thousandths')
    .min(1, 'Enter a quantity above zero')
    .max(MAX_QUANTITY_MILLI, 'Quantity is too large'),
  disposition: z.enum(RETURN_DISPOSITIONS, { message: 'Choose what happens to the goods' }),
  creditMinor: z
    .number()
    .int('Amount must be in whole minor units')
    .min(1, 'Enter an amount above zero')
    .max(1_000_000_000_000, 'Amount is too large'),
  returnReasonCode: reasonCodeSchema.nullable().optional()
})

export const noInvoiceReturnInputSchema = z.object({
  customerId: id.nullable(),
  reason: requiredText('the reason', 200),
  lines: z
    .array(noInvoiceReturnLineSchema)
    .min(1, 'Choose at least one item to return')
    .max(50, 'At most 50 lines fit on one return'),
  refunds: z
    .array(returnRefundSchema)
    .min(1, 'Record how the refund is paid')
    .max(6, 'At most 6 refund methods'),
  overrideId
})

export const noInvoiceReturnIdSchema = z.object({ noInvoiceReturnId: id })

export const noInvoiceReceiptPrintSchema = noInvoiceReturnIdSchema.extend({
  isReprint: z.boolean().optional(),
  overrideId
})

/** M16-13: goods coming back and replacement goods billed in one step. */
export const exchangeInputSchema = z.object({
  checkoutKey: z.string().trim().min(1, 'A checkout idempotency key is required').max(120),
  saleId: id,
  reason: optionalText('the reason', 200),
  returnLines: z
    .array(returnLineSchema)
    .min(1, 'Choose at least one item to return')
    .max(200, 'At most 200 lines fit on one return'),
  acceptLate: z.boolean().optional(),
  customerId: id.nullable().optional(),
  replacementLines: z
    .array(checkoutLineSchema)
    .min(1, 'Add at least one replacement item')
    .max(200, 'At most 200 lines per bill'),
  billDiscount: discountSchema.nullable().optional(),
  /** GST phase C: where the replacement goods are supplied. */
  supply: z.enum(['intra', 'inter']).nullable().optional(),
  /** M25-14: why a replacement device is sold with no serial number. */
  serialReason: z.string().max(300).optional(),
  settlement: z.array(checkoutPaymentSchema).max(6, 'At most 6 payment methods'),
  overrideId
})

export const exchangeFindSchema = z
  .object({ saleReturnId: id.optional(), saleId: id.optional() })
  .refine((v) => (v.saleReturnId === undefined) !== (v.saleId === undefined), {
    message: 'Give a return or an invoice'
  })

export const returnReasonNameSchema = z.object({
  name: requiredText('the reason', 40)
})

export const returnReasonUpdateSchema = z.object({
  returnReasonCode: reasonCodeSchema,
  name: requiredText('the reason', 40)
})

export const returnReasonActiveSchema = z.object({
  returnReasonCode: reasonCodeSchema,
  active: z.boolean()
})
