import { join } from 'node:path'
import { PERMISSION_CODES } from '@shared/permissions'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Actor } from './auth/access'
import { createTestbed, type Testbed } from './auth/test/testbed'
import { Database } from './db/database'
import { BASE_TIME, insertSale, insertSupplier } from './db/dev/builders'
import { seedPerfData, type SeedSummary } from './db/dev/seedPerfData'
import { migrate } from './db/migrator'
import { migrations } from './db/migrations'
import { fixedClock } from './db/test/testDb'
import { createTestLogger, useTempDir } from './test/helpers'

/**
 * M30-14: the Release 1.1 targets, measured through the services the screens call.
 * A store with 20,000 customers and 200,000 entries on their accounts, one supplier
 * with a long history, and customers on their own price lists. Run with
 * `npm run test:perf`.
 *
 * The price lookup that happens on every scan has the PRD §11 scan target (under
 * 100 ms) because the cashier waits for it. The rest are provisional, like the
 * report targets in `servicePerformance.perf.test.ts`: what a person waiting at
 * a screen would tolerate. All apply to the reference hardware.
 */
const CUSTOMERS = 20_000
const CREDIT_SALES = 10_000
const RECEIPTS = 60_000
const ENTRIES = 200_000
const SUPPLIER_ENTRIES = 20_000
const SUPPLIER_PAYMENTS = 5_000
/** One customer with a very long account, to measure the statement. */
const BUSY_CUSTOMER_ENTRIES = 5_000

const results: { measurement: string; ms: string; target: string }[] = []

function time<T>(fn: () => T): { value: T; ms: number } {
  const started = performance.now()
  const value = fn()
  return { value, ms: performance.now() - started }
}

const worstOf = (runs: number, fn: (i: number) => unknown): number => {
  let worst = 0
  for (let i = 0; i < runs; i++) worst = Math.max(worst, time(() => fn(i)).ms)
  return worst
}

