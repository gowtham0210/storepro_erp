import { describe, expect, it } from 'vitest'
import type { CustomerReceiptDetail, CustomerStatement, StoreProfile } from './ipc/contract'
import {
  buildCustomerStatementDocument,
  buildRepaymentReceiptDocument,
  CUSTOMER_STATEMENT_TITLE,
  REPAYMENT_RECEIPT_NOTICE,
  REPAYMENT_RECEIPT_TITLE
} from './customerDocuments'
import { encodeEscPosReceipt } from './escpos'
import { renderReceiptHtml } from './receipt'

const STORE: StoreProfile = {
  name: 'Annapoorna Super Mart',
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
  businessTypeCode: 'grocery',
  pricesIncludeTax: true,
  allowNegativeStock: false,
  receiptHeader: 'Open 7am to 10pm daily',
  receiptFooter: 'Thank you! Visit again.',
  invoicePrefix: 'INV',
  currency: { currencyCode: 'INR', name: 'Indian Rupee', symbol: '₹', minorUnits: 2 },
  businessTypeName: 'Grocery & Supermarkets',
  enabledModules: ['grocery'],
  setUpAt: Date.UTC(2026, 9, 1, 4, 0),
  updatedAt: Date.UTC(2026, 9, 1, 4, 0)
}

const PRINTED = { printedAt: Date.UTC(2026, 9, 19, 6, 30), printedByName: 'Ravi Kumar' }

const RECEIPT: CustomerReceiptDetail = {
  customerReceiptId: 5,
  receiptNumber: 'RCP000005',
  customerId: 2,
  customerName: 'Meena Stores',
  receivedAt: Date.UTC(2026, 9, 19, 6, 0),
  receivedOn: '2026-10-19',
  paymentMethodId: 2,
  methodName: 'UPI',
  methodKind: 'upi',
  amountMinor: 1_000_00,
  reference: 'UPI-91',
  note: 'September bills',
  recordedAt: Date.UTC(2026, 9, 19, 6, 0),
  recordedByName: 'Lakshmi',
  allocatedMinor: 800_00,
  reversed: false,
  allocations: [
    { saleId: 11, invoiceNumber: 'INV000011', amountMinor: 650_00 },
    { saleId: 12, invoiceNumber: 'INV000012', amountMinor: 150_00 }
  ],
  reversal: null
}

const STATEMENT: CustomerStatement = {
  customerId: 2,
  customerName: 'Meena Stores',
  from: null,
  to: '2026-10-19',
  broughtForwardMinor: 0,
  entries: [
    {
      key: 'sales:11',
      kind: 'sale',
      of: 'sale',
      occurredAt: 0,
      date: '2026-09-01',
      documentNumber: 'INV000011',
      saleId: 11,
      customerReceiptId: null,
      methodName: null,
      reference: null,
      note: null,
      reversed: false,
      amountMinor: 1_000_00,
      balanceMinor: 1_000_00
    },
    {
      key: 'customer_receipts:5',
      kind: 'repayment',
      of: 'repayment',
      occurredAt: 0,
      date: '2026-10-19',
      documentNumber: 'RCP000005',
      saleId: null,
      customerReceiptId: 5,
      methodName: 'UPI',
      reference: 'UPI-91',
      note: null,
      reversed: false,
      amountMinor: -1_200_00,
      balanceMinor: -200_00
    }
  ],
  totals: { soldMinor: 1_000_00, refundedMinor: 0, repaidMinor: 1_200_00, otherMinor: 0 },
  closingBalanceMinor: -200_00
}

describe('customer credit documents (M17-15)', () => {
  it('prints a repayment receipt that says payment received, not a tax invoice', () => {
    const doc = buildRepaymentReceiptDocument(STORE, RECEIPT, 350_00, {
      paperWidthMm: 80,
      ...PRINTED
    })
    const text = doc.lines.join('\n')
    expect(text).toContain(REPAYMENT_RECEIPT_TITLE)
    expect(text).toContain(REPAYMENT_RECEIPT_NOTICE)
    expect(text).not.toMatch(/TAX INVOICE|INVOICE:/)
    expect(text).toContain('Receipt: RCP000005')
    expect(text).toContain('Received from: Meena Stores')
    expect(text).toContain('Paid by: UPI UPI-91')
    expect(text).toMatch(/AMOUNT RECEIVED +₹1,000\.00/)
    expect(text).toMatch(/INV000011 +₹650\.00/)
    expect(text).toMatch(/On account +₹200\.00/)
    expect(text).toMatch(/Balance owed now +₹350\.00/)
    expect(text).toContain('Thank you! Visit again.')
    expect(text).not.toContain('REVERSED')
  })

  it('marks a reversed repayment, and says when credit is held', () => {
    const doc = buildRepaymentReceiptDocument(
      STORE,
      {
        ...RECEIPT,
        reversed: true,
        reversal: {
          reversedAt: Date.UTC(2026, 9, 20, 5, 0),
          reason: 'Entered twice',
          reversedByName: 'Lakshmi',
          approvedByName: 'Ravi Kumar'
        }
      },
      -100_00,
      { paperWidthMm: 58, ...PRINTED }
    )
    const text = doc.lines.join('\n')
    expect(text).toContain('*** REVERSED - NOT RECEIVED ***')
    expect(text).toContain('Reason: Entered twice')
    expect(text).toMatch(/Credit held for\s+you\s+₹100\.00|Credit held for you +₹100\.00/)
  })

  it('prints the account statement with the balance after each line', () => {
    const text = buildCustomerStatementDocument(STORE, STATEMENT, {
      paperWidthMm: 80,
      ...PRINTED
    }).lines.join('\n')
    expect(text).toContain(CUSTOMER_STATEMENT_TITLE)
    expect(text).toContain('Customer: Meena Stores')
    expect(text).toContain('Period: Up to 19 Oct 2026')
    expect(text).toContain('1 Sept 2026 Sale INV000011 on account')
    expect(text).toMatch(/\+₹1,000\.00 +₹1,000\.00/)
    expect(text).toContain('19 Oct 2026 Repayment RCP000005\nUPI UPI-91')
    expect(text).toMatch(/-₹1,200\.00 +₹200\.00 credit/)
    expect(text).toMatch(/CREDIT HELD FOR YOU +₹200\.00/)
  })

  it('fits both roll widths and prints by driver and by ESC/POS', () => {
    for (const paperWidthMm of [58, 80] as const) {
      for (const doc of [
        buildRepaymentReceiptDocument(STORE, RECEIPT, 0, { paperWidthMm, ...PRINTED }),
        buildCustomerStatementDocument(STORE, STATEMENT, { paperWidthMm, ...PRINTED })
      ]) {
        for (const line of doc.lines) expect(line.length).toBeLessThanOrEqual(doc.columns)
        expect(renderReceiptHtml(doc)).toContain(`size: ${paperWidthMm}mm auto`)
        expect(
          encodeEscPosReceipt(doc, { openCashDrawer: false, cutPaper: true }).byteLength
        ).toBeGreaterThan(0)
      }
    }
  })
})
