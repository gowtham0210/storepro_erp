import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it } from 'vitest'
import type { CheckoutInput } from '@shared/ipc/contract'
import { createTestbed, OWNER } from '../auth/test/testbed'
import { Database } from '../db/database'
import {
  insertGoodsReceipt,
  insertProduct,
  insertReturn,
  insertSale,
  insertSupplier
} from '../db/dev/builders'
import { checkIntegrity } from '../db/integrity'
import { migrate } from '../db/migrator'
import { migrations } from '../db/migrations'
import { useTempDir } from '../test/helpers'
import { type FileBackedStore, migrateOpts, openFileBackedStore } from './test/fileBackedStore'

/**
 * M20-09: backup → restore → consistency with the Electronics data (Release 1.2): every device,
 * its full history, its warranty, and the figures built on them come back exactly. Also a backup
 * made by Release 1.1 (schema 20) restored into 1.2, which must keep every figure and show no
 * Electronics screen or device row.
 */

const PRICE = 10_000_00
const RELEASE_11_SCHEMA = 20

type Env = FileBackedStore

/** Everything the device features keep, as the app reads it: raw rows, views, reports and lookups. */
function snapshot(env: Env, customerId: number) {
  const { db, bed } = env
  const actor = bed.actor()
  const range = { from: '2026-01-01', to: '2026-12-31' }
  const history = (serial: string) => {
    const device = bed.serialService.find(actor, serial)[0]!
    return { device, history: bed.serialService.history(actor, device.serialUnitId) }
  }
  return {
    rows: Object.fromEntries(
      [
        'enabled_modules',
        'serial_settings',
        'serial_units',
        'serial_events',
        'sale_item_warranties',
        'held_bill_item_serials',
        'goods_receipts',
        'goods_receipt_items',
        'stock_adjustments',
        'stock_adjustment_items',
        'sales',
        'sale_items',
        'sale_payments',
        'sale_voids',
        'sale_returns',
        'sale_return_items',
        'return_refunds',
        'exchanges',
        'document_sequences'
      ].map((table) => [table, db.all(`SELECT * FROM ${table} ORDER BY 1, 2`)])
    ),
    views: Object.fromEntries(
      [
        'v_serial_current',
        'v_serial_status',
        'v_serial_warranty',
        'v_serial_stock_parity',
        'v_stock_on_hand',
        'v_sale_totals',
        'v_sale_return_totals'
      ].map((view) => [view, db.all(`SELECT * FROM ${view} ORDER BY 1, 2`)])
    ),
    devicesInStock: bed.deviceReportService.inStock(actor, { status: 'all', limit: 500 }),
    placeholders: bed.deviceReportService.inStock(actor, { placeholdersOnly: true, limit: 500 }),
    warranty: [30, 60, 90].map((withinDays) =>
      bed.deviceReportService.warranty(actor, { withinDays })
    ),
    devicesSold: bed.deviceReportService.sold(actor, { ...range, limit: 500 }),
    customerDevices: bed.serialService.customerDevices(actor, customerId),
    lookups: ['P-01', 'P-02', 'P-05', 'P-06', 'E-01'].map(history),
    sales: bed.reportService.sales(actor, range).summary
  }
}

