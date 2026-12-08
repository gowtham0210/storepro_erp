import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { TEST_STORE } from '@shared/test/stores'
import { createTestbed, OWNER } from '../auth/test/testbed'
import { Database } from '../db/database'
import { checkIntegrity } from '../db/integrity'
import { migrate } from '../db/migrator'
import { migrations } from '../db/migrations'
import { fixedClock, useMigratedDb } from '../db/test/testDb'
import { createTestLogger, useTempDir } from '../test/helpers'
import { setUpStore, taxClassId, variant } from '../test/store'

/**
 * M30-18: failures part-way through a receipt, a sale, a return, an exchange and a void, all with
 * serial numbers. Whatever step fails, nothing is half-saved: no document, no device event, no
 * stock change, no used document number, and stock still equals the devices in stock. After the
 * failure the same request works. The last part kills a real process (no shutdown code runs, as in a
 * power cut) while it is writing devices to the database.
 */

const PRICE = 10_000_00

/** The tables a receipt, sale, return or exchange writes to, and the document numbers. */
const TABLES = [
  'goods_receipts',
  'goods_receipt_items',
  'sales',
  'sale_items',
  'sale_payments',
  'sale_item_warranties',
  'sale_voids',
  'sale_returns',
  'sale_return_items',
  'return_refunds',
  'exchanges',
  'serial_units',
  'serial_events',
  'audit_logs',
  'document_sequences'
]

function stateOf(db: Database) {
  return {
    rows: Object.fromEntries(
      TABLES.map((table) => [table, db.all(`SELECT * FROM ${table} ORDER BY 1, 2`)])
    ),
    statuses: db.all('SELECT * FROM v_serial_status ORDER BY serial_unit_id'),
    stock: db.all('SELECT * FROM v_stock_on_hand ORDER BY 1')
  }
}

function expectHealthy(db: Database): void {
  expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
  expect(checkIntegrity(db, 'full').ok).toBe(true)
  expect(db.all('PRAGMA foreign_key_check')).toEqual([])
}

