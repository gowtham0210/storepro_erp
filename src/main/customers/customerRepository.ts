import type {
  CustomerInput,
  CustomerListFilter,
  CustomerListItem,
  CustomerListPage,
  CustomerPurchase,
  CustomerPurchasePage,
  CustomerSummary
} from '@shared/ipc/contract'
import type { SQLInputValue } from 'node:sqlite'
import { Repository } from '../db/repository'
import { likePattern } from '../db/search'

export const DEFAULT_CUSTOMER_PAGE_SIZE = 50

interface CustomerRow {
  customer_id: number
  name: string
  phone: string | null
  email: string | null
  address: string | null
  tax_registration_number: string | null
  state_code: string | null
  shipping_address: string | null
  payment_terms_days?: number | null
  archived_at: number | null
  allow_credit: number
  credit_limit_minor: number | null
  sale_count: number
  last_purchase_at: number | null
  price_list_id: number | null
  price_list_name: string | null
}

/** Takes three parameters: the store's cut-off instant and the store's overdue days, twice (M11-17). */
const OVERDUE_BY_TERMS = (invoice: string): string =>
  `${invoice}.completed_at < ? + (? - coalesce((SELECT s.payment_terms_days FROM sales s WHERE s.sale_id = ${invoice}.sale_id), ?)) * 86400000`

const NOT_VOIDED = `NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id)`

const CUSTOMER_SELECT = `SELECT c.*,
  (SELECT l.name FROM price_lists l WHERE l.price_list_id = c.price_list_id) AS price_list_name,
  (SELECT count(*) FROM sales s WHERE s.customer_id = c.customer_id AND ${NOT_VOIDED}) AS sale_count,
  (SELECT max(s.completed_at) FROM sales s
   WHERE s.customer_id = c.customer_id AND ${NOT_VOIDED}) AS last_purchase_at
  FROM customers c`

function toCustomer(row: CustomerRow): CustomerSummary {
  return {
    customerId: row.customer_id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    address: row.address,
    taxRegistrationNumber: row.tax_registration_number,
    stateCode: row.state_code,
    shippingAddress: row.shipping_address,
    paymentTermsDays: row.payment_terms_days ?? null,
    active: row.archived_at === null,
    allowCredit: row.allow_credit === 1,
    creditLimitMinor: row.credit_limit_minor,
    saleCount: row.sale_count,
    lastPurchaseAt: row.last_purchase_at,
    priceListId: row.price_list_id,
    priceListName: row.price_list_name
  }
}

