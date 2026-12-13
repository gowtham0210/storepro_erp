/** Validation for sales documents (Phase C, M31): shared by the screens and the main-process handlers. */
import { z } from 'zod'
import { checkoutLineSchema, discountSchema } from './sales'

const id = z.number().int().positive()
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date')

export const salesDocumentKindSchema = z.enum(['estimate', 'sale_order', 'delivery_challan'])

const lineSchema = checkoutLineSchema.pick({
  variantId: true,
  quantityMilli: true,
  unitPriceMinor: true,
  discount: true
})

const body = {
  customerId: id.nullable().optional(),
  dueOn: date.nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  lines: z
    .array(lineSchema)
    .min(1, 'Add at least one item')
    .max(200, 'At most 200 lines per document'),
  billDiscount: discountSchema.nullable().optional(),
  supply: z.enum(['intra', 'inter']).nullable().optional(),
  shippingAddress: z.string().trim().max(300).nullable().optional()
}

export const salesDocumentInputSchema = z.object({ kind: salesDocumentKindSchema, ...body })
export const salesDocumentUpdateSchema = z.object({ salesDocumentId: id, ...body })
export const salesDocumentIdSchema = z.object({ salesDocumentId: id })
export const salesDocumentPrintSchema = z.object({
  salesDocumentId: id,
  pdf: z.boolean().optional()
})
export const orderAdvanceSchema = z.object({
  salesDocumentId: id,
  requestKey: z.string().trim().min(1).max(120),
  amountMinor: z
    .number()
    .int('Enter the amount in whole paise')
    .min(1, 'Enter an amount above zero')
    .max(1_000_000_000_000),
  paymentMethodId: id,
  reference: z.string().trim().max(100).nullable(),
  note: z.string().trim().max(200).nullable()
})
export const salesDocumentCancelSchema = z.object({
  salesDocumentId: id,
  reason: z.string().trim().min(1, 'Say why it is cancelled').max(200)
})
export const salesDocumentFilterSchema = z.object({
  kind: salesDocumentKindSchema,
  status: z.enum(['open', 'partial', 'closed', 'cancelled', 'unfinished', 'all']).optional(),
  customerId: id.optional(),
  search: z.string().trim().max(100).optional(),
  from: date.optional(),
  to: date.optional(),
  overdue: z.boolean().optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})
