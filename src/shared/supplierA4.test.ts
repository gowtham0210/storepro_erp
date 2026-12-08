import { describe, expect, it } from 'vitest'
import type {
  StoreProfile,
  SupplierPaymentDetail,
  SupplierStatement,
  SupplierStatementEntry
} from './ipc/contract'
import {
  buildPaymentVoucherA4,
  buildSupplierStatementA4,
  renderPaymentVoucherA4Html,
  renderSupplierStatementA4Html
} from './supplierA4'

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
const SUPPLIER = {
  name: 'Anand <Wholesale>',
  phone: '+91 44 2222 3333',
  address: '12 Mint Street\nChennai 600079',
  taxRegistrationNumber: '33AAAAA0000A1Z5'
}

function payment(over: Partial<SupplierPaymentDetail> = {}): SupplierPaymentDetail {
  return {
    supplierPaymentId: 1,
    paymentNumber: 'PV000001',
    supplierId: 1,
    supplierName: 'Anand Wholesale',
    paidOn: '2026-10-19',
    paidAt: 0,
    method: 'cheque',
    amountMinor: 200_000,
    reference: '004512',
    note: null,
    recordedAt: 0,
    recordedByName: 'Asha',
    allocatedMinor: 150_000,
    reversed: false,
    allocations: [
      {
        goodsReceiptId: 5,
        amountMinor: 150_000,
        receiptNumber: 'GRN000005',
        supplierInvoiceNumber: 'AW/2201'
      }
    ],
    reversal: null,
    ...over
  }
}

function entry(over: Partial<SupplierStatementEntry>): SupplierStatementEntry {
  return {
    key: 'k',
    kind: 'bill',
    of: 'bill',
    occurredAt: 0,
    date: '2026-10-05',
    documentNumber: 'GRN000005',
    goodsReceiptId: 5,
    supplierPaymentId: null,
    method: null,
    reference: 'AW/2201',
    note: null,
    reversed: false,
    amountMinor: 300_000,
    balanceMinor: 300_000,
    ...over
  } as SupplierStatementEntry
}

const STATEMENT: SupplierStatement = {
  supplierId: 1,
  supplierName: 'Anand Wholesale',
  from: '2026-10-01',
  to: '2026-10-31',
  broughtForwardMinor: 0,
  entries: [
    entry({}),
    entry({
      key: 'p',
      kind: 'payment',
      of: 'payment',
      documentNumber: 'PV000001',
      goodsReceiptId: null,
      supplierPaymentId: 1,
      method: 'upi',
      reference: 'UTR9',
      amountMinor: -500_000,
      balanceMinor: -200_000
    })
  ],
  totals: { billedMinor: 300_000, paidMinor: 500_000, creditedMinor: 0, otherMinor: 0 },
  closingBalanceMinor: -200_000
}

describe('The A4 payment voucher', () => {
  it('shows the store, supplier, bills, amount, words and both signature lines', () => {
    const doc = buildPaymentVoucherA4(STORE, payment(), SUPPLIER, OPTIONS)
    expect(doc.title).toBe('PAYMENT VOUCHER')
    expect(doc.supplier.addressLines).toEqual(['12 Mint Street', 'Chennai 600079'])
    expect(doc.bills).toEqual([
      { receiptNumber: 'GRN000005', supplierBill: 'AW/2201', amountText: '1,500.00' }
    ])
    expect(doc.onAccountText).toBe('500.00')
    expect(doc.amountInWords).toContain('Two Thousand')
    const html = renderPaymentVoucherA4Html(doc)
    expect(html).toContain('Paid to')
    expect(html).toContain('Cheque 004512')
    expect(html).toContain('Supplier signature')
    expect(html).toContain('Authorised signatory')
    expect(html).toContain('computer-generated voucher')
    expect(html).not.toContain('REVERSED')
  })

  it('escapes names and lists no bills for a payment wholly on account', () => {
    const doc = buildPaymentVoucherA4(
      STORE,
      payment({ allocations: [], allocatedMinor: 0 }),
      SUPPLIER,
      OPTIONS
    )
    const html = renderPaymentVoucherA4Html(doc)
    expect(html).toContain('Anand &lt;Wholesale&gt;')
    expect(html).not.toContain('<Wholesale>')
    expect(html).toContain('On account')
    expect(html).not.toContain('GRN')
    expect(html).toContain('2,000.00')
  })

  it('says a reversed payment is not paid, with who reversed it and why', () => {
    const doc = buildPaymentVoucherA4(
      STORE,
      payment({
        reversed: true,
        reversal: {
          reversedAt: Date.UTC(2026, 9, 20),
          reason: 'Cheque bounced',
          reversedByName: 'Asha',
          approvedByName: 'Manager Mohan'
        }
      }),
      SUPPLIER,
      OPTIONS
    )
    const html = renderPaymentVoucherA4Html(doc)
    expect(html).toContain('REVERSED - NOT PAID')
    expect(html).toContain('Reason: Cheque bounced')
    expect(html).toContain('approved by Manager Mohan')
  })

  it("falls back to the payment's supplier name when the record is gone", () => {
    const doc = buildPaymentVoucherA4(STORE, payment(), null, OPTIONS)
    expect(doc.supplier.name).toBe('Anand Wholesale')
    expect(doc.supplier.addressLines).toEqual([])
  })
})

describe('The A4 supplier statement', () => {
  it('lists each entry with the balance, and an advance when the supplier holds one', () => {
    const doc = buildSupplierStatementA4(STORE, STATEMENT, SUPPLIER, OPTIONS)
    expect(doc.title).toBe('SUPPLIER STATEMENT')
    expect(doc.rows[0]).toMatchObject({ oweMoreText: '3,000.00', oweLessText: '' })
    expect(doc.rows[1]).toMatchObject({
      oweMoreText: '',
      oweLessText: '5,000.00',
      balanceText: '2,000.00 advance'
    })
    expect(doc.closing).toEqual({ label: 'Advance with supplier', value: '₹2,000.00' })
    const html = renderSupplierStatementA4Html(doc)
    expect(html).toContain('We owe more')
    expect(html).toContain('Supplier bill AW/2201')
    expect(html).toContain('1 Oct 2026 to 31 Oct 2026')
  })

  it('says "We owe" when the store owes, and "No entries" for an empty period', () => {
    const doc = buildSupplierStatementA4(
      STORE,
      { ...STATEMENT, entries: [], broughtForwardMinor: 100_000, closingBalanceMinor: 100_000 },
      SUPPLIER,
      OPTIONS
    )
    expect(doc.closing.label).toBe('We owe')
    expect(renderSupplierStatementA4Html(doc)).toContain('No entries in this period')
  })

  it('escapes the supplier and the person who printed, in the page and its footer', () => {
    const html = renderSupplierStatementA4Html(
      buildSupplierStatementA4(STORE, STATEMENT, SUPPLIER, OPTIONS)
    )
    expect(html).toContain('Ravi &lt;Kumar&gt;')
    expect(html).not.toContain('<Wholesale>')
    expect(html).not.toContain('<Kumar>')
  })
})
