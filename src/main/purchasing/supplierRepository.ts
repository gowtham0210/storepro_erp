import type {
  SupplierInput,
  SupplierListFilter,
  SupplierListItem,
  SupplierListPage,
  SupplierSummary
} from '@shared/ipc/contract'
import type { SQLInputValue } from 'node:sqlite'
import { Repository } from '../db/repository'
import { likePattern } from '../db/search'

export const DEFAULT_SUPPLIER_PAGE_SIZE = 50

interface SupplierRow {
  supplier_id: number
  name: string
  contact_person: string | null
  phone: string | null
  email: string | null
  address: string | null
  tax_registration_number: string | null
  payment_terms_days: number | null
  archived_at: number | null
  document_count: number
}

const DOCUMENT_COUNT = `(
  (SELECT count(*) FROM purchase_orders x WHERE x.supplier_id = s.supplier_id) +
  (SELECT count(*) FROM goods_receipts x WHERE x.supplier_id = s.supplier_id)
)`

function toSupplier(row: SupplierRow): SupplierSummary {
  return {
    supplierId: row.supplier_id,
    name: row.name,
    contactPerson: row.contact_person,
    phone: row.phone,
    email: row.email,
    address: row.address,
    taxRegistrationNumber: row.tax_registration_number,
    paymentTermsDays: row.payment_terms_days,
    active: row.archived_at === null,
    documentCount: row.document_count
  }
}

/**
 * What the store owes each supplier (M15-17), read from the ledger views.
 * `?` is today's business date: bills due before it are overdue.
 */
const DUES = `
  coalesce((SELECT b.balance_minor FROM v_supplier_balances b
            WHERE b.supplier_id = s.supplier_id), 0) AS balance_minor,
  (SELECT coalesce(sum(v.outstanding_minor), 0) FROM v_supplier_bills v
   WHERE v.supplier_id = s.supplier_id AND v.payment_due_date < ?
     AND v.outstanding_minor > 0) AS overdue_minor`

/** Suppliers (M15-01). Archived, never deleted, so past purchases keep their supplier. */
export class SupplierRepository extends Repository {
  /** `today` is the store's business date, for working out what is overdue. */
  list(filter: SupplierListFilter, today: string): SupplierListPage {
    const where: string[] = []
    const params: SQLInputValue[] = []
    const status = filter.status ?? 'active'
    if (status === 'active') where.push('s.archived_at IS NULL')
    else if (status === 'archived') where.push('s.archived_at IS NOT NULL')

    const search = filter.search?.trim()
    if (search) {
      const pattern = likePattern(search)
      where.push(
        `(s.name LIKE ? ESCAPE '\\' OR s.contact_person LIKE ? ESCAPE '\\'
          OR s.phone LIKE ? ESCAPE '\\' OR s.tax_registration_number LIKE ? ESCAPE '\\')`
      )
      params.push(pattern, pattern, pattern, pattern)
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
    const duesSql =
      filter.dues === 'owed'
        ? 'WHERE balance_minor > 0'
        : filter.dues === 'overdue'
          ? 'WHERE overdue_minor > 0'
          : ''
    const listed = `
      WITH listed AS (
        SELECT s.*, ${DOCUMENT_COUNT} AS document_count, ${DUES}
        FROM suppliers s
        ${whereSql}
      )`

    const total =
      this.db.get<{ n: number }>(`${listed} SELECT count(*) AS n FROM listed ${duesSql}`, [
        today,
        ...params
      ])?.n ?? 0
    const rows = this.db.all<SupplierRow & { balance_minor: number; overdue_minor: number }>(
      `${listed}
       SELECT * FROM listed ${duesSql}
       ORDER BY name COLLATE NOCASE, supplier_id
       LIMIT ? OFFSET ?`,
      [today, ...params, filter.limit ?? DEFAULT_SUPPLIER_PAGE_SIZE, filter.offset ?? 0]
    )
    return {
      total,
      items: rows.map((row): SupplierListItem => ({
        ...toSupplier(row),
        balanceMinor: row.balance_minor,
        overdueMinor: row.overdue_minor
      }))
    }
  }

  find(supplierId: number): SupplierSummary | null {
    const row = this.db.get<SupplierRow>(
      `SELECT s.*, ${DOCUMENT_COUNT} AS document_count FROM suppliers s WHERE s.supplier_id = ?`,
      [supplierId]
    )
    return row ? toSupplier(row) : null
  }

  findByName(name: string): SupplierSummary | null {
    const row = this.db.get<SupplierRow>(
      `SELECT s.*, ${DOCUMENT_COUNT} AS document_count
       FROM suppliers s WHERE s.name = ? COLLATE NOCASE`,
      [name]
    )
    return row ? toSupplier(row) : null
  }

  create(input: SupplierInput): number {
    return this.insertWithTimestamps('suppliers', {
      name: input.name,
      contact_person: input.contactPerson,
      phone: input.phone,
      email: input.email,
      address: input.address,
      tax_registration_number: input.taxRegistrationNumber,
      payment_terms_days: input.paymentTermsDays ?? null
    })
  }

  updateDetails(supplierId: number, input: SupplierInput): void {
    this.update('suppliers', 'supplier_id', supplierId, {
      name: input.name,
      contact_person: input.contactPerson,
      phone: input.phone,
      email: input.email,
      address: input.address,
      tax_registration_number: input.taxRegistrationNumber,
      ...(input.paymentTermsDays === undefined
        ? {}
        : { payment_terms_days: input.paymentTermsDays })
    })
  }

  setActive(supplierId: number, active: boolean): void {
    if (active) {
      this.update('suppliers', 'supplier_id', supplierId, { archived_at: null })
    } else {
      this.archive('suppliers', 'supplier_id', supplierId)
    }
  }
}
