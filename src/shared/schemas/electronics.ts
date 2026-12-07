import { z } from 'zod'

const id = z.number().int().positive()

/** M25-03: switch serial tracking on or off for a product, and set its warranty. */
export const setSerialTrackingSchema = z.object({
  productId: id,
  tracksSerials: z.boolean(),
  warrantyMonths: z.number().int().min(0).max(120)
})

export const serialSettingsQuerySchema = z.object({ productId: id })

/** A serial or IMEI as typed. Cleaning and checking are done by the main process. */
const typedSerial = z.string().max(200)

export const serialEntrySchema = z.object({
  serialPrimary: typedSerial.nullable(),
  serialSecondary: typedSerial.nullable().optional()
})

/** M25-04: serials for the lines of a goods receipt. */
export const receiptSerialsSchema = z.object({
  lines: z
    .array(
      z.object({
        lineNumber: z.number().int().min(1).max(500),
        entries: z.array(serialEntrySchema).min(1).max(5000)
      })
    )
    .max(500),
  placeholderReason: z.string().max(300).optional(),
  confirmImeiWarnings: z.boolean().optional()
})

export const trackedVariantsSchema = z.object({
  variantIds: z.array(id).max(500)
})
