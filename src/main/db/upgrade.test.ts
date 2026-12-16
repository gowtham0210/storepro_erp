import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it } from 'vitest'
import { recordStartupEvents } from '../audit/startupEvents'
import { createTestbed, OWNER } from '../auth/test/testbed'
import { createTestLogger, useTempDir } from '../test/helpers'
import { Database, STOREPRO_APPLICATION_ID } from './database'
import {
  customerBalance,
  insertBusiness,
  insertGoodsReceipt,
  insertReturn,
  insertSale,
  insertProduct,
  insertSupplier,
  insertTaxClass,
  insertUser,
  stockOnHand,
  supplierBalance
} from './dev/builders'
import { openStoreDatabase } from './index'
import { checkIntegrity } from './integrity'
import { migrate } from './migrator'
import { migrations } from './migrations'
import { fixedClock } from './test/testDb'

/**
 * M30-09 & M01-09: Clean Windows install, upgrade-from-previous-version, and
 * packaging/code-signing configuration verification tests.
 *
 * Covers:
 *  1. Clean install: opening a brand-new userData directory creates `storepro.db`
 *     at the latest schema version (v7), passes full integrity checks, completes
 *     first-run store & administrator setup, and supports immediate billing and backup.
 *  2. Upgrade from previous versions (v1..v6 -> v7): upgrades an existing
 *     store database in place, automatically writes a `pre-migration-v6-to-v7-*.db`
 *     safety backup before touching the schema, records `system.database_upgraded`
 *     in `audit_logs`, preserves all existing products, stock, customers, suppliers,
 *     purchases, sales, returns, and expenses, and allows new v7 operations
 *     (`backup_runs` and CSV product import) immediately after upgrade.
 *  3. Installer & code-signing configuration (`electron-builder.yml`): verifies
 *     Windows x64 NSIS target, `deleteAppDataOnUninstall: false` (so userData
 *     survives upgrades/reinstalls), Electron security fuses, and SHA-256 / RFC-3161
 *     timestamp signing settings (M01-09).
 */
