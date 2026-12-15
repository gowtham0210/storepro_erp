/**
 * Terms and a signature for the A4 documents (Phase D, A4-20). Each kind of document can carry its own
 * terms and conditions, and the signature block can name the person who signs and show a picture of
 * the signature. All of it is optional: with nothing set, a page is as it was.
 */
import qrcode from 'qrcode-generator'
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
  /** The heading printed on each kind of page instead of the standard one, for example "BILL OF SUPPLY". Empty: the standard heading. */
  titles: Record<TermsType, string>
  /** What is printed under the signature line instead of "Authorised signatory", for example "Manager". */
  signatoryTitle: string
  /** A picture of the signature (PNG or JPEG), printed above the line. */
  signatureImage: string | null
  /** The shop's UPI id (for example shop@bank). With it, an invoice with money due shows a QR code to pay it. */
  upiId: string
}

export const EMPTY_A4_EXTRAS: A4Extras = {
  terms: { invoice: '', estimate: '', sale_order: '', delivery_challan: '' },
  titles: { invoice: '', estimate: '', sale_order: '', delivery_challan: '' },
  signatoryTitle: '',
  signatureImage: null,
  upiId: ''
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
  const upiQrSvg =
    type === 'invoice' && doc.dueMinor > 0
      ? upiQrSvgOf(extras.upiId, doc.store.name, doc.dueMinor, doc.invoiceNumber)
      : null
  const heading = (extras.titles?.[type] ?? '').trim()
  if (terms.length === 0 && title === '' && upiQrSvg === null && heading === '') return doc
  return {
    ...doc,
    title: heading === '' ? doc.title : heading.toUpperCase(),
    terms,
    upiQrSvg,
    signatoryTitle: title === '' ? doc.signatoryTitle : title
  }
}

/** The UPI id is name@handle: letters, digits, dots, dashes and underscores. */
export function isUpiId(text: string): boolean {
  return /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,31}$/.test(text)
}

/** The link a UPI app opens: pay this id this amount. Minor units are paise. */
export function upiPayLink(upiId: string, name: string, amountMinor: number, note: string): string {
  const rupees = (amountMinor / 100).toFixed(2)
  const q = (v: string): string => encodeURIComponent(v)
  return `upi://pay?pa=${upiId}&pn=${q(name)}&am=${rupees}&cu=INR&tn=${q(note)}`
}

/** A QR code (SVG) that pays the amount to the shop's UPI id, or null when no valid id is set. */
export function upiQrSvgOf(
  upiId: string,
  storeName: string,
  amountMinor: number,
  invoiceNumber: string
): string | null {
  const id = upiId.trim()
  if (!isUpiId(id) || amountMinor <= 0) return null
  return qrSvgOf(upiPayLink(id, storeName, amountMinor, `Invoice ${invoiceNumber}`))
}

/** Any text as a QR code picture (SVG): black squares on white, with a quiet border. */
export function qrSvgOf(text: string): string {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const size = qr.getModuleCount()
  const cells: string[] = []
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++)
      if (qr.isDark(r, c)) cells.push(`<rect x="${c + 2}" y="${r + 2}" width="1" height="1" />`)
  const box = size + 4
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" shape-rendering="crispEdges" role="img" aria-label="UPI QR code"><rect width="${box}" height="${box}" fill="#fff" />${cells.join('')}</svg>`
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