/** Customers (M17-01). Archived, never deleted, so past sales keep their customer. */
export class CustomerRepository extends Repository {
  /**
   * `overdueBefore`: invoices completed before this instant are overdue (M17-14), counting the store's
   * `storeDays`. An invoice with its own payment terms (M11-17) is overdue that many days after it was
   * made instead: its cut-off moves by the difference in days.
   */
  list(filter: CustomerListFilter, overdueBefore: number, storeDays: number): CustomerListPage {
    const where: string[] = []
    const params: SQLInputValue[] = []
    const status = filter.status ?? 'active'
    if (status === 'active') where.push('c.archived_at IS NULL')
    else if (status === 'archived') where.push('c.archived_at IS NOT NULL')

    const search = filter.search?.trim()
    if (search) {
      const clauses = [
        `c.name LIKE ? ESCAPE '\\'`,
        `c.email LIKE ? ESCAPE '\\'`,
        `c.tax_registration_number LIKE ? ESCAPE '\\'`
      ]
      params.push(likePattern(search), likePattern(search), likePattern(search))
      // Phones are stored without spaces or dashes, so match what was typed the same way.
      const digits = search.replace(/[\s\-().]/g, '')
      if (/^\+?\d+$/.test(digits)) {
        clauses.push(`c.phone LIKE ? ESCAPE '\\'`)
        params.push(likePattern(digits))
      }
      where.push(`(${clauses.join(' OR ')})`)
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''

    // M17-14: what each owes, and how much of it is on overdue invoices.
    const duesSql =
      filter.dues === 'owes'
        ? 'WHERE balance_minor > 0'
        : filter.dues === 'overdue'
          ? 'WHERE overdue_minor > 0'
          : ''
    type Row = CustomerRow & { balance_minor: number; overdue_minor: number }
    let total: number
    let rows: Row[]
    if (duesSql === '') {
      // M30-14: pick the page first, then work out each of those customers' figures one at a
      // time. (Done inside one query, the database builds the whole ledger for every search.)
      total =
        this.db.get<{ n: number }>(`SELECT count(*) AS n FROM customers c ${whereSql}`, params)
          ?.n ?? 0
      const page = this.db.all<CustomerRow>(
        `${CUSTOMER_SELECT} ${whereSql}
         ORDER BY c.name COLLATE NOCASE, c.customer_id LIMIT ? OFFSET ?`,
        [...params, filter.limit ?? DEFAULT_CUSTOMER_PAGE_SIZE, filter.offset ?? 0]
      )
      rows = page.map((row) => ({
        ...row,
        balance_minor:
          this.db.get<{ n: number }>(
            'SELECT coalesce(sum(amount_minor), 0) AS n FROM v_customer_ledger_entries WHERE customer_id = ?',
            [row.customer_id]
          )?.n ?? 0,
        overdue_minor:
          this.db.get<{ n: number }>(
            `SELECT coalesce(sum(outstanding_minor), 0) AS n FROM v_customer_invoices
             WHERE customer_id = ? AND ${OVERDUE_BY_TERMS('v_customer_invoices')} AND outstanding_minor > 0`,
            [row.customer_id, overdueBefore, storeDays, storeDays]
          )?.n ?? 0
      }))
    } else {
      // The "owes" and "overdue" filters need the figures for every customer first.
      const listed = `
        WITH listed AS (
          ${CUSTOMER_SELECT.replace(
            'FROM customers c',
            `, coalesce((SELECT b.balance_minor FROM v_customer_balances b
                         WHERE b.customer_id = c.customer_id), 0) AS balance_minor,
               (SELECT coalesce(sum(i.outstanding_minor), 0) FROM v_customer_invoices i
                WHERE i.customer_id = c.customer_id AND ${OVERDUE_BY_TERMS('i')}
                  AND i.outstanding_minor > 0) AS overdue_minor
             FROM customers c`
          )}
          ${whereSql}
        )`
      total =
        this.db.get<{ n: number }>(`${listed} SELECT count(*) AS n FROM listed ${duesSql}`, [
          overdueBefore,
          storeDays,
          storeDays,
          ...params
        ])?.n ?? 0
      rows = this.db.all<Row>(
        `${listed}
         SELECT * FROM listed ${duesSql}
         ORDER BY name COLLATE NOCASE, customer_id
         LIMIT ? OFFSET ?`,
        [
          overdueBefore,
          storeDays,
          storeDays,
          ...params,
          filter.limit ?? DEFAULT_CUSTOMER_PAGE_SIZE,
          filter.offset ?? 0
        ]
      )
    }
    return {
      total,
      items: rows.map((row): CustomerListItem => ({
        ...toCustomer(row),
        balanceMinor: row.balance_minor,
        overdueMinor: row.overdue_minor
      }))
    }
  }

  find(customerId: number): CustomerSummary | null {
    const row = this.db.get<CustomerRow>(`${CUSTOMER_SELECT} WHERE c.customer_id = ?`, [customerId])
    return row ? toCustomer(row) : null
  }

  findByPhone(phone: string): CustomerSummary | null {
    const row = this.db.get<CustomerRow>(`${CUSTOMER_SELECT} WHERE c.phone = ?`, [phone])
    return row ? toCustomer(row) : null
  }

  create(input: CustomerInput): number {
    return this.insertWithTimestamps('customers', {
      name: input.name,
      phone: input.phone,
      email: input.email,
      address: input.address,
      tax_registration_number: input.taxRegistrationNumber,
      state_code: input.stateCode ?? null,
      shipping_address: input.shippingAddress ?? null,
      ...(input.paymentTermsDays == null ? {} : { payment_terms_days: input.paymentTermsDays })
    })
  }

  updateDetails(customerId: number, input: CustomerInput): void {
    this.update('customers', 'customer_id', customerId, {
      name: input.name,
      phone: input.phone,
      email: input.email,
      address: input.address,
      tax_registration_number: input.taxRegistrationNumber,
      state_code: input.stateCode ?? null,
      shipping_address: input.shippingAddress ?? null,
      payment_terms_days: input.paymentTermsDays ?? null
    })
  }

  setActive(customerId: number, active: boolean): void {
    if (active) this.update('customers', 'customer_id', customerId, { archived_at: null })
    else this.archive('customers', 'customer_id', customerId)
  }

  /** M17-03: a customer's invoices, newest first, with what was refunded on each. */
  purchases(
    customerId: number,
    page: { offset?: number | undefined; limit?: number | undefined }
  ): Omit<CustomerPurchasePage, 'customerName'> {
    const returned = `(SELECT coalesce(sum(r.refund_due_minor), 0) FROM v_sale_return_totals r
                       WHERE r.sale_id = t.sale_id)`
    const totals = this.db.get<{ n: number; spent: number | null }>(
      `SELECT count(*) AS n,
              sum(CASE WHEN t.is_voided = 0 THEN t.grand_total_minor - ${returned} ELSE 0 END) AS spent
       FROM v_sale_totals t WHERE t.customer_id = ?`,
      [customerId]
    )
    const rows = this.db.all<{
      sale_id: number
      invoice_number: string
      completed_at: number
      line_count: number
      grand_total_minor: number
      returned_minor: number
      is_voided: number
    }>(
      `SELECT t.sale_id, t.invoice_number, t.completed_at, t.line_count, t.grand_total_minor,
              ${returned} AS returned_minor, t.is_voided
       FROM v_sale_totals t
       WHERE t.customer_id = ?
       ORDER BY t.completed_at DESC, t.sale_id DESC
       LIMIT ? OFFSET ?`,
      [customerId, page.limit ?? DEFAULT_CUSTOMER_PAGE_SIZE, page.offset ?? 0]
    )
    return {
      customerId,
      total: totals?.n ?? 0,
      totalSpentMinor: totals?.spent ?? 0,
      items: rows.map((row): CustomerPurchase => ({
        saleId: row.sale_id,
        invoiceNumber: row.invoice_number,
        completedAt: row.completed_at,
        lineCount: row.line_count,
        grandTotalMinor: row.grand_total_minor,
        returnedMinor: row.returned_minor,
        isVoided: row.is_voided === 1
      }))
    }
  }

  /** M17-05: whether the customer may buy on credit, and their own limit (null: the default). */
  setCredit(
    customerId: number,
    credit: { allowCredit: boolean; creditLimitMinor: number | null }
  ): void {
    this.update('customers', 'customer_id', customerId, {
      allow_credit: credit.allowCredit ? 1 : 0,
      credit_limit_minor: credit.creditLimitMinor
    })
  }

  /** M10-11: the customer's own price list, or null for Standard prices only. */
  setPriceList(customerId: number, priceListId: number | null): void {
    this.update('customers', 'customer_id', customerId, { price_list_id: priceListId })
  }

  /** M17-05: customers allowed credit who rely on the store-wide default limit. */
  countOnDefaultLimit(): number {
    return (
      this.db.get<{ n: number }>(
        `SELECT count(*) AS n FROM customers
         WHERE allow_credit = 1 AND credit_limit_minor IS NULL AND archived_at IS NULL`
      )?.n ?? 0
    )
  }
}
