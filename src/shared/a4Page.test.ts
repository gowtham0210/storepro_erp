import { describe, expect, it } from 'vitest'
import { A4_MARGIN_MM, forPaperSize, renderA4DocumentHtml, renderA4TestPageHtml } from './a4Page'

describe('A4 test page (A4-02)', () => {
  const html = renderA4TestPageHtml({
    storeName: 'Sri Mobiles & <Gadgets>',
    printerName: 'HP LaserJet "Pro"',
    printedAtText: '8 Dec 2026, 10:30 am'
  })

  it('asks the printer for an A4 page with the shared margin', () => {
    expect(html).toContain(`@page { size: A4; margin: ${A4_MARGIN_MM}mm; }`)
  })

  it('names the store, the printer, the paper and the time', () => {
    expect(html).toContain('INVOICE PRINTER TEST')
    expect(html).toContain('A4 (210 × 297 mm)')
    expect(html).toContain('8 Dec 2026, 10:30 am')
  })

  it('escapes names so they cannot break the page', () => {
    expect(html).toContain('Sri Mobiles &amp; &lt;Gadgets&gt;')
    expect(html).toContain('HP LaserJet &quot;Pro&quot;')
    expect(html).not.toContain('<Gadgets>')
  })
})

describe('A4 page shell, names in the page footer (A4-09)', () => {
  it('writes a name into the footer so it cannot close the style element or the string', () => {
    const html = renderA4DocumentHtml({
      title: 'T',
      pageLabel: 'Shop </style><script>x()</script> "q" \\ end',
      css: '',
      bodyHtml: ''
    })
    // Only the page's own closing tag is left, and the name is written as a CSS escape.
    expect(html.match(/<\/style>/g)).toHaveLength(1)
    expect(html).not.toContain('<script>')
    expect(html).toContain('\\3c /style>')
    expect(html).toContain('\\"q\\"')
  })
})

describe('A5 sideways paper (A4-17)', () => {
  const page = renderA4DocumentHtml({
    title: 'Invoice',
    pageLabel: 'Shop · INV1',
    css: '',
    bodyHtml: '<p>Hello</p>'
  })

  it('leaves an A4 page exactly as it is', () => {
    expect(forPaperSize(page, 'A4')).toBe(page)
  })

  it('changes only the page rule for A5, keeping the margins and page numbers', () => {
    const a5 = forPaperSize(page, 'A5')
    expect(a5).toContain('size: A5 landscape;')
    expect(a5).not.toContain('size: A4;')
    expect(a5).toContain(`margin: ${A4_MARGIN_MM}mm`)
    expect(a5).toContain('Page " counter(page) " of " counter(pages)')
    expect(a5.replace('size: A5 landscape;', 'size: A4;')).toBe(page)
  })

  it('draws the printer test page for A5 with a frame that fits half a sheet', () => {
    const html = renderA4TestPageHtml({
      paper: 'A5',
      storeName: 'Shop',
      printerName: 'HP',
      printedAtText: 'now'
    })
    expect(html).toContain('size: A5 landscape;')
    expect(html).toContain('A5 sideways (210 × 148 mm)')
    // 148 mm less two margins and 2 mm.
    expect(html).toContain('height: 122mm;')
  })
})