describe('Backup and restore with the Electronics data (M20-09)', () => {
  const getTempDir = useTempDir()

  it('restores every device with its history, warranty and report figures, and keeps working', async () => {
    const sourceDir = getTempDir()
    const freshDir = getTempDir()
    const source = openFileBackedStore(sourceDir, 'source.db', '1.2.0')
    const fresh = openFileBackedStore(freshDir, 'fresh.db', '1.2.0')
    try {
      await source.bed.storeService.completeSetup({ store: TEST_STORE, administrator: OWNER })
      const { bed, db } = source
      const actor = bed.actor()
      bed.moduleService.setEnabled(actor, { code: 'electronics', enabled: true })
      const cash = bed.paymentService
        .listMethods()
        .find((m) => m.methodCode === 'cash')!.paymentMethodId
      const make = (name: string, sku: string, months: number): number => {
        const created = bed.productService.create(actor, {
          name,
          categoryId: null,
          taxClassId: bed.taxClasses.list()[0]!.taxClassId,
          hsnCode: null,
          tracksInventory: true,
          variants: [
            {
              variantName: null,
              sku,
              unitCode: 'pcs',
              sellingPriceMinor: PRICE,
              mrpMinor: PRICE,
              costPriceMinor: 8_000_00,
              reorderLevelMilli: 0,
              barcodes: []
            }
          ]
        })
        bed.serialService.setTracking(actor, {
          productId: created.productId,
          tracksSerials: true,
          warrantyMonths: months
        })
        return created.variants[0]!.variantId
      }
      const phone = make('Phone X', 'PHONE-X', 12)
      const earbuds = make('Earbuds Z', 'EAR-Z', 1)
      const supplierId = bed.supplierService.create(actor, {
        name: 'Sri Balaji Traders',
        contactPerson: null,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).supplierId
      const meena = bed.customerService.create(actor, {
        name: 'Meena Stores',
        phone: '+91 98765 43210',
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).customerId

      const unitId = (serial: string): number =>
        bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
      const receive = (variantId: number, ...serials: string[]) =>
        bed.purchaseService.saveReceipt(bed.actor(), {
          supplierId,
          purchaseOrderId: null,
          supplierInvoiceNumber: null,
          supplierInvoiceDate: null,
          lines: [{ variantId, quantityMilli: serials.length * 1000, unitCostMinor: 8_000_00 }],
          post: true,
          serials: {
            lines: [{ lineNumber: 1, entries: serials.map((serialPrimary) => ({ serialPrimary })) }]
          }
        })
      let key = 0
      const sell = (variantId: number, serials: string[], extra: Partial<CheckoutInput> = {}) =>
        bed.salesService.checkout(bed.actor(), {
          checkoutKey: `chk-${++key}`,
          lines: [
            {
              variantId,
              quantityMilli: serials.length * 1000,
              unitPriceMinor: PRICE,
              serialUnitIds: serials.map(unitId)
            }
          ],
          payments: [
            {
              paymentMethodId: cash,
              amountMinor: serials.length * PRICE,
              tenderedMinor: serials.length * PRICE
            }
          ],
          ...extra
        })

      // A busy week: receive, sell, return (sealed and faulty), void, exchange, write off,
      // a placeholder device, a corrected serial number and a bill on hold.
      receive(phone, 'P-01', 'P-02', 'P-03', 'P-04', 'P-05', 'P-06', 'P-07')
      receive(earbuds, 'E-01', 'E-02')
      bed.inventoryService.adjust(actor, {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: 2000 }],
        serials: {
          lines: [{ variantId: phone, add: [{ serialPrimary: 'P-08' }, { serialPrimary: null }] }],
          placeholderReason: 'No list from the supplier'
        }
      })
      const first = sell(phone, ['P-01', 'P-02', 'P-03'], { customerId: meena })
      const lineOf = (sale: typeof first) => sale.lines[0]!.saleItemId
      const giveBack = (sale: typeof first, serial: string, condition: 'sealed' | 'faulty') =>
        bed.returnService.create(bed.actor(), {
          saleId: sale.saleId,
          reason: null,
          lines: [
            {
              saleItemId: lineOf(sale),
              quantityMilli: 1000,
              disposition: condition === 'faulty' ? 'quarantine' : 'restock',
              serials: [{ serialUnitId: unitId(serial), condition }]
            }
          ],
          refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
        })
      giveBack(first, 'P-01', 'sealed')
      giveBack(first, 'P-02', 'faulty')
      const voided = sell(phone, ['P-04'])
      bed.salesService.voidSale(actor, { saleId: voided.saleId, reason: 'Wrong bill' })
      sell(phone, ['P-04'])
      sell(earbuds, ['E-01'], { customerId: meena })
      const placeholder = bed.deviceReportService.inStock(actor, { placeholdersOnly: true })
        .items[0]!.serialPrimary
      sell(phone, [placeholder], { serialReason: 'Customer waited' })
      const toSwap = sell(phone, ['P-05'])
      bed.exchangeService.create(actor, {
        checkoutKey: 'ex-1',
        saleId: toSwap.saleId,
        reason: null,
        returnLines: [
          {
            saleItemId: lineOf(toSwap),
            quantityMilli: 1000,
            disposition: 'quarantine',
            serials: [{ serialUnitId: unitId('P-05'), condition: 'faulty' }]
          }
        ],
        replacementLines: [
          {
            variantId: phone,
            quantityMilli: 1000,
            unitPriceMinor: PRICE,
            serialUnitIds: [unitId('P-01')]
          }
        ],
        settlement: []
      })
      bed.inventoryService.adjust(actor, {
        reasonCode: 'damage',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: -1000 }],
        serials: { lines: [{ variantId: phone, remove: ['P-06'] }] }
      })
      bed.serialService.correctSerial(actor, {
        serialUnitId: unitId('P-07'),
        serialPrimary: 'P-07A',
        serialSecondary: null,
        reason: 'Typing mistake on receiving'
      })
      bed.salesService.holdBill(actor, {
        label: 'Waiting for the customer',
        items: [{ variantId: phone, quantityMilli: 1000, serialUnitIds: [unitId('P-08')] }]
      })

      const before = snapshot(source, meena)
      // The figures are not empty, so equal snapshots mean something.
      expect(before.rows.serial_units!.length).toBe(11)
      expect(before.rows.serial_events!.length).toBeGreaterThan(20)
      expect(before.rows.sale_item_warranties!.length).toBeGreaterThan(3)
      expect(before.rows.held_bill_item_serials).toHaveLength(1)
      expect(before.rows.exchanges).toHaveLength(1)
      expect(before.rows.sale_voids).toHaveLength(1)
      expect(before.warranty[1]!.items.length).toBeGreaterThan(0)
      expect(before.devicesSold.items.length).toBeGreaterThan(4)
      expect(before.customerDevices.length).toBeGreaterThan(0)
      expect(before.views.v_serial_stock_parity).toEqual([])

      const backup = source.backups.createBackup(actor, {
        destinationDir: join(sourceDir, 'exported')
      })
      expect(backup.status).toBe('succeeded')

      await fresh.bed.storeService.completeSetup({
        store: { ...TEST_STORE, name: 'Temporary Blank Store' },
        administrator: OWNER
      })
      const freshActor = fresh.bed.actor()
      expect(fresh.db.all('SELECT * FROM serial_units')).toEqual([])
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

      // Every device row, its history, warranty, report and lookup is the same after the restore.
      expect(snapshot(fresh, meena)).toEqual(before)
      expect(checkIntegrity(fresh.db, 'full').ok).toBe(true)
      expect(fresh.db.all('PRAGMA foreign_key_check')).toEqual([])
      expect(fresh.db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])

      // The history still cannot be changed after the restore.
      expect(() => fresh.db.run('DELETE FROM serial_events')).toThrow()
      expect(() => fresh.db.run('UPDATE serial_units SET serial_primary = ?', ['X'])).toThrow()

      // And the restored store keeps working: a restored device sells and comes back, and the
      // held bill still keeps its device.
      const freshBed = fresh.bed
      const freshActor2 = freshBed.actor()
      const restoredUnit = (serial: string): number =>
        freshBed.serialService.find(freshActor2, serial)[0]!.serialUnitId
      expect(freshBed.serialService.find(freshActor2, 'P-03')[0]!.status).toBe('SOLD')
      expect(freshBed.serialService.find(freshActor2, 'P-02')[0]!.status).toBe('FAULTY')
      expect(freshBed.serialService.find(freshActor2, 'P-06')[0]!.status).toBe('WRITTEN_OFF')
      const sale = freshBed.salesService.checkout(freshActor2, {
        checkoutKey: 'after-restore',
        lines: [
          {
            variantId: phone,
            quantityMilli: 1000,
            unitPriceMinor: PRICE,
            serialUnitIds: [restoredUnit('P-07A')]
          }
        ],
        payments: [{ paymentMethodId: cash, amountMinor: PRICE, tenderedMinor: PRICE }]
      })
      expect(freshBed.serialService.find(freshActor2, 'P-07A')[0]!.status).toBe('SOLD')
      freshBed.returnService.create(freshActor2, {
        saleId: sale.saleId,
        reason: null,
        lines: [
          {
            saleItemId: sale.lines[0]!.saleItemId,
            quantityMilli: 1000,
            disposition: 'restock',
            serials: [{ serialUnitId: restoredUnit('P-07A'), condition: 'sealed' }]
          }
        ],
        refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
      })
      expect(freshBed.serialService.find(freshActor2, 'P-07A')[0]!.status).toBe('IN_STOCK')
      expect(fresh.db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
      expect(checkIntegrity(fresh.db, 'full').ok).toBe(true)
      expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    } finally {
      source.close()
      fresh.close()
    }
  })

  it('restores a Release 1.1 backup into 1.2, keeps every figure, and adds no device rows', async () => {
    const dir = getTempDir()
    // 1. A backup file made by Release 1.1: schema 20, with sales, a return, a purchase and a draft.
    const oldPath = join(dir, 'release-1-1-backup.db')
    mkdirSync(dirname(oldPath), { recursive: true })
    const old = Database.open(oldPath)
    migrate(old, migrations.slice(0, RELEASE_11_SCHEMA), migrateOpts('1.1.0'))
    const oldBed = createTestbed(old)
    await oldBed.storeService.completeSetup({
      store: { ...TEST_STORE, name: 'Kirana On 1.1' },
      administrator: OWNER
    })
    const user = oldBed.actor().userId
    const supplier = insertSupplier(old, 'Sri Balaji Traders')
    const variantId = insertProduct(old, {
      name: 'Neem Soap',
      taxClassId: oldBed.taxClasses.list()[0]!.taxClassId,
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    insertGoodsReceipt(old, {
      receiptNumber: 'GRN000001',
      supplierId: supplier,
      userId: user,
      lines: [{ variantId, quantityMilli: 24_000, unitCostMinor: 3_050 }]
    })
    const sale = insertSale(old, {
      invoiceNumber: 'INV000001',
      cashierId: user,
      lines: [{ variantId, quantityMilli: 4_000, unitPriceMinor: 4500 }],
      payments: [{ methodCode: 'cash', amountMinor: 18_000 }]
    })
    insertSale(old, {
      invoiceNumber: 'INV000002',
      cashierId: user,
      lines: [{ variantId, quantityMilli: 2_000, unitPriceMinor: 4500 }],
      payments: [{ methodCode: 'upi', amountMinor: 9_000 }]
    })
    insertReturn(old, {
      returnNumber: 'CN000001',
      saleId: sale.saleId,
      userId: user,
      items: [{ saleItemId: sale.saleItemIds[0]!, quantityMilli: 1_000, creditAmountMinor: 4500 }],
      refunds: [{ methodCode: 'cash', amountMinor: 4500 }]
    })
    const tables = [
      'sales',
      'sale_items',
      'sale_payments',
      'sale_returns',
      'sale_return_items',
      'return_refunds',
      'goods_receipts',
      'goods_receipt_items',
      'suppliers',
      'products',
      'product_variants',
      'document_sequences'
    ]
    // 1.2.2 adds one document number row, for warranty claims (WCL, migration 0025).
    const rowsOf = (db: Database) =>
      tables.map((table) =>
        db
          .all(
            table === 'document_sequences'
              ? "SELECT * FROM document_sequences WHERE document_type NOT IN ('warranty_claim', 'estimate', 'sale_order', 'delivery_challan') ORDER BY 1, 2"
              : `SELECT * FROM ${table} ORDER BY 1, 2`
          )
          // Later releases add the GST rate to received lines (0026) and the place of supply to sales
          // (0028); both are empty on old rows.
          .map((row) => {
            const {
              gst_rate_bp: _rate,
              place_of_supply_code: _place,
              line_note: _note,
              payment_terms_days: _terms,
              state_code: _state,
              shipping_address: _shipping,
              location: _location,
              // The linked pack of a line (0038), empty on old rows.
              stock_variant_id: _stockVariant,
              pack_factor_milli: _packFactor,
              // What a receipt keeps from the day it was posted, and its round-off (0039).
              total_includes_gst: _includesGst,
              round_off_minor: _roundOff,
              supplier_name: _supplierName,
              supplier_tax_number: _supplierTaxNumber,
              item_name: _itemName,
              ...rest
            } = row as Record<string, unknown>
            if (table === 'goods_receipt_items') delete rest['hsn_code']
            // Sales have a round-off of their own, which must not change.
            return table === 'sales' ? { ...rest, round_off_minor: _roundOff } : rest
          })
      )
    const viewsOf = (db: Database) =>
      ['v_sale_totals', 'v_sale_return_totals', 'v_stock_on_hand', 'v_supplier_balances'].map(
        (view) => db.all(`SELECT * FROM ${view}`)
      )
    const rowsBefore = rowsOf(old)
    const viewsBefore = viewsOf(old)
    const movementsBefore = old.all('SELECT * FROM v_inventory_movements')
    old.close()

    // 2. A 1.2 install restores it.
    const env = openFileBackedStore(dir, 'current.db', '1.2.0')
    try {
      await env.bed.storeService.completeSetup({
        store: { ...TEST_STORE, name: 'New Install' },
        administrator: OWNER
      })
      const actor = env.bed.actor()
      const validation = env.backups.validateBackup(actor, { filePath: oldPath })
      expect(validation).toMatchObject({
        valid: true,
        schemaVersion: RELEASE_11_SCHEMA,
        needsMigration: true,
        currentSchemaVersion: migrations.at(-1)!.version
      })
      const restored = env.backups.restoreBackup(actor, {
        filePath: oldPath,
        relaunchAfterRestore: false
      })
      expect(restored.fromSchemaVersion).toBe(RELEASE_11_SCHEMA)
      expect(restored.migrationsApplied).toEqual(
        migrations.slice(RELEASE_11_SCHEMA).map((m) => m.version)
      )
      expect(existsSync(restored.safetyCopyPath)).toBe(true)
      await env.bed.auth.signIn({ username: OWNER.username, password: OWNER.password })

      // Every row, figure and report is what it was on 1.1.
      const { db, bed } = env
      expect(rowsOf(db)).toEqual(rowsBefore)
      expect(viewsOf(db)).toEqual(viewsBefore)
      expect(db.all('SELECT * FROM v_inventory_movements')).toEqual(movementsBefore)
      const range = { from: '2026-01-01', to: '2026-12-31' }
      const sales = bed.reportService.sales(bed.actor(), range).summary
      expect(sales.refundsMinor).toBe(4500)
      expect(sales.collectedMinor).toBe(sales.billedMinor)

      // Nothing about devices appears: no device rows, and the module stays off.
      expect(db.all('SELECT * FROM serial_units')).toEqual([])
      expect(db.all('SELECT * FROM serial_events')).toEqual([])
      expect(db.all('SELECT * FROM sale_item_warranties')).toEqual([])
      expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
      expect(bed.moduleService.isEnabled('electronics')).toBe(false)
      expect(checkIntegrity(db, 'full').ok).toBe(true)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])

      // The store carries on selling the ordinary way, and turning Electronics on later changes
      // none of the old figures.
      const cash = bed.paymentService
        .listMethods()
        .find((m) => m.methodCode === 'cash')!.paymentMethodId
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'after-upgrade',
        lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: 4500 }],
        payments: [{ paymentMethodId: cash, amountMinor: 4500, tenderedMinor: 4500 }]
      })
      const afterSale = bed.reportService.sales(bed.actor(), range).summary
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
      expect(bed.reportService.sales(bed.actor(), range).summary).toEqual(afterSale)
      expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    } finally {
      env.close()
    }
  })
})