describe('Failures part-way through a device receipt, sale, return, exchange or void (M30-18)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let cash: number
  let supplierId: number
  let key = 0

  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const statusOf = (serial: string): string | undefined =>
    bed.serialService.find(bed.actor(), serial)[0]?.status

  const receive = (...serials: string[]) =>
    bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId: phone, quantityMilli: serials.length * 1000, unitCostMinor: 8_000_00 }],
      post: true,
      serials: {
        lines: [{ lineNumber: 1, entries: serials.map((serialPrimary) => ({ serialPrimary })) }]
      }
    })
  const sell = (serials: string[], checkoutKey = `chk-${++key}`) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey,
      lines: [
        {
          variantId: phone,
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
      ]
    })
  const returnInput = (sale: ReturnType<typeof sell>, serials: string[]) => ({
    saleId: sale.saleId,
    reason: null,
    lines: [
      {
        saleItemId: sale.lines[0]!.saleItemId,
        quantityMilli: serials.length * 1000,
        disposition: 'restock' as const,
        serials: serials.map((s) => ({ serialUnitId: unitId(s), condition: 'sealed' as const }))
      }
    ],
    refunds: [{ paymentMethodId: cash, amountMinor: serials.length * PRICE }]
  })

  /** Makes the database refuse the Nth device event of a kind, as a full disk or a crash would. */
  const failOnEvent = (eventType: string, alreadyWritten: number): void => {
    getDb().exec(`
      CREATE TRIGGER fault_on_event BEFORE INSERT ON serial_events
      WHEN NEW.event_type = '${eventType}'
        AND (SELECT count(*) FROM serial_events WHERE event_type = '${eventType}'
             AND serial_event_id > (SELECT coalesce(max(serial_event_id), 0) FROM serial_events
                                    WHERE event_type NOT IN ('${eventType}'))) >= ${alreadyWritten}
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
  }
  /** Makes the database refuse the audit entry, which is the last thing each of them writes. */
  const failOnAudit = (action: string): void => {
    getDb().exec(`
      CREATE TRIGGER fault_on_audit BEFORE INSERT ON audit_logs
      WHEN NEW.action = '${action}'
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
  }
  const repair = (): void => {
    getDb().exec('DROP TRIGGER IF EXISTS fault_on_event; DROP TRIGGER IF EXISTS fault_on_audit')
  }

  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const created = bed.productService.create(bed.actor(), {
      name: 'Phone X',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          sku: 'PHONE-X',
          unitCode: 'pcs',
          sellingPriceMinor: PRICE,
          mrpMinor: PRICE,
          costPriceMinor: 8_000_00
        })
      ]
    })
    bed.serialService.setTracking(bed.actor(), {
      productId: created.productId,
      tracksSerials: true,
      warrantyMonths: 12
    })
    phone = created.variants[0]!.variantId
    supplierId = bed.supplierService.create(bed.actor(), {
      name: 'Sri Balaji Traders',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
  })

  describe('receiving devices', () => {
    it('a failure on the last device keeps none of them, and the same receipt then works', () => {
      const before = stateOf(getDb())
      failOnEvent('RECEIVED', 2)
      expect(() => receive('R-1', 'R-2', 'R-3')).toThrow(/disk full/)
      expect(stateOf(getDb())).toEqual(before)
      expect(bed.serialService.find(bed.actor(), 'R-1')).toEqual([])
      expectHealthy(getDb())

      repair()
      const saved = receive('R-1', 'R-2', 'R-3')
      expect(saved.receiptNumber).toBe('GRN000001')
      expect(statusOf('R-3')).toBe('IN_STOCK')
      expect(bed.inventory.findVariantStock(phone)?.onHandMilli).toBe(3000)
      expectHealthy(getDb())
    })

    for (const action of ['goods_receipt.created', 'goods_receipt.posted']) {
      it(`a failure at the audit entry (${action}) keeps none of the devices`, () => {
        const before = stateOf(getDb())
        failOnAudit(action)
        expect(() => receive('R-1', 'R-2')).toThrow(/disk full/)
        expect(stateOf(getDb())).toEqual(before)
        expectHealthy(getDb())
        repair()
        expect(receive('R-1', 'R-2').receiptNumber).toBe('GRN000001')
      })
    }
  })

  describe('selling devices', () => {
    beforeEach(() => {
      receive('S-1', 'S-2', 'S-3')
    })

    it('a failure on the second device keeps no sale, and the same bill then works', () => {
      const before = stateOf(getDb())
      failOnEvent('SOLD', 1)
      expect(() => sell(['S-1', 'S-2'], 'same-key')).toThrow(/disk full/)
      expect(stateOf(getDb())).toEqual(before)
      expect(statusOf('S-1')).toBe('IN_STOCK')
      expect(statusOf('S-2')).toBe('IN_STOCK')
      expectHealthy(getDb())

      repair()
      const saved = sell(['S-1', 'S-2'], 'same-key')
      expect(saved.invoiceNumber).toBe('INV000001')
      expect(statusOf('S-1')).toBe('SOLD')
      expect(statusOf('S-2')).toBe('SOLD')
      expect(bed.inventory.findVariantStock(phone)?.onHandMilli).toBe(1000)
      expectHealthy(getDb())
    })

    it('a failure at the audit entry keeps no sale, no warranty and no payment', () => {
      const before = stateOf(getDb())
      failOnAudit('sale.created')
      expect(() => sell(['S-1'])).toThrow(/disk full/)
      expect(stateOf(getDb())).toEqual(before)
      expectHealthy(getDb())
      repair()
      expect(sell(['S-1']).invoiceNumber).toBe('INV000001')
    })

    it('a failure while voiding keeps the sale and the devices sold', () => {
      const sale = sell(['S-1', 'S-2'])
      const before = stateOf(getDb())
      failOnEvent('SALE_VOIDED', 1)
      expect(() =>
        bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
      ).toThrow(/disk full/)
      expect(stateOf(getDb())).toEqual(before)
      expect(statusOf('S-1')).toBe('SOLD')
      expect(statusOf('S-2')).toBe('SOLD')
      expectHealthy(getDb())
      repair()
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
      expect(statusOf('S-1')).toBe('IN_STOCK')
      expectHealthy(getDb())
    })
  })

  describe('taking devices back', () => {
    it('a failure on the second device keeps no return and no refund, and the same return then works', () => {
      receive('B-1', 'B-2', 'B-3')
      const sale = sell(['B-1', 'B-2'])
      const before = stateOf(getDb())
      failOnEvent('RETURNED_RESTOCK', 1)
      expect(() =>
        bed.returnService.create(bed.actor(), returnInput(sale, ['B-1', 'B-2']))
      ).toThrow(/disk full/)
      expect(stateOf(getDb())).toEqual(before)
      expect(statusOf('B-1')).toBe('SOLD')
      expect(statusOf('B-2')).toBe('SOLD')
      expectHealthy(getDb())

      repair()
      const made = bed.returnService.create(bed.actor(), returnInput(sale, ['B-1', 'B-2']))
      expect(made.returnNumber).toBe('CN000001')
      expect(statusOf('B-1')).toBe('IN_STOCK')
      expect(statusOf('B-2')).toBe('IN_STOCK')
      expectHealthy(getDb())
    })

    it('a failure at the audit entry keeps no return', () => {
      receive('B-1', 'B-2')
      const sale = sell(['B-1'])
      const before = stateOf(getDb())
      failOnAudit('return.created')
      expect(() => bed.returnService.create(bed.actor(), returnInput(sale, ['B-1']))).toThrow(
        /disk full/
      )
      expect(stateOf(getDb())).toEqual(before)
      expectHealthy(getDb())
      repair()
      bed.returnService.create(bed.actor(), returnInput(sale, ['B-1']))
      expect(statusOf('B-1')).toBe('IN_STOCK')
    })
  })

  describe('exchanging devices', () => {
    const exchange = (sale: ReturnType<typeof sell>, back: string, replacement: string) =>
      bed.exchangeService.create(bed.actor(), {
        checkoutKey: 'ex-1',
        saleId: sale.saleId,
        reason: null,
        returnLines: [
          {
            saleItemId: sale.lines[0]!.saleItemId,
            quantityMilli: 1000,
            disposition: 'restock',
            serials: [{ serialUnitId: unitId(back), condition: 'sealed' }]
          }
        ],
        replacementLines: [
          {
            variantId: phone,
            quantityMilli: 1000,
            unitPriceMinor: PRICE,
            serialUnitIds: [unitId(replacement)]
          }
        ],
        settlement: []
      })

    it('a failure on the replacement device undoes the return half too', () => {
      receive('X-1', 'X-2')
      const sale = sell(['X-1'])
      const before = stateOf(getDb())
      // The replacement is the second device sold, after the original sale.
      failOnEvent('SOLD', 0)
      expect(() => exchange(sale, 'X-1', 'X-2')).toThrow(/disk full/)
      expect(stateOf(getDb())).toEqual(before)
      expect(statusOf('X-1')).toBe('SOLD')
      expect(statusOf('X-2')).toBe('IN_STOCK')
      expectHealthy(getDb())

      repair()
      exchange(sale, 'X-1', 'X-2')
      expect(statusOf('X-1')).toBe('IN_STOCK')
      expect(statusOf('X-2')).toBe('SOLD')
      expectHealthy(getDb())
    })

    it('a failure at the exchange audit entry, after both halves are written, keeps neither', () => {
      receive('X-1', 'X-2')
      const sale = sell(['X-1'])
      const before = stateOf(getDb())
      failOnAudit('exchange.created')
      expect(() => exchange(sale, 'X-1', 'X-2')).toThrow(/disk full/)
      expect(stateOf(getDb())).toEqual(before)
      expectHealthy(getDb())
    })
  })
})

