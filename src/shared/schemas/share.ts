import { z } from 'zod'

const id = z.number().int().positive()

export const shareTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('invoice'), saleId: id }),
  z.object({ kind: z.literal('document'), salesDocumentId: id }),
  z.object({ kind: z.literal('reminder'), customerId: id })
])

export const shareOpenSchema = z.object({
  via: z.enum(['whatsapp', 'email']),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().max(120).nullable().optional(),
  subject: z.string().trim().max(200),
  text: z.string().trim().min(1, 'Write a message').max(1500),
  label: z.string().trim().max(100)
})

const template = z.string().trim().max(500)
export const messageTemplatesSchema = z.object({
  invoice: template,
  estimate: template,
  sale_order: template,
  delivery_challan: template,
  payment_reminder: template
})
