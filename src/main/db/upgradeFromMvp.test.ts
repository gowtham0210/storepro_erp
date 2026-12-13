import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it } from 'vitest'
import { recordStartupEvents } from '../audit/startupEvents'
import { createTestbed, OWNER } from '../auth/test/testbed'
import { createTestLogger, useTempDir } from '../test/helpers'
import { Database } from './database'
import {
  insertAdjustment,
  insertGoodsReceipt,
  insertProduct,
  insertReturn,
  insertSale,
  insertSupplier,
  insertVoid
} from './dev/builders'
import { openStoreDatabase } from './index'
import { checkIntegrity } from './integrity'
import { migrate } from './migrator'
import { migrations } from './migrations'
import { fixedClock } from './test/testDb'

/**
 * M30-11: a real MVP database (schema 7), with sales, purchases and returns, opened by Release 1.1.
 * Every 1.1 migration (8 to the latest) runs, a safety backup of the MVP file is made first, and no
 * existing figure changes: sales, refunds, stock, purchases, expenses, document numbers.
 */
describe('Upgrade from the MVP (M30-11)', () => {
  const getTempDir = useTempDir()

  const TABLES = [
    'sales',
    'sale_items',
    'sale_payments',
    'sale_voids',
    'sale_returns',
    'sale_return_items',
    'return_refunds',
    'goods_receipts',
    'goods_receipt_items',
    'stock_adjustments',
    'stock_adjustment_items',
    'expenses',
    'products',
    'product_variants',
    'customers',
    'suppliers',
    'users',
    'audit_logs',
    'payment_methods'
  ]

  /** The columns each table has at schema 7. 1.1 adds columns, which are not "existing figures". */
  const columnsAt7 = (db: Database): Record<string, string[]> =>
    Object.fromEntries(
      TABLES.map((table) => [
        table,
        db.all<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name)
      ])
    )

  /** The figures the MVP showed, read with queries and columns that exist at schema 7. */
  function mvpFigures(db: Database, columns: Record<string, string[]>): Record<string, unknown[]> {
    return {
      ...Object.fromEntries(
        TABLES.map((table) => [
          table,
          db.all(
            `SELECT ${columns[table]!.join(', ')} FROM ${table}
             ${table === 'payment_methods' ? "WHERE kind <> 'credit'" : ''} ORDER BY rowid`
          )
        ])
      ),
      saleTotals: db.all('SELECT * FROM v_sale_totals ORDER BY sale_id'),
      returnTotals: db.all('SELECT * FROM v_sale_return_totals ORDER BY sale_return_id'),
      movements: db.all(
        'SELECT movement_type, occurred_at, variant_id, quantity_delta_milli, document_number FROM v_inventory_movements ORDER BY occurred_at, source_table, source_id'
      )
    }
  }

  it('runs every 1.1 migration, makes a safety backup first, and changes no existing figure', async () => {
    const userData = getTempDir()
    const dbPath = join(userData, 'data', 'storepro.db')
    const backupDir = join(userData, 'backups')
    mkdirSync(dirname(dbPath), { recursive: true })

    // 1. The MVP's database: the store and its owner, then a month of trading written straight into
    //    the tables, because this schema is older than the 1.1 services.
    const mvp = Database.open(dbPath)
    migrate(mvp, migrations.slice(0, 7), {
      appVersion: '1.0.0',
      backupDir,
      clock: fixedClock,
      logger: createTestLogger()
    })
    const mvpBed = createTestbed(mvp)
    await mvpBed.storeService.completeSetup({
      store: { ...TEST_STORE, name: 'Kaveri Kirana' },
      administrator: OWNER
    })
    const user = mvpBed.actor().userId
    const gst5 = mvpBed.taxClasses.list().find((t) => t.name === 'GST 5%')!.taxClassId
    const gst18 = mvpBed.taxClasses.list().find((t) => t.name === 'GST 18%')!.taxClassId
    const rice = insertProduct(mvp, {
      name: 'Ponni Rice 5 kg',
      taxClassId: gst5,
      variants: [{ sku: 'RICE-5KG', priceMinor: 320_00, unitCode: 'pcs' }]
    }).variantIds[0]!
    const soap = insertProduct(mvp, {
      name: 'Neem Soap',
      taxClassId: gst18,
      variants: [{ sku: 'SOAP-100', priceMinor: 45_00, unitCode: 'pcs' }]
    }).variantIds[0]!
    const anand = insertSupplier(mvp, 'Anand Wholesale')
    insertSupplier(mvp, 'Sri Balaji Traders')
    mvp.run(
      "INSERT INTO customers (name, phone, created_at, updated_at) VALUES ('Meena Stores', '9840012345', 0, 0)"
    )
    const meena = mvp.get<{ id: number }>('SELECT max(customer_id) AS id FROM customers')!.id

    insertGoodsReceipt(mvp, {
      receiptNumber: 'GRN000001',
      supplierId: anand,
      userId: user,
      lines: [
        { variantId: rice, quantityMilli: 30_000, unitCostMinor: 280_00 },
        { variantId: soap, quantityMilli: 100_000, unitCostMinor: 30_00 }
      ]
    })
    insertGoodsReceipt(mvp, {
      receiptNumber: 'GRN000002',
      supplierId: anand,
      userId: user,
      post: false,
      lines: [{ variantId: rice, quantityMilli: 10_000, unitCostMinor: 290_00 }]
    })
    insertAdjustment(mvp, {
      adjustmentNumber: 'ADJ000001',
      reasonCode: 'damage',
      userId: user,
      lines: [{ variantId: soap, quantityDeltaMilli: -2_000 }]
    })
    const sales = [0, 1, 2, 3].map((n) =>
      insertSale(mvp, {
        invoiceNumber: `INV00000${n + 1}`,
        cashierId: user,
        ...(n % 2 === 0 ? { customerId: meena } : {}),
        completedAt: Date.UTC(2026, 9, 10 + n, 5, 0),
        lines: [
          { variantId: rice, quantityMilli: (n + 1) * 1_000, unitPriceMinor: 320_00 },
          { variantId: soap, quantityMilli: 2_000, unitPriceMinor: 45_00, discountMinor: 500 }
        ],
        payments: [
          { methodCode: n % 2 === 0 ? 'cash' : 'upi', amountMinor: (n + 1) * 320_00 + 8_500 }
        ]
      })
    )
    insertVoid(mvp, sales[3]!.saleId, user)
    insertReturn(mvp, {
      returnNumber: 'CN000001',
      saleId: sales[1]!.saleId,
      userId: user,
      items: [
        { saleItemId: sales[1]!.saleItemIds[0]!, quantityMilli: 1_000, creditAmountMinor: 320_00 }
      ],
      refunds: [{ methodCode: 'cash', amountMinor: 320_00 }]
    })
    mvp.run(
      `INSERT INTO expenses (expense_category_id, expense_date, amount_minor, payment_method_id,
         recorded_by_user_id, recorded_at, updated_at)
       SELECT (SELECT min(expense_category_id) FROM expense_categories), '2026-10-12', 12_000,
              payment_method_id, ?, 0, 0 FROM payment_methods WHERE method_code = 'cash'`,
      [user]
    )
    mvp.run("UPDATE document_sequences SET next_number = 5 WHERE document_type = 'sale'")
    const columns = columnsAt7(mvp)
    const before = mvpFigures(mvp, columns)
    const sequencesBefore = mvp.all<{ document_type: string }>(
      'SELECT * FROM document_sequences ORDER BY document_type'
    )
    expect(before.saleTotals).toHaveLength(4)
    expect(before.sale_voids).toHaveLength(1)
    expect(before.sale_returns).toHaveLength(1)
    mvp.close()

    // 2. Release 1.1 opens it, the way the app does at start-up.
    const { db, migration } = openStoreDatabase({
      path: dbPath,
      backupDir,
      appVersion: '1.1.0',
      verifyIntegrity: true,
      clock: fixedClock,
      logger: createTestLogger()
    })
    try {
      expect(migration.fromVersion).toBe(7)
      expect(migration.toVersion).toBe(migrations.at(-1)!.version)
      expect(migration.applied).toEqual(migrations.slice(7).map((m) => m.version))

      // The safety backup was made first, and is the MVP database: schema 7, same sales, usable
      // to go back to the MVP.
      expect(migration.backupPath).toBeTruthy()
      expect(migration.backupPath).toContain('pre-migration-v7-to-v')
      expect(existsSync(migration.backupPath!)).toBe(true)
      const safety = Database.open(migration.backupPath!)
      try {
        expect(safety.get('SELECT max(version) AS v FROM schema_migrations')).toEqual({ v: 7 })
        expect(mvpFigures(safety, columns)).toEqual(before)
        expect(safety.get('SELECT count(*) AS n FROM sales')).toEqual({ n: 4 })
        expect(checkIntegrity(safety, 'full').ok).toBe(true)
      } finally {
        safety.close()
      }

      // No existing figure changed. The audit log gains the upgrade entry later, at start-up, and
      // nothing is rewritten.
      expect(mvpFigures(db, columns)).toEqual(before)

      // Document numbers carry on; the numbers 1.1 adds start at 1.
      const sequences = db.all<{ document_type: string; next_number: number }>(
        'SELECT * FROM document_sequences ORDER BY document_type'
      )
      const added = (type: string) =>
        /^(supplier_|customer_|purchase_return|warranty_claim|estimate|sale_order|delivery_challan)/.test(
          type
        )
      expect(sequences.filter((s) => !added(s.document_type))).toEqual(sequencesBefore)
      expect(
        sequences.filter((s) => added(s.document_type)).every((s) => s.next_number === 1)
      ).toBe(true)

      // The one payment method 1.1 adds is "on account"; the MVP's own methods are untouched.
      expect(db.get("SELECT count(*) AS n FROM payment_methods WHERE kind = 'credit'")).toEqual({
        n: 1
      })

      // What 1.1 adds starts empty, or with its fixed defaults.
      for (const table of [
        'customer_receipts',
        'customer_credit_entries',
        'supplier_payments',
        'supplier_credit_notes',
        'supplier_ledger_entries',
        'offers',
        'exchanges'
      ]) {
        expect(db.get(`SELECT count(*) AS n FROM ${table}`)).toEqual({ n: 0 })
      }
      expect(db.get('SELECT name FROM price_lists')).toEqual({ name: 'Standard' })
      expect(db.get('SELECT count(*) AS n FROM price_list_items')).toEqual({ n: 0 })

      // Nobody owes anything yet; the store owes Anand for the posted bill only (not the draft).
      expect(db.all('SELECT customer_id, balance_minor FROM v_customer_balances')).toEqual([
        { customer_id: meena, balance_minor: 0 }
      ])
      expect(
        db.get('SELECT balance_minor FROM v_supplier_balances WHERE supplier_id = ?', [anand])
      ).toEqual({ balance_minor: 30 * 280_00 + 100 * 30_00 })

      // The 1.1 reports read the MVP's sales to the same money, and the owner can carry on selling.
      recordStartupEvents(createTestbed(db).auditLog, {
        migration,
        integrity: null,
        startup: { recoveredFromUncleanShutdown: false, previousSessionStartedAt: null }
      })
      const bed = createTestbed(db)
      await bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
      const actor = bed.actor()
      expect(bed.audit().some((e) => e.action === 'system.database_upgraded')).toBe(true)
      const range = { from: '2026-10-01', to: '2026-10-31' }
      const summary = bed.reportService.sales(actor, range).summary
      const live = (before.saleTotals ?? []).filter(
        (row) => (row as { is_voided: number }).is_voided === 0
      ) as { grand_total_minor: number }[]
      expect(summary.billedMinor).toBe(live.reduce((sum, row) => sum + row.grand_total_minor, 0))
      expect(summary.billCount).toBe(live.length)
      expect(summary.refundsMinor).toBe(320_00)
      expect(summary.voidedCount).toBe(1)
      expect(bed.reportService.payables(actor).totalOwedMinor).toBe(30 * 280_00 + 100 * 30_00)
      expect(bed.reportService.receivables(actor).totalOwedMinor).toBe(0)

      const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
      const next = bed.salesService.checkout(actor, {
        checkoutKey: 'after-upgrade',
        lines: [{ variantId: soap, quantityMilli: 1_000, unitPriceMinor: 45_00 }],
        payments: [{ paymentMethodId: cash, amountMinor: 45_00 }]
      })
      expect(next.invoiceNumber).toBe('INV000005')

      expect(checkIntegrity(db, 'full').ok).toBe(true)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
    } finally {
      db.close()
    }
  })
})
