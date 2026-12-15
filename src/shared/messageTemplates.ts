/**
 * Messages sent with a document (Phase D, M33-03): the text that goes with an invoice or a quotation
 * when it is shared by WhatsApp or email. Each kind of document has a template with {variables} that
 * are filled in from the document. No online service is used: the text is put into the WhatsApp or
 * mail window, and the person sends it.
 */

export const SHARE_TYPES = [
  'invoice',
  'estimate',
  'sale_order',
  'delivery_challan',
  'payment_reminder'
] as const
export type ShareType = (typeof SHARE_TYPES)[number]

export const SHARE_TYPE_LABELS: Record<ShareType, string> = {
  invoice: 'Invoice',
  estimate: 'Quotation',
  sale_order: 'Sale order',
  delivery_challan: 'Delivery challan',
  payment_reminder: 'Payment reminder'
}

/** The words that can be put in a template, each in curly brackets. */
export const TEMPLATE_VARIABLES = {
  store: 'Your store name',
  customer: 'The customer’s name',
  number: 'The document number',
  amount: 'The total, such as ₹1,180.00',
  balance: 'What the customer still owes you',
  due: 'The due or valid-until date'
} as const
export type TemplateVariable = keyof typeof TEMPLATE_VARIABLES

export const DEFAULT_TEMPLATES: Record<ShareType, string> = {
  invoice:
    'Hello {customer}, thank you for shopping at {store}. Your invoice {number} for {amount} is attached.',
  estimate:
    'Hello {customer}, here is our quotation {number} for {amount} from {store}. It is valid until {due}.',
  sale_order:
    'Hello {customer}, we have noted your order {number} for {amount} at {store}. Delivery is due on {due}.',
  delivery_challan:
    'Hello {customer}, your goods are on the way with delivery challan {number} from {store}.',
  payment_reminder:
    'Hello {customer}, a gentle reminder from {store}: {balance} is due on your account. Please pay when you can. Thank you.'
}

/** The variables a template uses that are not in the list, so a typing mistake is caught when it is saved. */
export function unknownVariables(body: string): string[] {
  const found = new Set<string>()
  for (const match of body.matchAll(/\{([^{}]*)\}/g)) {
    const name = match[1] ?? ''
    if (!(name in TEMPLATE_VARIABLES)) found.add(name)
  }
  return [...found]
}

/** Fills a template in. A variable with no value (no due date) becomes empty and the gap is tidied. */
export function renderTemplate(
  body: string,
  values: Partial<Record<TemplateVariable, string | null | undefined>>
): string {
  return body
    .replace(/\{([^{}]*)\}/g, (_all, name: string) =>
      name in TEMPLATE_VARIABLES ? (values[name as TemplateVariable] ?? '') : `{${name}}`
    )
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([.,])/g, '$1')
    .trim()
}

/**
 * The WhatsApp chat link for a phone number, or null when the number cannot be one. A 10-digit
 * Indian mobile number gets 91 in front; a number written with its country code is kept.
 */
export function whatsappUrl(phone: string, text: string, defaultCountryCode = '91'): string | null {
  const digits = phone.replace(/\D/g, '')
  let full: string
  if (digits.length === 10) full = `${defaultCountryCode}${digits}`
  else if (digits.length === 11 && digits.startsWith('0'))
    full = `${defaultCountryCode}${digits.slice(1)}`
  else full = digits
  if (full.length < 11 || full.length > 15) return null
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`
}

/** The link that opens the computer's mail program with the message filled in, or null for a bad address. */
export function mailUrl(to: string, subject: string, body: string): string | null {
  const address = to.trim()
  if (!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address)) return null
  return `mailto:${address}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
