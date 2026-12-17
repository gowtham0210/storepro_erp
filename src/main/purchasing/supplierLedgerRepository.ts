import type {
  SupplierBill,
  SupplierPaymentAllocation,
  SupplierPaymentMethod,
  SupplierPaymentReversal,
  SupplierStatementEntryKind
} from '@shared/ipc/contract'
import { Repository } from '../db/repository'

export interface OpeningBalanceRow {
  supplierLedgerEntryId: number
  supplierId: number
  amountMinor: number
  occurredAt: number
  recordedAt: number
  recordedByName: string
}

export interface SupplierPaymentRow {
  supplierPaymentId: number
  paymentNumber: string
  supplierId: number
  supplierName: string
  paidAt: number
  method: SupplierPaymentMethod
  amountMinor: number
  reference: string | null
  note: string | null
  recordedAt: number
  recordedByName: string
  /** Set against bills so far (M15-11); the rest is on account. */
  allocatedMinor: number
  reversed: boolean
}

const PAYMENT_SELECT = `
  SELECT p.supplier_payment_id AS supplierPaymentId, p.payment_number AS paymentNumber,
         p.supplier_id AS supplierId, s.name AS supplierName, p.paid_at AS paidAt,
         p.method, p.amount_minor AS amountMinor, p.reference, p.note,
         p.recorded_at AS recordedAt, u.display_name AS recordedByName,
         (SELECT coalesce(sum(a.amount_minor), 0) FROM supplier_payment_allocations a
          WHERE a.supplier_payment_id = p.supplier_payment_id) AS allocatedMinor,
         EXISTS (SELECT 1 FROM supplier_ledger_entries r
                 WHERE r.reverses_supplier_payment_id = p.supplier_payment_id) AS reversed
  FROM supplier_payments p
  JOIN suppliers s ON s.supplier_id = p.supplier_id
  JOIN users u ON u.user_id = p.recorded_by_user_id`

function toPayment(
  row: Omit<SupplierPaymentRow, 'reversed'> & { reversed: number }
): SupplierPaymentRow {
  return { ...row, reversed: row.reversed === 1 }
}

/**
 * The supplier account (M15-08 onwards): entries the store adds by hand to
 * what it owes a supplier. Balances are never written; they are read from the
 * views in migration 0009 (docs/ledgers.md).
 */
export class SupplierLedgerRepository extends Repository {
  /** The supplier's opening balance, unless it has been reversed. */
  findOpeningBalance(supplierId: number): OpeningBalanceRow | null {
    return (
      this.db.get<OpeningBalanceRow>(
        `SELECT e.supplier_ledger_entry_id AS supplierLedgerEntryId, e.supplier_id AS supplierId,
                e.amount_minor AS amountMinor, e.occurred_at AS occurredAt,
                e.recorded_at AS recordedAt, u.display_name AS recordedByName
         FROM supplier_ledger_entries e
         JOIN users u ON u.user_id = e.recorded_by_user_id
         WHERE e.supplier_id = ? AND e.kind = 'opening'
           AND NOT EXISTS (SELECT 1 FROM supplier_ledger_entries r
                           WHERE r.reverses_supplier_ledger_entry_id = e.supplier_ledger_entry_id)`,
        [supplierId]
      ) ?? null
    )
  }

  insertOpeningBalance(entry: {
    supplierId: number
    amountMinor: number
    occurredAt: number
    userId: number
  }): number {
    return this.insert('supplier_ledger_entries', {
      supplier_id: entry.supplierId,
      kind: 'opening',
      occurred_at: entry.occurredAt,
      amount_minor: entry.amountMinor,
      recorded_by_user_id: entry.userId,
      recorded_at: this.now()
    })
  }

