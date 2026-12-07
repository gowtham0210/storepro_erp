import { z } from 'zod'

const id = z.number().int().positive()

/** M25-03: switch serial tracking on or off for a product, and set its warranty. */
export const setSerialTrackingSchema = z.object({
  productId: id,
  tracksSerials: z.boolean(),
  warrantyMonths: z.number().int().min(0).max(120)
})

export const serialSettingsQuerySchema = z.object({ productId: id })