/**
 * The till that gets killed: it opens the store database with the production settings and writes
 * devices with the document that carries them, then waits to be killed. With `commit` it commits
 * first; without, everything is written but not committed.
 */
const DEVICE_TILL_SCRIPT = (now: number) => `
import { DatabaseSync } from 'node:sqlite'
const [path, mode, commit, variantId, userId, supplierId, unitIds, saleItemId] = process.argv.slice(2)
const db = new DatabaseSync(path)
db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL')
const units = unitIds.split(',').filter(Boolean).map(Number)
const id = (r) => Number(r.lastInsertRowid)
db.exec('BEGIN IMMEDIATE')
if (mode === 'receipt') {
  const receipt = id(db.prepare(
    "INSERT INTO goods_receipts (receipt_number, supplier_id, created_by_user_id, created_at, updated_at) VALUES ('GRN000099', ?, ?, ${now}, ${now})"
  ).run(Number(supplierId), Number(userId)))
  const item = id(db.prepare(
    'INSERT INTO goods_receipt_items (goods_receipt_id, line_number, variant_id, quantity_milli, unit_cost_minor) VALUES (?, 1, ?, 2000, 800000)'
  ).run(receipt, Number(variantId)))
  db.prepare("UPDATE goods_receipts SET posted_at = ${now}, posted_by_user_id = ? WHERE goods_receipt_id = ?").run(Number(userId), receipt)
  for (const serial of ['K-1', 'K-2']) {
    const unit = id(db.prepare('INSERT INTO serial_units (variant_id, serial_primary, created_at) VALUES (?, ?, ${now})').run(Number(variantId), serial))
    db.prepare("INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, goods_receipt_item_id) VALUES (?, 'RECEIVED', ${now}, ?, ?)").run(unit, Number(userId), item)
  }
} else if (mode === 'sale') {
  const sale = id(db.prepare(
    "INSERT INTO sales (invoice_number, checkout_key, completed_at, cashier_user_id, prices_include_tax) VALUES ('INV000099', 'kill-key', ${now}, ?, 1)"
  ).run(Number(userId)))
  units.forEach((unit, i) => {
    const item = id(db.prepare(
      "INSERT INTO sale_items (sale_id, line_number, variant_id, description, unit_code, quantity_milli, unit_price_minor) VALUES (?, ?, ?, 'Phone X', 'pcs', 1000, 1000000)"
    ).run(sale, i + 1, Number(variantId)))
    db.prepare('INSERT INTO sale_item_warranties (sale_item_id, warranty_months) VALUES (?, 12)').run(item)
    db.prepare("INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, sale_item_id) VALUES (?, 'SOLD', ${now}, ?, ?)").run(unit, Number(userId), item)
  })
  db.prepare("INSERT INTO sale_payments (sale_id, payment_method_id, amount_minor) SELECT ?, payment_method_id, 2000000 FROM payment_methods WHERE method_code = 'cash'").run(sale)
} else {
  const ret = id(db.prepare(
    "INSERT INTO sale_returns (return_number, sale_id, returned_at, processed_by_user_id) SELECT 'CN000099', sale_id, ${now}, ? FROM sale_items WHERE sale_item_id = ?"
  ).run(Number(userId), Number(saleItemId)))
  const item = id(db.prepare(
    "INSERT INTO sale_return_items (sale_return_id, sale_item_id, disposition, quantity_milli, credit_amount_minor) VALUES (?, ?, 'restock', 1000, 1000000)"
  ).run(ret, Number(saleItemId)))
  db.prepare("INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, sale_return_item_id, return_condition) VALUES (?, 'RETURNED_RESTOCK', ${now}, ?, ?, 'sealed')").run(units[0], Number(userId), item)
  db.prepare("INSERT INTO return_refunds (sale_return_id, payment_method_id, amount_minor) SELECT ?, payment_method_id, 1000000 FROM payment_methods WHERE method_code = 'cash'").run(ret)
}
if (commit === 'commit') db.exec('COMMIT')
console.log(commit === 'commit' ? 'COMMITTED' : 'WRITTEN')
setInterval(() => {}, 1000)
`

