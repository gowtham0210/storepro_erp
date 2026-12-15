import type {
  CustomerInvoice,
  CustomerInvoicePaymentStatus,
  CustomerReceiptAllocation,
  CustomerReceiptReversal,
  CustomerStatementEntry
} from '@shared/ipc/contract'
import type { PaymentKind } from '@shared/payments'
import { Repository } from '../db/repository'

export interface CustomerReceiptRow {
  customerReceiptId: number
  receiptNumber: string
  customerId: number
  customerName: string
  receivedAt: number
  paymentMethodId: number
  methodName: string
  methodKind: PaymentKind
  amountMinor: number
  reference: string | null
  note: string | null
  recordedAt: number
  recordedByName: string
  allocatedMinor: number
  reversed: boolean
}

const RECEIPT_SELECT = `
  SELECT r.customer_receipt_id AS customerReceiptId, r.receipt_number AS receiptNumber,
         r.customer_id AS customerId, c.name AS customerName, r.received_at AS receivedAt,
         r.payment_method_id AS paymentMethodId, m.name AS methodName, m.kind AS methodKind,
         r.amount_minor AS amountMinor, r.reference, r.note,
         r.recorded_at AS recordedAt, u.display_name AS recordedByName,
         (SELECT coalesce(sum(a.amount_minor), 0) FROM customer_receipt_allocations a
          WHERE a.customer_receipt_id = r.customer_receipt_id) AS allocatedMinor,
         EXISTS (SELECT 1 FROM customer_credit_entries x
                 WHERE x.reverses_customer_receipt_id = r.customer_receipt_id) AS reversed
  FROM customer_receipts r
  JOIN customers c ON c.customer_id = r.customer_id
  JOIN payment_methods m ON m.payment_method_id = r.payment_method_id
  JOIN users u ON u.user_id = r.recorded_by_user_id`

function toReceipt(
  row: Omit<CustomerReceiptRow, 'reversed'> & { reversed: number }
): CustomerReceiptRow {
  return { ...row, reversed: row.reversed === 1 }
}

export interface CustomerOpeningBalanceRow {
  customerCreditEntryId: number
  customerId: number
  amountMinor: number
  occurredAt: number
  recordedAt: number
  recordedByName: string
}

/**
 * The customer account (M17-04 onwards): entries the store adds by hand to
 * what a customer owes. Balances are never written; they are read from the
 * views in migration 0010 (docs/ledgers.md §13).
 */
export class CustomerLedgerRepository extends Repository {
  /** The customer's opening balance, unless it has been reversed. */
  findOpeningBalance(customerId: number): CustomerOpeningBalanceRow | null {
    return (
      this.db.get<CustomerOpeningBalanceRow>(
        `SELECT e.customer_credit_entry_id AS customerCreditEntryId, e.customer_id AS customerId,
                e.amount_minor AS amountMinor, e.occurred_at AS occurredAt,
                e.recorded_at AS recordedAt, u.display_name AS recordedByName
         FROM customer_credit_entries e
         JOIN users u ON u.user_id = e.recorded_by_user_id
         WHERE e.customer_id = ? AND e.kind = 'opening'
           AND NOT EXISTS (SELECT 1 FROM customer_credit_entries r
                           WHERE r.reverses_customer_credit_entry_id = e.customer_credit_entry_id)`,
        [customerId]
      ) ?? null
    )
  }

  insertOpeningBalance(entry: {
    customerId: number
    amountMinor: number
    occurredAt: number
    userId: number
  }): number {
    return this.insert('customer_credit_entries', {
      customer_id: entry.customerId,
      kind: 'opening',
      occurred_at: entry.occurredAt,
      amount_minor: entry.amountMinor,
      recorded_by_user_id: entry.userId,
      recorded_at: this.now()
    })
  }

  /** Undo an entry. The reversal's amount is derived from the entry it names. */
  insertEntryReversal(reversal: {
    customerId: number
    customerCreditEntryId: number
    reason: string
    userId: number
    approvedByUserId: number | null
  }): number {
    const now = this.now()
    return this.insert('customer_credit_entries', {
      customer_id: reversal.customerId,
      kind: 'reversal',
      occurred_at: now,
      reason: reversal.reason,
      reverses_customer_credit_entry_id: reversal.customerCreditEntryId,
      recorded_by_user_id: reversal.userId,
      approved_by_user_id: reversal.approvedByUserId,
      recorded_at: now
    })
  }

  /** What the customer owes now; negative when the store holds credit for them. */
  balance(customerId: number): number {
    return (
      this.db.get<{ balance: number }>(
        // The entries view, not v_customer_balances: that one groups every customer,
        // while this lets the database use each table's customer index (M30-14).
        'SELECT coalesce(sum(amount_minor), 0) AS balance FROM v_customer_ledger_entries WHERE customer_id = ?',
        [customerId]
      )?.balance ?? 0
    )
  }