describe('release 1.1 performance (20,000 customers, 200,000 ledger entries)', () => {
  const tempDir = useTempDir()
  let db: Database
  let bed: Testbed
  let summary: SeedSummary
  let actor: Actor
  let busyCustomer = 0
  let priceListCustomer = 0
  let busySupplier = 0
  const variantIds: number[] = []

  beforeAll(() => {
    db = Database.open(join(tempDir(), 'perf-1-1.db'))
    migrate(db, migrations, {
      appVersion: 'perf',
      backupDir: null,
      clock: fixedClock,
      logger: createTestLogger()
    })
    summary = seedPerfData(db, { products: 2000, days: 5, salesPerDay: 200 })
    const userId = 1
    const methodId = (code: string): number =>
      db.get<{ id: number }>(
        'SELECT payment_method_id AS id FROM payment_methods WHERE method_code = ?',
        [code]
      )!.id
    const cash = methodId('cash')
    // db.run keeps a cache of prepared statements, so a loop over it is fast.
    const prepare = (sql: string) => ({
      run: (...params: Parameters<Database['run']>[1] & unknown[]) => db.run(sql, params)
    })

    db.transaction(() => {
      // 20,000 customers, all allowed credit.
      const insertCustomer = prepare(
        `INSERT INTO customers (name, phone, allow_credit, credit_limit_minor, created_at, updated_at)
         VALUES (?, ?, 1, 100000000, ?, ?)`
      )
      const customerIds: number[] = []
      for (let i = 1; i <= CUSTOMERS; i++) {
        customerIds.push(
          Number(
            insertCustomer.run(
              `Customer ${i}`,
              `+9198${String(10_000_000 + i)}`,
              BASE_TIME,
              BASE_TIME
            ).lastInsertRowid
          )
        )
      }
      busyCustomer = customerIds[0]!
      priceListCustomer = customerIds[1]!

      // Ledger entries: an opening balance each, adjustments, repayments and credit sales.
      const entry = prepare(
        `INSERT INTO customer_credit_entries (customer_id, kind, occurred_at, amount_minor, reason,
           recorded_by_user_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      let entries = 0
      for (const customerId of customerIds) {
        entry.run(customerId, 'opening', BASE_TIME, 1_000_00, null, userId, BASE_TIME)
        entries++
      }
      const adjustments = ENTRIES - CUSTOMERS - RECEIPTS - CREDIT_SALES - BUSY_CUSTOMER_ENTRIES
      for (let i = 0; i < adjustments; i++) {
        const at = BASE_TIME + (i % 17) * 86_400_000 + i
        entry.run(
          customerIds[i % CUSTOMERS]!,
          'adjustment',
          at,
          150_00 + (i % 90),
          'Old bill',
          userId,
          at
        )
        entries++
      }
      for (let i = 0; i < BUSY_CUSTOMER_ENTRIES; i++) {
        const at = BASE_TIME + (i % 17) * 86_400_000 + i
        entry.run(busyCustomer, 'adjustment', at, 40_00 + (i % 60), 'Daily khata', userId, at)
        entries++
      }
      const receipt = prepare(
        `INSERT INTO customer_receipts (receipt_number, request_key, customer_id, received_at,
           payment_method_id, amount_minor, recorded_by_user_id, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (let i = 0; i < RECEIPTS; i++) {
        const at = BASE_TIME + 3 * 86_400_000 + (i % 13) * 3_600_000 + i
        const number = `RCP${String(i + 1).padStart(6, '0')}`
        receipt.run(
          number,
          `perf-${number}`,
          customerIds[i % CUSTOMERS]!,
          at,
          cash,
          100_00 + (i % 50),
          userId,
          at
        )
        entries++
      }
      for (let i = 0; i < CREDIT_SALES; i++) {
        insertSale(db, {
          invoiceNumber: `CRD${String(i + 1).padStart(6, '0')}`,
          cashierId: userId,
          completedAt: BASE_TIME + 2 * 86_400_000 + i,
          customerId: customerIds[(i * 3) % CUSTOMERS]!,
          lines: [{ variantId: 1 + (i % 500), quantityMilli: 1000, unitPriceMinor: 200_00 }],
          payments: [{ methodCode: 'on_account', amountMinor: 200_00 }]
        })
        entries++
      }
      expect(entries).toBe(ENTRIES)

      // One supplier with a long history: adjustments and payments.
      busySupplier = insertSupplier(db, 'Anand Wholesale (long history)')
      const supplierEntry = prepare(
        `INSERT INTO supplier_ledger_entries (supplier_id, kind, occurred_at, amount_minor, reason,
           recorded_by_user_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      for (let i = 0; i < SUPPLIER_ENTRIES; i++) {
        const at = BASE_TIME + (i % 15) * 86_400_000 + i
        supplierEntry.run(
          busySupplier,
          'adjustment',
          at,
          500_00 + (i % 700),
          'Old bill',
          userId,
          at
        )
      }
      const payment = prepare(
        `INSERT INTO supplier_payments (payment_number, request_key, supplier_id, paid_at, method,
           amount_minor, recorded_by_user_id, recorded_at) VALUES (?, ?, ?, ?, 'bank_transfer', ?, ?, ?)`
      )
      for (let i = 0; i < SUPPLIER_PAYMENTS; i++) {
        const at = BASE_TIME + 5 * 86_400_000 + i
        const number = `PAY${String(i + 1).padStart(6, '0')}`
        payment.run(number, `perf-${number}`, busySupplier, at, 300_00 + (i % 400), userId, at)
      }
    })

    bed = createTestbed(db)
    actor = {
      userId,
      username: 'owner',
      displayName: 'owner',
      roleCode: 'administrator',
      permissions: new Set(PERMISSION_CODES),
      override: null
    }

    // A price list with a price for 500 items, assigned to one customer.
    const list = bed.priceListService.create(actor, { name: 'Wholesale' })
    for (let i = 1; i <= 500; i++) {
      variantIds.push(i)
      bed.priceListService.addItem(actor, {
        priceListId: list.priceListId,
        variantId: i,
        priceMinor: 1_00 + (i % 50),
        minQuantityMilli: 0,
        validFrom: null,
        validTo: null,
        acknowledgeLowPrice: true
      })
    }
    bed.priceListService.assign(actor, {
      customerId: priceListCustomer,
      priceListId: list.priceListId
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

  it('has the data the targets describe', () => {
    const count = (sql: string): number => db.get<{ n: number }>(sql)!.n
    expect(count('SELECT count(*) AS n FROM customers')).toBe(CUSTOMERS)
    expect(count('SELECT count(*) AS n FROM v_customer_ledger_entries')).toBeGreaterThanOrEqual(
      ENTRIES
    )
    expect(summary.sales).toBeGreaterThan(0)
  })

  it('resolves the price of a scanned item for a price-list customer in under 100 ms', () => {
    const resolve = (i: number) =>
      bed.priceResolver.forLines(priceListCustomer, [
        { variantId: variantIds[(i * 7) % variantIds.length]!, quantityMilli: 1000 }
      ])
    expect(resolve(0)[0]?.unitPriceMinor).toBeGreaterThan(0)
    record('price per scan, own price list (worst of 1000)', worstOf(1000, resolve), 100)
  })

  it('resolves a whole bill of 30 lines in under 100 ms', () => {
    const lines = variantIds.slice(0, 30).map((variantId) => ({ variantId, quantityMilli: 2000 }))
    record(
      'price of a 30-line bill (worst of 100)',
      worstOf(100, () => bed.priceResolver.forLines(priceListCustomer, lines)),
      100
    )
  })

  it('searches 20,000 customers by name and phone in under 300 ms', () => {
    const terms = ['Customer 1', 'Customer 19999', '9810', '+919810', 'cust', 'Customer 12']
    expect(
      bed.customerService.list(actor, { search: 'Customer 19999', limit: 20 }).items.length
    ).toBeGreaterThan(0)
    record(
      'customer search (worst of 6 terms)',
      worstOf(terms.length, (i) =>
        bed.customerService.list(actor, { search: terms[i]!, status: 'active', limit: 20 })
      ),
      300
    )
  })

  it('lists the customers who owe, and those with overdue invoices, in under 3 s', () => {
    const owes = time(() => bed.customerService.list(actor, { dues: 'owes', limit: 50 }))
    expect(owes.value.total).toBeGreaterThan(0)
    record('customers who owe, 20,000 customers', owes.ms, 3000)
    const overdue = time(() => bed.customerService.list(actor, { dues: 'overdue', limit: 50 }))
    record('customers with overdue invoices', overdue.ms, 3000)
  })

  it('shows one customer’s credit position in under 100 ms', () => {
    record(
      'credit status of one customer (worst of 200)',
      worstOf(200, (i) =>
        bed.creditService.getCreditStatus(actor, { customerId: 1 + ((i * 97) % CUSTOMERS) })
      ),
      100
    )
  })

  it('opens a customer statement with 5,000 entries in under 1 s', () => {
    const { value, ms } = time(() =>
      bed.creditService.getStatement(actor, { customerId: busyCustomer })
    )
    expect(value.entries.length).toBeGreaterThanOrEqual(BUSY_CUSTOMER_ENTRIES)
    record('customer statement, 5,000 entries', ms, 1000)
  })

  it('opens a supplier statement with 25,000 entries in under 2 s', () => {
    const { value, ms } = time(() =>
      bed.supplierAccountService.getStatement(actor, { supplierId: busySupplier })
    )
    expect(value.entries.length).toBeGreaterThanOrEqual(SUPPLIER_ENTRIES + SUPPLIER_PAYMENTS)
    record('supplier statement, 25,000 entries', ms, 2000)
  })

  it('builds the amounts owed to us report for 20,000 customers in under 5 s', () => {
    const { value, ms } = time(() => bed.reportService.receivables(actor))
    expect(value.items.length).toBeGreaterThan(0)
    record('owed to us report (200,000 entries, with ageing)', ms, 5000)
  })

  it('builds the amounts we owe report in under 2 s', () => {
    const { value, ms } = time(() => bed.reportService.payables(actor))
    expect(value.items.length).toBeGreaterThan(0)
    record('we owe report (with the long-history supplier)', ms, 2000)
  })

  it('builds the profit report and the sales splits in under 3 s', () => {
    const range = { from: '2026-10-01', to: '2026-10-05' }
    record('profit report, 5 days', time(() => bed.reportService.profit(actor, range)).ms, 3000)
    for (const by of ['cashier', 'category', 'customer'] as const) {
      record(
        `sales by ${by}, 5 days`,
        time(() => bed.reportService.salesBy(actor, { by, ...range })).ms,
        3000
      )
    }
  })

  it('builds the dashboard with credit and collections in under 3 s', () => {
    const range = { from: '2026-10-01', to: '2026-10-05' }
    record('collections, 5 days', time(() => bed.reportService.collections(actor, range)).ms, 3000)
  })

  it('completes a credit sale for a customer with a long account in under 500 ms', () => {
    const credit = bed.paymentService
      .listMethods({ includeCredit: true })
      .find((m) => m.kind === 'credit')!
    const worst = worstOf(20, (n) => {
      const variantId = 10 + n
      const lines = [
        {
          variantId,
          quantityMilli: 1000,
          unitPriceMinor: bed.sales.findVariantForCheckout(variantId)?.sellingPriceMinor ?? 0
        }
      ]
      const { payableMinor } = bed.salesService.quote(actor, { lines, billDiscount: null })
      bed.salesService.checkout(actor, {
        checkoutKey: `perf-credit-${n}`,
        customerId: busyCustomer,
        lines,
        payments: [{ paymentMethodId: credit.paymentMethodId, amountMinor: payableMinor }]
      })
    })
    record('credit sale, customer with 5,000 entries (worst of 20)', worst, 500)
  })
})
