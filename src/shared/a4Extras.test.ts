import { describe, expect, it } from 'vitest'
import { EMPTY_A4_EXTRAS, applyA4Extras, termsLines, withSignatureImage } from './a4Extras'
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