describe('A process killed while writing devices (M30-18)', () => {
  const tempDir = useTempDir()

  /** A store file with Phone X, three devices in stock and one sold, ready for the till. */
  async function createStore() {
    const path = join(tempDir(), 'storepro.db')
    const db = Database.open(path)
    migrate(db, migrations, {
      appVersion: 'test',
      backupDir: null,
      clock: fixedClock,
      logger: createTestLogger()
    })
    const bed = createTestbed(db)
    await bed.storeService.completeSetup({ store: TEST_STORE, administrator: OWNER })
    const actor = bed.actor()
    bed.moduleService.setEnabled(actor, { code: 'electronics', enabled: true })
    const created = bed.productService.create(actor, {
      name: 'Phone X',
      categoryId: null,
      taxClassId: bed.taxClasses.list().find((t) => t.name === 'GST 18%')!.taxClassId,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          sku: 'PHONE-X',
          unitCode: 'pcs',
          sellingPriceMinor: PRICE,
          mrpMinor: PRICE,
          costPriceMinor: 8_000_00
        })
      ]
    })
    bed.serialService.setTracking(actor, {
      productId: created.productId,
      tracksSerials: true,
      warrantyMonths: 12
    })
    const variantId = created.variants[0]!.variantId
    const supplier = bed.supplierService.create(actor, {
      name: 'Sri Balaji Traders',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    bed.purchaseService.saveReceipt(actor, {
      supplierId: supplier,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId, quantityMilli: 4000, unitCostMinor: 8_000_00 }],
      post: true,
      serials: {
        lines: [
          {
            lineNumber: 1,
            entries: ['D-1', 'D-2', 'D-3', 'D-4'].map((serialPrimary) => ({ serialPrimary }))
          }
        ]
      }
    })
    const unit = (serial: string): number => bed.serialService.find(actor, serial)[0]!.serialUnitId
    const cash = bed.paymentService
      .listMethods()
      .find((m) => m.methodCode === 'cash')!.paymentMethodId
    const sold = bed.salesService.checkout(actor, {
      checkoutKey: 'first-sale',
      lines: [
        {
          variantId,
          quantityMilli: 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: [unit('D-1')]
        }
      ],
      payments: [{ paymentMethodId: cash, amountMinor: PRICE, tenderedMinor: PRICE }]
    })
    const facts = {
      path,
      variantId,
      userId: actor.userId,
      supplierId: supplier,
      sellable: [unit('D-2'), unit('D-3')],
      soldUnit: unit('D-1'),
      saleItemId: sold.lines[0]!.saleItemId
    }
    const before = stateOf(db)
    db.close()
    return { ...facts, before }
  }

  type Facts = Awaited<ReturnType<typeof createStore>>
  type Mode = 'receipt' | 'sale' | 'return'

  /** Runs the till, waits until it reports, then kills it without warning. */
  async function runAndKill(facts: Facts, mode: Mode, commit: boolean): Promise<void> {
    const script = join(tempDir(), `till-${mode}.mjs`)
    writeFileSync(script, DEVICE_TILL_SCRIPT(fixedClock.now()))
    const units = mode === 'return' ? [facts.soldUnit] : facts.sellable
    const child = spawn(
      process.execPath,
      [
        '--disable-warning=ExperimentalWarning',
        script,
        facts.path,
        mode,
        commit ? 'commit' : 'open',
        String(facts.variantId),
        String(facts.userId),
        String(facts.supplierId),
        units.join(','),
        String(facts.saleItemId)
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let stderr = ''
    child.stderr.on('data', (chunk) => (stderr += String(chunk)))
    const expected = commit ? 'COMMITTED' : 'WRITTEN'
    await new Promise<void>((resolve, reject) => {
      let out = ''
      child.stdout.on('data', (chunk) => {
        out += String(chunk)
        if (out.includes(expected)) resolve()
      })
      child.once('exit', () => reject(new Error(`The till exited early: ${stderr}`)))
    })
    const exited = new Promise((resolve) => child.once('exit', resolve))
    child.kill('SIGKILL')
    await exited
  }

  for (const mode of ['receipt', 'sale', 'return'] as const) {
    it(`leaves no trace of a ${mode} that was not yet committed, and the shop carries on`, async () => {
      const facts = await createStore()
      await runAndKill(facts, mode, false)

      const db = Database.open(facts.path)
      try {
        expect(stateOf(db)).toEqual(facts.before)
        expectHealthy(db)

        // The shop starts again and does the same thing the proper way.
        const bed = createTestbed(db)
        await bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
        const actor = bed.actor()
        const cash = bed.paymentService
          .listMethods()
          .find((m) => m.methodCode === 'cash')!.paymentMethodId
        if (mode === 'receipt') {
          const saved = bed.purchaseService.saveReceipt(actor, {
            supplierId: facts.supplierId,
            purchaseOrderId: null,
            supplierInvoiceNumber: null,
            supplierInvoiceDate: null,
            lines: [{ variantId: facts.variantId, quantityMilli: 2000, unitCostMinor: 8_000_00 }],
            post: true,
            serials: {
              lines: [
                { lineNumber: 1, entries: [{ serialPrimary: 'K-1' }, { serialPrimary: 'K-2' }] }
              ]
            }
          })
          expect(saved.receiptNumber).toBe('GRN000002')
        } else if (mode === 'sale') {
          const sale = bed.salesService.checkout(actor, {
            checkoutKey: 'kill-key',
            lines: [
              {
                variantId: facts.variantId,
                quantityMilli: 2000,
                unitPriceMinor: PRICE,
                serialUnitIds: facts.sellable
              }
            ],
            payments: [{ paymentMethodId: cash, amountMinor: 2 * PRICE, tenderedMinor: 2 * PRICE }]
          })
          expect(sale.invoiceNumber).toBe('INV000002')
        } else {
          const made = bed.returnService.create(actor, {
            saleId: bed.salesService.get(actor, 1).saleId,
            reason: null,
            lines: [
              {
                saleItemId: facts.saleItemId,
                quantityMilli: 1000,
                disposition: 'restock',
                serials: [{ serialUnitId: facts.soldUnit, condition: 'sealed' }]
              }
            ],
            refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
          })
          expect(made.returnNumber).toBe('CN000001')
        }
        expectHealthy(db)
      } finally {
        db.close()
      }
    })
  }

  it('keeps a sale of devices that was committed just before the kill, whole', async () => {
    const facts = await createStore()
    await runAndKill(facts, 'sale', true)

    const db = Database.open(facts.path)
    try {
      expect(db.get<{ n: number }>('SELECT count(*) AS n FROM sales')!.n).toBe(2)
      expect(db.get<{ n: number }>('SELECT count(*) AS n FROM sale_items')!.n).toBe(3)
      expect(db.get<{ n: number }>('SELECT count(*) AS n FROM sale_item_warranties')!.n).toBe(3)
      expect(
        db.get<{ n: number }>(`SELECT count(*) AS n FROM v_serial_status WHERE status = 'SOLD'`)!.n
      ).toBe(3)
      expectHealthy(db)
    } finally {
      db.close()
    }
  })
})
