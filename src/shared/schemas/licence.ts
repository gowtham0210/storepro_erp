import { z } from 'zod'

const text = (label: string, max: number) =>
  z.string().trim().min(1, `Enter ${label}`).max(max, `That is too long`)

/** What a shop types to start a trial. The server uses it to stop the same shop starting twice. */
export const activateLicenceSchema = z.object({
  businessName: text('the shop name', 120),
  phone: z
    .string()
    .trim()
    .refine(
      (v) => v.replace(/\D/g, '').length >= 10,
      'Enter a phone number with at least 10 digits'
    )
    .refine((v) => v.length <= 20, 'That is too long'),
  email: z.string().trim().email('Enter a valid email address').max(120)
})

/** An activation code that Deep Web Studio gave over the phone or by message. */
export const applyLicenceCodeSchema = z.object({
  code: z.string().trim().min(20, 'That code is too short').max(4000, 'That code is too long')
})
