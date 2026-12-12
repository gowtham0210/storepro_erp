/**
 * Validation for tax rates and the pricing policy (M10), shared by Settings
 * and the main-process handlers.
 */
import { z } from 'zod'
import { ROUNDING_STEPS } from '../pricing'
import { isBusinessDate } from '../storeTime'
import { requiredText } from '../validation'

/** A percentage as typed ("18", "2.5") or as basis points over IPC (1800). */
export function rate(label: string, { max = 10_000 }: { max?: number } = {}) {
  return z.union([z.string(), z.number()]).transform((value, ctx) => {
    if (typeof value === 'number') {
      if (Number.isSafeInteger(value) && value >= 0 && value <= max) return value
      ctx.addIssue({ code: 'custom', message: `${label} must be between 0% and ${max / 100}%` })
      return z.NEVER
    }
    const match = /^(\d{1,3})(?:\.(\d{0,2}))?$/.exec(value.trim())
    if (!match) {
      ctx.addIssue({
        code: 'custom',
        message:
          value.trim() === ''
            ? `Enter ${label.toLowerCase()}`
            : `Enter ${label.toLowerCase()} as a percentage, e.g. 18 or 2.5`
      })
      return z.NEVER
    }
    const bp = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
    if (bp > max) {
      ctx.addIssue({ code: 'custom', message: `${label} can't be more than ${max / 100}%` })
      return z.NEVER
    }
    return bp
  })
}

export const taxClassInputSchema = z.object({
  name: requiredText('a name for the tax rate', 40),
  rateBp: rate('The tax rate'),
  cessRateBp: rate('The cess')
})

export const taxClassUpdateSchema = taxClassInputSchema.extend({
  taxClassId: z.number().int().positive()
})

export const pricingPolicySchema = z.object({
  roundingMinor: z.coerce
    .number()
    .refine(
      (value) => (ROUNDING_STEPS as readonly number[]).includes(value),
      'Choose how to round bills'
    ),
  maxDiscountBp: rate('The discount limit'),
  minMarginBp: rate('The minimum margin', { max: 9_900 })
})

/** Field names as people read them: audit log changes. */
export const PRICING_FIELD_LABELS: Record<string, string> = {
  rounding: 'bill rounding',
  discountLimit: 'discount limit',
  minimumMargin: 'minimum margin',
  name: 'name',
  rate: 'rate',
  cess: 'cess'
}

/* ------------------------------------------------------------------------- *
 * Price lists (M10-10)
 * ------------------------------------------------------------------------- */

const id = z.number().int().positive()
const MAX_PRICE_MINOR = 1_000_000_000
const MAX_QUANTITY_MILLI = 1_000_000_000

const businessDate = z
  .string()
  .refine((value) => isBusinessDate(value), 'Enter a real date as YYYY-MM-DD')

export const priceListNameSchema = z.object({ name: requiredText('a name for the list', 60) })

export const priceListRenameSchema = priceListNameSchema.extend({ priceListId: id })

export const priceListArchiveSchema = z.object({ priceListId: id, archived: z.boolean() })

const acknowledge = { acknowledgeLowPrice: z.boolean().optional() }

const priceFields = {
  priceMinor: z
    .number()
    .int('Enter the price in whole minor units')
    .min(0, 'The price cannot be below zero')
    .max(MAX_PRICE_MINOR, 'The price is too large'),
  minQuantityMilli: z
    .number()
    .int()
    .min(0, 'The smallest quantity cannot be below zero')
    .max(MAX_QUANTITY_MILLI, 'The quantity is too large'),
  validFrom: businessDate.nullable(),
  validTo: businessDate.nullable()
}

/** The last day cannot come before the first. */
const daysInOrder = (value: { validFrom: string | null; validTo: string | null }): boolean =>
  value.validFrom === null || value.validTo === null || value.validFrom <= value.validTo

const DAYS_MESSAGE = { message: 'The last day cannot be before the first day', path: ['validTo'] }

