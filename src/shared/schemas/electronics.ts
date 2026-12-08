import { z } from 'zod'
import { overrideId } from './users'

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

/** M25-05: the devices behind a stock adjustment or count correction. */
export const stockSerialsSchema = z.object({
  lines: z
    .array(
      z.object({
        variantId: id,
        add: z.array(serialEntrySchema).max(5000).optional(),
        remove: z.array(typedSerial).max(5000).optional()
      })
    )
    .max(500),
  placeholderReason: z.string().max(300).optional(),
  confirmImeiWarnings: z.boolean().optional()
})

/** M25-05: the Enable serial tracking flow for a product that has stock. */
export const enableSerialTrackingSchema = z.object({
  productId: id,
  warrantyMonths: z.number().int().min(0).max(120),
  lines: z
    .array(z.object({ variantId: id, entries: z.array(serialEntrySchema).max(5000) }))
    .max(500),
  placeholderReason: z.string().max(300).optional(),
  confirmImeiWarnings: z.boolean().optional()
})

/** M25-05: a serial CSV, for preview or import. Up to 5 MB of text. */
export const serialImportSchema = z.object({
  csv: z.string().max(5_000_000),
  confirmImeiWarnings: z.boolean().optional()
})

/** M25-06: a serial or IMEI typed or scanned on the bill. */
export const findForSaleSchema = z.object({ text: z.string().min(1).max(200) })

/** M25-09: correct a serial number. */
export const correctSerialSchema = z.object({
  serialUnitId: id,
  serialPrimary: z.string().min(1).max(100),
  serialSecondary: z.string().max(100).nullish(),
  reason: z.string().max(300).optional(),
  confirmImeiWarnings: z.boolean().optional(),
  overrideId
})

/** M25-11: a serial, IMEI, invoice number or customer phone typed on the lookup screen. */
export const customerDevicesSchema = z.object({ customerId: id })

export const serialLookupSchema = z.object({ query: z.string().trim().min(1).max(100) })
