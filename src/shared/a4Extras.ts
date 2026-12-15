/**
 * Terms and a signature for the A4 documents (Phase D, A4-20). Each kind of document can carry its own
 * terms and conditions, and the signature block can name the person who signs and show a picture of
 * the signature. All of it is optional: with nothing set, a page is as it was.
 */
import { STORE_LOGO_MAX_CHARS, isStoreLogoDataUrl } from './a4Page'
import type { InvoiceA4Document } from './invoiceA4'

export const TERMS_TYPES = ['invoice', 'estimate', 'sale_order', 'delivery_challan'] as const
export type TermsType = (typeof TERMS_TYPES)[number]

export const TERMS_LABELS: Record<TermsType, string> = {
  invoice: 'Invoice',
  estimate: 'Quotation',
  sale_order: 'Sale order',
  delivery_challan: 'Delivery challan'
}

export interface A4Extras {
  /** The terms and conditions printed on each kind of document. Empty: none. */
  terms: Record<TermsType, string>
  /** What is printed under the signature line instead of "Authorised signatory", for example "Manager". */
  signatoryTitle: string
  /** A picture of the signature (PNG or JPEG), printed above the line. */
  signatureImage: string | null
}

export const EMPTY_A4_EXTRAS: A4Extras = {
  terms: { invoice: '', estimate: '', sale_order: '', delivery_challan: '' },
  signatoryTitle: '',
  signatureImage: null
}

export const SIGNATURE_MAX_CHARS = STORE_LOGO_MAX_CHARS

/** The terms as paragraphs, one for each line the shop typed. */
export function termsLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/** Puts the shop's terms and the signatory's title on a built page. Nothing set: the page is returned as it is. */
export function applyA4Extras(
  doc: InvoiceA4Document,
  type: TermsType,
  extras: A4Extras
): InvoiceA4Document {
  const terms = termsLines(extras.terms[type] ?? '')
  const title = extras.signatoryTitle.trim()
  if (terms.length === 0 && title === '') return doc
  return {
    ...doc,
    terms,
    signatoryTitle: title === '' ? doc.signatoryTitle : title
  }
}

function signatureCss(): string {
  return `
  .sign .sig-image { display: block; max-width: 45mm; max-height: 16mm; object-fit: contain; margin: 0 auto 1mm auto; }
`
}

/**
 * Puts the picture of the signature above the signature line of a finished page. A page with no
 * signature block, or a picture that is not a PNG or JPEG, is returned as it is.
 */
export function withSignatureImage(html: string, dataUrl: string | null): string {
  if (dataUrl === null || !isStoreLogoDataUrl(dataUrl)) return html
  const anchor = '<div class="who">'
  const signAt = html.indexOf('<div class="sign">')
  if (signAt < 0 || !html.includes('</style>')) return html
  // The signature is the last "who" block of the sign row (a challan has "Received by" before it).
  const at = html.lastIndexOf(anchor)
  if (at < signAt) return html
  return (
    html.slice(0, at) +
    `${anchor}<img class="sig-image" src="${dataUrl}" alt="" />` +
    html.slice(at + anchor.length)
  ).replace('</style>', () => `${signatureCss()}</style>`)
}
