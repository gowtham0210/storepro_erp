import { join } from 'node:path'
import { PERMISSION_CODES } from '@shared/permissions'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Actor } from '../auth/access'
import { createTestbed, type Testbed } from '../auth/test/testbed'
import { Database } from '../db/database'
import {
  insertCustomer,
  insertGoodsReceipt,
  insertProduct,
  insertReturn,
  insertSale,
  insertSupplier
} from '../db/dev/builders'
import { seedPerfData } from '../db/dev/seedPerfData'
import { checkIntegrity } from '../db/integrity'
import { migrate } from '../db/migrator'
import { migrations } from '../db/migrations'
import { fixedClock } from '../db/test/testDb'
import { createTestLogger, useTempDir } from '../test/helpers'

/**
 * M30-19: the Release 1.2 targets with 50,000 devices, measured through the services the screens
 * call. 20 tracked products with 2,500 devices each, received in 500 goods receipts; 15,000 of
 * them sold on 5,000 invoices to 200 customers, with 300 sealed and 200 faulty returns. Run with
 * `npm run test:perf`.
 *
 * Finding a device while billing has the PRD §11 scan target (under 100 ms) because the cashier
 * waits for it. The warranty lookup is a search box (under 300 ms). A checkout with devices keeps
 * the 500 ms checkout target. The reports and the check that stock equals devices use the same
 * provisional report targets as `servicePerformance.perf.test.ts`. All apply to the reference
 * hardware.
 */
const PRODUCTS = 20
const DEVICES_PER_PRODUCT = 2_500
const RECEIPT_SIZE = 100
const DEVICES = PRODUCTS * DEVICES_PER_PRODUCT
const SOLD_PER_PRODUCT = 750
const CUSTOMERS = 200
const DAY_MS = 24 * 60 * 60 * 1000

const results: { measurement: string; ms: string; target: string }[] = []

function time<T>(fn: () => T): { value: T; ms: number } {
  const started = performance.now()
  const value = fn()
  return { value, ms: performance.now() - started }
}

async function timeAsync<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = performance.now()
  const value = await fn()
  return { value, ms: performance.now() - started }
}

const worstOf = (runs: number, fn: (i: number) => unknown): number => {
  let worst = 0
  for (let i = 0; i < runs; i++) worst = Math.max(worst, time(() => fn(i)).ms)
  return worst
}

/** Every third device is a Dual-SIM phone: a 15-digit IMEI and a second IMEI. */
const primaryOf = (n: number): string =>
  n % 3 === 0 ? `49${String(n).padStart(13, '0')}` : `PF${String(n).padStart(6, '0')}`
const secondaryOf = (n: number): string | null =>
  n % 3 === 0 ? `35${String(n).padStart(13, '0')}` : null

