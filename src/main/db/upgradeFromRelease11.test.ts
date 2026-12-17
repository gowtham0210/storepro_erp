import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it, vi } from 'vitest'
import type { ReceiptDocument } from '@shared/receipt'
import { recordStartupEvents } from '../audit/startupEvents'
import { createTestbed, OWNER, type Testbed } from '../auth/test/testbed'
import { createTestLogger, useTempDir } from '../test/helpers'
import { Database } from './database'
import { insertGoodsReceipt, insertSupplier } from './dev/builders'
import { openStoreDatabase } from './index'
import { checkIntegrity } from './integrity'
import { migrate } from './migrator'
import { migrations } from './migrations'
import { fixedClock } from './test/testDb'

/**
 * M30-16: a real Release 1.1 database (schema 20), with sales, returns, a void, credit, supplier
 * bills, price lists and offers, opened by Release 1.2. The two 1.2 migrations run, a safety backup
 * of the 1.1 file is made first, no existing figure changes, and a grocery store sees nothing new:
 * the Electronics module stays off, no device rows exist, and every printout is the same.
 */
describe('Upgrade from Release 1.1 (M30-16)', () => {
  const getTempDir = useTempDir()
  const RELEASE_11_SCHEMA = 20
  const NEW_TABLES = [
    'document_links',
    'held_bill_item_serials',
    'invoice_series',
    'order_advances',
    'pack_links',
    'product_field_values',
    'product_fields',
    'recovery_keys',
    'sale_customer_details',
    'sale_item_warranties',
    'sale_references',
    'sales_document_item_taxes',
    'sales_document_items',
    'sales_documents',
    'serial_events',
    'serial_settings',
    'serial_units',
    'warranty_claim_events',
    'warranty_claims'
  ]
  /** The two tables 1.2 is meant to change: it adds permissions and gives them to roles. */
  const CHANGED_ON_PURPOSE = ['permissions', 'role_permissions', 'schema_migrations']
  /** 1.2.2 adds one row, claim numbers (WCL); every other row must stay as it was. */
  const rowsOf = (db: Database, table: string): unknown[] =>
    table === 'document_sequences'
      ? db.all(
          "SELECT * FROM document_sequences WHERE document_type NOT IN ('warranty_claim', 'estimate', 'sale_order', 'delivery_challan') ORDER BY 1, 2"
        )
      : db.all(`SELECT * FROM ${table} ORDER BY 1, 2`)
  /** The search index's own storage tables, which hold packed binary data and no figures. */
  const isSearchStorage = (table: string): boolean => table.startsWith('variant_search')

  const tablesOf = (db: Database): string[] =>
    db
      .all<{ name: string }>(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
      )
      .map((t) => t.name)
  const viewsOf = (db: Database): string[] =>
    db
      .all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name`)
      .map((t) => t.name)

  /** Every row of every Release 1.1 table, and every Release 1.1 view, exactly as stored. */
  /** Columns added after Release 1.1 (empty on old rows): the old figures must not change, so they are left out. */
  function withoutNewColumns<T>(row: T, relation = ''): T {
    if (typeof row !== 'object' || row === null) return row
    const record = row as Record<string, unknown>
    if (relation === 'goods_receipts') {
      const {
        total_includes_gst: _includesGst,
        round_off_minor: _roundOff,
        supplier_name: _supplierName,
        supplier_tax_number: _supplierTaxNumber,
        ...rest
      } = record
      return withoutNewColumns(rest) as T
    }
    if (relation === 'goods_receipt_items') {
      const { item_name: _itemName, hsn_code: _hsn, ...rest } = record
      return withoutNewColumns(rest) as T
    }
    if (relation === 'v_supplier_bills') {
      const {
        goods_minor: _goods,
        gst_minor: _gst,
        round_off_minor: _roundOff,
        gst_not_included: _notIncluded,
        ...rest
      } = record
      return rest as T
    }
    const {
      gst_rate_bp: _rate,
      place_of_supply_code: _place,
      line_note: _note,
      payment_terms_days: _terms,
      state_code: _state,
      shipping_address: _shipping,
      location: _location,
      stock_variant_id: _stockVariant,
      pack_factor_milli: _packFactor,
      ...rest
    } = record
    return rest as T
  }

  function everything(db: Database, tables: string[], views: string[]) {
    return {
      tables: Object.fromEntries(
        tables
          .filter((t) => !CHANGED_ON_PURPOSE.includes(t) && !isSearchStorage(t))
          .map((t) => [t, rowsOf(db, t).map((row) => withoutNewColumns(row, t))])
      ),
      views: Object.fromEntries(
        views.map((v) => [
          v,
          db.all(`SELECT * FROM ${v} ORDER BY 1, 2`).map((row) => withoutNewColumns(row, v))
        ])
      )
    }
  }

  /** The reports a grocery owner reads, and the printed account statement. */
  async function figures(bed: Testbed, customerId: number) {
    const actor = bed.actor()
    const range = { from: '2026-01-01', to: '2026-12-31' }
    const printed: ReceiptDocument[] = []
    const real = bed.printingService.printDocument.bind(bed.printingService)
    vi.spyOn(bed.printingService, 'printDocument').mockImplementation(async (doc, options) => {
      printed.push(doc)
      return real(doc, options)
    })
    await bed.creditService.printStatement(actor, { customerId })
    return {
      sales: bed.reportService.sales(actor, range).summary,
      collections: bed.reportService.collections(actor, range),
      profit: bed.reportService.profit(actor, range),
      receivables: bed.reportService.receivables(actor),
      payables: bed.reportService.payables(actor),
      priceLists: bed.priceListService.list(actor),
      statement: printed[0]!.lines.join('\n')
    }
  }

  it('runs the 1.2 and 1.2.1 migrations, makes a safety backup first, and changes no existing figure', async () => {
    const userData = getTempDir()
    const dbPath = join(userData, 'data', 'storepro.db')
    const backupDir = join(userData, 'backups')
    mkdirSync(dirname(dbPath), { recursive: true })

    // 1. A grocery store's Release 1.1 database, with a month of real trading.
    const old = Database.open(dbPath)
    migrate(old, migrations.slice(0, RELEASE_11_SCHEMA), {
      appVersion: '1.1.0',
      backupDir,
      clock: fixedClock,
      logger: createTestLogger()
    })
    // Today's checkout also keeps the buyer's details (1.2.1, migration 23). Release 1.1 had no such
    // table, so it is made for the length of the trading and dropped before the old figures are taken.
    // The same for the place of supply on a sale (1.2.3, migration 28): made for the length of the
    // trading, dropped before the file is closed.
    old.exec('ALTER TABLE sales ADD COLUMN place_of_supply_code TEXT')
    // Voiding a sale looks for the quotations and orders it came from (Phase C): two stand-in tables
    // for the length of the trading, dropped with the others.
    old.exec(`CREATE TABLE sales_document_items (
      sales_document_item_id INTEGER PRIMARY KEY, sales_document_id INTEGER) STRICT`)
    old.exec(`CREATE TABLE document_links (
      sales_document_item_id INTEGER, sale_item_id INTEGER, quantity_milli INTEGER) STRICT`)
    old.exec(`CREATE TABLE sale_references (
      sale_id INTEGER PRIMARY KEY, po_number TEXT, po_date TEXT, custom_fields TEXT NOT NULL DEFAULT '[]') STRICT`)
    old.exec('ALTER TABLE sale_items ADD COLUMN line_note TEXT')
    old.exec('ALTER TABLE sales ADD COLUMN payment_terms_days INTEGER')
    old.exec('ALTER TABLE customers ADD COLUMN payment_terms_days INTEGER')
    old.exec('ALTER TABLE customers ADD COLUMN state_code TEXT')
    old.exec('ALTER TABLE customers ADD COLUMN shipping_address TEXT')
    old.exec('ALTER TABLE product_variants ADD COLUMN location TEXT')
    old.exec(`CREATE TABLE product_fields (
      product_field_id INTEGER PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER) STRICT`)
    old.exec(`CREATE TABLE product_field_values (
      product_id INTEGER NOT NULL, product_field_id INTEGER NOT NULL, value TEXT NOT NULL) STRICT`)
    old.exec(`CREATE TABLE pack_links (
      variant_id INTEGER PRIMARY KEY, stock_variant_id INTEGER NOT NULL, factor_milli INTEGER NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL) STRICT`)
    old.exec(`CREATE TABLE sale_customer_details (
      sale_id INTEGER PRIMARY KEY REFERENCES sales (sale_id), customer_name TEXT NOT NULL,
      phone TEXT, address TEXT, tax_registration_number TEXT) STRICT`)
    const oldBed = createTestbed(old)
    await oldBed.storeService.completeSetup({
      store: { ...TEST_STORE, name: 'Kaveri Kirana' },
      administrator: OWNER
    })
    const actor = oldBed.actor()
    const methods = oldBed.paymentService.listMethods({ includeCredit: true })
    const cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    const onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    const rice = oldBed.productService.create(actor, {
      name: 'Ponni Rice 5 kg',
      categoryId: null,
      taxClassId: oldBed.taxClasses.list().find((t) => t.name === 'GST 5%')!.taxClassId,
      hsnCode: '1006',
      tracksInventory: true,
      variants: [
        {
          variantName: null,
          sku: 'RICE-5KG',
          unitCode: 'pcs',
          sellingPriceMinor: 320_00,
          mrpMinor: 340_00,
          costPriceMinor: 280_00,
          reorderLevelMilli: 5_000,
          barcodes: ['8904000000101']
        }
      ]
    })
    const variantId = rice.variants[0]!.variantId
    oldBed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId, quantityDeltaMilli: 40_000 }]
    })
    const meena = oldBed.customerService.create(actor, {
      name: 'Meena Stores',
      phone: '9840012345',
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    oldBed.creditService.setCustomerCredit(actor, {
      customerId: meena,
      allowCredit: true,
      creditLimitMinor: 50_000_00
    })
    const credit = oldBed.salesService.checkout(actor, {
      checkoutKey: 'credit-1',
      customerId: meena,
      lines: [{ variantId, quantityMilli: 3_000, unitPriceMinor: 320_00 }],
      payments: [
        { paymentMethodId: cash, amountMinor: 200_00 },
        { paymentMethodId: onAccount, amountMinor: 760_00 }
      ]
    })
    oldBed.creditService.recordRepayment(actor, {
      requestKey: 'repay-1',
      customerId: meena,
      amountMinor: 100_00,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: null,
      note: null,
      allocations: []
    })
    oldBed.returnService.create(actor, {
      saleId: credit.saleId,
      reason: null,
      lines: [
        {
          saleItemId: credit.lines[0]!.saleItemId,
          quantityMilli: 1_000,
          disposition: 'restock',
          returnReasonCode: null
        }
      ],
      refunds: [{ paymentMethodId: onAccount, amountMinor: 320_00 }]
    })
    const cashSale = (key: string, quantity: number) =>
      oldBed.salesService.checkout(actor, {
        checkoutKey: key,
        lines: [{ variantId, quantityMilli: quantity * 1_000, unitPriceMinor: 320_00 }],
        payments: [{ paymentMethodId: cash, amountMinor: quantity * 320_00 }]
      })
    cashSale('cash-1', 2)
    const mistaken = cashSale('cash-2', 1)
    oldBed.salesService.voidSale(actor, { saleId: mistaken.saleId, reason: 'Wrong bill' })
    oldBed.salesService.holdBill(actor, {
      label: 'Waiting',
      items: [{ variantId, quantityMilli: 1_000 }]
    })
    const supplier = insertSupplier(old, 'Anand Wholesale')
    insertGoodsReceipt(old, {
      receiptNumber: 'GRN000001',
      supplierId: supplier,
      userId: actor.userId,
      paymentDueDate: '2026-10-30',
      lines: [{ variantId, quantityMilli: 20_000, unitCostMinor: 280_00 }]
    })
    const wholesale = oldBed.priceListService.create(actor, { name: 'Wholesale' }).priceListId
    oldBed.priceListService.addItem(actor, {
      priceListId: wholesale,
      variantId,
      priceMinor: 300_00,
      minQuantityMilli: 0,
      validFrom: null,
      validTo: null
    })
    oldBed.offerService.create(actor, {
      name: 'Diwali',
      kind: 'percent',
      value: 500,
      productId: rice.productId,
      categoryId: null,
      validFrom: '2026-10-15',
      validTo: '2026-10-25',
      canCombine: false
    })

    old.exec('DROP TABLE pack_links')
    old.exec('DROP TABLE product_field_values')
    old.exec('DROP TABLE product_fields')
    old.exec('DROP TABLE sale_references')
    old.exec('DROP TABLE sale_customer_details')
    old.exec('DROP TABLE document_links')
    old.exec('DROP TABLE sales_document_items')
    const oldTables = tablesOf(old)
    const oldViews = viewsOf(old)
    const before = everything(old, oldTables, oldViews)
    const figuresBefore = await figures(oldBed, meena)
    const rolesBefore = old.all<{ role_id: number; permission_code: string }>(
      'SELECT * FROM role_permissions'
    )
    expect(before.tables.sales).toHaveLength(3)
    expect(before.tables.sale_voids).toHaveLength(1)
    expect(before.tables.sale_returns).toHaveLength(1)
    expect(before.tables.customer_receipts).toHaveLength(1)
    expect(before.tables.goods_receipts).toHaveLength(1)
    expect(before.tables.held_bills).toHaveLength(1)
    expect(figuresBefore.receivables.totalOwedMinor).toBeGreaterThan(0)
    expect(figuresBefore.payables.totalOwedMinor).toBeGreaterThan(0)
    expect(oldTables).not.toContain('serial_units')
    old.exec('ALTER TABLE sale_items DROP COLUMN line_note')
    old.exec('ALTER TABLE sales DROP COLUMN payment_terms_days')
    old.exec('ALTER TABLE customers DROP COLUMN payment_terms_days')
    old.exec('ALTER TABLE sales DROP COLUMN place_of_supply_code')
    old.exec('ALTER TABLE customers DROP COLUMN state_code')
    old.exec('ALTER TABLE customers DROP COLUMN shipping_address')
    old.exec('ALTER TABLE product_variants DROP COLUMN location')
    old.close()

    // 2. Release 1.2 opens it, the way the app does at start-up.
    const { db, migration } = openStoreDatabase({
      path: dbPath,
      backupDir,
      appVersion: '1.2.0',
      verifyIntegrity: true,
      clock: fixedClock,
      logger: createTestLogger()
    })
    try {
      expect(migration.fromVersion).toBe(RELEASE_11_SCHEMA)
      expect(migration.toVersion).toBe(migrations.at(-1)!.version)
      expect(migration.applied).toEqual(migrations.slice(RELEASE_11_SCHEMA).map((m) => m.version))
      expect(migration.applied).toEqual([
        21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39
      ])

      // The safety backup was made first. It is the 1.1 database, unchanged, and could take the
      // shop back to 1.1.
      expect(migration.backupPath).toBeTruthy()
      expect(migration.backupPath).toContain('pre-migration-v20-to-v39')
      expect(existsSync(migration.backupPath!)).toBe(true)
      const safety = Database.open(migration.backupPath!)
      try {
        expect(safety.get('SELECT max(version) AS v FROM schema_migrations')).toEqual({ v: 20 })
        expect(tablesOf(safety)).toEqual(oldTables)
        expect(everything(safety, oldTables, oldViews)).toEqual(before)
        expect(checkIntegrity(safety, 'full').ok).toBe(true)
      } finally {
        safety.close()
      }

      // No existing row or view changed.
      expect(everything(db, oldTables, oldViews)).toEqual(before)
      expect(
        db.get('SELECT location FROM product_variants WHERE variant_id = ?', [variantId])
      ).toEqual({ location: null })

      // What 1.2 and 1.2.1 add is exactly the device tables, the sale's kept buyer details and the
      // administrators' recovery keys, and they start empty.
      expect(tablesOf(db).filter((t) => !oldTables.includes(t))).toEqual(NEW_TABLES)
      for (const table of NEW_TABLES) {
        expect(db.get(`SELECT count(*) AS n FROM ${table}`)).toEqual({ n: 0 })
      }
      expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])

      // The two new permissions are added; every old grant is kept, and a cashier gets neither.
      const roles = db.all<{ role_id: number; permission_code: string }>(
        'SELECT * FROM role_permissions'
      )
      const kept = (grant: { role_id: number; permission_code: string }) =>
        roles.some(
          (r) => r.role_id === grant.role_id && r.permission_code === grant.permission_code
        )
      expect(rolesBefore.every(kept)).toBe(true)
      const added = roles.filter(
        (r) =>
          !rolesBefore.some(
            (b) => b.role_id === r.role_id && b.permission_code === r.permission_code
          )
      )
      expect(new Set(added.map((r) => r.permission_code))).toEqual(
        new Set([
          'serial.edit',
          'serial.override',
          'warranty.manage',
          'quote.manage',
          'order.manage',
          'challan.manage'
        ])
      )
      const roleOf = (code: string) =>
        db.get<{ role_id: number }>('SELECT role_id FROM roles WHERE role_code = ?', [code])!
          .role_id
      const cashierGrants = roles.filter((r) => r.role_id === roleOf('cashier'))
      expect(cashierGrants.some((r) => r.permission_code.startsWith('serial.'))).toBe(false)
      expect(cashierGrants.some((r) => r.permission_code === 'warranty.manage')).toBe(false)

      // Claim numbers start at WCL000001.
      expect(
        db.get("SELECT * FROM document_sequences WHERE document_type = 'warranty_claim'")
      ).toEqual({ document_type: 'warranty_claim', prefix: 'WCL', next_number: 1, min_digits: 6 })

      // The audit log gains the upgrade entry at start-up, and nothing is rewritten.
      recordStartupEvents(createTestbed(db).auditLog, {
        migration,
        integrity: null,
        startup: { recoveredFromUncleanShutdown: false, previousSessionStartedAt: null }
      })
      const bed = createTestbed(db)
      await bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
      const owner = bed.actor()
      expect(bed.audit().some((e) => e.action === 'system.database_upgraded')).toBe(true)

      // A grocery store sees nothing new: Electronics stays off, device screens and reports
      // refuse to open, and the reports and printed statement read exactly as before.
      expect(bed.moduleService.isEnabled('grocery')).toBe(true)
      expect(bed.moduleService.isEnabled('electronics')).toBe(false)
      expect(bed.moduleService.list().find((m) => m.code === 'electronics')).toMatchObject({
        enabled: false,
        enabledAt: null
      })
      const refused = await Promise.resolve()
        .then(() => bed.deviceReportService.inStock(owner, { status: 'all' }))
        .then(
          () => null,
          (error: unknown) => error as { code: string }
        )
      expect(refused?.code).toBe('MODULE_DISABLED')
      expect(bed.serialService.customerDevices(owner, meena)).toEqual([])
      expect(await figures(bed, meena)).toEqual(figuresBefore)
      expect(figuresBefore.statement).not.toContain('DEVICES BOUGHT')

      // The store carries on the ordinary way: numbering continues, a sale, a return and a void
      // work without any serial number, and stock still equals the movements.
      const cashId = bed.paymentService
        .listMethods()
        .find((m) => m.kind === 'cash')!.paymentMethodId
      const next = bed.salesService.checkout(owner, {
        checkoutKey: 'after-upgrade',
        lines: [{ variantId, quantityMilli: 2_000, unitPriceMinor: 320_00 }],
        payments: [{ paymentMethodId: cashId, amountMinor: 640_00 }]
      })
      expect(next.invoiceNumber).toBe('INV000004')
      bed.returnService.create(owner, {
        saleId: next.saleId,
        reason: null,
        lines: [
          {
            saleItemId: next.lines[0]!.saleItemId,
            quantityMilli: 1_000,
            disposition: 'restock',
            returnReasonCode: null
          }
        ],
        refunds: [{ paymentMethodId: cashId, amountMinor: 320_00 }]
      })
      const another = bed.salesService.checkout(owner, {
        checkoutKey: 'after-upgrade-2',
        lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: 320_00 }],
        payments: [{ paymentMethodId: cashId, amountMinor: 320_00 }]
      })
      bed.salesService.voidSale(owner, { saleId: another.saleId, reason: 'Test' })

      // Switching Electronics on later changes none of the old figures, and a new tracked
      // product works beside the old ones.
      const salesBefore = bed.reportService.sales(owner, { from: '2026-01-01', to: '2026-12-31' })
      bed.moduleService.setEnabled(owner, { code: 'electronics', enabled: true })
      expect(bed.reportService.sales(owner, { from: '2026-01-01', to: '2026-12-31' })).toEqual(
        salesBefore
      )
      expect(bed.inventory.findVariantStock(variantId)?.onHandMilli).toBeGreaterThan(0)
      const phone = bed.productService.create(owner, {
        name: 'Phone X',
        categoryId: null,
        taxClassId: bed.taxClasses.list().find((t) => t.name === 'GST 18%')!.taxClassId,
        hsnCode: null,
        tracksInventory: true,
        variants: [
          {
            variantName: null,
            sku: 'PHONE-X',
            unitCode: 'pcs',
            sellingPriceMinor: 10_000_00,
            mrpMinor: 10_000_00,
            costPriceMinor: 8_000_00,
            reorderLevelMilli: 0,
            barcodes: []
          }
        ]
      })
      bed.serialService.setTracking(owner, {
        productId: phone.productId,
        tracksSerials: true,
        warrantyMonths: 12
      })
      bed.inventoryService.adjust(owner, {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: phone.variants[0]!.variantId, quantityDeltaMilli: 1000 }],
        serials: {
          lines: [{ variantId: phone.variants[0]!.variantId, add: [{ serialPrimary: 'SN-1' }] }]
        }
      })
      expect(bed.serialService.find(owner, 'SN-1')[0]!.status).toBe('IN_STOCK')
      expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])

      expect(checkIntegrity(db, 'full').ok).toBe(true)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
    } finally {
      db.close()
    }
  })
})
