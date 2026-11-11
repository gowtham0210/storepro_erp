import { Repository } from '../db/repository'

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
        'SELECT balance_minor AS balance FROM v_customer_balances WHERE customer_id = ?',
        [customerId]
      )?.balance ?? 0
    )
  }
}
