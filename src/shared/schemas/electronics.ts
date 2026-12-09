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

// ---- Warranty claims (M25-19) -------------------------------------------------------------

const requestKey = z
  .string()
  .trim()
  .min(1, 'A request key is required')
  .max(120, 'Request key is too long')
const claimNote = z.string().max(500, 'Keep the note under 500 characters').optional()

export const openWarrantyClaimSchema = z.object({
  serialUnitId: id,
  problem: z.string().max(500, 'Keep the problem under 500 characters'),
  reason: z.string().max(300, 'Keep the reason under 300 characters').optional(),
  requestKey,
  overrideId
})

export const warrantyClaimStepSchema = z.object({ claimId: id, note: claimNote, overrideId })

export const sendWarrantyClaimSchema = warrantyClaimStepSchema.extend({
  serviceCentre: z.string().max(120, 'Keep the service centre under 120 characters')
})

/** M25-20: the service centre gave a new device in place of the claimed one. */
export const replaceWarrantyClaimSchema = z.object({
  claimId: id,
  serialPrimary: z.string().min(1, 'Type the serial number of the new device').max(100),
  serialSecondary: z.string().max(100).nullish(),
  /** YYYY-MM-DD. Leave out to keep the old device's end date (D4). */
  warrantyEndsOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Type the date as YYYY-MM-DD')
    .optional(),
  note: claimNote,
  confirmImeiWarnings: z.boolean().optional(),
  overrideId
})

export const warrantyClaimQuerySchema = z.object({ claimId: id })

/** M25-21: print the claim slip; `pdf` saves the A4 page as a file instead. */
export const warrantyClaimSlipSchema = z.object({ claimId: id, pdf: z.boolean().optional() })

export const warrantyClaimFilterSchema = z.object({
  status: z
    .enum([
      'all',
      'unfinished',
      'OPEN',
      'SENT',
      'REPAIRED',
      'REPLACED',
      'REJECTED',
      'HANDED_BACK',
      'CANCELLED'
    ])
    .optional(),
  serialUnitId: id.optional(),
  offset: z.number().int().min(0).optional(),
  limit: z.number().int().min(1).max(200).optional()
})