  // ---- Repayments (M17-09) -------------------------------------------------

  findReceipt(customerReceiptId: number): CustomerReceiptRow | null {
    const row = this.db.get<Parameters<typeof toReceipt>[0]>(
      `${RECEIPT_SELECT} WHERE r.customer_receipt_id = ?`,
      [customerReceiptId]
    )
    return row ? toReceipt(row) : null
  }

  findReceiptIdByRequestKey(requestKey: string): number | null {
    return (
      this.db.get<{ id: number }>(
        'SELECT customer_receipt_id AS id FROM customer_receipts WHERE request_key = ?',
        [requestKey]
      )?.id ?? null
    )
  }

  /** A customer's repayments, newest first. */
  listReceipts(
    customerId: number,
    page: { limit: number; offset: number }
  ): { items: CustomerReceiptRow[]; total: number } {
    const total =
      this.db.get<{ n: number }>(
        'SELECT count(*) AS n FROM customer_receipts WHERE customer_id = ?',
        [customerId]
      )?.n ?? 0
    const rows = this.db.all<Parameters<typeof toReceipt>[0]>(
      `${RECEIPT_SELECT} WHERE r.customer_id = ?
       ORDER BY r.received_at DESC, r.customer_receipt_id DESC
       LIMIT ? OFFSET ?`,
      [customerId, page.limit, page.offset]
    )
    return { items: rows.map(toReceipt), total }
  }

  insertReceipt(receipt: {
    requestKey: string
    customerId: number
    receivedAt: number
    paymentMethodId: number
    amountMinor: number
    reference: string | null
    note: string | null
    userId: number
  }): number {
    const receiptNumber = this.nextDocumentNumber(
      'customer_receipt',
      (candidate) =>
        this.db.get('SELECT 1 FROM customer_receipts WHERE receipt_number = ?', [candidate]) !==
        undefined
    )
    return this.insert('customer_receipts', {
      receipt_number: receiptNumber,
      request_key: receipt.requestKey,
      customer_id: receipt.customerId,
      received_at: receipt.receivedAt,
      payment_method_id: receipt.paymentMethodId,
      amount_minor: receipt.amountMinor,
      reference: receipt.reference,
      note: receipt.note,
      recorded_by_user_id: receipt.userId,
      recorded_at: this.now()
    })
  }

  // ---- Invoices and allocations (M17-10) -----------------------------------

  /** A customer's credit invoices, oldest first: what is still owed on each. */
  listInvoices(customerId: number, outstandingOnly: boolean): Omit<CustomerInvoice, 'overdue'>[] {
    return this.db.all<
      Omit<CustomerInvoice, 'overdue' | 'paymentStatus'> & {
        paymentStatus: CustomerInvoicePaymentStatus
      }
    >(
      `SELECT sale_id AS saleId, invoice_number AS invoiceNumber, completed_at AS completedAt,
              charged_minor AS chargedMinor, returned_minor AS returnedMinor,
              allocated_minor AS paidMinor, outstanding_minor AS outstandingMinor,
              payment_status AS paymentStatus,
              (SELECT s.payment_terms_days FROM sales s WHERE s.sale_id = v_customer_invoices.sale_id)
                AS paymentTermsDays
       FROM v_customer_invoices
       WHERE customer_id = ? ${outstandingOnly ? 'AND outstanding_minor > 0' : ''}
       ORDER BY completed_at, sale_id`,
      [customerId]
    )
  }

  findInvoice(saleId: number): (Omit<CustomerInvoice, 'overdue'> & { customerId: number }) | null {
    return (
      this.db.get<Omit<CustomerInvoice, 'overdue'> & { customerId: number }>(
        `SELECT sale_id AS saleId, invoice_number AS invoiceNumber, customer_id AS customerId,
                completed_at AS completedAt, charged_minor AS chargedMinor,
                returned_minor AS returnedMinor, allocated_minor AS paidMinor,
                outstanding_minor AS outstandingMinor, payment_status AS paymentStatus
         FROM v_customer_invoices WHERE sale_id = ?`,
        [saleId]
      ) ?? null
    )
  }

  /** The invoices a repayment is set against, in the order they were set. */
  listAllocations(customerReceiptId: number): CustomerReceiptAllocation[] {
    return this.db.all<CustomerReceiptAllocation>(
      `SELECT a.sale_id AS saleId, s.invoice_number AS invoiceNumber, a.amount_minor AS amountMinor
       FROM customer_receipt_allocations a
       JOIN sales s ON s.sale_id = a.sale_id
       WHERE a.customer_receipt_id = ?
       ORDER BY a.customer_receipt_allocation_id`,
      [customerReceiptId]
    )
  }

