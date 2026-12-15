import { describe, expect, it } from 'vitest'
import { buildDocumentA4 } from './documentA4'
import type { SalesDocumentDetail, StoreProfile } from './ipc/contract'
import { renderInvoiceA4Html } from './invoiceA4'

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
  receiptFooter: 'Thank you!',
  invoicePrefix: 'INV',
  currency: { currencyCode: 'INR', name: 'Indian Rupee', symbol: '₹', minorUnits: 2 },
  businessTypeName: 'Electronics',
  enabledModules: ['electronics'],
  setUpAt: Date.UTC(2026, 9, 1, 4, 0),
  updatedAt: Date.UTC(2026, 9, 1, 4, 0)
}

const DOC: SalesDocumentDetail = {
  salesDocumentId: 1,
  advanceMinor: 0,
  advances: [],
  invoices: [],
  kind: 'estimate',
  documentNumber: 'EST000001',
  status: 'open',
  customerId: 5,
  customerName: 'Anand Stores',
  issuedAt: Date.UTC(2026, 11, 10, 6, 0),
  dueOn: '2026-12-31',
  grandTotalMinor: 11_800,
  createdByName: 'Ravi Kumar',
  notes: 'Delivery in 3 days',
  pricesIncludeTax: true,
  placeOfSupplyCode: null,
  shippingAddress: 'Godown 7, Madurai',
  grossMinor: 11_800,
  discountMinor: 0,
  taxableMinor: 10_000,
  taxMinor: 1_800,
  roundOffMinor: 0,
  lines: [
    {
      documentItemId: 1,
      lineNumber: 1,
      variantId: 11,
      description: 'Neem Soap',
      sku: 'SOAP-1',
      hsnCode: '3401',
      unitCode: 'pcs',
      quantityMilli: 2_000,
      unitPriceMinor: 5_900,
      discountMinor: 0,
      taxableMinor: 10_000,
      totalMinor: 11_800,
      invoicedMilli: 0,
      taxes: [
        { code: 'CGST', rateBp: 900, amountMinor: 900 },
        { code: 'SGST', rateBp: 900, amountMinor: 900 }
      ]
    }
  ],
  taxSummary: [
    { code: 'CGST', rateBp: 900, amountMinor: 900, taxableMinor: 10_000 },
    { code: 'SGST', rateBp: 900, amountMinor: 900, taxableMinor: 10_000 }
  ],
  cancelledAt: null,
  cancelReason: null
}

const buyer = {
  name: 'Anand Stores',
  phone: null,
  address: '4 Market Road',
  taxRegistrationNumber: null
}

describe('The A4 page of a quotation, order or challan (M31)', () => {
  it('is a quotation, not an invoice, with no payment lines', () => {
    const page = buildDocumentA4(STORE, DOC, buyer)
    expect(page).toMatchObject({
      title: 'QUOTATION',
      numberLabel: 'Quotation no.',
      invoiceNumber: 'EST000001',
      cashierLabel: 'Prepared by',
      isVoided: false,
      isReprint: false,
      receivedBy: false,
      payments: [],
      refunds: []
    })
    const html = renderInvoiceA4Html(page)
    expect(html).toContain('QUOTATION')
    expect(html).toContain('Quotation no.')
    expect(html).toContain('not a tax invoice')
    expect(html).not.toContain('Invoice no.')
    expect(html).not.toContain('Paid:')
    expect(html).not.toContain('Received by')
  })

  it('carries the valid-until date, the note and the store footer, and the delivery address', () => {
    const page = buildDocumentA4(STORE, DOC, { ...buyer, shippingAddress: 'Godown 7, Madurai' })
    expect(page.notes.join(' ')).toContain('valid until')
    expect(page.notes).toContain('Delivery in 3 days')
    expect(page.notes.at(-1)).toBe('Thank you!')
    expect(page.shipTo).toEqual(['Godown 7, Madurai'])
  })

  it('titles a sale order with its due date, and a challan with a box for who received it', () => {
    const order = buildDocumentA4(
      STORE,
      { ...DOC, kind: 'sale_order', documentNumber: 'SO000001' },
      buyer
    )
    expect(order).toMatchObject({ title: 'SALE ORDER', numberLabel: 'Order no.' })
    expect(order.notes.join(' ')).toContain('Delivery is due on')
    const challan = buildDocumentA4(
      STORE,
      { ...DOC, kind: 'delivery_challan', documentNumber: 'DC000001', dueOn: null },
      buyer
    )
    expect(challan).toMatchObject({ title: 'DELIVERY CHALLAN', receivedBy: true })
    expect(challan.notes.join(' ')).not.toContain('due on')
    const html = renderInvoiceA4Html(challan)
    expect(html).toContain('Received by')
    expect(html).toContain('Challan no.')
  })

  it('says CANCELLED on a cancelled document', () => {
    const page = buildDocumentA4(STORE, { ...DOC, status: 'cancelled' }, buyer)
    expect(page.isVoided).toBe(true)
    const html = renderInvoiceA4Html(page)
    expect(html).toContain('CANCELLED')
    expect(html).not.toContain('VOIDED INVOICE')
  })

  it('shows IGST and the state of a document for another state', () => {
    const page = buildDocumentA4(
      STORE,
      {
        ...DOC,
        placeOfSupplyCode: '33',
        taxSummary: [{ code: 'IGST', rateBp: 1800, amountMinor: 1_800, taxableMinor: 10_000 }],
        lines: [{ ...DOC.lines[0]!, taxes: [{ code: 'IGST', rateBp: 1800, amountMinor: 1_800 }] }]
      },
      buyer
    )
    expect(page.placeOfSupply).toBe('Tamil Nadu (33)')
    const html = renderInvoiceA4Html(page)
    expect(html).toContain('IGST')
    expect(html).not.toContain('SGST')
  })

  it('is still the invoice page for a plain invoice', () => {
    // The shared builder keeps its old words for a real invoice.
    expect(renderInvoiceA4Html(buildDocumentA4(STORE, DOC, buyer))).toContain(
      'computer-generated quotation'
    )
  })
})