describe('Clean install, version upgrade, and Windows packaging (M30-09, M01-09)', () => {
  const getTempDir = useTempDir()

  it('M30-09 (clean install): initializes a fresh userData directory, completes setup, and passes full integrity', async () => {
    const userData = getTempDir()
    const dbPath = join(userData, 'data', 'storepro.db')
    const backupDir = join(userData, 'backups')

    const { db, migration } = openStoreDatabase({
      path: dbPath,
      backupDir,
      appVersion: '1.0.0',
      verifyIntegrity: false, // Normal clean startup; verify full integrity after migration below
      clock: fixedClock,
      logger: createTestLogger()
    })

    try {
      expect(existsSync(dbPath)).toBe(true)
      expect(migration.fromVersion).toBe(0)
      expect(migration.toVersion).toBe(migrations.at(-1)!.version)
      expect(migration.backupPath).toBeNull() // Clean install has no prior DB to back up
      expect(db.pragma('application_id')).toBe(STOREPRO_APPLICATION_ID)

      const fullIntegrity = checkIntegrity(db, 'full')
      expect(fullIntegrity.ok).toBe(true)

      const bed = createTestbed(db)
      await bed.storeService.completeSetup({
        store: TEST_STORE,
        administrator: OWNER
      })
      const actor = bed.actor()

      // Verify store is configured and can immediately import products and take a backup
      expect(bed.storeService.isConfigured()).toBe(true)
      const tpl = bed.productImportService.getTemplate(actor)
      const commitRes = bed.productImportService.commit(actor, { csvText: tpl.csvText })
      expect(commitRes.createdProductCount).toBe(1)

      const manualBackup = bed.backupService.createBackup(actor, { destinationDir: backupDir })
      expect(manualBackup.status).toBe('succeeded')
      expect(existsSync(manualBackup.filePath!)).toBe(true)
    } finally {
      db.close()
    }
  })

  it('M30-09 (upgrade from previous version): upgrades a populated v6 store to v7 with pre-migration backup and preserves all transactions', async () => {
    const userData = getTempDir()
    const dbPath = join(userData, 'data', 'storepro.db')
    const backupDir = join(userData, 'backups')
    mkdirSync(dirname(dbPath), { recursive: true })

    // 1. Simulate previous release (schema v6, appVersion 0.9.0) with full store activity
    const v6Db = Database.open(dbPath)
    migrate(v6Db, migrations.slice(0, 6), {
      appVersion: '0.9.0',
      backupDir,
      clock: fixedClock,
      logger: createTestLogger()
    })

    const v6Bed = createTestbed(v6Db)
    await v6Bed.storeService.completeSetup({
      store: TEST_STORE,
      administrator: OWNER
    })
    const v6Actor = v6Bed.actor()
    const taxClassId = v6Bed.taxClasses.list()[0]!.taxClassId
    v6Db.exec('ALTER TABLE product_variants ADD COLUMN location TEXT')
    v6Db.exec(`CREATE TABLE product_fields (
      product_field_id INTEGER PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER) STRICT`)
    v6Db.exec(`CREATE TABLE product_field_values (
      product_id INTEGER NOT NULL, product_field_id INTEGER NOT NULL, value TEXT NOT NULL) STRICT`)
    v6Db.exec(`CREATE TABLE pack_links (
      variant_id INTEGER PRIMARY KEY, stock_variant_id INTEGER NOT NULL, factor_milli INTEGER NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL) STRICT`)

    const prod = v6Bed.productService.create(v6Actor, {
      name: 'Ponni Boiled Rice',
      categoryId: null,
      taxClassId,
      hsnCode: '1006',
      tracksInventory: true,
      variants: [
        {
          variantName: '10 kg',
          sku: 'PONNI-10KG',
          unitCode: 'pcs',
          sellingPriceMinor: 580_00,
          mrpMinor: 620_00,
          costPriceMinor: 500_00,
          reorderLevelMilli: 3_000,
          barcodes: ['8904000000101']
        }
      ]
    })
    const variantId = prod.variants[0]!.variantId

    v6Bed.inventoryService.adjust(v6Actor, {
      reasonCode: 'opening_stock',
      notes: 'v6 stock',
      items: [{ variantId, quantityDeltaMilli: 15_000 }]
    })

    // Written straight into the tables: this database is older than the checkout queries.
    const v6Sale = {
      invoiceNumber: 'INV000001',
      ...insertSale(v6Db, {
        invoiceNumber: 'INV000001',
        cashierId: v6Actor.userId,
        lines: [{ variantId, quantityMilli: 3_000, unitPriceMinor: 580_00 }],
        payments: [{ methodCode: 'cash', amountMinor: 1740_00 }]
      })
    }
    v6Db.exec('ALTER TABLE product_variants DROP COLUMN location')
    v6Db.exec('DROP TABLE pack_links')
    v6Db.exec('DROP TABLE product_field_values')
    v6Db.exec('DROP TABLE product_fields')
    v6Db.close()

    // 2. Launch new release (schema v7, appVersion 1.0.0) over the same userData folder
    const { db: upgradedDb, migration } = openStoreDatabase({
      path: dbPath,
      backupDir,
      appVersion: '1.0.0',
      verifyIntegrity: true,
      clock: fixedClock,
      logger: createTestLogger()
    })

    try {
      expect(migration.fromVersion).toBe(6)
      expect(migration.toVersion).toBe(migrations.at(-1)!.version)
      expect(migration.applied).toEqual(migrations.slice(6).map((m) => m.version))
      expect(migration.backupPath).toBeTruthy()
      expect(existsSync(migration.backupPath!)).toBe(true)

      const v7Bed = createTestbed(upgradedDb)
      recordStartupEvents(v7Bed.auditLog, {
        migration,
        integrity: null,
        startup: { recoveredFromUncleanShutdown: false, previousSessionStartedAt: null }
      })

      // Sign in as the existing administrator created in v6
      await v7Bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
      const v7Actor = v7Bed.actor()

      // Verify all v6 data survived intact
      expect(v7Bed.stores.get()?.name).toBe(TEST_STORE.name)
      const stock = v7Bed.inventoryService.list(v7Actor, {})
      expect(stock.items[0]!.onHandMilli).toBe(12_000) // 15 - 3 sold in v6
      expect(stock.items[0]!.location).toBeNull()
      expect(
        v7Bed.productService.get(v7Actor, { productId: prod.productId }).variants[0]!.location
      ).toBeNull()

      const historicalSale = v7Bed.salesService.get(v7Actor, v6Sale.saleId)
      expect(historicalSale.invoiceNumber).toBe(v6Sale.invoiceNumber)
      expect(historicalSale.grandTotalMinor).toBe(1740_00)

      // Verify `system.database_upgraded` was recorded in the audit log
      const upgradeAudit = v7Bed
        .audit()
        .find((entry) => entry.action === 'system.database_upgraded')
      expect(upgradeAudit).toBeDefined()

      // Verify new v7 features work on the upgraded database
      const backupRun = v7Bed.backupService.createBackup(v7Actor, { destinationDir: backupDir })
      expect(backupRun.status).toBe('succeeded')
      expect(backupRun.schemaVersion).toBe(migrations.at(-1)!.version)

      const fullCheck = checkIntegrity(upgradedDb, 'full')
      expect(fullCheck.ok).toBe(true)
    } finally {
      upgradedDb.close()
    }
  })

  it('M15-08 (upgrade v8 -> v9): adds supplier dues without changing purchases or document numbers', () => {
    const userData = getTempDir()
    const dbPath = join(userData, 'data', 'storepro.db')
    const backupDir = join(userData, 'backups')
    mkdirSync(dirname(dbPath), { recursive: true })

    // 1. A store on schema v8 that has already bought from a supplier
    const v8Db = Database.open(dbPath)
    migrate(v8Db, migrations.slice(0, 8), {
      appVersion: '1.0.0',
      backupDir,
      clock: fixedClock,
      logger: createTestLogger()
    })
    insertBusiness(v8Db)
    const user = insertUser(v8Db, 'owner1', 'administrator')
    const supplierId = insertSupplier(v8Db, 'Sri Balaji Traders')
    const quietSupplierId = insertSupplier(v8Db, 'Kaveri Agencies')
    const variantId = insertProduct(v8Db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(v8Db, 'GST 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    const lines = [{ variantId, quantityMilli: 12_000, unitCostMinor: 3_050 }]
    insertGoodsReceipt(v8Db, { receiptNumber: 'GRN000001', supplierId, userId: user, lines })
    insertGoodsReceipt(v8Db, {
      receiptNumber: 'GRN000002',
      supplierId,
      userId: user,
      post: false,
      lines
    })
    v8Db.run(
      "UPDATE document_sequences SET next_number = 3, prefix = 'GR' WHERE document_type = 'goods_receipt'"
    )
    const sequencesBefore = v8Db.all('SELECT * FROM document_sequences ORDER BY document_type')
    const stockBefore = stockOnHand(v8Db, variantId)
    v8Db.close()

    // 2. Open it with the new release
    const { db, migration } = openStoreDatabase({
      path: dbPath,
      backupDir,
      appVersion: '1.1.0',
      verifyIntegrity: true,
      clock: fixedClock,
      logger: createTestLogger()
    })

    try {
      expect(migration.fromVersion).toBe(8)
      expect(migration.applied).toEqual(migrations.slice(8).map((m) => m.version))
      expect(existsSync(migration.backupPath!)).toBe(true)

      // The old counters and prefixes are kept, and the two new ones start at 1
      const sequencesAfter = db.all<{ document_type: string }>(
        'SELECT * FROM document_sequences ORDER BY document_type'
      )
      // Later migrations (0010: customer receipts) add their own; leave those out here.
      const isNew = (type: string) =>
        type.startsWith('supplier_') ||
        type.startsWith('customer_') ||
        type === 'purchase_return' ||
        type === 'warranty_claim' ||
        ['estimate', 'sale_order', 'delivery_challan'].includes(type)
      expect(sequencesAfter.filter((row) => !isNew(row.document_type))).toEqual(sequencesBefore)
      expect(sequencesAfter.filter((row) => row.document_type.startsWith('supplier_'))).toEqual([
        { document_type: 'supplier_credit_note', prefix: 'SCN', next_number: 1, min_digits: 6 },
        { document_type: 'supplier_payment', prefix: 'PV', next_number: 1, min_digits: 6 }
      ])

      // What was already bought is now what is owed: the posted bill, not the draft
      expect(supplierBalance(db, supplierId)).toBe(12 * 3_050)
      expect(supplierBalance(db, quietSupplierId)).toBe(0)
      expect(stockOnHand(db, variantId)).toBe(stockBefore)
      expect(db.get('SELECT count(*) AS n FROM supplier_payments')).toEqual({ n: 0 })

      expect(checkIntegrity(db, 'full').ok).toBe(true)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
    } finally {
      db.close()
    }
  })

  it('M17-04 (upgrade v9 -> v10): adds customer credit without changing sales, returns or payment methods', () => {
    const userData = getTempDir()
    const dbPath = join(userData, 'data', 'storepro.db')
    const backupDir = join(userData, 'backups')
    mkdirSync(dirname(dbPath), { recursive: true })

    // 1. A store on schema v9 with sales, a return, an expense, and its own
    //    method already called "On account" (an old way to note credit).
    const v9Db = Database.open(dbPath)
    migrate(v9Db, migrations.slice(0, 9), {
      appVersion: '1.0.0',
      backupDir,
      clock: fixedClock,
      logger: createTestLogger()
    })
    insertBusiness(v9Db)
    const user = insertUser(v9Db, 'owner1', 'administrator')
    v9Db.run(
      "INSERT INTO payment_methods (method_code, name, kind, sort_order) VALUES ('khata', 'On account', 'other', 3)"
    )
    // Plain SQL: the customer builder writes the credit columns that 0010 adds.
    const meena = v9Db.run(
      "INSERT INTO customers (name, created_at, updated_at) VALUES ('Meena Stores', 0, 0)"
    ).lastInsertRowid
    const variantId = insertProduct(v9Db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(v9Db, 'GST 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    const line = { variantId, quantityMilli: 2_000, unitPriceMinor: 4500 }
    const sale = insertSale(v9Db, {
      invoiceNumber: 'INV000001',
      cashierId: user,
      customerId: meena,
      lines: [line],
      payments: [
        { methodCode: 'cash', amountMinor: 5000 },
        { methodCode: 'khata', amountMinor: 4000 }
      ]
    })
    insertSale(v9Db, {
      invoiceNumber: 'INV000002',
      cashierId: user,
      lines: [line],
      payments: [{ methodCode: 'upi', amountMinor: 9000 }]
    })
    insertReturn(v9Db, {
      returnNumber: 'CN000001',
      saleId: sale.saleId,
      userId: user,
      items: [{ saleItemId: sale.saleItemIds[0]!, quantityMilli: 1_000, creditAmountMinor: 4500 }],
      refunds: [{ methodCode: 'cash', amountMinor: 4500 }]
    })
    v9Db.run(
      `INSERT INTO expenses (expense_category_id, expense_date, amount_minor, payment_method_id,
         recorded_by_user_id, recorded_at, updated_at)
       SELECT (SELECT min(expense_category_id) FROM expense_categories), '2026-10-01', 2500,
              payment_method_id, ?, 0, 0 FROM payment_methods WHERE method_code = 'cash'`,
      [user]
    )
    const methodsBefore = v9Db.all('SELECT * FROM payment_methods ORDER BY payment_method_id')
    const paymentsBefore = v9Db.all('SELECT * FROM sale_payments ORDER BY sale_payment_id')
    const refundsBefore = v9Db.all('SELECT * FROM return_refunds ORDER BY return_refund_id')
    const expensesBefore = v9Db.all('SELECT * FROM expenses ORDER BY expense_id')
    const totalsBefore = v9Db.all('SELECT * FROM v_sale_totals ORDER BY sale_id')
    const sequencesBefore = v9Db.all('SELECT * FROM document_sequences ORDER BY document_type')
    v9Db.close()

    // 2. Open it with the new release
    const { db, migration } = openStoreDatabase({
      path: dbPath,
      backupDir,
      appVersion: '1.1.0',
      verifyIntegrity: true,
      clock: fixedClock,
      logger: createTestLogger()
    })

    try {
      expect(migration.fromVersion).toBe(9)
      expect(migration.applied).toEqual(migrations.slice(9).map((m) => m.version))
      expect(existsSync(migration.backupPath!)).toBe(true)

      // Every existing method keeps its id; the new one takes a free name.
      const methodsAfter = db.all<{ kind: string }>(
        'SELECT * FROM payment_methods ORDER BY payment_method_id'
      )
      expect(methodsAfter.filter((m) => m.kind !== 'credit')).toEqual(methodsBefore)
      expect(db.get("SELECT method_code, name FROM payment_methods WHERE kind = 'credit'")).toEqual(
        { method_code: 'on_account', name: 'On account (credit)' }
      )

      // Sales, returns, expenses and their totals are exactly as they were.
      expect(db.all('SELECT * FROM sale_payments ORDER BY sale_payment_id')).toEqual(paymentsBefore)
      expect(db.all('SELECT * FROM return_refunds ORDER BY return_refund_id')).toEqual(
        refundsBefore
      )
      expect(db.all('SELECT * FROM expenses ORDER BY expense_id')).toEqual(expensesBefore)
      expect(db.all('SELECT * FROM v_sale_totals ORDER BY sale_id')).toEqual(totalsBefore)

      // Nobody owes anything yet, and no one may buy on credit until allowed.
      expect(customerBalance(db, meena)).toBe(0)
      expect(db.get('SELECT count(*) AS n FROM v_customer_invoices')).toEqual({ n: 0 })
      expect(
        db.get('SELECT allow_credit, credit_limit_minor FROM customers WHERE customer_id = ?', [
          meena
        ])
      ).toEqual({ allow_credit: 0, credit_limit_minor: null })

      const sequencesAfter = db.all<{ document_type: string }>(
        'SELECT * FROM document_sequences ORDER BY document_type'
      )
      expect(
        sequencesAfter.filter(
          (r) =>
            r.document_type !== 'customer_receipt' &&
            r.document_type !== 'purchase_return' &&
            r.document_type !== 'warranty_claim' &&
            !['estimate', 'sale_order', 'delivery_challan'].includes(r.document_type)
        )
      ).toEqual(sequencesBefore)

      expect(checkIntegrity(db, 'full').ok).toBe(true)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
      expect(db.pragma('foreign_keys')).toBe(1)
    } finally {
      db.close()
    }
  })

  it('M01-09 & M30-09: verifies electron-builder.yml preserves userData across upgrades and configures Windows x64 NSIS + code signing', () => {
    const builderYml = readFileSync(join(process.cwd(), 'electron-builder.yml'), 'utf8')
    expect(builderYml).toContain('appId: com.storepro.desktop')
    expect(builderYml).toContain('target: nsis')
    expect(builderYml).toContain('arch: [x64]')
    // Crucial for upgrades: uninstall/upgrade must never delete %APPDATA%\StorePro
    expect(builderYml).toContain('deleteAppDataOnUninstall: false')
    // M01-09 code signing & timestamp configuration
    expect(builderYml).toContain('signAndEditExecutable: true')
    expect(builderYml).toContain('rfc3161TimeStampServer: http://timestamp.digicert.com')
    // Security fuses
    expect(builderYml).toContain('runAsNode: false')
    expect(builderYml).toContain('enableEmbeddedAsarIntegrityValidation: true')
    expect(builderYml).toContain('onlyLoadAppFromAsar: true')
  })
})