  /** Allocations can be removed and added, never edited (migration 0010). */
  deleteAllocations(customerReceiptId: number): void {
    this.db.run('DELETE FROM customer_receipt_allocations WHERE customer_receipt_id = ?', [
      customerReceiptId
    ])
  }

  insertAllocation(allocation: {
    customerReceiptId: number
    saleId: number
    amountMinor: number
    userId: number
  }): number {
    return this.insert('customer_receipt_allocations', {
      customer_receipt_id: allocation.customerReceiptId,
      sale_id: allocation.saleId,
      amount_minor: allocation.amountMinor,
      allocated_by_user_id: allocation.userId,
      allocated_at: this.now()
    })
  }

  // ---- Reversals (M17-11) --------------------------------------------------

  findReceiptReversal(customerReceiptId: number): CustomerReceiptReversal | null {
    return (
      this.db.get<CustomerReceiptReversal>(
        `SELECT r.occurred_at AS reversedAt, r.reason, u.display_name AS reversedByName,
                a.display_name AS approvedByName
         FROM customer_credit_entries r
         JOIN users u ON u.user_id = r.recorded_by_user_id
         LEFT JOIN users a ON a.user_id = r.approved_by_user_id
         WHERE r.reverses_customer_receipt_id = ?`,
        [customerReceiptId]
      ) ?? null
    )
  }

  /** The reversal's amount is the repayment's, worked out by the ledger view. */
  insertReceiptReversal(reversal: {
    customerId: number
    customerReceiptId: number
    reason: string
    userId: number
    approvedByUserId: number | null
  }): number {
    const now = this.now()
    return this.insert('customer_credit_entries', {
      customer_id: reversal.customerId,
      kind: 'reversal',
      occurred_at: now,
      reason: reversal.reason,
      reverses_customer_receipt_id: reversal.customerReceiptId,
      recorded_by_user_id: reversal.userId,
      approved_by_user_id: reversal.approvedByUserId,
      recorded_at: now
    })
  }

  // ---- Statement (M17-13) --------------------------------------------------

  /** What the customer owed just before `before` (epoch ms). */
  balanceBefore(customerId: number, before: number): number {
    return (
      this.db.get<{ balance: number }>(
        `SELECT coalesce(sum(amount_minor), 0) AS balance FROM v_customer_ledger_entries
         WHERE customer_id = ? AND occurred_at < ?`,
        [customerId, before]
      )?.balance ?? 0
    )
  }

  /**
   * The account lines from `from` (inclusive, or the first entry when null) up
   * to `until` (exclusive), in statement order, with the running balance over
   * all of the customer's entries.
   */
  statementEntries(
    customerId: number,
    from: number | null,
    until: number
  ): Omit<CustomerStatementEntry, 'date'>[] {
    const rows = this.db.all<
      Omit<CustomerStatementEntry, 'date' | 'reversed'> & { reversed: number }
    >(
      `SELECT l.source_table || ':' || l.source_id AS key,
              l.entry_type AS kind, l.component AS "of", l.occurred_at AS occurredAt,
              l.document_number AS documentNumber,
              CASE WHEN l.source_table IN ('sales', 'sale_voids') THEN l.source_id
                   WHEN l.source_table = 'sale_returns' THEN rt.sale_id END AS saleId,
              coalesce(r.customer_receipt_id, e.reverses_customer_receipt_id) AS customerReceiptId,
              m.name AS methodName, r.reference,
              coalesce(e.reason, r.note) AS note,
              EXISTS (
                SELECT 1 FROM customer_credit_entries x
                WHERE (l.source_table = 'customer_receipts'
                       AND x.reverses_customer_receipt_id = l.source_id)
                   OR (l.source_table = 'customer_credit_entries'
                       AND x.reverses_customer_credit_entry_id = l.source_id)
              ) AS reversed,
              l.amount_minor AS amountMinor, l.balance_minor AS balanceMinor
       FROM v_customer_ledger l
       LEFT JOIN customer_receipts r
         ON l.source_table = 'customer_receipts' AND r.customer_receipt_id = l.source_id
       LEFT JOIN payment_methods m ON m.payment_method_id = r.payment_method_id
       LEFT JOIN sale_returns rt
         ON l.source_table = 'sale_returns' AND rt.sale_return_id = l.source_id
       LEFT JOIN customer_credit_entries e
         ON l.source_table = 'customer_credit_entries' AND e.customer_credit_entry_id = l.source_id
       WHERE l.customer_id = ? AND l.occurred_at >= ? AND l.occurred_at < ?
       ORDER BY l.occurred_at, l.entry_type IN ('reversal', 'void'), l.source_table, l.source_id`,
      [customerId, from ?? Number.MIN_SAFE_INTEGER, until]
    )
    return rows.map((row) => ({ ...row, reversed: row.reversed === 1 }))
  }
}
