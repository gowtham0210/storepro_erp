import { describe, expect, it } from 'vitest'
import { A4_MARGIN_MM, renderA4TestPageHtml } from './a4Page'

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