  /** Undo a ledger entry. The reversal's amount is derived from the entry it names. */
  insertEntryReversal(reversal: {
    supplierId: number
    supplierLedgerEntryId: number
    reason: string
    userId: number
    approvedByUserId: number | null
  }): number {
    const now = this.now()
    return this.insert('supplier_ledger_entries', {
      supplier_id: reversal.supplierId,
      kind: 'reversal',
      occurred_at: now,
      reason: reversal.reason,
      reverses_supplier_ledger_entry_id: reversal.supplierLedgerEntryId,
      recorded_by_user_id: reversal.userId,
      approved_by_user_id: reversal.approvedByUserId,
      recorded_at: now
    })
  }

  /** What the store owes the supplier now; negative when the supplier owes the store. */
  balance(supplierId: number): number {
    return (
      this.db.get<{ balance: number }>(
        'SELECT balance_minor AS balance FROM v_supplier_balances WHERE supplier_id = ?',
        [supplierId]
      )?.balance ?? 0
    )
  }

  // ---- Payments (M15-10) ---------------------------------------------------

  findPayment(supplierPaymentId: number): SupplierPaymentRow | null {
    const row = this.db.get<Parameters<typeof toPayment>[0]>(
      `${PAYMENT_SELECT} WHERE p.supplier_payment_id = ?`,
      [supplierPaymentId]
    )
    return row ? toPayment(row) : null
  }

  findPaymentIdByRequestKey(requestKey: string): number | null {
    return (
      this.db.get<{ id: number }>(
        'SELECT supplier_payment_id AS id FROM supplier_payments WHERE request_key = ?',
        [requestKey]
      )?.id ?? null
    )
  }

  /** A supplier's payments, newest first. */
  listPayments(
    supplierId: number,
    page: { limit: number; offset: number }
  ): { items: SupplierPaymentRow[]; total: number } {
    const total =
      this.db.get<{ n: number }>(
        'SELECT count(*) AS n FROM supplier_payments WHERE supplier_id = ?',
        [supplierId]
      )?.n ?? 0
    const rows = this.db.all<Parameters<typeof toPayment>[0]>(
      `${PAYMENT_SELECT} WHERE p.supplier_id = ?
       ORDER BY p.paid_at DESC, p.supplier_payment_id DESC
       LIMIT ? OFFSET ?`,
      [supplierId, page.limit, page.offset]
    )
    return { items: rows.map(toPayment), total }
  }

  insertPayment(payment: {
    requestKey: string
    supplierId: number
    paidAt: number
    method: SupplierPaymentMethod
    amountMinor: number
    reference: string | null
    note: string | null
    userId: number
  }): number {
    const paymentNumber = this.nextDocumentNumber(
      'supplier_payment',
      (candidate) =>
        this.db.get('SELECT 1 FROM supplier_payments WHERE payment_number = ?', [candidate]) !==
        undefined
    )
    return this.insert('supplier_payments', {
      payment_number: paymentNumber,
      request_key: payment.requestKey,
      supplier_id: payment.supplierId,
      paid_at: payment.paidAt,
      method: payment.method,
      amount_minor: payment.amountMinor,
      reference: payment.reference,
      note: payment.note,
      recorded_by_user_id: payment.userId,
      recorded_at: this.now()
    })
  }

  // ---- Bills and allocations (M15-11) -------------------------------------

  /** A supplier's posted bills, oldest first, with how much of each is still owed. */
  listBills(supplierId: number, outstandingOnly: boolean): Omit<SupplierBill, 'overdue'>[] {
    return this.db
      .all<SupplierBillRow>(
        `SELECT goods_receipt_id AS goodsReceiptId, receipt_number AS receiptNumber,
                supplier_invoice_number AS supplierInvoiceNumber,
                supplier_invoice_date AS supplierInvoiceDate, posted_at AS postedAt,
                payment_due_date AS dueDate, goods_minor AS goodsMinor, gst_minor AS gstMinor,
                round_off_minor AS roundOffMinor, total_minor AS totalMinor,
                gst_not_included AS gstNotIncluded, allocated_minor AS paidMinor,
                outstanding_minor AS outstandingMinor, payment_status AS paymentStatus
         FROM v_supplier_bills
         WHERE supplier_id = ? ${outstandingOnly ? 'AND outstanding_minor > 0' : ''}
         ORDER BY posted_at, goods_receipt_id`,
        [supplierId]
      )
      .map((row) => ({ ...row, gstNotIncluded: row.gstNotIncluded === 1 }))
  }