export const priceListItemInputSchema = z
  .object({ priceListId: id, variantId: id, ...priceFields, ...acknowledge })
  .refine(daysInOrder, DAYS_MESSAGE)

export const priceListItemUpdateSchema = z
  .object({ priceListItemId: id, ...priceFields, ...acknowledge })
  .refine(daysInOrder, DAYS_MESSAGE)

export const priceListItemRemoveSchema = z.object({ priceListItemId: id })

export const priceListItemFilterSchema = z.object({
  priceListId: id,
  search: z.string().max(100).optional(),
  includeArchived: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional()
})

export const priceListBulkSchema = z.object({
  priceListId: id,
  percentBp: z
    .number()
    .int()
    .min(-9_999, 'A price cannot go down by 100% or more')
    .max(100_000, 'The change is too large'),
  categoryId: id.nullable(),
  roundingMinor: z
    .number()
    .refine(
      (value) => (ROUNDING_STEPS as readonly number[]).includes(value),
      'Choose how to round'
    ),
  ...acknowledge
})

export const quantityPricesSchema = z.object({
  priceListId: id,
  variantId: id,
  slabs: z
    .array(
      z.object({
        minQuantityMilli: z
          .number()
          .int()
          .min(1, 'The smallest quantity must be more than zero')
          .max(MAX_QUANTITY_MILLI, 'The quantity is too large'),
        priceMinor: priceFields.priceMinor
      })
    )
    .max(20, 'Twenty quantity prices is the most for one product'),
  ...acknowledge
})

export const schedulePriceSchema = z.object({
  priceListId: id,
  variantId: id,
  priceMinor: priceFields.priceMinor,
  minQuantityMilli: priceFields.minQuantityMilli,
  from: businessDate,
  ...acknowledge
})

export const priceHistorySchema = z.object({ variantId: id })

export const priceListAssignSchema = z.object({ customerId: id, priceListId: id.nullable() })

export const resolvePricesSchema = z.object({
  customerId: id.nullable(),
  lines: z
    .array(
      z.object({
        variantId: id,
        quantityMilli: z.number().int().min(1).max(MAX_QUANTITY_MILLI)
      })
    )
    .max(500)
})

export const priceListImportSchema = z.object({
  priceListId: id,
  csvText: z.string().max(5_000_000, 'The file is too large'),
  ...acknowledge
})

/* ------------------------------------------------------------------------- *
 * Offers (M10-14)
 * ------------------------------------------------------------------------- */

const offerFields = {
  name: requiredText('a name for the offer', 60),
  kind: z.enum(['percent', 'amount']),
  value: z
    .number()
    .int('Enter the offer in whole units')
    .min(1, 'The offer must take something off')
    .max(MAX_PRICE_MINOR, 'The offer is too large'),
  productId: id.nullable(),
  categoryId: id.nullable(),
  validFrom: businessDate,
  validTo: businessDate,
  canCombine: z.boolean(),
  ...acknowledge
}

type OfferShape = {
  kind: 'percent' | 'amount'
  value: number
  productId: number | null
  categoryId: number | null
  validFrom: string
  validTo: string
}

function checkOffer(value: OfferShape, ctx: z.RefinementCtx): void {
  if (value.kind === 'percent' && value.value > 10_000) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'A percentage cannot be over 100%' })
  }
  if ((value.productId === null) === (value.categoryId === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['productId'],
      message: 'Choose one product or one category'
    })
  }
  if (value.validFrom > value.validTo) {
    ctx.addIssue({
      code: 'custom',
      path: ['validTo'],
      message: 'The last day cannot be before the first day'
    })
  }
}

export const offerInputSchema = z.object(offerFields).superRefine(checkOffer)

export const offerUpdateSchema = z.object({ offerId: id, ...offerFields }).superRefine(checkOffer)

export const offerArchiveSchema = z.object({ offerId: id, archived: z.boolean() })

export const offerFilterSchema = z.object({ includeArchived: z.boolean().optional() })
