import { describe, expect, it } from 'vitest'
import { buildCustomerReceiptA4, renderCustomerReceiptA4Html } from './customerReceiptA4'
import type { CustomerReceiptDetail, StoreProfile } from './ipc/contract'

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

const OPTIONS = { printedAt: Date.UTC(2026, 9, 31, 6, 0), printedByName: 'Ravi <Kumar>' }
const CUSTOMER = {
  name: 'Meena <Stores>',
  phone: '+91 98765 43210',
  address: '7 Temple Street\nChennai 600001',
  taxRegistrationNumber: '33AAPFU0939F1ZV'
}

function receipt(over: Partial<CustomerReceiptDetail> = {}): CustomerReceiptDetail {
  return {
    customerReceiptId: 1,
    receiptNumber: 'RCP000001',
    customerId: 1,
    customerName: 'Meena Stores',
    receivedAt: 0,
    receivedOn: '2026-10-19',
    paymentMethodId: 1,
    methodName: 'UPI',
    methodKind: 'upi',
    amountMinor: 500_000,
    reference: 'UTR1',
    note: null,
    recordedAt: 0,
    recordedByName: 'Asha',
    allocatedMinor: 300_000,
    reversed: false,
    allocations: [{ saleId: 7, amountMinor: 300_000, invoiceNumber: 'INV000007' }],
    reversal: null,
    ...over
  }
}

describe('The A4 repayment receipt page', () => {
  it('shows the customer, the invoices it settles, what stays on account and the balance', () => {
    const doc = buildCustomerReceiptA4(STORE, receipt(), 100_000, CUSTOMER, OPTIONS)
    expect(doc.invoices).toEqual([{ invoiceNumber: 'INV000007', amountText: '3,000.00' }])
    expect(doc.onAccountText).toBe('2,000.00')
    expect(doc.balance).toMatchObject({ label: 'Balance owed now', value: '₹1,000.00' })
    expect(doc.amountInWords).toContain('Five Thousand')
    const html = renderCustomerReceiptA4Html(doc)
    expect(html).toContain('Received from')
    expect(html).toContain('Not a tax invoice')
    expect(html).toContain('UPI UTR1')
    expect(html).toContain('computer-generated receipt')
    expect(html).not.toContain('REVERSED')
  })

  it('says credit is held for the customer when the balance is below zero', () => {
    const doc = buildCustomerReceiptA4(STORE, receipt(), -50_000, CUSTOMER, OPTIONS)
    expect(doc.balance).toMatchObject({ label: 'Credit held for you', value: '₹500.00' })
  })

  it('escapes names, and says a reversed repayment was not received, with the reason', () => {
    const html = renderCustomerReceiptA4Html(
      buildCustomerReceiptA4(
        STORE,
        receipt({
          reversed: true,
          reversal: {
            reversedAt: Date.UTC(2026, 9, 20),
            reason: 'Cheque bounced',
            reversedByName: 'Asha',
            approvedByName: null
          }
        }),
        0,
        CUSTOMER,
        OPTIONS
      )
    )
    expect(html).toContain('Meena &lt;Stores&gt;')
    expect(html).not.toContain('<Stores>')
    expect(html).toContain('Ravi &lt;Kumar&gt;')
    expect(html).toContain('REVERSED - NOT RECEIVED')
    expect(html).toContain('Reason: Cheque bounced')
  })

  it('falls back to the name on the receipt when the customer record is gone', () => {
    const doc = buildCustomerReceiptA4(STORE, receipt(), 0, null, OPTIONS)
    expect(doc.customer.name).toBe('Meena Stores')
  })
})