  findBill(
    goodsReceiptId: number
  ): (Omit<SupplierBill, 'overdue'> & { supplierId: number }) | null {
    const row = this.db.get<SupplierBillRow & { supplierId: number }>(
      `SELECT goods_receipt_id AS goodsReceiptId, receipt_number AS receiptNumber,
              supplier_id AS supplierId, supplier_invoice_number AS supplierInvoiceNumber,
              supplier_invoice_date AS supplierInvoiceDate, posted_at AS postedAt,
              payment_due_date AS dueDate, goods_minor AS goodsMinor, gst_minor AS gstMinor,
              round_off_minor AS roundOffMinor, total_minor AS totalMinor,
              gst_not_included AS gstNotIncluded, allocated_minor AS paidMinor,
              outstanding_minor AS outstandingMinor, payment_status AS paymentStatus
       FROM v_supplier_bills WHERE goods_receipt_id = ?`,
      [goodsReceiptId]
    )
    return row ? { ...row, gstNotIncluded: row.gstNotIncluded === 1 } : null
  }

  /** The bills a payment is set against, in the order they were set. */
  listAllocations(supplierPaymentId: number): SupplierPaymentAllocation[] {
    return this.db.all<SupplierPaymentAllocation>(
      `SELECT a.goods_receipt_id AS goodsReceiptId, g.receipt_number AS receiptNumber,
              g.supplier_invoice_number AS supplierInvoiceNumber, a.amount_minor AS amountMinor
       FROM supplier_payment_allocations a
       JOIN goods_receipts g ON g.goods_receipt_id = a.goods_receipt_id
       WHERE a.supplier_payment_id = ?
       ORDER BY a.supplier_payment_allocation_id`,
      [supplierPaymentId]
    )
  }

  /** Allocations can be removed and added, never edited (migration 0009). */
  deleteAllocations(supplierPaymentId: number): void {
    this.db.run('DELETE FROM supplier_payment_allocations WHERE supplier_payment_id = ?', [
      supplierPaymentId
    ])
  }

  insertAllocation(allocation: {
    supplierPaymentId: number
    goodsReceiptId: number
    amountMinor: number
    userId: number
  }): number {
    return this.insert('supplier_payment_allocations', {
      supplier_payment_id: allocation.supplierPaymentId,
      goods_receipt_id: allocation.goodsReceiptId,
      amount_minor: allocation.amountMinor,
      allocated_by_user_id: allocation.userId,
      allocated_at: this.now()
    })
  }

  // ---- Reversals (M15-12) --------------------------------------------------

  findPaymentReversal(supplierPaymentId: number): SupplierPaymentReversal | null {
    return (
      this.db.get<SupplierPaymentReversal>(
        `SELECT r.occurred_at AS reversedAt, r.reason, u.display_name AS reversedByName,
                a.display_name AS approvedByName
         FROM supplier_ledger_entries r
         JOIN users u ON u.user_id = r.recorded_by_user_id
         LEFT JOIN users a ON a.user_id = r.approved_by_user_id
         WHERE r.reverses_supplier_payment_id = ?`,
        [supplierPaymentId]
      ) ?? null
    )
  }

  /** The reversal's amount is the payment's, worked out by the ledger view. */
  insertPaymentReversal(reversal: {
    supplierId: number
    supplierPaymentId: number
    reason: string
    userId: number
    approvedByUserId: number | null
  }): number {
    const now = this.now()
    return this.insert('supplier_ledger_entries', {
      supplier_id: reversal.supplierId,
      kind: 'reversal',
      occurred_at: now,
      reason: reversal.reason,
      reverses_supplier_payment_id: reversal.supplierPaymentId,
      recorded_by_user_id: reversal.userId,
      approved_by_user_id: reversal.approvedByUserId,
      recorded_at: now
    })
  }

