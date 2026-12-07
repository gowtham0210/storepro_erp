import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it, vi } from 'vitest'
import { createTestbed, OWNER } from '../auth/test/testbed'
import { Database } from '../db/database'
import {
  insertGoodsReceipt,
  insertProduct,
  insertReturn,
  insertSale,
  insertSupplier,
  insertSupplierCreditNote
} from '../db/dev/builders'
import { checkIntegrity } from '../db/integrity'
import { migrate } from '../db/migrator'
import { migrations } from '../db/migrations'
import { fixedClock } from '../db/test/testDb'
import { createTestLogger, useTempDir } from '../test/helpers'
import { BackupRepository } from './backupRepository'
import { BackupService } from './backupService'

/**
 * M20-08: backup → restore → consistency, for the Release 1.1 data: customer and supplier ledgers,
 * price lists with their quantity and scheduled prices, offers, and credit notes. Also restoring a
 * backup made by the MVP (schema 7) into 1.1, which must keep every balance and figure.
 */

const migrateOpts = () => ({
  appVersion: '1.1.0',
  backupDir: null,
  clock: fixedClock,
  logger: createTestLogger()
})

function openFileBackedStore(dir: string, filename: string) {
  const dbPath = join(dir, filename)
  let activeDb = Database.open(dbPath)
  migrate(activeDb, migrations, migrateOpts())
  let bed = createTestbed(activeDb)
  const relaunchApp = vi.fn()
  const service = () =>
    new BackupService({
      db: () => activeDb,
      onDatabaseReplaced: (newDb) => {
        activeDb = newDb
        bed = createTestbed(activeDb)
      },
      backups: new BackupRepository(activeDb, bed.clock),
      store: bed.stores,
      audit: bed.auditLog,
      clock: bed.clock,
      logger: createTestLogger(),
      defaultBackupDir: join(dir, 'backups'),
      appVersion: '1.1.0',
      adapter: {
        pickFolder: async (path: string) => path,
        pickBackupFile: async () => null,
        relaunchApp
      }
    })
  return {
    get db() {
      return activeDb
    },
    get bed() {
      return bed
    },
    get backups() {
      return service()
    },
    close: () => activeDb.close()
  }
}

type Env = ReturnType<typeof openFileBackedStore>

/** Everything the 1.1 features keep, as the app reads it: raw rows, ledger views and reports. */
function snapshot(env: Env) {
  const { db, bed } = env
  const actor = bed.actor()
  const range = { from: '2026-01-01', to: '2026-12-31' }
  return {
    rows: Object.fromEntries(
      [
        'customers',
        'customer_receipts',
        'customer_receipt_allocations',
        'customer_credit_entries',
        'suppliers',
        'supplier_payments',
        'supplier_payment_allocations',
        'supplier_credit_notes',
        'supplier_credit_note_items',
        'supplier_ledger_entries',
        'goods_receipts',
        'goods_receipt_items',
        'price_lists',
        'price_list_items',
        'offers',
        'sales',
        'sale_items',
        'sale_payments',
        'sale_returns',
        'sale_return_items',
        'return_refunds',
        'document_sequences'
      ].map((table) => [table, db.all(`SELECT * FROM ${table} ORDER BY rowid`)])
    ),
    views: Object.fromEntries(
      [
        'v_customer_balances',
        'v_customer_ledger',
        'v_customer_invoices',
        'v_supplier_balances',
        'v_supplier_ledger',
        'v_supplier_bills',
        'v_sale_totals',
        'v_sale_return_totals'
      ].map((view) => [view, db.all(`SELECT * FROM ${view}`)])
    ),
    receivables: bed.reportService.receivables(actor),
    payables: bed.reportService.payables(actor),
    sales: bed.reportService.sales(actor, range).summary,
    collections: bed.reportService.collections(actor, range),
    profit: bed.reportService.profit(actor, range),
    priceLists: bed.priceListService.list(actor)
  }
}

