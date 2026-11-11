import { beforeEach, describe, expect, it } from 'vitest'
import type { Database } from './database'
import {
  BASE_TIME,
  customerBalance,
  insertBusiness,
  insertCustomer,
  insertCustomerCreditEntry,
  insertCustomerReceipt,
  insertCustomerReceiptAllocation,
  insertProduct,
  insertReturn,
  insertSale,
  insertTaxClass,
  insertUser,
  insertVoid,
  ON_ACCOUNT,
  stockOnHand
} from './dev/builders'
import { useMigratedDb } from './test/testDb'

const DAY_MS = 24 * 60 * 60 * 1000

interface InvoiceRow {
  charged_minor: number
  returned_minor: number
  allocated_minor: number
  outstanding_minor: number
  payment_status: string
}

/** M17-04: the customer credit tables, rules and balance views (migration 0010). */
describe('customer credit schema (M17-04)', () => {
  const getDb = useMigratedDb()
  let db: Database
  let cashier: number
  let manager: number
  let meena: number
  let ravi: number
  let walkInOnly: number
  let soap: number

  beforeEach(() => {
    db = getDb()
    insertBusiness(db)
    cashier = insertUser(db, 'cashier1', 'cashier')
    manager = insertUser(db, 'manager1', 'manager')
    meena = insertCustomer(db, 'Meena Stores', { creditLimitMinor: 5_000_00 })
    ravi = insertCustomer(db, 'Ravi Kumar')
    walkInOnly = insertCustomer(db, 'Cash Only', { allowCredit: false })
    soap = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(db, 'GST 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 100_00 }]
    }).variantIds[0] as number
  })

  /** A ₹1,000.00 bill (10 soaps), paid as told: by default all on account. */
  function sell(
    invoiceNumber: string,
    options: {
      customerId?: number | null
      payments?: { methodCode: string; amountMinor: number }[]
      at?: number
    } = {}
  ): { saleId: number; saleItemId: number } {
    const { saleId, saleItemIds } = insertSale(db, {
      invoiceNumber,
      cashierId: cashier,
      customerId: options.customerId === undefined ? meena : options.customerId,
      completedAt: options.at ?? BASE_TIME,
      lines: [{ variantId: soap, quantityMilli: 10_000, unitPriceMinor: 100_00 }],
      payments: options.payments ?? [{ methodCode: ON_ACCOUNT, amountMinor: 1_000_00 }]
    })
    return { saleId, saleItemId: saleItemIds[0]! }
  }

  function invoice(saleId: number): InvoiceRow | undefined {
    return db.get<InvoiceRow>(
      `SELECT charged_minor, returned_minor, allocated_minor, outstanding_minor, payment_status
       FROM v_customer_invoices WHERE sale_id = ?`,
      [saleId]
    )
  }

  describe('the on-account payment method', () => {
    it('is added once, as the only credit method, after the store’s own methods', () => {
      expect(
        db.all('SELECT method_code, name, kind FROM payment_methods ORDER BY sort_order')
      ).toEqual([
        { method_code: 'cash', name: 'Cash', kind: 'cash' },
        { method_code: 'upi', name: 'UPI', kind: 'upi' },
        { method_code: 'on_account', name: 'On account', kind: 'credit' }
      ])
      expect(() =>
        db.run(
          "INSERT INTO payment_methods (method_code, name, kind) VALUES ('khata', 'Khata', 'credit')"
        )
      ).toThrow(/UNIQUE/)
    })

    it('cannot be archived, deleted or turned into another kind, nor another method into it', () => {
      expect(() =>
        db.run("UPDATE payment_methods SET archived_at = 1 WHERE method_code = 'on_account'")
      ).toThrow(/cannot change kind or be archived/)
      expect(() =>
        db.run("UPDATE payment_methods SET kind = 'other' WHERE method_code = 'on_account'")
      ).toThrow(/cannot change kind or be archived/)
      expect(() => db.run("DELETE FROM payment_methods WHERE method_code = 'on_account'")).toThrow(
        /cannot be deleted/
      )
      expect(() =>
        db.run("UPDATE payment_methods SET kind = 'credit' WHERE method_code = 'upi'")
      ).toThrow(/cannot change kind or be archived/)
      // Renaming it is fine.
      db.run("UPDATE payment_methods SET name = 'Khata' WHERE method_code = 'on_account'")
    })

    it('needs a customer who is allowed credit', () => {
      expect(() => sell('INV-W', { customerId: null })).toThrow(/needs a customer/)
      expect(() => sell('INV-C', { customerId: walkInOnly })).toThrow(
        /not allowed to buy on credit/
      )
      expect(db.get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
    })

    it('is never used for an expense or a repayment', () => {
      const category = db.run(
        "INSERT INTO expense_categories (name) VALUES ('Credit test')"
      ).lastInsertRowid
      const expense = (methodCode: string) =>
        db.run(
          `INSERT INTO expenses (expense_category_id, expense_date, amount_minor, payment_method_id,
             recorded_by_user_id, recorded_at, updated_at)
           SELECT ?, '2026-10-01', 500, payment_method_id, ?, 0, 0
           FROM payment_methods WHERE method_code = ?`,
          [category, manager, methodCode]
        ).lastInsertRowid
      expect(() => expense(ON_ACCOUNT)).toThrow(/real money/)
      const rent = expense('cash')
      expect(() =>
        db.run(
          `UPDATE expenses SET payment_method_id =
             (SELECT payment_method_id FROM payment_methods WHERE method_code = 'on_account')
           WHERE expense_id = ?`,
          [rent]
        )
      ).toThrow(/real money/)
      expect(() =>
        insertCustomerReceipt(db, {
          receiptNumber: 'RCP-X',
          customerId: meena,
          userId: cashier,
          amountMinor: 100_00,
          methodCode: ON_ACCOUNT
        })
      ).toThrow(/real money/)
    })
  })

  describe('the balance', () => {
    it('is zero for a customer with no entries, and for cash-only sales', () => {
      sell('INV-1', { payments: [{ methodCode: 'cash', amountMinor: 1_000_00 }] })
      expect(customerBalance(db, meena)).toBe(0)
      expect(customerBalance(db, ravi)).toBe(0)
      expect(db.get('SELECT count(*) AS n FROM v_customer_invoices')).toEqual({ n: 0 })
    })

    it('equals opening + sold on credit - refunded - repaid, worked out separately', () => {
      insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'opening',
        amountMinor: 250_00,
        occurredAt: BASE_TIME - DAY_MS
      })
      // Split: ₹600 cash, ₹400 on account.
      sell('INV-1', {
        payments: [
          { methodCode: 'cash', amountMinor: 600_00 },
          { methodCode: ON_ACCOUNT, amountMinor: 400_00 }
        ]
      })
      const { saleId, saleItemId } = sell('INV-2', { at: BASE_TIME + DAY_MS })
      // Two soaps come back, refunded to the account.
      insertReturn(db, {
        returnNumber: 'CN-1',
        saleId,
        userId: cashier,
        returnedAt: BASE_TIME + 2 * DAY_MS,
        items: [{ saleItemId, quantityMilli: 2_000, creditAmountMinor: 200_00 }],
        refunds: [{ methodCode: ON_ACCOUNT, amountMinor: 200_00 }]
      })
      insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 300_00,
        methodCode: 'upi',
        receivedAt: BASE_TIME + 3 * DAY_MS
      })
      insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'adjustment',
        amountMinor: -50_00
      })

      const expected = 250_00 + 400_00 + 1_000_00 - 200_00 - 300_00 - 50_00
      expect(customerBalance(db, meena)).toBe(expected)
      expect(
        db.get(
          `SELECT opening_minor, adjustments_minor, sold_on_credit_minor, refunded_minor,
                  repaid_minor, balance_minor FROM v_customer_balances WHERE customer_id = ?`,
          [meena]
        )
      ).toEqual({
        opening_minor: 250_00,
        adjustments_minor: -50_00,
        sold_on_credit_minor: 1_400_00,
        refunded_minor: 200_00,
        repaid_minor: 300_00,
        balance_minor: expected
      })
      expect(customerBalance(db, ravi)).toBe(0)
    })

    it('lists the account in date order with a running balance', () => {
      sell('INV-1')
      insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 400_00
      })
      sell('INV-2', { at: BASE_TIME + 2 * DAY_MS })
      sell('INV-R', { customerId: ravi })

      expect(
        db.all(
          `SELECT entry_type, document_number, amount_minor, balance_minor FROM v_customer_ledger
           WHERE customer_id = ?
           ORDER BY occurred_at, entry_type IN ('reversal', 'void'), source_table, source_id`,
          [meena]
        )
      ).toEqual([
        {
          entry_type: 'sale',
          document_number: 'INV-1',
          amount_minor: 1_000_00,
          balance_minor: 1_000_00
        },
        {
          entry_type: 'repayment',
          document_number: 'RCP-1',
          amount_minor: -400_00,
          balance_minor: 600_00
        },
        {
          entry_type: 'sale',
          document_number: 'INV-2',
          amount_minor: 1_000_00,
          balance_minor: 1_600_00
        }
      ])
    })

    it('takes a voided credit sale off the account, and its invoice off the list', () => {
      const { saleId } = sell('INV-1')
      const stock = stockOnHand(db, soap)
      insertVoid(db, saleId, manager)
      expect(customerBalance(db, meena)).toBe(0)
      expect(invoice(saleId)).toBeUndefined()
      expect(
        db.all(
          `SELECT entry_type, component, amount_minor FROM v_customer_ledger_entries
           WHERE customer_id = ? ORDER BY occurred_at`,
          [meena]
        )
      ).toEqual([
        { entry_type: 'sale', component: 'sale', amount_minor: 1_000_00 },
        { entry_type: 'void', component: 'sale', amount_minor: -1_000_00 }
      ])
      // A cash sale's void changes no account.
      const cash = sell('INV-2', { payments: [{ methodCode: 'cash', amountMinor: 1_000_00 }] })
      insertVoid(db, cash.saleId, manager)
      expect(customerBalance(db, meena)).toBe(0)
      expect(stockOnHand(db, soap)).toBeGreaterThan(stock)
    })

    it('restores the balance when a repayment or an entry is reversed, keeping the original', () => {
      sell('INV-1')
      const receipt = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 400_00
      })
      const adjustment = insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'adjustment',
        amountMinor: 75_00
      })
      expect(customerBalance(db, meena)).toBe(675_00)

      insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'reversal',
        reverses: { receiptId: receipt },
        occurredAt: BASE_TIME + 3 * DAY_MS
      })
      insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'reversal',
        reverses: { entryId: adjustment },
        occurredAt: BASE_TIME + 3 * DAY_MS
      })
      expect(customerBalance(db, meena)).toBe(1_000_00)
      expect(
        db.get(
          'SELECT repaid_minor, adjustments_minor FROM v_customer_balances WHERE customer_id = ?',
          [meena]
        )
      ).toEqual({ repaid_minor: 0, adjustments_minor: 0 })
      expect(
        db.all(
          `SELECT entry_type, component, document_number FROM v_customer_ledger
           WHERE customer_id = ? AND component IN ('repayment', 'adjustment')
           ORDER BY occurred_at, source_table, source_id`,
          [meena]
        )
      ).toEqual([
        { entry_type: 'repayment', component: 'repayment', document_number: 'RCP-1' },
        { entry_type: 'adjustment', component: 'adjustment', document_number: null },
        { entry_type: 'reversal', component: 'repayment', document_number: 'RCP-1' },
        { entry_type: 'reversal', component: 'adjustment', document_number: null }
      ])
    })

    it('holds credit in the customer’s favour when more is refunded or repaid than owed', () => {
      const { saleId, saleItemId } = sell('INV-1', {
        payments: [{ methodCode: 'cash', amountMinor: 1_000_00 }]
      })
      // A cash sale refunded to the account: store credit.
      insertReturn(db, {
        returnNumber: 'CN-1',
        saleId,
        userId: cashier,
        items: [{ saleItemId, quantityMilli: 1_000, creditAmountMinor: 100_00 }],
        refunds: [{ methodCode: ON_ACCOUNT, amountMinor: 100_00 }]
      })
      expect(customerBalance(db, meena)).toBe(-100_00)
    })
  })

  describe('a refund to the account', () => {
    it('needs the sale to have a customer', () => {
      const { saleId, saleItemId } = sell('INV-1', {
        customerId: null,
        payments: [{ methodCode: 'cash', amountMinor: 1_000_00 }]
      })
      expect(() =>
        insertReturn(db, {
          returnNumber: 'CN-1',
          saleId,
          userId: cashier,
          items: [{ saleItemId, quantityMilli: 1_000, creditAmountMinor: 100_00 }],
          refunds: [{ methodCode: ON_ACCOUNT, amountMinor: 100_00 }]
        })
      ).toThrow(/needs a sale with a customer/)
    })

    it('reduces what the invoice still needs, and no further', () => {
      const { saleId, saleItemId } = sell('INV-1')
      insertReturn(db, {
        returnNumber: 'CN-1',
        saleId,
        userId: cashier,
        items: [{ saleItemId, quantityMilli: 3_000, creditAmountMinor: 300_00 }],
        refunds: [{ methodCode: ON_ACCOUNT, amountMinor: 300_00 }]
      })
      expect(invoice(saleId)).toEqual({
        charged_minor: 1_000_00,
        returned_minor: 300_00,
        allocated_minor: 0,
        outstanding_minor: 700_00,
        payment_status: 'part_paid'
      })
    })
  })

  describe('repayments set against invoices', () => {
    it('derive unpaid, part-paid and paid, and never change the balance', () => {
      const { saleId } = sell('INV-1')
      expect(invoice(saleId)?.payment_status).toBe('unpaid')

      const receipt = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 1_000_00,
        allocations: [{ saleId, amountMinor: 250_00 }]
      })
      expect(invoice(saleId)).toMatchObject({
        outstanding_minor: 750_00,
        payment_status: 'part_paid'
      })
      expect(customerBalance(db, meena)).toBe(0)

      insertCustomerReceiptAllocation(db, {
        receiptId: insertCustomerReceipt(db, {
          receiptNumber: 'RCP-2',
          customerId: meena,
          userId: cashier,
          amountMinor: 750_00
        }),
        saleId,
        amountMinor: 750_00,
        userId: cashier
      })
      expect(invoice(saleId)).toMatchObject({ outstanding_minor: 0, payment_status: 'paid' })
      expect(customerBalance(db, meena)).toBe(-750_00)
      expect(receipt).toBeGreaterThan(0)
    })

    it('refuse more than the repayment or the invoice, another customer, and cash invoices', () => {
      const { saleId } = sell('INV-1')
      const cash = sell('INV-2', { payments: [{ methodCode: 'cash', amountMinor: 1_000_00 }] })
      const ravis = sell('INV-3', { customerId: ravi })
      const receipt = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 500_00
      })
      const allocate = (sale: number, amountMinor: number) =>
        insertCustomerReceiptAllocation(db, {
          receiptId: receipt,
          saleId: sale,
          amountMinor,
          userId: cashier
        })

      expect(() => allocate(saleId, 600_00)).toThrow(/exceed the repayment amount/)
      expect(() => allocate(cash.saleId, 100_00)).toThrow(/invoice sold on credit/)
      expect(() => allocate(ravis.saleId, 100_00)).toThrow(/different customers/)
      expect(() => allocate(saleId, 0)).toThrow(/CHECK/)

      const big = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-2',
        customerId: meena,
        userId: cashier,
        amountMinor: 2_000_00
      })
      expect(() =>
        insertCustomerReceiptAllocation(db, {
          receiptId: big,
          saleId,
          amountMinor: 1_000_01,
          userId: cashier
        })
      ).toThrow(/still owed on the invoice/)
      expect(db.get('SELECT count(*) AS n FROM customer_receipt_allocations')).toEqual({ n: 0 })
    })

    it('stop counting when the repayment is reversed, and the reversed one takes no more', () => {
      const { saleId } = sell('INV-1')
      const receipt = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 1_000_00,
        allocations: [{ saleId, amountMinor: 400_00 }]
      })
      insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'reversal',
        reverses: { receiptId: receipt }
      })
      expect(invoice(saleId)).toMatchObject({ allocated_minor: 0, payment_status: 'unpaid' })
      expect(() =>
        insertCustomerReceiptAllocation(db, {
          receiptId: receipt,
          saleId,
          amountMinor: 100_00,
          userId: cashier
        })
      ).toThrow(/reversed repayment/)
    })

    it('do not apply to a voided invoice', () => {
      const { saleId } = sell('INV-1')
      insertVoid(db, saleId, manager)
      const receipt = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 100_00
      })
      expect(() =>
        insertCustomerReceiptAllocation(db, {
          receiptId: receipt,
          saleId,
          amountMinor: 100_00,
          userId: cashier
        })
      ).toThrow(/invoice sold on credit/)
    })

    it('can be removed and added again, but not edited', () => {
      const { saleId } = sell('INV-1')
      const receipt = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 500_00,
        allocations: [{ saleId, amountMinor: 500_00 }]
      })
      expect(() => db.run('UPDATE customer_receipt_allocations SET amount_minor = 1')).toThrow(
        /cannot be edited/
      )
      db.run('DELETE FROM customer_receipt_allocations WHERE customer_receipt_id = ?', [receipt])
      expect(invoice(saleId)?.payment_status).toBe('unpaid')
    })
  })

  describe('opening balances and reversals', () => {
    it('allow one opening balance per customer, and another only after a reversal', () => {
      const opening = insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'opening',
        amountMinor: 500_00
      })
      expect(() =>
        insertCustomerCreditEntry(db, {
          customerId: meena,
          userId: manager,
          kind: 'opening',
          amountMinor: 1_00
        })
      ).toThrow(/already has an opening balance/)
      insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'reversal',
        reverses: { entryId: opening }
      })
      insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'opening',
        amountMinor: 450_00
      })
      expect(customerBalance(db, meena)).toBe(450_00)
    })

    it('reverse each thing once, never a reversal, and only for its own customer', () => {
      const entry = insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'adjustment',
        amountMinor: 10_00
      })
      const reversal = insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'reversal',
        reverses: { entryId: entry }
      })
      expect(() =>
        insertCustomerCreditEntry(db, {
          customerId: meena,
          userId: manager,
          kind: 'reversal',
          reverses: { entryId: entry }
        })
      ).toThrow(/UNIQUE/)
      expect(() =>
        insertCustomerCreditEntry(db, {
          customerId: meena,
          userId: manager,
          kind: 'reversal',
          reverses: { entryId: reversal }
        })
      ).toThrow(/cannot be reversed/)
      const receipt = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 100_00
      })
      expect(() =>
        insertCustomerCreditEntry(db, {
          customerId: ravi,
          userId: manager,
          kind: 'reversal',
          reverses: { receiptId: receipt }
        })
      ).toThrow(/customer of what it reverses/)
    })

    it('need a reason (except an opening balance) and an approver other than the recorder', () => {
      expect(() =>
        db.run(
          `INSERT INTO customer_credit_entries (customer_id, kind, occurred_at, amount_minor,
             recorded_by_user_id, recorded_at) VALUES (?, 'adjustment', 0, 100, ?, 0)`,
          [meena, manager]
        )
      ).toThrow(/CHECK/)
      expect(() =>
        db.run(
          `INSERT INTO customer_credit_entries (customer_id, kind, occurred_at, amount_minor, reason,
             recorded_by_user_id, approved_by_user_id, recorded_at)
           VALUES (?, 'adjustment', 0, 100, 'x', ?, ?, 0)`,
          [meena, manager, manager]
        )
      ).toThrow(/CHECK/)
    })
  })

  describe('records', () => {
    it('block editing or deleting repayments and credit entries', () => {
      const receipt = insertCustomerReceipt(db, {
        receiptNumber: 'RCP-1',
        customerId: meena,
        userId: cashier,
        amountMinor: 100_00
      })
      const entry = insertCustomerCreditEntry(db, {
        customerId: meena,
        userId: manager,
        kind: 'opening',
        amountMinor: 100_00
      })
      expect(() => db.run('UPDATE customer_receipts SET amount_minor = 1')).toThrow(/immutable/)
      expect(() =>
        db.run('DELETE FROM customer_receipts WHERE customer_receipt_id = ?', [receipt])
      ).toThrow(/immutable/)
      expect(() => db.run('UPDATE customer_credit_entries SET amount_minor = 1')).toThrow(
        /immutable/
      )
      expect(() =>
        db.run('DELETE FROM customer_credit_entries WHERE customer_credit_entry_id = ?', [entry])
      ).toThrow(/immutable/)
    })

    it('keep credit settings on customers within range', () => {
      expect(
        db.get('SELECT allow_credit, credit_limit_minor FROM customers WHERE customer_id = ?', [
          meena
        ])
      ).toEqual({
        allow_credit: 1,
        credit_limit_minor: 5_000_00
      })
      expect(() =>
        db.run('UPDATE customers SET allow_credit = 2 WHERE customer_id = ?', [meena])
      ).toThrow(/CHECK/)
      expect(() =>
        db.run('UPDATE customers SET credit_limit_minor = 0 WHERE customer_id = ?', [meena])
      ).toThrow(/CHECK/)
    })

    it('have a sequence for repayment receipts', () => {
      expect(
        db.get(
          "SELECT prefix, next_number FROM document_sequences WHERE document_type = 'customer_receipt'"
        )
      ).toEqual({ prefix: 'RCP', next_number: 1 })
    })
  })
})
