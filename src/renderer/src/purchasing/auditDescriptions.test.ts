import { describe, expect, it } from 'vitest'
import type { AuditLogEntry } from '@shared/ipc/contract'
import { describeAuditEntry } from '../audit/describeAuditEntry'

function entry(action: string, details: Record<string, unknown>): AuditLogEntry {
  return {
    id: 1,
    occurredAt: Date.UTC(2026, 9, 19, 4, 30),
    action,
    actor: { userId: 1, displayName: 'Ravi Kumar', username: 'owner' },
    approvedBy: null,
    entity: null,
    details
  }
}

describe('audit descriptions for purchases, expenses, customers and returns (M15 to M18)', () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['supplier.created', { name: 'Anand Wholesale' }, 'Anand Wholesale'],
    [
      'data.customers_imported',
      { customers: 3, withOpeningBalance: 2, openingBalanceTotal: '₹950.00', allowedCredit: 1 },
      '3 customers, 2 with an opening balance (₹950.00), 1 allowed credit'
    ],
    [
      'credit.repayment_receipt_printed',
      { receiptNumber: 'RCP000005', customer: 'Meena Stores', amount: '₹1,000.00' },
      'RCP000005 · Meena Stores · ₹1,000.00'
    ],
    [
      'sale.voided',
      {
        invoiceNumber: 'INV000004',
        total: '₹1,000.00',
        reason: 'Wrong customer',
        offAccount: '₹1,000.00',
        customer: 'Meena Stores'
      },
      'INV000004 (₹1,000.00) — Wrong customer · ₹1,000.00 off Meena Stores’s account'
    ],
    [
      'credit.repayment_reversed',
      {
        receiptNumber: 'RCP000001',
        customer: 'Meena Stores',
        amount: '₹400.00',
        method: 'Cash',
        receivedOn: '2026-10-18',
        reason: 'Entered twice'
      },
      'RCP000001 · Meena Stores · ₹400.00 by Cash on 2026-10-18 — Entered twice'
    ],
    [
      'credit.repayment_allocated',
      {
        receiptNumber: 'RCP000001',
        customer: 'Meena Stores',
        invoices: [{ invoice: 'INV000002', amount: '₹400.00' }],
        onAccount: '₹100.00'
      },
      'RCP000001 · Meena Stores: INV000002 ₹400.00 · ₹100.00 on account'
    ],
    [
      'credit.repayment_recorded',
      {
        receiptNumber: 'RCP000001',
        customer: 'Meena Stores',
        amount: '₹500.00',
        method: 'UPI',
        receivedOn: '2026-10-19'
      },
      'RCP000001 · Meena Stores · ₹500.00 by UPI on 2026-10-19'
    ],
    [
      'sale.created',
      {
        invoiceNumber: 'INV000004',
        items: 2,
        total: '₹1,000.00',
        onAccount: '₹400.00',
        customer: 'Meena Stores'
      },
      'INV000004 · 2 items · ₹1,000.00 · ₹400.00 on Meena Stores’s account'
    ],
    [
      'customer.credit_limit_changed',
      {
        name: 'Meena Stores',
        before: { allowCredit: false },
        after: { allowCredit: true, limit: '₹5,000.00' }
      },
      'Meena Stores: no credit → credit up to ₹5,000.00'
    ],
    [
      'customer.credit_limit_changed',
      {
        name: 'Meena Stores',
        before: { allowCredit: true, limit: 'store default' },
        after: { allowCredit: false }
      },
      'Meena Stores: credit up to the store default → no credit'
    ],
    [
      'customer.opening_balance_set',
      { name: 'Meena Stores', amount: '₹1,250.00', owedBy: 'customer', asOf: '2026-10-01' },
      '₹1,250.00 owed by Meena Stores as of 2026-10-01'
    ],
    [
      'customer.opening_balance_reversed',
      {
        name: 'Meena Stores',
        amount: '₹300.00',
        owedBy: 'store',
        asOf: '2026-10-01',
        reason: 'Wrong amount'
      },
      '₹300.00 credit held for Meena Stores as of 2026-10-01 — Wrong amount'
    ],
    [
      'credit.settings_updated',
      { changes: { defaultLimit: { from: 'none', to: '₹5,000.00' } } },
      'default limit from none to ₹5,000.00'
    ],
    [
      'supplier.updated',
      {
        name: 'Anand Wholesale',
        changes: { phone: { from: null, to: '044 2345 6789' } }
      },
      'Anand Wholesale: phone from nothing to 044 2345 6789'
    ],
    [
      'supplier.opening_balance_set',
      { name: 'Anand Wholesale', amount: '₹12,500.00', owedBy: 'store', asOf: '2026-10-01' },
      '₹12,500.00 owed to Anand Wholesale as of 2026-10-01'
    ],
    [
      'supplier.opening_balance_reversed',
      {
        name: 'Anand Wholesale',
        amount: '₹750.00',
        owedBy: 'supplier',
        asOf: '2026-10-01',
        reason: 'Typed the wrong amount'
      },
      '₹750.00 Anand Wholesale owed the store as of 2026-10-01 — Typed the wrong amount'
    ],
    [
      'supplier.payment_recorded',
      {
        paymentNumber: 'PV000001',
        supplier: 'Anand Wholesale',
        amount: '₹5,000.00',
        method: 'Cheque',
        paidOn: '2026-10-18',
        reference: '004512',
        balanceAfter: '₹7,500.00'
      },
      'PV000001 · Anand Wholesale · ₹5,000.00 by Cheque (004512) on 2026-10-18'
    ],
    [
      'supplier.payment_allocated',
      {
        paymentNumber: 'PV000001',
        supplier: 'Anand Wholesale',
        bills: [
          { receipt: 'GRN000004', amount: '₹3,000.00' },
          { receipt: 'GRN000007', amount: '₹500.00' }
        ]
      },
      'PV000001 · Anand Wholesale · against GRN000004 ₹3,000.00, GRN000007 ₹500.00'
    ],
    [
      'supplier.payment_allocated',
      { paymentNumber: 'PV000001', supplier: 'Anand Wholesale', bills: [] },
      'PV000001 · Anand Wholesale · all on account'
    ],
    [
      'supplier.payment_reversed',
      {
        paymentNumber: 'PV000001',
        supplier: 'Anand Wholesale',
        amount: '₹2,000.00',
        method: 'Cheque',
        paidOn: '2026-10-18',
        reason: 'Cheque bounced'
      },
      'PV000001 · Anand Wholesale · ₹2,000.00 by Cheque on 2026-10-18 — Cheque bounced'
    ],
    [
      'supplier.voucher_printed',
      { paymentNumber: 'PV000001', supplier: 'Anand Wholesale', amount: '₹2,000.00' },
      'PV000001 · Anand Wholesale · ₹2,000.00'
    ],
    [
      'supplier.voucher_printed',
      {
        paymentNumber: 'PV000001',
        supplier: 'Anand Wholesale',
        amount: '₹2,000.00',
        reversed: true
      },
      'PV000001 · Anand Wholesale · ₹2,000.00 (reversed)'
    ],
    [
      'purchase_order.created',
      {
        orderNumber: 'PO000001',
        supplier: 'Anand Wholesale',
        items: [{}, {}],
        total: '₹3,208.67'
      },
      'PO000001 · Anand Wholesale · 2 items · ₹3,208.67'
    ],
    [
      'purchase_order.updated',
      { orderNumber: 'PO000001', changes: {}, items: [{}] },
      'PO000001: items changed (1 item)'
    ],
    [
      'purchase_order.cancelled',
      { orderNumber: 'PO000001', supplier: 'Anand Wholesale', reason: 'Out of stock' },
      'PO000001 · Anand Wholesale — Out of stock'
    ],
    [
      'goods_receipt.posted',
      {
        receiptNumber: 'GRN000004',
        supplier: 'Anand Wholesale',
        order: 'PO000001',
        supplierBill: 'AW-1042',
        items: [{}, {}, {}],
        total: '₹1,920.00',
        orderClosed: true,
        costPricesUpdated: [{ item: 'Neem Soap', from: '₹30.00', to: '₹33.50' }]
      },
      'GRN000004 · Anand Wholesale · against PO000001 · bill AW-1042 · 3 items · ₹1,920.00 — order fully received — cost prices updated: Neem Soap ₹30.00 → ₹33.50'
    ],
    [
      'goods_receipt.deleted',
      { receiptNumber: 'GRN000005', supplier: 'Balaji Traders' },
      'GRN000005 · Balaji Traders'
    ],
    [
      'expense.recorded',
      {
        category: 'Rent',
        amount: '₹12,000.00',
        date: '2026-10-05',
        paymentMethod: 'UPI',
        description: 'October shop rent'
      },
      'Rent · ₹12,000.00 · 2026-10-05 · paid by UPI · “October shop rent”'
    ],
    [
      'expense.updated',
      {
        category: 'Electricity',
        date: '2026-10-10',
        changes: { amount: { from: '₹4,000.00', to: '₹4,500.00' } }
      },
      'Electricity on 2026-10-10: amount from ₹4,000.00 to ₹4,500.00'
    ],
    [
      'customer.created',
      { name: 'Meena Sundar', phone: '+919840012345' },
      'Meena Sundar · +919840012345'
    ],
    [
      'customer.updated',
      {
        name: 'Meena Sundar',
        changes: { taxRegistrationNumber: { from: null, to: '33AAAAA0000A1Z9' } }
      },
      'Meena Sundar: tax number from nothing to 33AAAAA0000A1Z9'
    ],
    [
      'return.created',
      {
        returnNumber: 'CN000001',
        invoiceNumber: 'INV000001',
        items: [{}, {}],
        refundDue: '₹320.00',
        refunds: [
          { method: 'Cash', amount: '₹200.00' },
          { method: 'UPI', amount: '₹120.00' }
        ],
        reason: 'Torn bag'
      },
      'CN000001 · invoice INV000001 · 2 items · refunded Cash ₹200.00, UPI ₹120.00 — Torn bag'
    ],
    [
      'return.created',
      {
        returnNumber: 'CN000002',
        invoiceNumber: 'INV000001',
        items: [{}],
        refundDue: '₹320.00',
        refunds: [{ method: 'Cash', amount: '₹320.00' }],
        lateReturn: { daysSinceSale: 12, windowDays: 7, acceptedBy: 'Ravi Kumar' }
      },
      'CN000002 · invoice INV000001 · 1 item · refunded Cash ₹320.00 · late (12 days), accepted by Ravi Kumar'
    ],
    [
      'returns.policy_updated',
      {
        changes: {
          returnWindow: { from: '7 days', to: 'no limit' },
          managerCanOverride: { from: 'yes', to: 'no' }
        }
      },
      'return window from 7 days to no limit; a manager can approve late returns from yes to no'
    ],
    [
      'return.created_no_invoice',
      {
        returnNumber: 'CN000003',
        customer: 'Meena Stores',
        items: [{}],
        refundDue: '₹120.00',
        refunds: [{ method: 'Cash', amount: '₹120.00' }],
        reason: 'Lost the bill'
      },
      'CN000003 · no invoice · Meena Stores · 1 item · refunded Cash ₹120.00 — Lost the bill'
    ],
    ['return.printed', { returnNumber: 'CN000003' }, 'CN000003 · no invoice'],
    [
      'returns.policy_updated',
      { changes: { noInvoiceLimit: { from: 'off', to: '₹500.00' } } },
      'limit for returns without an invoice from off to ₹500.00'
    ],
    [
      'goods_receipt.posted',
      {
        receiptNumber: 'GRN000006',
        supplier: 'Anand Wholesale',
        itemCount: 150,
        items: [{}, {}, {}],
        moreItems: 147,
        total: '₹48,000.00'
      },
      'GRN000006 · Anand Wholesale · 150 items · ₹48,000.00'
    ],
    [
      'report.exported',
      {
        report: 'Sales',
        period: '2026-10-19 to 2026-10-20',
        rows: 2,
        file: 'sales_2026-10-19_to_2026-10-20.csv'
      },
      'Sales 2026-10-19 to 2026-10-20 · 2 rows · sales_2026-10-19_to_2026-10-20.csv'
    ],
    [
      'return.printed',
      { returnNumber: 'CN000001', invoiceNumber: 'INV000001' },
      'CN000001 · invoice INV000001'
    ],
    [
      'return.reprinted',
      { returnNumber: 'CN000001', invoiceNumber: 'INV000001' },
      'CN000001 · invoice INV000001'
    ],
    [
      'customer.price_list_changed',
      { name: 'Meena Stores', changes: { priceList: { from: null, to: 'Wholesale' } } },
      'Meena Stores: price list from nothing to Wholesale'
    ],
    [
      'price_list.item_added',
      { list: 'Standard', item: 'Ponni Rice 5 kg', price: '₹250.00', lowPriceAccepted: true },
      'Ponni Rice 5 kg in Standard at ₹250.00 · saved although it is under the cost or minimum margin'
    ],
    ['price_list.created', { name: 'Wholesale' }, 'Wholesale'],
    [
      'price_list.renamed',
      { changes: { name: { from: 'Wholesale', to: 'Trade' } } },
      'name from Wholesale to Trade'
    ],
    [
      'price_list.item_added',
      { list: 'Wholesale', item: 'Ponni Rice 5 kg', price: '₹290.00, from 10' },
      'Ponni Rice 5 kg in Wholesale at ₹290.00, from 10'
    ],
    [
      'price_list.item_updated',
      {
        list: 'Wholesale',
        item: 'Ponni Rice 5 kg',
        changes: { price: { from: '₹300.00', to: '₹295.00' } }
      },
      'Ponni Rice 5 kg in Wholesale: price from ₹300.00 to ₹295.00'
    ],
    [
      'price_list.quantity_prices_set',
      {
        list: 'Wholesale',
        item: 'Ponni Rice 5 kg',
        changes: { quantityPrices: { from: 'none', to: '10+ ₹290.00' } }
      },
      'Ponni Rice 5 kg in Wholesale: quantity prices from none to 10+ ₹290.00'
    ],
    [
      'price_list.price_scheduled',
      {
        list: 'Standard',
        item: 'Ponni Rice 5 kg',
        price: '₹335.00, from 2026-12-20',
        ended: '₹320.00'
      },
      'Ponni Rice 5 kg in Standard: ₹335.00, from 2026-12-20 (replaces ₹320.00)'
    ],
    [
      'offer.created',
      { name: 'Diwali', offer: '10% off on Ponni Rice 5 kg, 2026-11-01 to 2026-11-10' },
      'Diwali: 10% off on Ponni Rice 5 kg, 2026-11-01 to 2026-11-10'
    ],
    [
      'offer.updated',
      { name: 'Diwali', changes: { offer: { from: '10% off', to: '12% off' } } },
      'Diwali: offer from 10% off to 12% off'
    ],
    ['offer.archived', { name: 'Diwali' }, 'Diwali'],
    ['offer.restored', { name: 'Diwali' }, 'Diwali'],
    [
      'price_list.bulk_set',
      {
        list: 'Wholesale',
        change: '-10% of the catalogue price',
        rounding: '₹1.00',
        added: 4,
        updated: 1
      },
      'Wholesale: -10% of the catalogue price, rounded to ₹1.00 · 4 added, 1 changed'
    ],
    [
      'price_list.imported',
      { list: 'Wholesale', added: 3, updated: 2 },
      'Wholesale: 3 added, 2 changed'
    ],
    [
      'expense_category.updated',
      { changes: { name: { from: 'Packaging', to: 'Packing material' } } },
      'name from Packaging to Packing material'
    ]
  ]

  it.each(cases)('describes %s', (action, details, sentence) => {
    expect(describeAuditEntry(entry(action, details))).toBe(sentence)
  })
})
