import { describe, expect, it } from 'vitest'
import {
  EMPTY_A4_EXTRAS,
  applyA4Extras,
  isUpiId,
  termsLines,
  upiPayLink,
  upiQrSvgOf,
  withSignatureImage
} from './a4Extras'
import type { InvoiceA4Document } from './invoiceA4'

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'

describe('termsLines', () => {
  it('gives one line for each typed line and drops empty ones', () => {
    expect(termsLines(' One \r\n\n Two\n  ')).toEqual(['One', 'Two'])
    expect(termsLines('')).toEqual([])
  })
})

describe('applyA4Extras', () => {
  const doc = { terms: [], signatoryTitle: 'Authorised signatory' } as unknown as InvoiceA4Document

  it('returns the page as it is when nothing is set', () => {
    expect(applyA4Extras(doc, 'invoice', EMPTY_A4_EXTRAS)).toBe(doc)
  })

  it('puts the shop’s own heading on that kind of page, in capitals', () => {
    const extras = {
      ...EMPTY_A4_EXTRAS,
      titles: { ...EMPTY_A4_EXTRAS.titles, invoice: 'Bill of Supply' }
    }
    const plain = { ...doc, title: 'INVOICE' } as unknown as InvoiceA4Document
    expect(applyA4Extras(plain, 'invoice', extras).title).toBe('BILL OF SUPPLY')
    expect(applyA4Extras(plain, 'estimate', extras)).toBe(plain)
  })

  it('adds the terms of that kind of document and the title', () => {
    const extras = {
      ...EMPTY_A4_EXTRAS,
      terms: { ...EMPTY_A4_EXTRAS.terms, estimate: 'Valid for 15 days.' },
      signatoryTitle: ' Manager '
    }
    expect(applyA4Extras(doc, 'estimate', extras)).toMatchObject({
      terms: ['Valid for 15 days.'],
      signatoryTitle: 'Manager'
    })
    expect(applyA4Extras(doc, 'invoice', extras).terms).toEqual([])
  })
})

describe('withSignatureImage', () => {
  const page =
    '<style>a{}</style><div class="sign"><div class="who">Received by</div><div class="who">Authorised signatory</div></div>'

  it('puts the picture in the last signature block', () => {
    const out = withSignatureImage(page, PNG)
    expect(out).toContain(
      `<div class="who"><img class="sig-image" src="${PNG}" alt="" />Authorised`
    )
    expect(out.match(/sig-image"/g)).toHaveLength(1)
  })

  it('leaves the page alone with no picture, a wrong picture or no signature block', () => {
    expect(withSignatureImage(page, null)).toBe(page)
    expect(withSignatureImage(page, 'data:text/html;base64,AAAA')).toBe(page)
    expect(withSignatureImage('<style></style><p>x</p>', PNG)).toBe('<style></style><p>x</p>')
  })
})

describe('UPI QR code (A4-19)', () => {
  it('accepts a UPI id and refuses text that is not one', () => {
    expect(isUpiId('shop@okbank')).toBe(true)
    expect(isUpiId('9876543210@ybl')).toBe(true)
    expect(isUpiId('shop')).toBe(false)
    expect(isUpiId('shop@')).toBe(false)
    expect(isUpiId('a b@bank')).toBe(false)
  })

  it('builds the link a UPI app opens, with the amount in rupees', () => {
    expect(upiPayLink('shop@okbank', 'Sri Stores', 125050, 'Invoice INV-1')).toBe(
      'upi://pay?pa=shop@okbank&pn=Sri%20Stores&am=1250.50&cu=INR&tn=Invoice%20INV-1'
    )
  })

  it('draws a QR picture only for a valid id and an amount due', () => {
    expect(upiQrSvgOf('shop@okbank', 'Sri Stores', 5000, 'INV-1')).toMatch(/^<svg .*<rect /)
    expect(upiQrSvgOf('', 'Sri Stores', 5000, 'INV-1')).toBeNull()
    expect(upiQrSvgOf('bad id', 'Sri Stores', 5000, 'INV-1')).toBeNull()
    expect(upiQrSvgOf('shop@okbank', 'Sri Stores', 0, 'INV-1')).toBeNull()
  })

  it('puts the QR code on an invoice with money due, and on no other kind of page', () => {
    const doc = {
      terms: [],
      signatoryTitle: 'x',
      dueMinor: 5000,
      upiQrSvg: null,
      invoiceNumber: 'INV-1',
      store: { name: 'Sri' }
    } as unknown as InvoiceA4Document
    const extras = { ...EMPTY_A4_EXTRAS, upiId: 'shop@okbank' }
    expect(applyA4Extras(doc, 'invoice', extras).upiQrSvg).toContain('<svg')
    expect(applyA4Extras(doc, 'estimate', extras).upiQrSvg).toBeNull()
    expect(applyA4Extras({ ...doc, dueMinor: 0 }, 'invoice', extras).upiQrSvg).toBeNull()
  })
})