describe('release 1.2 performance (50,000 devices)', () => {
  const tempDir = useTempDir()
  let db: Database
  let bed: Testbed
  let actor: Actor
  const variantIds: number[] = []
  let seedMs = 0
  let phoneOfBusyCustomer = ''
  let busyInvoice = ''

  beforeAll(() => {
    const started = performance.now()
    db = Database.open(join(tempDir(), 'perf-1-2.db'))
    migrate(db, migrations, {
      appVersion: 'perf',
      backupDir: null,
      clock: fixedClock,
      logger: createTestLogger()
    })
    // The ordinary catalogue and a little trading, as in a real electronics shop that also sells
    // accessories.
    seedPerfData(db, { products: 2000, days: 5, salesPerDay: 100 })
    bed = createTestbed(db)
    actor = {
      userId: 1,
      username: 'owner',
      displayName: 'owner',
      roleCode: 'administrator',
      permissions: new Set(PERMISSION_CODES),
      override: null
    }
    bed.moduleService.setEnabled(actor, { code: 'electronics', enabled: true })

    const now = fixedClock.now()
    const taxClassId = db.get<{ id: number }>('SELECT min(tax_class_id) AS id FROM tax_classes')!.id
    const supplierId = insertSupplier(db, 'Sri Balaji Traders')
    const customers = Array.from({ length: CUSTOMERS }, (_, i) =>
      insertCustomer(db, `Customer ${i + 1}`, {
        phone: `98400${String(10000 + i)}`,
        allowCredit: false
      })
    )
    phoneOfBusyCustomer = `98400${String(10000)}`

    // 20 tracked products.
    for (let p = 0; p < PRODUCTS; p++) {
      const created = insertProduct(db, {
        name: `Phone Model ${p + 1}`,
        taxClassId,
        variants: [{ sku: `PHONE-${p + 1}`, priceMinor: 10_000_00, costMinor: 8_000_00 }]
      })
      db.run(
        'INSERT INTO serial_settings (product_id, tracks_serials, warranty_months) VALUES (?, 1, ?)',
        [created.productId, p % 3 === 0 ? 3 : 12]
      )
      variantIds.push(created.variantIds[0]!)
    }

    // Receive every device, 100 to a goods receipt, each with its serial number.
    let n = 0
    let receiptNumber = 0
    const unitIdOf: number[][] = variantIds.map(() => [])
    db.transaction(() => {
      for (let p = 0; p < PRODUCTS; p++) {
        for (let r = 0; r < DEVICES_PER_PRODUCT / RECEIPT_SIZE; r++) {
          const receiptId = insertGoodsReceipt(db, {
            receiptNumber: `GRN-P${String(++receiptNumber).padStart(6, '0')}`,
            supplierId,
            userId: 1,
            lines: [
              {
                variantId: variantIds[p]!,
                quantityMilli: RECEIPT_SIZE * 1000,
                unitCostMinor: 8_000_00
              }
            ]
          })
          const itemId = db.get<{ id: number }>(
            'SELECT goods_receipt_item_id AS id FROM goods_receipt_items WHERE goods_receipt_id = ?',
            [receiptId]
          )!.id
          for (let d = 0; d < RECEIPT_SIZE; d++) {
            n += 1
            const unitId = db.run(
              'INSERT INTO serial_units (variant_id, serial_primary, serial_secondary, created_at) VALUES (?, ?, ?, ?)',
              [variantIds[p]!, primaryOf(n), secondaryOf(n), now - 100 * DAY_MS]
            ).lastInsertRowid
            unitIdOf[p]!.push(unitId)
            db.run(
              `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, goods_receipt_item_id)
               VALUES (?, 'RECEIVED', ?, 1, ?)`,
              [unitId, now - 100 * DAY_MS, itemId]
            )
          }
        }
      }
    })

    // Sell 3 devices on each invoice. The first customer is the busy one: every 40th invoice.
    let invoice = 0
    const sales: { saleItemId: number; unitId: number; productIndex: number; index: number }[] = []
    db.transaction(() => {
      for (let p = 0; p < PRODUCTS; p++) {
        for (let s = 0; s < SOLD_PER_PRODUCT / 3; s++) {
          invoice += 1
          const customerId = invoice % 40 === 0 ? customers[0]! : customers[invoice % CUSTOMERS]!
          const soldAt = now - (invoice % 60) * DAY_MS
          const invoiceNumber = `INV-P${String(invoice).padStart(6, '0')}`
          if (invoice === 40) busyInvoice = invoiceNumber
          const sale = insertSale(db, {
            invoiceNumber,
            cashierId: 1,
            customerId,
            completedAt: soldAt,
            lines: [{ variantId: variantIds[p]!, quantityMilli: 3000, unitPriceMinor: 10_000_00 }],
            payments: [{ methodCode: 'cash', amountMinor: 30_000_00 }]
          })
          const saleItemId = sale.saleItemIds[0]!
          db.run('INSERT INTO sale_item_warranties (sale_item_id, warranty_months) VALUES (?, ?)', [
            saleItemId,
            p % 3 === 0 ? 3 : 12
          ])
          for (let d = 0; d < 3; d++) {
            const unitId = unitIdOf[p]![s * 3 + d]!
            db.run(
              `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, sale_item_id)
               VALUES (?, 'SOLD', ?, 1, ?)`,
              [unitId, soldAt, saleItemId]
            )
            sales.push({ saleItemId, unitId, productIndex: p, index: s * 3 + d })
          }
        }
      }
    })

    // 300 sealed and 200 faulty returns, one device each.
    db.transaction(() => {
      const give = (
        entry: (typeof sales)[number],
        number: number,
        condition: 'sealed' | 'faulty'
      ) => {
        const returnId = insertReturn(db, {
          returnNumber: `CN-P${String(number).padStart(6, '0')}`,
          saleId: db.get<{ id: number }>(
            'SELECT sale_id AS id FROM sale_items WHERE sale_item_id = ?',
            [entry.saleItemId]
          )!.id,
          userId: 1,
          returnedAt: now - DAY_MS,
          items: [
            {
              saleItemId: entry.saleItemId,
              quantityMilli: 1000,
              creditAmountMinor: 10_000_00,
              disposition: condition === 'faulty' ? 'quarantine' : 'restock'
            }
          ],
          refunds: [{ methodCode: 'cash', amountMinor: 10_000_00 }]
        })
        const returnItemId = db.get<{ id: number }>(
          'SELECT sale_return_item_id AS id FROM sale_return_items WHERE sale_return_id = ?',
          [returnId]
        )!.id
        db.run(
          `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, sale_return_item_id, return_condition)
           VALUES (?, ?, ?, 1, ?, ?)`,
          [
            entry.unitId,
            condition === 'faulty' ? 'RETURNED_FAULTY' : 'RETURNED_RESTOCK',
            now - DAY_MS,
            returnItemId,
            condition
          ]
        )
      }
      // The first device of every 15th invoice comes back sealed; the first of every 22nd, faulty.
      let sealed = 0
      let faulty = 0
      for (let i = 0; i < sales.length && (sealed < 300 || faulty < 200); i += 3) {
        const invoiceIndex = i / 3
        if (invoiceIndex % 15 === 0 && sealed < 300) give(sales[i]!, 1 + sealed++, 'sealed')
        else if (invoiceIndex % 22 === 1 && faulty < 200) give(sales[i]!, 1000 + faulty++, 'faulty')
      }
    })
    seedMs = performance.now() - started
    results.push({
      measurement: `seed: ${DEVICES} devices, ${invoice} invoices, ${CUSTOMERS} customers`,
      ms: seedMs.toFixed(0),
      target: '-'
    })
  }, 900_000)

  afterAll(() => {
    db?.close()
    console.table(results)
  })

  function record(measurement: string, ms: number, targetMs: number): void {
    results.push({ measurement, ms: ms.toFixed(2), target: `< ${targetMs}` })
    expect(ms).toBeLessThan(targetMs)
  }

  it('starts with the figures it claims, and stock equals devices', () => {
    expect(db.get('SELECT count(*) AS n FROM serial_units')).toEqual({ n: DEVICES })
    const status = Object.fromEntries(
      db
        .all<{ status: string; n: number }>(
          'SELECT status, count(*) AS n FROM v_serial_status GROUP BY status'
        )
        .map((r) => [r.status, r.n])
    )
    expect(status).toEqual({
      IN_STOCK: DEVICES - PRODUCTS * SOLD_PER_PRODUCT + 300,
      SOLD: PRODUCTS * SOLD_PER_PRODUCT - 500,
      FAULTY: 200
    })
    expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
  })

  it('finds a device for the bill by serial number or IMEI in under 100 ms', () => {
    const find = (i: number) => {
      const n = 1 + ((i * 7919) % DEVICES)
      const dual = Math.max(3, n - (n % 3))
      return bed.serialService.findForSale(actor, i % 2 === 0 ? primaryOf(n) : secondaryOf(dual)!)
    }
    expect(find(0).length).toBe(1)
    record('billing: find a device by serial or IMEI (worst of 1000)', worstOf(1000, find), 100)
  })

  it('looks up a device and its warranty in under 300 ms', () => {
    const queries = [
      primaryOf(12_345),
      primaryOf(49_999),
      secondaryOf(30_000)!,
      primaryOf(777).toLowerCase(),
      busyInvoice,
      phoneOfBusyCustomer,
      'PF0099',
      'NOT-A-DEVICE'
    ]
    expect(bed.serialService.lookup(actor, primaryOf(12_345)).devices).toHaveLength(1)
    expect(bed.serialService.lookup(actor, phoneOfBusyCustomer).devices.length).toBeGreaterThan(0)
    for (const query of queries) {
      record(
        `lookup "${query.slice(0, 16)}"`,
        worstOf(5, () => bed.serialService.lookup(actor, query)),
        300
      )
    }
  })

  it("lists a customer's devices in under 300 ms", () => {
    const customerId = db.get<{ id: number }>('SELECT min(customer_id) AS id FROM customers')!.id
    expect(bed.serialService.customerDevices(actor, customerId).length).toBeGreaterThan(0)
    record(
      "customer's devices, busiest customer",
      worstOf(10, () => bed.serialService.customerDevices(actor, customerId)),
      300
    )
  })

  it('checks out devices with warranty in under 500 ms', () => {
    const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    // Five devices of five products that are still in stock.
    const inStock = db.all<{ serial_unit_id: number; variant_id: number }>(
      `SELECT s.serial_unit_id, u.variant_id FROM v_serial_status s
       JOIN serial_units u ON u.serial_unit_id = s.serial_unit_id
       WHERE s.status = 'IN_STOCK' ORDER BY s.serial_unit_id DESC LIMIT 100`
    )
    const worst = worstOf(20, (n) => {
      const pick = inStock.slice(n * 5, n * 5 + 5)
      const sale = bed.salesService.checkout(actor, {
        checkoutKey: `perf-serial-${n}`,
        lines: pick.map((d) => ({
          variantId: d.variant_id,
          quantityMilli: 1000,
          unitPriceMinor: 10_000_00,
          serialUnitIds: [d.serial_unit_id]
        })),
        payments: [
          { paymentMethodId: cash, amountMinor: 5 * 10_000_00, tenderedMinor: 5 * 10_000_00 }
        ]
      })
      expect(sale.lines).toHaveLength(5)
    })
    record('5-device checkout, sales service (worst of 20)', worst, 500)
    expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
  })

  it('receives 100 devices on one goods receipt in under 2 seconds', () => {
    const supplierId = db.get<{ id: number }>('SELECT min(supplier_id) AS id FROM suppliers')!.id
    const { value, ms } = time(() =>
      bed.purchaseService.saveReceipt(actor, {
        supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines: [{ variantId: variantIds[0]!, quantityMilli: 100_000, unitCostMinor: 8_000_00 }],
        post: true,
        serials: {
          lines: [
            {
              lineNumber: 1,
              entries: Array.from({ length: 100 }, (_, i) => ({
                serialPrimary: `NEW${String(i).padStart(6, '0')}`
              }))
            }
          ]
        }
      })
    )
    expect(value.status).toBe('posted')
    record('receive 100 devices with serial numbers', ms, 2000)
  })

  it('takes a device back by serial number in under 500 ms', () => {
    const sold = db.get<{ sale_id: number; sale_item_id: number; serial_unit_id: number }>(
      `SELECT si.sale_id, si.sale_item_id, e.serial_unit_id
       FROM serial_events e JOIN sale_items si ON si.sale_item_id = e.sale_item_id
       JOIN v_serial_status s ON s.serial_unit_id = e.serial_unit_id AND s.status = 'SOLD'
       WHERE e.event_type = 'SOLD' ORDER BY e.serial_event_id DESC LIMIT 1`
    )!
    const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    const { value, ms } = time(() =>
      bed.returnService.create(actor, {
        saleId: sold.sale_id,
        reason: null,
        lines: [
          {
            saleItemId: sold.sale_item_id,
            quantityMilli: 1000,
            disposition: 'restock',
            serials: [{ serialUnitId: sold.serial_unit_id, condition: 'sealed' }]
          }
        ],
        refunds: [{ paymentMethodId: cash, amountMinor: 10_000_00 }]
      })
    )
    expect(value.returnNumber).toBeTruthy()
    record('return one device', ms, 500)
  })

  it('builds the stock report and the device reports quickly', () => {
    const stock = time(() => bed.reportService.stock(actor, { limit: 5000 }))
    expect(stock.value.items.length).toBeGreaterThan(2000)
    record(`stock report (${stock.value.items.length} variants)`, stock.ms, 3000)

    const everything = time(() =>
      bed.deviceReportService.inStock(actor, { status: 'all', limit: 50 })
    )
    expect(everything.value.total).toBeGreaterThanOrEqual(DEVICES)
    record('devices in stock, first page of every device', everything.ms, 2000)

    const faulty = time(() =>
      bed.deviceReportService.inStock(actor, { status: 'FAULTY', limit: 50 })
    )
    expect(faulty.value.total).toBe(200)
    record('devices in stock, faulty filter', faulty.ms, 2000)

    const search = time(() =>
      bed.deviceReportService.inStock(actor, { status: 'all', search: 'PF04', limit: 50 })
    )
    expect(search.value.total).toBeGreaterThan(0)
    record('devices in stock, search "PF04"', search.ms, 2000)

    const warranty = time(() => bed.deviceReportService.warranty(actor, { withinDays: 90 }))
    expect(warranty.value.items.length).toBeGreaterThan(0)
    record(`warranty ending in 90 days (${warranty.value.items.length} devices)`, warranty.ms, 2000)

    const day = (offset: number): string =>
      new Date(fixedClock.now() - offset * DAY_MS).toISOString().slice(0, 10)
    const sold = time(() =>
      bed.deviceReportService.sold(actor, { from: day(29), to: day(0), limit: 50 })
    )
    expect(sold.value.total).toBeGreaterThan(1000)
    record(`devices sold, 30 days (${sold.value.total} devices)`, sold.ms, 2000)
  })

  it('exports the devices as CSV quickly', async () => {
    const { value, ms } = await timeAsync(() =>
      bed.reportService.exportReport(actor, { report: 'devices-in-stock', status: 'all' })
    )
    expect(value.status).toBe('saved')
    record(`devices CSV export (${DEVICES} devices)`, ms, 5000)
  })

  it('opens, lists and reports warranty claims quickly (1.2.2)', () => {
    // 300 sold devices get a claim each; the first 100 are also sent to the service centre.
    const sold = db.all<{ serial_unit_id: number }>(
      `SELECT serial_unit_id FROM v_serial_status WHERE status = 'SOLD'
       ORDER BY serial_unit_id LIMIT 300`
    )
    const opened: number[] = []
    const worstOpen = worstOf(sold.length, (i) => {
      const claim = bed.warrantyClaimService.open(actor, {
        serialUnitId: sold[i]!.serial_unit_id,
        problem: 'Does not charge',
        requestKey: `perf-claim-${i}`,
        reason: 'Perf check'
      })
      opened.push(claim.claimId)
    })
    record('open one claim (worst of 300)', worstOpen, 500)
    const worstSend = worstOf(100, (i) =>
      bed.warrantyClaimService.send(actor, { claimId: opened[i]!, serviceCentre: 'Mobile Care' })
    )
    record('send one claim to the service centre (worst of 100)', worstSend, 500)

    const unfinished = time(() =>
      bed.warrantyClaimService.list(actor, { status: 'unfinished', limit: 50 })
    )
    expect(unfinished.value.total).toBe(300)
    record('claims tab, unfinished, first page', unfinished.ms, 300)
    const sent = time(() => bed.warrantyClaimService.list(actor, { status: 'SENT', limit: 50 }))
    expect(sent.value.total).toBe(100)
    record('claims tab, sent to the service centre', sent.ms, 300)
    const forDevice = worstOf(50, (i) =>
      bed.warrantyClaimService.list(actor, { serialUnitId: sold[i]!.serial_unit_id })
    )
    record("a device's claims (worst of 50)", forDevice, 100)
    const report = time(() => bed.deviceReportService.openClaims(actor))
    record('open claims report', report.ms, 2000)
    expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
  })

  it('sends devices back to the supplier quickly (1.2.2)', () => {
    // One bill line of 100 devices: ask what can go back, send 40 back, filter, reverse.
    const line = db.get<{ id: number; receipt: number; supplier: number }>(
      `SELECT i.goods_receipt_item_id AS id, g.goods_receipt_id AS receipt, g.supplier_id AS supplier
       FROM goods_receipt_items i JOIN goods_receipts g ON g.goods_receipt_id = i.goods_receipt_id
       WHERE g.receipt_number = 'GRN-P000020'`
    )!
    const returnable = time(() =>
      bed.supplierReturnService.listReturnable(actor, { supplierId: line.supplier })
    )
    const row = returnable.value.find((l) => l.goodsReceiptItemId === line.id)!
    expect(row.devices!.length).toBeGreaterThan(40)
    record(
      `what can go back (${returnable.value.length} bill lines, devices listed)`,
      returnable.ms,
      2000
    )
    const chosen = row.devices!.filter((d) => d.status === 'IN_STOCK').slice(0, 40)
    const sent = time(() =>
      bed.supplierReturnService.recordReturn(actor, {
        requestKey: 'perf-sr-1',
        supplierId: line.supplier,
        returnedOn: '2026-10-18',
        reason: 'Faulty',
        note: null,
        supplierReference: null,
        items: [
          {
            goodsReceiptItemId: line.id,
            quantityMilli: chosen.length * 1000,
            serialUnitIds: chosen.map((d) => d.serialUnitId)
          }
        ]
      })
    )
    record('send 40 devices back to the supplier', sent.ms, 2000)
    const withSupplier = time(() =>
      bed.deviceReportService.inStock(actor, { status: 'WITH_SUPPLIER', limit: 50 })
    )
    expect(withSupplier.value.total).toBe(40)
    record('devices in stock, With supplier filter', withSupplier.ms, 2000)
    expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    const reversed = time(() =>
      bed.supplierReturnService.reverse(actor, {
        supplierCreditNoteId: sent.value.creditNote.supplierCreditNoteId,
        reason: 'Perf check'
      })
    )
    record('reverse a return of 40 devices', reversed.ms, 2000)
    expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
  })

  it('checks that stock equals devices in under 3 seconds, and the quick integrity check passes', () => {
    const parity = time(() => db.all('SELECT * FROM v_serial_stock_parity'))
    expect(parity.value).toEqual([])
    record('stock equals devices in stock (every variant)', parity.ms, 3000)

    const { value, ms } = time(() => checkIntegrity(db, 'quick'))
    expect(value.ok).toBe(true)
    record('quick integrity check with 50,000 devices (startup after crash)', ms, 10_000)
  })
})
