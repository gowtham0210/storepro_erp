import { describe, expect, it } from 'vitest'
import type {
  StoreProfile,
  SupplierPaymentDetail,
  SupplierStatement,
  SupplierStatementEntry
} from './ipc/contract'
import { encodeEscPosReceipt } from './escpos'
import { renderReceiptHtml } from './receipt'
import {
  buildPaymentVoucherDocument,
  buildSupplierStatementDocument,
  describeStatementEntry,
  PAYMENT_VOUCHER_TITLE,
  SUPPLIER_STATEMENT_TITLE
} from './supplierDocuments'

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

const PAYMENT: SupplierPaymentDetail = {
  supplierPaymentId: 3,
  paymentNumber: 'PV000003',
  supplierId: 1,
  supplierName: 'Anand Wholesale Distributors Private Limited',
  paidAt: Date.UTC(2026, 9, 19, 6, 0),
  paidOn: '2026-10-19',
  method: 'cheque',
  amountMinor: 7_500_00,
  reference: '004512',
  note: 'October bills',
  recordedAt: Date.UTC(2026, 9, 19, 6, 0),
  recordedByName: 'Ravi Kumar',
  allocatedMinor: 7_000_00,
  reversed: false,
  allocations: [
    {
      goodsReceiptId: 1,
      receiptNumber: 'GRN000001',
      supplierInvoiceNumber: 'AW/2201',
      amountMinor: 5_000_00
    },
    {
      goodsReceiptId: 2,
      receiptNumber: 'GRN000002',
      supplierInvoiceNumber: null,
      amountMinor: 2_000_00
    }
  ],
  reversal: null
}

const entry = (
  overrides: Partial<SupplierStatementEntry> &
    Pick<SupplierStatementEntry, 'key' | 'kind' | 'amountMinor' | 'balanceMinor'>
): SupplierStatementEntry => ({
  of: overrides.kind === 'reversal' ? 'payment' : (overrides.kind as SupplierStatementEntry['of']),
  occurredAt: 0,
  date: '2026-10-10',
  documentNumber: null,
  goodsReceiptId: null,
  supplierPaymentId: null,
  method: null,
  reference: null,
  note: null,
  reversed: false,
  ...overrides
})

const STATEMENT: SupplierStatement = {
  supplierId: 1,
  supplierName: 'Anand Wholesale',
  from: '2026-10-05',
  to: '2026-10-19',
  broughtForwardMinor: 1_000_00,
  entries: [
    entry({
      key: 'g:1',
      kind: 'bill',
      date: '2026-10-05',
      documentNumber: 'GRN000001',
      reference: 'AW/2201',
      amountMinor: 5_000_00,
      balanceMinor: 6_000_00
    }),
    entry({
      key: 'p:1',
      kind: 'payment',
      documentNumber: 'PV000001',
      method: 'upi',
      reference: 'UPI-77812',
      reversed: true,
      amountMinor: -7_000_00,
      balanceMinor: -1_000_00
    }),
    entry({
      key: 'r:1',
      kind: 'reversal',
      documentNumber: 'PV000001',
      note: 'Entered twice',
      amountMinor: 7_000_00,
      balanceMinor: 6_000_00
    })
  ],
  totals: { billedMinor: 5_000_00, paidMinor: 0, creditedMinor: 0, otherMinor: 0 },
  closingBalanceMinor: 6_000_00
}