describe('Backup and restore with the Release 1.1 data (M20-08)', () => {
  const getTempDir = useTempDir()

  it('restores ledgers, price lists, offers and credit notes exactly as they were backed up', async () => {
    const sourceDir = getTempDir()
    const freshDir = getTempDir()
    const source = openFileBackedStore(sourceDir, 'source.db')
    const fresh = openFileBackedStore(freshDir, 'fresh.db')
    try {
      await source.bed.storeService.completeSetup({ store: TEST_STORE, administrator: OWNER })
      const { bed, db } = source
      const actor = bed.actor()
      const methods = bed.paymentService.listMethods({ includeCredit: true })
      const cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
      const onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
      bed.returnService.setPolicy(actor, {
        windowDays: null,
        managerCanOverride: true,
        noInvoiceLimitMinor: 500_00
      })

      const atta = bed.productService.create(actor, {
        name: 'Aashirvaad Atta',
        categoryId: null,
        taxClassId: bed.taxClasses.list()[0]!.taxClassId,
        hsnCode: '1101',
        tracksInventory: true,
        variants: [
          {
            variantName: '5 kg',
            sku: 'ATTA-5KG',
            unitCode: 'pcs',
            sellingPriceMinor: 260_00,
            mrpMinor: 280_00,
            costPriceMinor: 220_00,
            reorderLevelMilli: 5_000,
            barcodes: []
          }
        ]
      })
      const variantId = atta.variants[0]!.variantId
      bed.inventoryService.adjust(actor, {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId, quantityDeltaMilli: 40_000 }]
      })

      // Customer ledgers: an opening balance, a part-credit sale, a repayment and a refund to the account.
      const customer = (name: string) => {
        const customerId = bed.customerService.create(actor, {
          name,
          phone: null,
          email: null,
          address: null,
          taxRegistrationNumber: null
        }).customerId
        bed.creditService.setCustomerCredit(actor, {
          customerId,
          allowCredit: true,
          creditLimitMinor: 50_000_00
        })
        return customerId
      }
      const meena = customer('Meena Stores')
      const ravi = customer('Ravi Kumar')
      bed.creditService.setOpeningBalance(actor, {
        customerId: ravi,
        amountMinor: 750_00,
        asOfDate: '2026-09-30'
      })
      const sale = bed.salesService.checkout(actor, {
        checkoutKey: 'credit-1',
        customerId: meena,
        lines: [{ variantId, quantityMilli: 3_000, unitPriceMinor: 260_00 }],
        payments: [
          { paymentMethodId: cash, amountMinor: 200_00 },
          { paymentMethodId: onAccount, amountMinor: 580_00 }
        ]
      })
      bed.creditService.recordRepayment(actor, {
        requestKey: 'repay-1',
        customerId: meena,
        amountMinor: 100_00,
        paymentMethodId: cash,
        receivedOn: '2026-10-19',
        reference: null,
        note: null,
        allocations: []
      })
      bed.returnService.create(actor, {
        saleId: sale.saleId,
        reason: null,
        lines: [
          {
            saleItemId: sale.lines[0]!.saleItemId,
            quantityMilli: 1_000,
            disposition: 'restock',
            returnReasonCode: null
          }
        ],
        refunds: [{ paymentMethodId: onAccount, amountMinor: 260_00 }]
      })

      // Supplier ledger: a bill with a due date, a payment against it, a credit note and an opening balance.
      const supplier = bed.supplierService.create(actor, {
        name: 'Anand Wholesale',
        contactPerson: null,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).supplierId
      const billId = insertGoodsReceipt(db, {
        receiptNumber: 'GRN000001',
        supplierId: supplier,
        userId: actor.userId,
        paymentDueDate: '2026-10-10',
        lines: [{ variantId, quantityMilli: 10_000, unitCostMinor: 220_00 }]
      })
      bed.supplierAccountService.recordPayment(actor, {
        requestKey: 'pay-1',
        supplierId: supplier,
        amountMinor: 500_00,
        method: 'cash',
        paidOn: '2026-10-18',
        reference: null,
        note: null,
        allocations: [{ goodsReceiptId: billId, amountMinor: 500_00 }]
      })
      const itemId = db.get<{ id: number }>(
        'SELECT goods_receipt_item_id AS id FROM goods_receipt_items WHERE goods_receipt_id = ?',
        [billId]
      )!.id
      insertSupplierCreditNote(db, {
        creditNoteNumber: 'SCN000001',
        supplierId: supplier,
        userId: actor.userId,
        lines: [{ goodsReceiptItemId: itemId, quantityMilli: 1_000, creditAmountMinor: 220_00 }]
      })
      bed.supplierAccountService.setOpeningBalance(actor, {
        supplierId: supplier,
        amountMinor: 1_000_00,
        asOfDate: '2026-09-30'
      })

      // Price lists, quantity prices, a scheduled price, an assigned customer and an offer.
      const wholesale = bed.priceListService.create(actor, { name: 'Wholesale' }).priceListId
      bed.priceListService.addItem(actor, {
        priceListId: wholesale,
        variantId,
        priceMinor: 240_00,
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null
      })
      bed.priceListService.assign(actor, { customerId: meena, priceListId: wholesale })
      bed.priceListService.setQuantityPrices(actor, {
        priceListId: 1,
        variantId,
        slabs: [
          { minQuantityMilli: 5_000, priceMinor: 250_00 },
          { minQuantityMilli: 10_000, priceMinor: 240_00 }
        ]
      })
      bed.priceListService.schedulePrice(actor, {
        priceListId: 1,
        variantId,
        priceMinor: 265_00,
        minQuantityMilli: 0,
        from: '2026-11-01'
      })
      bed.offerService.create(actor, {
        name: 'Diwali',
        kind: 'percent',
        value: 500,
        productId: atta.productId,
        categoryId: null,
        validFrom: '2026-10-15',
        validTo: '2026-10-25',
        canCombine: false
      })

      const before = snapshot(source)
      // Sanity: the figures are not empty, so equal snapshots mean something.
      expect(before.receivables.totalOwedMinor).toBeGreaterThan(0)
      expect(before.payables.totalOwedMinor).toBeGreaterThan(0)
      expect(before.rows.price_list_items!.length).toBeGreaterThan(2)
      expect(before.rows.offers).toHaveLength(1)
      expect(before.rows.supplier_credit_notes).toHaveLength(1)
      expect(before.rows.sale_returns).toHaveLength(1)

      const backup = source.backups.createBackup(actor, {
        destinationDir: join(sourceDir, 'exported')
      })
      expect(backup.status).toBe('succeeded')

      await fresh.bed.storeService.completeSetup({
        store: { ...TEST_STORE, name: 'Temporary Blank Store' },
        administrator: OWNER
      })
      const freshActor = fresh.bed.actor()
      const validation = fresh.backups.validateBackup(freshActor, { filePath: backup.filePath! })
      expect(validation).toMatchObject({
        valid: true,
        checksumVerified: true,
        needsMigration: false
      })

      const restored = fresh.backups.restoreBackup(freshActor, {
        filePath: backup.filePath!,
        relaunchAfterRestore: false
      })
      expect(existsSync(restored.safetyCopyPath)).toBe(true)

      // The app restarts after a restore, so the owner signs in again.
      await fresh.bed.auth.signIn({ username: OWNER.username, password: OWNER.password })

      // Every row, ledger view and report is the same after the restore.
      expect(snapshot(fresh)).toEqual(before)
      expect(checkIntegrity(fresh.db, 'full').ok).toBe(true)
      expect(fresh.db.all('PRAGMA foreign_key_check')).toEqual([])

      // And the restored store keeps working: a repayment lowers the same balance and the next
      // document numbers carry on, with nothing reused.
      const freshBed = fresh.bed
      const receipt = freshBed.creditService.recordRepayment(freshBed.actor(), {
        requestKey: 'repay-2',
        customerId: meena,
        amountMinor: 50_00,
        paymentMethodId: cash,
        receivedOn: '2026-10-19',
        reference: null,
        note: null,
        allocations: []
      }).receipt
      expect(receipt.receiptNumber).not.toBe(
        before.rows.customer_receipts!.map(
          (r) => (r as { receipt_number: string }).receipt_number
        )[0]
      )
      expect(freshBed.reportService.receivables(freshBed.actor()).totalOwedMinor).toBe(
        before.receivables.totalOwedMinor - 50_00
      )
    } finally {
      source.close()
      fresh.close()
    }
  })

  it('restores an MVP (schema 7) backup into 1.1 and keeps every balance and figure', async () => {
    const dir = getTempDir()
    // 1. A backup file made by the MVP: schema 7, with real sales, purchases, a return and an expense.
    const mvpPath = join(dir, 'mvp-backup.db')
    mkdirSync(dirname(mvpPath), { recursive: true })
    const mvp = Database.open(mvpPath)
    migrate(mvp, migrations.slice(0, 7), { ...migrateOpts(), appVersion: '1.0.0' })
    // The store and its owner are set up the way the MVP did it.
    const mvpBed = createTestbed(mvp)
    await mvpBed.storeService.completeSetup({
      store: { ...TEST_STORE, name: 'MVP Kirana' },
      administrator: OWNER
    })
    const user = mvpBed.actor().userId
    const supplier = insertSupplier(mvp, 'Sri Balaji Traders')
    const quiet = insertSupplier(mvp, 'Kaveri Agencies')
    const variantId = insertProduct(mvp, {
      name: 'Neem Soap',
      taxClassId: mvpBed.taxClasses.list()[0]!.taxClassId,
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    insertGoodsReceipt(mvp, {
      receiptNumber: 'GRN000001',
      supplierId: supplier,
      userId: user,
      lines: [{ variantId, quantityMilli: 24_000, unitCostMinor: 3_050 }]
    })
    insertGoodsReceipt(mvp, {
      receiptNumber: 'GRN000002',
      supplierId: supplier,
      userId: user,
      post: false,
      lines: [{ variantId, quantityMilli: 5_000, unitCostMinor: 3_100 }]
    })
    const sale = insertSale(mvp, {
      invoiceNumber: 'INV000001',
      cashierId: user,
      lines: [{ variantId, quantityMilli: 4_000, unitPriceMinor: 4500 }],
      payments: [{ methodCode: 'cash', amountMinor: 18_000 }]
    })
    insertSale(mvp, {
      invoiceNumber: 'INV000002',
      cashierId: user,
      lines: [{ variantId, quantityMilli: 2_000, unitPriceMinor: 4500 }],
      payments: [{ methodCode: 'upi', amountMinor: 9_000 }]
    })
    insertReturn(mvp, {
      returnNumber: 'CN000001',
      saleId: sale.saleId,
      userId: user,
      items: [{ saleItemId: sale.saleItemIds[0]!, quantityMilli: 1_000, creditAmountMinor: 4500 }],
      refunds: [{ methodCode: 'cash', amountMinor: 4500 }]
    })
    const sold = mvp.all('SELECT * FROM v_sale_totals ORDER BY sale_id')
    const stock = mvp.get<{ q: number }>(
      'SELECT sum(quantity_delta_milli) AS q FROM v_inventory_movements WHERE variant_id = ?',
      [variantId]
    )!.q
    const postedBills = 24 * 3_050 // the draft is not owed
    mvp.close()

    // 2. A 1.1 install restores it.
    const env = openFileBackedStore(dir, 'current.db')
    try {
      await env.bed.storeService.completeSetup({
        store: { ...TEST_STORE, name: 'New Install' },
        administrator: OWNER
      })
      const actor = env.bed.actor()
      const validation = env.backups.validateBackup(actor, { filePath: mvpPath })
      expect(validation).toMatchObject({
        valid: true,
        schemaVersion: 7,
        needsMigration: true,
        currentSchemaVersion: migrations.at(-1)!.version
      })
      const restored = env.backups.restoreBackup(actor, {
        filePath: mvpPath,
        relaunchAfterRestore: false
      })
      expect(restored.fromSchemaVersion).toBe(7)
      expect(restored.migrationsApplied).toEqual(migrations.slice(7).map((m) => m.version))
      expect(existsSync(restored.safetyCopyPath)).toBe(true)

      // The app restarts after a restore, so the owner signs in again.
      await env.bed.auth.signIn({ username: OWNER.username, password: OWNER.password })

      // Every figure is what it was in the MVP.
      const { db } = env
      expect(db.all('SELECT * FROM v_sale_totals ORDER BY sale_id')).toEqual(sold)
      expect(
        db.get(
          'SELECT sum(quantity_delta_milli) AS q FROM v_inventory_movements WHERE variant_id = ?',
          [variantId]
        )
      ).toEqual({ q: stock })
      const balances = db.all<{ supplier_id: number; balance_minor: number }>(
        'SELECT supplier_id, balance_minor FROM v_supplier_balances ORDER BY supplier_id'
      )
      expect(balances).toEqual([
        { supplier_id: supplier, balance_minor: postedBills },
        { supplier_id: quiet, balance_minor: 0 }
      ])
      expect(db.get('SELECT count(*) AS n FROM v_customer_invoices')).toEqual({ n: 0 })

      // The reports on the restored store show the same money.
      const freshActor = env.bed.actor()
      const range = { from: '2026-01-01', to: '2026-12-31' }
      const sales = env.bed.reportService.sales(freshActor, range).summary
      expect(sales.billedMinor).toBe(
        sold.reduce<number>(
          (sum, row) => sum + (row as { grand_total_minor: number }).grand_total_minor,
          0
        )
      )
      expect(sales.refundsMinor).toBe(4500)
      expect(sales.collectedMinor).toBe(sales.billedMinor)
      expect(env.bed.reportService.payables(freshActor).totalOwedMinor).toBe(postedBills)
      expect(env.bed.reportService.receivables(freshActor).totalOwedMinor).toBe(0)
      expect(checkIntegrity(env.db, 'full').ok).toBe(true)
      expect(env.db.all('PRAGMA foreign_key_check')).toEqual([])
    } finally {
      env.close()
    }
  })
})
