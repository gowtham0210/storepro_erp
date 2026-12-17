import type { Database } from './database'

export type IntegrityMode = 'quick' | 'full'

export interface ForeignKeyViolation {
  table: string
  rowid: number | null
  parent: string
}

export interface IntegrityReport {
  ok: boolean
  mode: IntegrityMode
  /** Problems reported by SQLite's own page/index checks. */
  storageProblems: string[]
  foreignKeyViolations: ForeignKeyViolation[]
  /** Business invariants the schema cannot express as constraints. */
  consistencyViolations: { check: string; count: number }[]
  durationMs: number
}

/**
 * Invariants that hold across rows and are kept by the application services
 * (checkout, returns) rather than by constraints. Each query counts violating rows.
 */
const CONSISTENCY_CHECKS: readonly {
  name: string
  sql: string
  /** A table the check reads. The check is skipped on a database from before it existed (it is checked at start-up, before upgrading). */
  requiresTable?: string
}[] = [
  {
    name: 'sale_without_items',
    sql: `SELECT count(*) AS n FROM sales s
          WHERE NOT EXISTS (SELECT 1 FROM sale_items i WHERE i.sale_id = s.sale_id)`
  },
  {
    name: 'sale_payments_do_not_match_total',
    sql: `SELECT count(*) AS n FROM v_sale_totals WHERE paid_minor <> grand_total_minor`
  },
  {
    name: 'return_without_items',
    sql: `SELECT count(*) AS n FROM sale_returns r
          WHERE NOT EXISTS (SELECT 1 FROM sale_return_items i WHERE i.sale_return_id = r.sale_return_id)`
  },
  {
    name: 'refunds_exceed_amount_due',
    sql: `SELECT count(*) AS n FROM v_sale_return_totals WHERE refunded_minor > refund_due_minor`
  },
  {
    name: 'no_invoice_return_without_items',
    requiresTable: 'no_invoice_returns',
    sql: `SELECT count(*) AS n FROM no_invoice_returns r
          WHERE NOT EXISTS (SELECT 1 FROM no_invoice_return_items i
                            WHERE i.no_invoice_return_id = r.no_invoice_return_id)`
  },
  {
    name: 'no_invoice_refunds_do_not_match_credit',
    requiresTable: 'no_invoice_returns',
    sql: `SELECT count(*) AS n FROM v_no_invoice_return_totals WHERE refunded_minor <> refund_due_minor`
  },
  {
    name: 'returned_quantity_exceeds_sold',
    sql: `SELECT count(*) AS n FROM sale_items si
          WHERE (SELECT coalesce(sum(quantity_milli), 0) FROM sale_return_items r
                 WHERE r.sale_item_id = si.sale_item_id) > si.quantity_milli`
  },
  {
    name: 'stock_adjustment_without_items',
    sql: `SELECT count(*) AS n FROM stock_adjustments a
          WHERE NOT EXISTS (SELECT 1 FROM stock_adjustment_items i
                            WHERE i.stock_adjustment_id = a.stock_adjustment_id)`
  },
  {
    name: 'stock_on_hand_mismatch',
    sql: `SELECT count(*) AS n FROM v_stock_on_hand s
          WHERE s.on_hand_milli <> (
            SELECT coalesce(sum(m.quantity_delta_milli), 0)
            FROM v_inventory_movements m WHERE m.variant_id = s.variant_id
          )`
  },
  {
    name: 'linked_pack_has_own_stock',
    requiresTable: 'pack_links',
    sql: `SELECT count(*) AS n
          FROM pack_links l
          JOIN (
            SELECT variant_id, sum(quantity_delta_milli) AS own_milli
            FROM v_inventory_movements
            GROUP BY variant_id
          ) m ON m.variant_id = l.variant_id
          WHERE m.own_milli <> 0`
  }
]

/**
 * Check the database. `quick` (run at startup after an unclean shutdown) skips
 * the slow index-content verification; `full` is for maintenance and backups.
 */
export function checkIntegrity(db: Database, mode: IntegrityMode): IntegrityReport {
  const started = Date.now()
  const pragma = mode === 'quick' ? 'quick_check' : 'integrity_check'
  const storageProblems = db
    .all<Record<string, string>>(`PRAGMA ${pragma}(100)`)
    .map((row) => Object.values(row)[0] ?? '')
    .filter((message) => message !== 'ok')

  if (mode === 'full') {
    try {
      db.exec(`INSERT INTO variant_search (variant_search) VALUES ('integrity-check')`)
    } catch (error) {
      storageProblems.push(`variant_search: ${String(error)}`)
    }
  }

  const foreignKeyViolations = db
    .all<{ table: string; rowid: number | null; parent: string }>('PRAGMA foreign_key_check')
    .map(({ table, rowid, parent }) => ({ table, rowid, parent }))

  // Business checks need a readable schema; skip them if storage is damaged.
  const consistencyViolations =
    storageProblems.length > 0
      ? []
      : CONSISTENCY_CHECKS.filter(
          ({ requiresTable }) =>
            requiresTable === undefined ||
            db.get("SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = ?", [
              requiresTable
            ]) !== undefined
        )
          .map(({ name, sql }) => ({
            check: name,
            count: db.get<{ n: number }>(sql)?.n ?? 0
          }))
          .filter(({ count }) => count > 0)

  return {
    ok:
      storageProblems.length === 0 &&
      foreignKeyViolations.length === 0 &&
      consistencyViolations.length === 0,
    mode,
    storageProblems,
    foreignKeyViolations,
    consistencyViolations,
    durationMs: Date.now() - started
  }
}
