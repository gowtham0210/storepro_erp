import { describe, expect, it } from 'vitest'
import { buildCreditNoteA4, renderCreditNoteA4Html, type CreditNoteSource } from './creditNoteA4'
import type { StoreProfile } from './ipc/contract'

const STORE: StoreProfile = {
  name: 'Sri Mobiles & Gadgets',
  addressLine1: '42 Gandhi Bazaar Main Road',
  addressLine2: null,
  city: 'Bengaluru',
  regionCode: 'KA',
  postalCode: '560004',
  countryCode: 'IN',
  phone: '+91 80 2667 1234',
  email: null,
  taxRegistrationNumber: '29AABCU9603R1ZJ',
  currencyCode: 'INR',
  timeZone: 'Asia/Kolkata',
  businessTypeCode: 'electronics',
  pricesIncludeTax: true,
  allowNegativeStock: false,
  receiptHeader: null,
  receiptFooter: 'Thank you! Visit again.',
  invoicePrefix: 'INV',
  currency: { currencyCode: 'INR', name: 'Indian Rupee', symbol: '₹', minorUnits: 2 },
  businessTypeName: 'Electronics',
  enabledModules: ['electronics'],
  setUpAt: 0,
  updatedAt: 0
}

const SOURCE: CreditNoteSource = {
  returnNumber: 'CN000004',
  invoiceNumber: 'INV000123',
  invoiceDate: Date.UTC(2026, 11, 1, 6, 0),
  returnedAt: Date.UTC(2026, 11, 7, 6, 0),
  processedByName: 'Ravi Kumar',
  approvedByName: null,
  customerName: 'Lakshmi Rao',
  reason: null,
  pricesIncludeTax: true,
  lines: [
    {
      description: 'Phone <X> & case',
      quantityMilli: 1000,
      unitPriceMinor: 1_180_000,
      unitCode: 'pcs',
      taxMinor: 180_000,
      creditMinor: 1_180_000,
      goods: 'Back into stock',
      why: 'Wrong colour',
      devices: [{ serialPrimary: '490154203237518', serialSecondary: null, condition: 'sealed' }]
    }
  ],
  creditMinor: 1_180_000,
  taxSummary: [
    { code: 'CGST', rateBp: 900, amountMinor: 90_000 },
    { code: 'SGST', rateBp: 900, amountMinor: 90_000 }
  ],
  refundDueMinor: 1_180_000,
  refunds: [{ kind: 'cash', methodName: 'Cash', reference: null, amountMinor: 1_180_000 }]
}

describe('A4 credit note (A4-08)', () => {
  it('writes the number, the date and the invoice it is against in the store time zone', () => {
    const doc = buildCreditNoteA4(STORE, SOURCE, null)
    expect(doc.creditNoteNumber).toBe('CN000004')
    expect(doc.againstText).toBe('INV000123, 1 Dec 2026')
    expect(doc.dateText).toContain('7 Dec 2026')
    expect(doc.isReprint).toBe(false)
  })

  it('says the invoice number alone when its date is not known', () => {
    expect(buildCreditNoteA4(STORE, { ...SOURCE, invoiceDate: null }, null).againstText).toBe(
      'INV000123'
    )
  })

  it('lists the device, its condition, the goods and the reason under the line', () => {
    const [line] = buildCreditNoteA4(STORE, SOURCE, null).lines
    expect(line!.detailLines).toEqual([
      'IMEI: 490154203237518 · Sealed',
      'Goods: Back into stock',
      'Reason: Wrong colour'
    ])
    expect(line).toMatchObject({
      quantityText: '1 pcs',
      rateText: '11,800.00',
      taxText: '1,800.00'
    })
  })

  it('credits to the account without calling it a cash refund', () => {
    const doc = buildCreditNoteA4(
      STORE,
      {
        ...SOURCE,
        refunds: [
          { kind: 'cash', methodName: 'Cash', reference: null, amountMinor: 1_000_000 },
          { kind: 'credit', methodName: 'On account', reference: null, amountMinor: 180_000 }
        ]
      },
      null
    )
    expect(doc.refunds.map((r) => r.label)).toEqual(['Refunded: Cash', 'Credited to account'])
  })

  it('shows the UPI notice and the reference on a UPI refund', () => {
    const doc = buildCreditNoteA4(
      STORE,
      {
        ...SOURCE,
        refunds: [{ kind: 'upi', methodName: 'UPI', reference: 'UTR1', amountMinor: 1_180_000 }]
      },
      null
    )
    expect(doc.refunds).toEqual([
      { label: 'Refunded: UPI (UTR1)', value: '₹11,800.00', note: 'Recorded (not verified)' }
    ])
  })

  it('leaves out the tax column when the return records no tax', () => {
    const doc = buildCreditNoteA4(
      STORE,
      {
        ...SOURCE,
        pricesIncludeTax: false,
        taxSummary: [],
        lines: [{ ...SOURCE.lines[0]!, taxMinor: null, devices: [] }]
      },
      null
    )
    expect(doc.showTax).toBe(false)
    expect(doc.totals.map((t) => t.label)).toEqual(['Goods value', 'Total credit'])
    expect(renderCreditNoteA4Html(doc)).not.toContain('<th>Tax</th>')
  })

  it('writes the page with the banner, the watermark and an escaped name on a reprint', () => {
    const html = renderCreditNoteA4Html(
      buildCreditNoteA4(STORE, { ...SOURCE, approvedByName: 'Arjun' }, null, { isReprint: true })
    )
    expect(html).toContain('DUPLICATE / REPRINT')
    expect(html).toContain('class="watermark"')
    expect(html).toContain('Phone &lt;X&gt; &amp; case')
    expect(html).not.toContain('Phone <X>')
    expect(html).toContain('Approved by')
    expect(html).toContain('Credit to')
    expect(html).toContain('Rupees Eleven Thousand Eight Hundred Only')
    expect(html).toContain('This is a computer-generated credit note.')
    expect(html).toContain('size: A4;')
    expect(html).toMatch(/table\.items thead \{ display: table-header-group; \}/)
  })

  it('has no banner or watermark on an original', () => {
    const html = renderCreditNoteA4Html(buildCreditNoteA4(STORE, SOURCE, null))
    expect(html).not.toContain('DUPLICATE')
    expect(html).not.toContain('class="watermark"')
  })

  it('prints a row for every returned line, for 1, 12 and 120 lines', () => {
    for (const count of [1, 12, 120]) {
      const html = renderCreditNoteA4Html(
        buildCreditNoteA4(
          STORE,
          { ...SOURCE, lines: Array.from({ length: count }, () => SOURCE.lines[0]!) },
          null
        )
      )
      expect(html.match(/<tr class="item">/g)).toHaveLength(count)
      expect(html.match(/<div class="closing">/g)).toHaveLength(1)
    }
  })
})
