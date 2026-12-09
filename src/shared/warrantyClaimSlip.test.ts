import { describe, expect, it } from 'vitest'
import type { StoreProfile, WarrantyClaim } from './ipc/contract'
import {
  buildClaimSlipDocument,
  CLAIM_SLIP_NOTICE,
  renderClaimSlipA4Html
} from './warrantyClaimSlip'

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

const OPTIONS = { printedAt: Date.UTC(2026, 11, 9, 8, 0), printedByName: 'Ravi <Kumar>' }

function claim(over: Partial<WarrantyClaim> = {}): WarrantyClaim {
  return {
    claimId: 1,
    claimNumber: 'WCL000001',
    status: 'REPLACED',
    statusAt: Date.UTC(2026, 11, 9, 7, 0),
    serialUnitId: 7,
    productName: 'Samsung Galaxy A15 5G',
    variantName: '8 GB / 128 GB Blue',
    serialPrimary: '490154203237518',
    serialSecondary: '490154203237526',
    saleId: 3,
    invoiceNumber: 'INV000003',
    customerName: 'Meena <Stores>',
    customerPhone: '+91 98765 43210',
    problem:
      'Phone does not charge with the original cable; the charging port seems loose and the battery drains overnight.',
    outOfWarranty: false,
    reason: null,
    openedAt: Date.UTC(2026, 11, 2, 6, 30),
    openedByUserName: 'Ravi Kumar',
    approvedByUserName: null,
    steps: [
      {
        stepId: 1,
        type: 'SENT',
        occurredAt: Date.UTC(2026, 11, 3, 6, 0),
        byUserName: 'Ravi Kumar',
        approvedByUserName: null,
        serviceCentre: 'Samsung Care, Jayanagar',
        replacementSerialUnitId: null,
        replacementSerial: null,
        warrantyEndsOn: null,
        note: null
      },
      {
        stepId: 2,
        type: 'REPLACED',
        occurredAt: Date.UTC(2026, 11, 9, 7, 0),
        byUserName: 'Ravi Kumar',
        approvedByUserName: null,
        serviceCentre: null,
        replacementSerialUnitId: 9,
        replacementSerial: '356938035643809',
        warrantyEndsOn: '2027-12-01',
        note: null
      }
    ],
    ...over
  }
}

describe('warranty claim slip (M25-21)', () => {
  it('fits 58 mm and 80 mm paper, and wraps the problem instead of cutting it', () => {
    for (const paperWidthMm of [58, 80] as const) {
      const doc = buildClaimSlipDocument(STORE, claim(), { ...OPTIONS, paperWidthMm })
      for (const line of doc.lines) expect(line.length).toBeLessThanOrEqual(doc.columns)
      const text = doc.lines.join(' ').replace(/\s+/g, ' ')
      expect(text).toContain('the battery drains overnight.')
      expect(text).toContain('Serial: 490154203237518 / 490154203237526')
      expect(text).toContain('Service centre: Samsung Care, Jayanagar')
      expect(text).toContain('New device: 356938035643809')
      expect(text).toContain('Warranty to: 1 Dec 2027')
      expect(text).toContain(CLAIM_SLIP_NOTICE)
      expect(text).toContain('To ask about it, call +91 80 2667 1234.')
      expect(doc.invoiceNumber).toBe('WCL000001')
    }
  })

  it('leaves out what a claim does not have yet', () => {
    const doc = buildClaimSlipDocument(STORE, claim({ status: 'OPEN', steps: [] }), {
      ...OPTIONS,
      paperWidthMm: 80
    })
    const text = doc.lines.join('\n')
    expect(text).toContain('Status: Received at the shop')
    expect(text).not.toContain('Service centre')
    expect(text).not.toContain('New device')
    expect(text).not.toContain('Warranty to')
  })

  it('makes one A4 page with every text escaped', () => {
    const html = renderClaimSlipA4Html(
      STORE,
      claim({ outOfWarranty: true, reason: 'Loyal <customer>' }),
      OPTIONS
    )
    expect(html).toContain('WARRANTY CLAIM')
    expect(html).toContain('Sri Mobiles &amp; Gadgets')
    expect(html).toContain('Meena &lt;Stores&gt; (+91 98765 43210)')
    expect(html).toContain('Out of warranty: Loyal &lt;customer&gt;')
    expect(html).toContain('Ravi &lt;Kumar&gt;')
    expect(html).not.toContain('<Stores>')
    expect(html).toContain('356938035643809')
  })
})
