import { beforeEach, describe, expect, it } from 'vitest'
import { multiplyByQuantity } from '@shared/money'
import type { Database } from './database'
import {
  BASE_TIME,
  insertBusiness,
  insertGoodsReceipt,
  insertProduct,
  insertSupplier,
  insertSupplierCreditNote,
  insertSupplierLedgerEntry,
  insertSupplierPayment,
  insertSupplierPaymentAllocation,
  insertTaxClass,
  insertUser,
  stockOnHand,
  supplierBalance
} from './dev/builders'
import { useMigratedDb } from './test/testDb'

const DAY_MS = 24 * 60 * 60 * 1000

interface BillRow {
  total_minor: number
  allocated_minor: number
  outstanding_minor: number
  payment_status: string
}

/** M15-08: the supplier dues tables, rules and balance views (migration 0009). */
describe('supplier dues schema (M15-08)', () => {
  const getDb = useMigratedDb()
  let db: Database
  let manager: number
  let supplier: number
  let otherSupplier: number
  let rice: number
  let soap: number

  beforeEach(() => {
    db = getDb()
    insertBusiness(db)
    manager = insertUser(db, 'manager1', 'manager')
    supplier = insertSupplier(db, 'Sri Balaji Traders')
    otherSupplier = insertSupplier(db, 'Kaveri Agencies')
    const gst5 = insertTaxClass(db, 'GST 5%', 500)
    rice = insertProduct(db, {
      name: 'Sona Masoori Rice',
      taxClassId: gst5,
      variants: [{ sku: 'RICE-LOOSE', unitCode: 'kg', priceMinor: 6000 }]
    }).variantIds[0] as number
    soap = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: gst5,
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0] as number
  })

  /** A posted bill for 10 soaps at ₹30.00 = ₹300.00, unless told otherwise. */
  function receive(
    receiptNumber: string,
    options: { supplierId?: number; post?: boolean; postedAt?: number; quantity?: number } = {}
  ): number {
    return insertGoodsReceipt(db, {
      receiptNumber,
      supplierId: options.supplierId ?? supplier,
      userId: manager,
      post: options.post ?? true,
      postedAt: options.postedAt ?? BASE_TIME,
      lines: [
        { variantId: soap, quantityMilli: (options.quantity ?? 10) * 1000, unitCostMinor: 3000 }
      ]
    })
  }

  function bill(goodsReceiptId: number): BillRow | undefined {
    return db.get<BillRow>(
      `SELECT total_minor, allocated_minor, outstanding_minor, payment_status
       FROM v_supplier_bills WHERE goods_receipt_id = ?`,
      [goodsReceiptId]
    )
  }

  function receiptItemId(goodsReceiptId: number): number {
    return db.get<{ id: number }>(
      'SELECT goods_receipt_item_id AS id FROM goods_receipt_items WHERE goods_receipt_id = ?',
      [goodsReceiptId]
    )!.id
  }

  describe('balance', () => {
    it('is zero for a supplier with no entries', () => {
      expect(db.get('SELECT * FROM v_supplier_balances WHERE supplier_id = ?', [supplier])).toEqual(
        {
          supplier_id: supplier,
          opening_minor: 0,
          adjustments_minor: 0,
          billed_minor: 0,
          paid_minor: 0,
          credited_minor: 0,
          balance_minor: 0
        }
      )
    })

    it('equals opening + bills - payments - credit notes, worked out separately', () => {
      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'opening',
        amountMinor: 1_250_00,
        occurredAt: BASE_TIME - DAY_MS
      })
      const first = receive('GRN-1')
      receive('GRN-2', { quantity: 4 })
      receive('GRN-DRAFT', { post: false })
      receive('GRN-OTHER', { supplierId: otherSupplier })
      insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 200_00,
        allocations: [{ goodsReceiptId: first, amountMinor: 150_00 }]
      })
      insertSupplierPayment(db, {
        paymentNumber: 'PV-2',
        supplierId: supplier,
        userId: manager,
        amountMinor: 75_50,
        method: 'cheque'
      })
      insertSupplierCreditNote(db, {
        creditNoteNumber: 'SCN-1',
        supplierId: supplier,
        userId: manager,
        lines: [
          {
            goodsReceiptItemId: receiptItemId(first),
            quantityMilli: 2_000,
            creditAmountMinor: 60_00
          },
          { description: 'Rate difference', creditAmountMinor: 12_25 }
        ]
      })
      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'adjustment',
        amountMinor: -5_00
      })

      const billed = 300_00 + 120_00
      const paid = 200_00 + 75_50
      const credited = 60_00 + 12_25
      expect(db.get('SELECT * FROM v_supplier_balances WHERE supplier_id = ?', [supplier])).toEqual(
        {
          supplier_id: supplier,
          opening_minor: 1_250_00,
          adjustments_minor: -5_00,
          billed_minor: billed,
          paid_minor: paid,
          credited_minor: credited,
          balance_minor: 1_250_00 - 5_00 + billed - paid - credited
        }
      )
      // The other supplier only has its own bill; the draft counts nowhere.
      expect(supplierBalance(db, otherSupplier)).toBe(300_00)
      // Allocations decide which bill is paid; they never move the balance.
      expect(
        db.get<{ total: number }>(
          'SELECT sum(amount_minor) AS total FROM v_supplier_ledger_entries WHERE supplier_id = ?',
          [supplier]
        )?.total
      ).toBe(supplierBalance(db, supplier))
    })

    it('rounds bill lines exactly like multiplyByQuantity', () => {
      const receipt = insertGoodsReceipt(db, {
        receiptNumber: 'GRN-KG',
        supplierId: supplier,
        userId: manager,
        lines: [
          { variantId: rice, quantityMilli: 1_333, unitCostMinor: 4_999 },
          { variantId: soap, quantityMilli: 7_000, unitCostMinor: 2_915 }
        ]
      })
      const expected = multiplyByQuantity(4_999, 1_333) + multiplyByQuantity(2_915, 7_000)
      expect(bill(receipt)?.total_minor).toBe(expected)
      expect(supplierBalance(db, supplier)).toBe(expected)
    })

    it('lists the statement in date order with a running balance', () => {
      receive('GRN-1', { postedAt: BASE_TIME })
      insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 100_00,
        paidAt: BASE_TIME + DAY_MS
      })
      receive('GRN-2', { postedAt: BASE_TIME + 2 * DAY_MS, quantity: 1 })
      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'opening',
        amountMinor: 50_00,
        occurredAt: BASE_TIME - DAY_MS
      })
      receive('GRN-OTHER', { supplierId: otherSupplier })

      expect(
        db.all(
          `SELECT entry_type, document_number, amount_minor, balance_minor FROM v_supplier_ledger
           WHERE supplier_id = ? ORDER BY occurred_at, entry_type = 'reversal', source_table, source_id`,
          [supplier]
        )
      ).toEqual([
        { entry_type: 'opening', document_number: null, amount_minor: 50_00, balance_minor: 50_00 },
        {
          entry_type: 'bill',
          document_number: 'GRN-1',
          amount_minor: 300_00,
          balance_minor: 350_00
        },
        {
          entry_type: 'payment',
          document_number: 'PV-1',
          amount_minor: -100_00,
          balance_minor: 250_00
        },
        { entry_type: 'bill', document_number: 'GRN-2', amount_minor: 30_00, balance_minor: 280_00 }
      ])
    })

    it('does not change stock when a payment is recorded', () => {
      receive('GRN-1')
      const before = stockOnHand(db, soap)
      insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 300_00
      })
      expect(stockOnHand(db, soap)).toBe(before)
    })
  })

  describe('reversals', () => {
    it('restores the balance and keeps the original in the statement', () => {
      receive('GRN-1')
      const payment = insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 120_00
      })
      expect(supplierBalance(db, supplier)).toBe(180_00)

      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'reversal',
        reverses: { paymentId: payment }
      })
      expect(supplierBalance(db, supplier)).toBe(300_00)
      expect(
        db.all(
          `SELECT entry_type, component, document_number, amount_minor FROM v_supplier_ledger
           WHERE supplier_id = ? AND component = 'payment' ORDER BY occurred_at`,
          [supplier]
        )
      ).toEqual([
        {
          entry_type: 'payment',
          component: 'payment',
          document_number: 'PV-1',
          amount_minor: -120_00
        },
        {
          entry_type: 'reversal',
          component: 'payment',
          document_number: 'PV-1',
          amount_minor: 120_00
        }
      ])
      expect(
        db.get<{ paid: number }>(
          'SELECT paid_minor AS paid FROM v_supplier_balances WHERE supplier_id = ?',
          [supplier]
        )?.paid
      ).toBe(0)
    })

    it('reverses a credit note and an adjustment by the opposite amount', () => {
      const note = insertSupplierCreditNote(db, {
        creditNoteNumber: 'SCN-1',
        supplierId: supplier,
        userId: manager,
        lines: [{ description: 'Damaged carton', creditAmountMinor: 40_00 }]
      })
      const adjustment = insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'adjustment',
        amountMinor: -15_00
      })
      expect(supplierBalance(db, supplier)).toBe(-55_00)

      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'reversal',
        reverses: { creditNoteId: note }
      })
      expect(supplierBalance(db, supplier)).toBe(-15_00)
      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'reversal',
        reverses: { entryId: adjustment }
      })
      expect(supplierBalance(db, supplier)).toBe(0)
    })

    it('allows one reversal per entry, and none of a reversal', () => {
      const payment = insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 10_00
      })
      const reverse = (reverses: { paymentId: number } | { entryId: number }): number =>
        insertSupplierLedgerEntry(db, {
          supplierId: supplier,
          userId: manager,
          kind: 'reversal',
          reverses
        })

      const reversal = reverse({ paymentId: payment })
      expect(() => reverse({ paymentId: payment })).toThrow(/UNIQUE/)
      expect(() => reverse({ entryId: reversal })).toThrow(/a reversal cannot be reversed/)
    })

    it('rejects a reversal for a different supplier, or one that names nothing', () => {
      const payment = insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 10_00
      })
      expect(() =>
        insertSupplierLedgerEntry(db, {
          supplierId: otherSupplier,
          userId: manager,
          kind: 'reversal',
          reverses: { paymentId: payment }
        })
      ).toThrow(/must be for the supplier/)
      expect(() =>
        db.run(
          `INSERT INTO supplier_ledger_entries (supplier_id, kind, occurred_at, reason,
             recorded_by_user_id, recorded_at) VALUES (?, 'reversal', ?, 'x', ?, ?)`,
          [supplier, BASE_TIME, manager, BASE_TIME]
        )
      ).toThrow(/must be for the supplier/)
      // An adjustment needs an amount and a reason, and cannot name something to reverse.
      expect(() =>
        db.run(
          `INSERT INTO supplier_ledger_entries (supplier_id, kind, occurred_at, amount_minor,
             recorded_by_user_id, recorded_at) VALUES (?, 'adjustment', ?, 100, ?, ?)`,
          [supplier, BASE_TIME, manager, BASE_TIME]
        )
      ).toThrow(/CHECK/)
      expect(() =>
        db.run(
          `INSERT INTO supplier_ledger_entries (supplier_id, kind, occurred_at, amount_minor, reason,
             reverses_supplier_payment_id, recorded_by_user_id, recorded_at)
           VALUES (?, 'adjustment', ?, 100, 'x', ?, ?, ?)`,
          [supplier, BASE_TIME, payment, manager, BASE_TIME]
        )
      ).toThrow(/CHECK/)
    })
  })

  describe('opening balance', () => {
    it('is entered once per supplier, and again only after a reversal', () => {
      const opening = insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'opening',
        amountMinor: 500_00
      })
      const enterAgain = (): number =>
        insertSupplierLedgerEntry(db, {
          supplierId: supplier,
          userId: manager,
          kind: 'opening',
          amountMinor: 450_00
        })
      expect(enterAgain).toThrow(/already has an opening balance/)
      // Another supplier is not affected.
      insertSupplierLedgerEntry(db, {
        supplierId: otherSupplier,
        userId: manager,
        kind: 'opening',
        amountMinor: 80_00
      })

      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'reversal',
        reverses: { entryId: opening }
      })
      enterAgain()
      expect(supplierBalance(db, supplier)).toBe(450_00)
      expect(
        db.get<{ o: number }>(
          'SELECT opening_minor AS o FROM v_supplier_balances WHERE supplier_id = ?',
          [supplier]
        )?.o
      ).toBe(450_00)
    })
  })

  describe('allocations', () => {
    it('derives unpaid, part-paid and paid from what is set against a bill', () => {
      const receipt = receive('GRN-1')
      expect(bill(receipt)).toEqual({
        total_minor: 300_00,
        allocated_minor: 0,
        outstanding_minor: 300_00,
        payment_status: 'unpaid'
      })
      insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 100_00,
        allocations: [{ goodsReceiptId: receipt, amountMinor: 100_00 }]
      })
      expect(bill(receipt)).toMatchObject({
        outstanding_minor: 200_00,
        payment_status: 'part_paid'
      })
      insertSupplierPayment(db, {
        paymentNumber: 'PV-2',
        supplierId: supplier,
        userId: manager,
        amountMinor: 250_00,
        allocations: [{ goodsReceiptId: receipt, amountMinor: 200_00 }]
      })
      expect(bill(receipt)).toMatchObject({ outstanding_minor: 0, payment_status: 'paid' })
      // ₹50.00 of the second payment stays on account; the balance shows it.
      expect(supplierBalance(db, supplier)).toBe(-50_00)
      expect(bill(receive('GRN-DRAFT', { post: false }))).toBeUndefined()
    })

    it('rejects allocating more than the payment or more than the bill', () => {
      const small = receive('GRN-1', { quantity: 1 })
      const large = receive('GRN-2')
      const payment = insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 100_00
      })
      const allocate = (goodsReceiptId: number, amountMinor: number): number =>
        insertSupplierPaymentAllocation(db, {
          paymentId: payment,
          goodsReceiptId,
          amountMinor,
          userId: manager
        })

      expect(() => allocate(small, 30_01)).toThrow(/still owed on the bill/)
      allocate(small, 30_00)
      expect(() => allocate(large, 70_01)).toThrow(/exceed the payment amount/)
      allocate(large, 70_00)
      expect(() => allocate(large, 1)).toThrow()
    })

    it('rejects a draft receipt, another supplier and a zero amount', () => {
      const draft = receive('GRN-DRAFT', { post: false })
      const foreign = receive('GRN-OTHER', { supplierId: otherSupplier })
      const receipt = receive('GRN-1')
      const payment = insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 100_00
      })
      const allocate = (goodsReceiptId: number, amountMinor: number): number =>
        insertSupplierPaymentAllocation(db, {
          paymentId: payment,
          goodsReceiptId,
          amountMinor,
          userId: manager
        })

      expect(() => allocate(draft, 10_00)).toThrow(/posted goods receipt/)
      expect(() => allocate(foreign, 10_00)).toThrow(/different suppliers/)
      expect(() => allocate(receipt, 0)).toThrow(/CHECK/)
    })

    it('ignores the allocations of a reversed payment, and refuses new ones', () => {
      const receipt = receive('GRN-1')
      const payment = insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 300_00,
        allocations: [{ goodsReceiptId: receipt, amountMinor: 200_00 }]
      })
      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'reversal',
        reverses: { paymentId: payment }
      })
      expect(bill(receipt)).toMatchObject({ allocated_minor: 0, payment_status: 'unpaid' })
      expect(() =>
        insertSupplierPaymentAllocation(db, {
          paymentId: payment,
          goodsReceiptId: receipt,
          amountMinor: 50_00,
          userId: manager
        })
      ).toThrow(/reversed payment/)
      // The bill can be paid again in full by another payment.
      insertSupplierPayment(db, {
        paymentNumber: 'PV-2',
        supplierId: supplier,
        userId: manager,
        amountMinor: 300_00,
        allocations: [{ goodsReceiptId: receipt, amountMinor: 300_00 }]
      })
      expect(bill(receipt)).toMatchObject({ payment_status: 'paid' })
    })

    it('can be removed and added again, but not edited', () => {
      const receipt = receive('GRN-1')
      const payment = insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 100_00,
        allocations: [{ goodsReceiptId: receipt, amountMinor: 100_00 }]
      })
      expect(() =>
        db.run(
          'UPDATE supplier_payment_allocations SET amount_minor = 1 WHERE supplier_payment_id = ?',
          [payment]
        )
      ).toThrow(/cannot be edited/)
      db.run('DELETE FROM supplier_payment_allocations WHERE supplier_payment_id = ?', [payment])
      expect(bill(receipt)).toMatchObject({ payment_status: 'unpaid' })
      expect(supplierBalance(db, supplier)).toBe(200_00)
    })
  })

  describe('credit note lines', () => {
    it('never let the goods sent back exceed the quantity received', () => {
      const item = receiptItemId(receive('GRN-1'))
      const sendBack = (creditNoteNumber: string, quantityMilli: number): number =>
        insertSupplierCreditNote(db, {
          creditNoteNumber,
          supplierId: supplier,
          userId: manager,
          lines: [{ goodsReceiptItemId: item, quantityMilli, creditAmountMinor: 3 * quantityMilli }]
        })

      const first = sendBack('SCN-1', 6_000)
      expect(() => sendBack('SCN-2', 4_001)).toThrow(/exceeds the quantity received/)
      // A reversed note frees its quantity again.
      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'reversal',
        reverses: { creditNoteId: first }
      })
      sendBack('SCN-3', 10_000)
      expect(() =>
        db.run(
          `INSERT INTO supplier_credit_note_items (supplier_credit_note_id, line_number, description,
             credit_amount_minor) VALUES (?, 2, 'Late addition', 100)`,
          [first]
        )
      ).toThrow(/reversed credit note/)
    })

    it('reject goods from another supplier or a draft receipt, and a line with nothing on it', () => {
      const foreign = receiptItemId(receive('GRN-OTHER', { supplierId: otherSupplier }))
      const draft = receiptItemId(receive('GRN-DRAFT', { post: false }))
      const withLine = (
        line: Parameters<typeof insertSupplierCreditNote>[1]['lines'][number]
      ): number =>
        insertSupplierCreditNote(db, {
          creditNoteNumber: `SCN-${Math.random()}`,
          supplierId: supplier,
          userId: manager,
          lines: [line]
        })

      expect(() =>
        withLine({ goodsReceiptItemId: foreign, quantityMilli: 1_000, creditAmountMinor: 30_00 })
      ).toThrow(/not on a posted goods receipt from this supplier/)
      expect(() =>
        withLine({ goodsReceiptItemId: draft, quantityMilli: 1_000, creditAmountMinor: 30_00 })
      ).toThrow(/not on a posted goods receipt from this supplier/)
      expect(() => withLine({ description: 'Nothing', creditAmountMinor: 0 })).toThrow(/CHECK/)
      expect(() => withLine({ description: '  ', creditAmountMinor: 100 })).toThrow(/CHECK/)
    })
  })

  describe('append-only records', () => {
    it('blocks editing or deleting payments, credit notes and ledger entries', () => {
      const receipt = receive('GRN-1')
      insertSupplierPayment(db, {
        paymentNumber: 'PV-1',
        supplierId: supplier,
        userId: manager,
        amountMinor: 10_00
      })
      insertSupplierCreditNote(db, {
        creditNoteNumber: 'SCN-1',
        supplierId: supplier,
        userId: manager,
        lines: [
          {
            goodsReceiptItemId: receiptItemId(receipt),
            quantityMilli: 1_000,
            creditAmountMinor: 30_00
          }
        ]
      })
      insertSupplierLedgerEntry(db, {
        supplierId: supplier,
        userId: manager,
        kind: 'adjustment',
        amountMinor: 5_00
      })

      for (const [table, column] of [
        ['supplier_payments', 'amount_minor'],
        ['supplier_credit_notes', 'issued_at'],
        ['supplier_credit_note_items', 'credit_amount_minor'],
        ['supplier_ledger_entries', 'amount_minor']
      ] as const) {
        expect(() => db.run(`UPDATE ${table} SET ${column} = 1`), table).toThrow(/immutable/)
        expect(() => db.run(`DELETE FROM ${table}`), table).toThrow(/immutable/)
      }
    })

    it('accepts only the agreed payment methods and a positive amount', () => {
      const pay = (method: string, amountMinor: number): unknown =>
        db.run(
          `INSERT INTO supplier_payments (payment_number, request_key, supplier_id, paid_at, method,
             amount_minor, recorded_by_user_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            `PV-${method}-${amountMinor}`,
            `key-${method}-${amountMinor}`,
            supplier,
            BASE_TIME,
            method,
            amountMinor,
            manager,
            BASE_TIME
          ]
        )
      for (const method of ['cash', 'upi', 'bank_transfer', 'cheque']) pay(method, 1)
      expect(() => pay('card', 1)).toThrow(/CHECK/)
      expect(() => pay('cash', 0)).toThrow(/CHECK/)
      expect(() => pay('cash', -5)).toThrow(/CHECK/)
    })
  })

  describe('document numbers', () => {
    it('has sequences for payment vouchers and supplier credit notes', () => {
      expect(
        db.all(
          `SELECT document_type, prefix, next_number FROM document_sequences
           WHERE document_type LIKE 'supplier_%' ORDER BY document_type`
        )
      ).toEqual([
        { document_type: 'supplier_credit_note', prefix: 'SCN', next_number: 1 },
        { document_type: 'supplier_payment', prefix: 'PV', next_number: 1 }
      ])
      expect(() =>
        db.run("INSERT INTO document_sequences (document_type, prefix) VALUES ('made_up', 'X')")
      ).toThrow(/CHECK/)
    })
  })
})