describe('supplier documents (M15-18)', () => {
  it('prints a payment voucher: who was paid, how, the bills it settles and a line to sign', () => {
    const doc = buildPaymentVoucherDocument(STORE, PAYMENT, { paperWidthMm: 80, ...PRINTED })
    const text = doc.lines.join('\n')
    expect(text).toContain(PAYMENT_VOUCHER_TITLE)
    expect(text).toContain('GSTIN: 29AABCU9603R1ZJ')
    expect(text).toContain('Voucher: PV000003')
    expect(text).toContain('19 Oct 2026')
    expect(text).toContain('Paid by: Cheque 004512')
    expect(text).toMatch(/AMOUNT PAID +₹7,500\.00/)
    expect(text).toMatch(/GRN000001 \(AW\/2201\) +₹5,000\.00/)
    expect(text).toMatch(/GRN000002 +₹2,000\.00/)
    expect(text).toMatch(/On account +₹500\.00/)
    expect(text).toContain('Note: October bills')
    expect(text).toContain('Supplier signature')
    expect(text).not.toContain('REVERSED')
    // The customer-facing receipt header and footer are not for suppliers.
    expect(text).not.toContain('Visit again')
    expect(doc.invoiceNumber).toBe('PV000003')
  })

  it('marks a reversed payment so a copy never passes as paid', () => {
    const doc = buildPaymentVoucherDocument(
      STORE,
      {
        ...PAYMENT,
        reversed: true,
        reversal: {
          reversedAt: Date.UTC(2026, 9, 20, 5, 0),
          reason: 'Cheque bounced',
          reversedByName: 'Inventory Operator',
          approvedByName: 'Ravi Kumar'
        }
      },
      { paperWidthMm: 58, ...PRINTED }
    )
    const text = doc.lines.join('\n')
    expect(text).toContain('*** REVERSED - NOT PAID ***')
    expect(text).toContain('Reason: Cheque bounced')
    expect(text).toContain('approved by Ravi Kumar')
  })

  it('prints a statement with the balance after each line and the closing balance', () => {
    const doc = buildSupplierStatementDocument(STORE, STATEMENT, { paperWidthMm: 80, ...PRINTED })
    const text = doc.lines.join('\n')
    expect(text).toContain(SUPPLIER_STATEMENT_TITLE)
    expect(text).toContain('Supplier: Anand Wholesale')
    expect(text).toContain('Period: 5 Oct 2026 to 19 Oct 2026')
    expect(text).toMatch(/Balance brought forward +₹1,000\.00/)
    expect(text).toContain('5 Oct 2026 Bill GRN000001\nSupplier bill AW/2201')
    expect(text).toMatch(/\+₹5,000\.00 +₹6,000\.00/)
    expect(text).toContain('10 Oct 2026 Payment PV000001 (reversed)\nUPI UPI-77812')
    expect(text).toMatch(/-₹7,000\.00 +₹1,000\.00 adv\./)
    expect(text).toContain('Payment PV000001 reversed')
    expect(text).toMatch(/WE OWE +₹6,000\.00/)
    expect(text).toContain('Printed by: Ravi Kumar')
  })

  it('says when the supplier holds an advance, and when a period is empty', () => {
    const doc = buildSupplierStatementDocument(
      STORE,
      {
        ...STATEMENT,
        from: null,
        entries: [],
        broughtForwardMinor: 0,
        closingBalanceMinor: -500_00
      },
      { paperWidthMm: 58, ...PRINTED }
    )
    const text = doc.lines.join('\n')
    expect(text).toContain('Period: Up to 19 Oct 2026')
    expect(text).toContain('No entries in this period')
    expect(text).toMatch(/ADVANCE WITH\s+SUPPLIER\s+₹500\.00|ADVANCE WITH SUPPLIER +₹500\.00/)
  })

  it('fits the paper on both roll widths, and prints by driver and by ESC/POS', () => {
    for (const paperWidthMm of [58, 80] as const) {
      for (const doc of [
        buildPaymentVoucherDocument(STORE, PAYMENT, { paperWidthMm, ...PRINTED }),
        buildSupplierStatementDocument(STORE, STATEMENT, { paperWidthMm, ...PRINTED })
      ]) {
        for (const line of doc.lines) expect(line.length).toBeLessThanOrEqual(doc.columns)
        expect(renderReceiptHtml(doc)).toContain(`size: ${paperWidthMm}mm auto`)
        expect(
          encodeEscPosReceipt(doc, { openCashDrawer: false, cutPaper: true }).byteLength
        ).toBeGreaterThan(0)
      }
    }
  })

  it('describes statement lines the same way on screen and on paper', () => {
    expect(describeStatementEntry(STATEMENT.entries[1]!)).toEqual({
      title: 'Payment PV000001',
      detail: 'UPI UPI-77812'
    })
    expect(describeStatementEntry(STATEMENT.entries[2]!)).toEqual({
      title: 'Payment PV000001 reversed',
      detail: 'Entered twice'
    })
    expect(
      describeStatementEntry(entry({ key: 'o', kind: 'opening', amountMinor: 1, balanceMinor: 1 }))
        .title
    ).toBe('Opening balance')
  })
})