  // ---- Statement (M15-16) --------------------------------------------------

  /** What the store owed the supplier just before `before` (epoch ms). */
  balanceBefore(supplierId: number, before: number): number {
    return (
      this.db.get<{ balance: number }>(
        `SELECT coalesce(sum(amount_minor), 0) AS balance FROM v_supplier_ledger_entries
         WHERE supplier_id = ? AND occurred_at < ?`,
        [supplierId, before]
      )?.balance ?? 0
    )
  }

  /**
   * The statement lines from `from` (inclusive, or the first entry when null)
   * up to `until` (exclusive), in statement order. The running balance comes
   * from v_supplier_ledger over all of the supplier's entries; the date
   * condition does not reach inside its window, so it is never restarted.
   */
  statementEntries(supplierId: number, from: number | null, until: number): StatementRow[] {
    const rows = this.db.all<Omit<StatementRow, 'reversed'> & { reversed: number }>(
      `SELECT l.source_table || ':' || l.source_id AS key,
              l.entry_type AS kind, l.component AS "of", l.occurred_at AS occurredAt,
              l.document_number AS documentNumber,
              CASE WHEN l.source_table = 'goods_receipts' THEN l.source_id END AS goodsReceiptId,
              coalesce(p.supplier_payment_id, e.reverses_supplier_payment_id) AS supplierPaymentId,
              p.method,
              coalesce(g.supplier_invoice_number, p.reference, n.supplier_reference) AS reference,
              coalesce(e.reason, n.reason, p.note) AS note,
              EXISTS (
                SELECT 1 FROM supplier_ledger_entries r
                WHERE (l.source_table = 'supplier_payments'
                       AND r.reverses_supplier_payment_id = l.source_id)
                   OR (l.source_table = 'supplier_credit_notes'
                       AND r.reverses_supplier_credit_note_id = l.source_id)
                   OR (l.source_table = 'supplier_ledger_entries'
                       AND r.reverses_supplier_ledger_entry_id = l.source_id)
              ) AS reversed,
              l.amount_minor AS amountMinor, l.balance_minor AS balanceMinor
       FROM v_supplier_ledger l
       LEFT JOIN goods_receipts g
         ON l.source_table = 'goods_receipts' AND g.goods_receipt_id = l.source_id
       LEFT JOIN supplier_payments p
         ON l.source_table = 'supplier_payments' AND p.supplier_payment_id = l.source_id
       LEFT JOIN supplier_credit_notes n
         ON l.source_table = 'supplier_credit_notes' AND n.supplier_credit_note_id = l.source_id
       LEFT JOIN supplier_ledger_entries e
         ON l.source_table = 'supplier_ledger_entries' AND e.supplier_ledger_entry_id = l.source_id
       WHERE l.supplier_id = ? AND l.occurred_at >= ? AND l.occurred_at < ?
       ORDER BY l.occurred_at, l.entry_type = 'reversal', l.source_table, l.source_id`,
      [supplierId, from ?? Number.MIN_SAFE_INTEGER, until]
    )
    return rows.map((row) => ({ ...row, reversed: row.reversed === 1 }))
  }
}

type SupplierBillRow = Omit<SupplierBill, 'overdue' | 'gstNotIncluded'> & {
  gstNotIncluded: number
}

export interface StatementRow {
  key: string
  kind: SupplierStatementEntryKind
  of: Exclude<SupplierStatementEntryKind, 'reversal'>
  occurredAt: number
  documentNumber: string | null
  goodsReceiptId: number | null
  supplierPaymentId: number | null
  method: SupplierPaymentMethod | null
  reference: string | null
  note: string | null
  reversed: boolean
  amountMinor: number
  balanceMinor: number
}
