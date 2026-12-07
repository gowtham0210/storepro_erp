import { beforeEach, describe, expect, it } from 'vitest'
import type { CheckoutPaymentInput } from '@shared/ipc/contract'
import { ageingTotal } from '@shared/ageing'
import { AppError } from '@shared/ipc/errors'
import { insertGoodsReceipt, insertProduct, insertTaxClass } from '../db/dev/builders'
import type { Database } from '../db/database'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

/**
 * M19-15: the Release 1.1 reports against figures worked out separately. After a long, random mix of
 * credit sales, repayments, reversals, returns, voids, supplier bills and payments, every new report
 * must equal totals worked out here from the raw tables (without the ledger views the reports read),
 * credit must never be in the money collected, and repayments must never be in sales.
 */

const DAY_MS = 24 * 60 * 60 * 1000

/** A small seeded random number generator (mulberry32), so a failure can be replayed. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

const n = (db: Database, sql: string, params: (number | string)[] = []): number =>
  db.get<{ n: number | null }>(sql, params)?.n ?? 0

/** What a customer owes, from the tables only. */
function customerOwes(db: Database, customerId: number): number {
  const sold = n(
    db,
    `SELECT sum(p.amount_minor) AS n FROM sale_payments p
     JOIN sales s ON s.sale_id = p.sale_id
     JOIN payment_methods m ON m.payment_method_id = p.payment_method_id
     WHERE s.customer_id = ? AND m.kind = 'credit'
       AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id)`,
    [customerId]
  )
  const refunded = n(
    db,
    `SELECT sum(f.amount_minor) AS n FROM return_refunds f
     JOIN sale_returns r ON r.sale_return_id = f.sale_return_id
     JOIN sales s ON s.sale_id = r.sale_id
     JOIN payment_methods m ON m.payment_method_id = f.payment_method_id
     WHERE s.customer_id = ? AND m.kind = 'credit'`,
    [customerId]
  )
  const repaid = n(
    db,
    `SELECT sum(r.amount_minor) AS n FROM customer_receipts r
     WHERE r.customer_id = ? AND NOT EXISTS (
       SELECT 1 FROM customer_credit_entries x WHERE x.reverses_customer_receipt_id = r.customer_receipt_id)`,
    [customerId]
  )
  const other = n(
    db,
    `SELECT sum(e.amount_minor) AS n FROM customer_credit_entries e
     WHERE e.customer_id = ? AND e.kind <> 'reversal' AND NOT EXISTS (
       SELECT 1 FROM customer_credit_entries x
       WHERE x.reverses_customer_credit_entry_id = e.customer_credit_entry_id)`,
    [customerId]
  )
  return other + sold - refunded - repaid
}

/** What the store owes a supplier, from the tables only. */
function supplierIsOwed(db: Database, supplierId: number): number {
  const billed = n(
    db,
    `SELECT sum((i.quantity_milli * i.unit_cost_minor + 500) / 1000) AS n
     FROM goods_receipts g JOIN goods_receipt_items i ON i.goods_receipt_id = g.goods_receipt_id
     WHERE g.supplier_id = ? AND g.posted_at IS NOT NULL`,
    [supplierId]
  )
  const paid = n(
    db,
    `SELECT sum(p.amount_minor) AS n FROM supplier_payments p
     WHERE p.supplier_id = ? AND NOT EXISTS (
       SELECT 1 FROM supplier_ledger_entries x WHERE x.reverses_supplier_payment_id = p.supplier_payment_id)`,
    [supplierId]
  )
  const other = n(
    db,
    `SELECT sum(e.amount_minor) AS n FROM supplier_ledger_entries e
     WHERE e.supplier_id = ? AND e.kind <> 'reversal' AND NOT EXISTS (
       SELECT 1 FROM supplier_ledger_entries x
       WHERE x.reverses_supplier_ledger_entry_id = e.supplier_ledger_entry_id)`,
    [supplierId]
  )
  return other + billed - paid
}

/** Profit figures from the sale and return lines, with the arithmetic written out here. */
function profitFromLines(db: Database): { revenue: number; cost: number } {
  let revenue = 0
  let cost = 0
  const sold = db.all<{
    q: number
    price: number
    discount: number
    tax: number
    include: number
    cost: number
  }>(
    `SELECT si.quantity_milli AS q, si.unit_price_minor AS price, si.discount_minor AS discount,
            coalesce((SELECT sum(t.amount_minor) FROM sale_item_taxes t
                      WHERE t.sale_item_id = si.sale_item_id), 0) AS tax,
            s.prices_include_tax AS include, si.unit_cost_minor AS cost
     FROM sale_items si JOIN sales s ON s.sale_id = si.sale_id
     WHERE NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id)`
  )
  for (const line of sold) {
    const gross = Math.floor((line.q * line.price + 500) / 1000)
    revenue += gross - line.discount - (line.include === 1 ? line.tax : 0)
    cost += Math.floor((line.q * line.cost + 500) / 1000)
  }
  const returned = db.all<{
    q: number
    credit: number
    tax: number
    include: number
    cost: number
    disposition: string
  }>(
    `SELECT ri.quantity_milli AS q, ri.credit_amount_minor AS credit,
            coalesce((SELECT sum(t.amount_minor) FROM sale_return_item_taxes t
                      WHERE t.sale_return_item_id = ri.sale_return_item_id), 0) AS tax,
            s.prices_include_tax AS include, si.unit_cost_minor AS cost,
            ri.disposition AS disposition
     FROM sale_return_items ri
     JOIN sale_items si ON si.sale_item_id = ri.sale_item_id
     JOIN sales s ON s.sale_id = si.sale_id`
  )
  for (const line of returned) {
    revenue -= line.include === 1 ? line.credit - line.tax : line.credit
    if (line.disposition === 'restock') cost -= Math.floor((line.q * line.cost + 500) / 1000)
  }
  return { revenue, cost }
}

describe('Release 1.1 reports agree with the ledgers (M19-15)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let stockVariantId: number
  let cash: number
  let upi: number
  let onAccount: number
  let keys = 0
  const customers: number[] = []
  const suppliers: number[] = []
  let startTime = 0
  let receipts = 0

  const today = () => bed.reportService.receivables(bed.actor()).asOf
  const WHOLE_PERIOD = { from: '2026-05-01', to: '2026-10-31' }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    startTime = bed.clock.time
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [
        variant({ sku: 'SOAP', sellingPriceMinor: 100, mrpMinor: 100, costPriceMinor: 60 })
      ]
    }).variants[0]!.variantId
    stockVariantId = insertProduct(getDb(), {
      name: 'Rice',
      taxClassId: insertTaxClass(getDb(), 'Test 5%', 500),
      variants: [{ sku: 'RICE-1', priceMinor: 4500 }]
    }).variantIds[0]!
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    upi = methods.find((m) => m.kind === 'upi')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: 500_00
    })
    customers.length = 0
    for (const name of ['Meena Stores', 'Ravi Kumar', 'Anand Traders', 'Balaji & Sons']) {
      const customerId = bed.customerService.create(bed.actor(), {
        name,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).customerId
      bed.creditService.setCustomerCredit(bed.actor(), {
        customerId,
        allowCredit: true,
        creditLimitMinor: 20_000_00
      })
      customers.push(customerId)
    }
    suppliers.length = 0
    for (const name of ['Anand Wholesale', 'Sri Balaji Traders', 'Cauvery Oils']) {
      suppliers.push(
        bed.supplierService.create(bed.actor(), {
          name,
          contactPerson: null,
          phone: null,
          email: null,
          address: null,
          taxRegistrationNumber: null
        }).supplierId
      )
    }
  })

  /** About 100 days of shop life, from 100 days ago up to today. */
  function liveALongTime(seed: number, steps: number): void {
    const next = random(seed)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
    const amount = (max: number): number => (1 + Math.floor(next() * (max / 100))) * 100
    const db = getDb()
    bed.clock.time = startTime - 100 * DAY_MS
    const date = () => bed.reportService.receivables(bed.actor()).asOf
    const attempt = (action: () => void): void => {
      try {
        action()
      } catch (error) {
        if (!(error instanceof AppError)) throw error
      }
    }
    for (let step = 0; step < steps; step++) {
      bed.clock.time += Math.floor(next() * ((100 * DAY_MS) / steps) * 2)
      if (bed.clock.time > startTime) bed.clock.time = startTime
      const roll = next()
      const customerId = pick(customers)
      if (roll < 0.3) {
        const total = amount(600_00)
        const onAccountPart = next() < 0.5 ? total : Math.floor((total * next()) / 100) * 100
        const payments: CheckoutPaymentInput[] = [
          ...(total > onAccountPart
            ? [{ paymentMethodId: next() < 0.5 ? cash : upi, amountMinor: total - onAccountPart }]
            : []),
          ...(onAccountPart > 0 ? [{ paymentMethodId: onAccount, amountMinor: onAccountPart }] : [])
        ]
        const walkIn = onAccountPart === 0 && next() < 0.5
        attempt(() =>
          bed.salesService.checkout(bed.actor(), {
            checkoutKey: `sale-${++keys}`,
            ...(walkIn ? {} : { customerId }),
            lines: [{ variantId, quantityMilli: (total / 100) * 1_000, unitPriceMinor: 100 }],
            payments
          })
        )
      } else if (roll < 0.5) {
        attempt(() =>
          bed.creditService.recordRepayment(bed.actor(), {
            requestKey: `rcp-${++keys}`,
            customerId,
            amountMinor: amount(500_00),
            paymentMethodId: next() < 0.5 ? cash : upi,
            receivedOn: date(),
            reference: null,
            note: null,
            allocations: []
          })
        )
      } else if (roll < 0.57) {
        const list = bed.creditService.listRepayments(bed.actor(), { customerId, limit: 200 }).items
        if (list.length > 0) {
          attempt(() =>
            bed.creditService.reverseRepayment(bed.actor(), {
              customerReceiptId: pick(list).customerReceiptId,
              reason: 'Random reversal'
            })
          )
        }
      } else if (roll < 0.68) {
        const all = bed.creditService.listInvoices(bed.actor(), { customerId, status: 'all' })
        if (all.length > 0) {
          const sale = bed.salesService.get(bed.actor(), pick(all).saleId)
          const found = bed.returnService.findSale(bed.actor(), {
            invoiceNumber: sale.invoiceNumber
          })
          const line = found?.lines[0]
          if (found && line && line.returnableMilli >= 1_000) {
            const units = 1 + Math.floor(next() * Math.min(20, line.returnableMilli / 1_000))
            const due = units * 100
            const toAccount = Math.min(due, found.onAccountOwedMinor)
            attempt(() =>
              bed.returnService.create(bed.actor(), {
                saleId: sale.saleId,
                reason: null,
                lines: [
                  {
                    saleItemId: line.saleItemId,
                    quantityMilli: units * 1_000,
                    disposition: next() < 0.7 ? 'restock' : 'write_off',
                    returnReasonCode: null
                  }
                ],
                refunds: [
                  ...(toAccount > 0
                    ? [{ paymentMethodId: onAccount, amountMinor: toAccount }]
                    : []),
                  ...(due > toAccount
                    ? [{ paymentMethodId: cash, amountMinor: due - toAccount }]
                    : [])
                ]
              })
            )
          }
        }
      } else if (roll < 0.73) {
        const all = bed.creditService.listInvoices(bed.actor(), { customerId, status: 'all' })
        if (all.length > 0) {
          attempt(() =>
            bed.salesService.voidSale(bed.actor(), {
              saleId: pick(all).saleId,
              reason: 'Random void'
            })
          )
        }
      } else if (roll < 0.76) {
        attempt(() =>
          bed.creditService.setOpeningBalance(bed.actor(), {
            customerId,
            amountMinor: amount(2_000_00),
            asOfDate: date()
          })
        )
      } else if (roll < 0.88) {
        const supplierId = pick(suppliers)
        const dueIn = Math.floor(next() * 60) - 30
        const dueDate = new Date(bed.clock.time + dueIn * DAY_MS).toISOString().slice(0, 10)
        insertGoodsReceipt(db, {
          receiptNumber: `GRN-R${++receipts}`,
          supplierId,
          userId: bed.actor().userId,
          postedAt: bed.clock.time,
          ...(next() < 0.8 ? { paymentDueDate: dueDate } : {}),
          lines: [
            { variantId: stockVariantId, quantityMilli: 1_000, unitCostMinor: amount(3_000_00) }
          ]
        })
      } else if (roll < 0.97) {
        const supplierId = pick(suppliers)
        const bills = bed.supplierAccountService
          .listBills(bed.actor(), { supplierId, status: 'outstanding' })
          .filter(() => next() < 0.5)
        const paying = Math.max(
          100,
          bills.reduce((sum, b) => sum + b.outstandingMinor, 0)
        )
        attempt(() =>
          bed.supplierAccountService.recordPayment(bed.actor(), {
            requestKey: `pay-${++keys}`,
            supplierId,
            amountMinor: next() < 0.6 ? paying : amount(1_500_00),
            method: 'cash',
            paidOn: date(),
            reference: null,
            note: null,
            ...(bills.length > 0 && next() < 0.7
              ? {
                  allocations: bills.map((b) => ({
                    goodsReceiptId: b.goodsReceiptId,
                    amountMinor: b.outstandingMinor
                  }))
                }
              : {})
          })
        )
      } else {
        const payments = bed.supplierAccountService.listPayments(bed.actor(), {
          supplierId: pick(suppliers),
          limit: 200
        }).items
        if (payments.length > 0) {
          attempt(() =>
            bed.supplierAccountService.reversePayment(bed.actor(), {
              supplierPaymentId: pick(payments).supplierPaymentId,
              reason: 'Random reversal'
            })
          )
        }
      }
    }
    bed.clock.time = startTime
    expect(db).toBeTruthy()
  }

  for (const [seed, steps] of [
    [4242, 260],
    [91, 200]
  ] as const) {
    describe(`after ${steps} random actions (seed ${seed})`, () => {
      beforeEach(() => liveALongTime(seed, steps))

      it('Owed to us: each customer, the total and the age groups equal the tables', () => {
        const db = getDb()
        const report = bed.reportService.receivables(bed.actor())
        const expected = customers
          .map((customerId) => [customerId, customerOwes(db, customerId)] as const)
          .filter(([, owed]) => owed > 0)
        expect(expected.length).toBeGreaterThan(0)
        // The month is long enough that some money is old.
        expect(
          report.ageing.days31to60 + report.ageing.days61to90 + report.ageing.over90
        ).toBeGreaterThan(0)
        expect(report.items.map((r) => [r.customerId, r.balanceMinor]).sort()).toEqual(
          [...expected].sort()
        )
        expect(report.totalOwedMinor).toBe(expected.reduce((sum, [, owed]) => sum + owed, 0))
        for (const row of report.items) expect(ageingTotal(row.ageing)).toBe(row.balanceMinor)
        expect(ageingTotal(report.ageing)).toBe(report.totalOwedMinor)
        expect(report.advancesMinor).toBe(
          customers
            .map((customerId) => customerOwes(db, customerId))
            .filter((owed) => owed < 0)
            .reduce((sum, owed) => sum - owed, 0)
        )
      })

      it('We owe: each supplier, the total, the age groups and overdue equal the tables', () => {
        const db = getDb()
        const report = bed.reportService.payables(bed.actor())
        const expected = suppliers
          .map((supplierId) => [supplierId, supplierIsOwed(db, supplierId)] as const)
          .filter(([, owed]) => owed > 0)
        expect(report.items.map((r) => [r.supplierId, r.balanceMinor]).sort()).toEqual(
          [...expected].sort()
        )
        expect(report.totalOwedMinor).toBe(expected.reduce((sum, [, owed]) => sum + owed, 0))
        expect(report.overdueMinor).toBeGreaterThan(0)
        const asOf = today()
        for (const row of report.items) {
          expect(ageingTotal(row.ageing)).toBe(row.balanceMinor)
          // Overdue: what is still owed on bills past their date, never more than the account owes.
          const overdue = n(
            db,
            `SELECT sum(
               (SELECT sum((i.quantity_milli * i.unit_cost_minor + 500) / 1000)
                FROM goods_receipt_items i WHERE i.goods_receipt_id = g.goods_receipt_id)
               - (SELECT coalesce(sum(a.amount_minor), 0) FROM supplier_payment_allocations a
                  WHERE a.goods_receipt_id = g.goods_receipt_id AND NOT EXISTS (
                    SELECT 1 FROM supplier_ledger_entries x
                    WHERE x.reverses_supplier_payment_id = a.supplier_payment_id))) AS n
             FROM goods_receipts g
             WHERE g.supplier_id = ? AND g.posted_at IS NOT NULL AND g.payment_due_date < ?
               AND (SELECT sum((i.quantity_milli * i.unit_cost_minor + 500) / 1000)
                    FROM goods_receipt_items i WHERE i.goods_receipt_id = g.goods_receipt_id)
                   > (SELECT coalesce(sum(a.amount_minor), 0) FROM supplier_payment_allocations a
                      WHERE a.goods_receipt_id = g.goods_receipt_id AND NOT EXISTS (
                        SELECT 1 FROM supplier_ledger_entries x
                        WHERE x.reverses_supplier_payment_id = a.supplier_payment_id))`,
            [row.supplierId, asOf]
          )
          expect(row.overdueMinor).toBe(Math.min(overdue, row.balanceMinor))
          expect(row.overdueMinor + row.dueThisWeekMinor).toBeLessThanOrEqual(row.balanceMinor)
        }
      })

      it('Collected: money on bills plus repayments, with no credit in it and no repayment in sales', () => {
        const db = getDb()
        const collections = bed.reportService.collections(bed.actor(), WHOLE_PERIOD)
        const sales = bed.reportService.sales(bed.actor(), WHOLE_PERIOD).summary
        const billsRaw = n(
          db,
          `SELECT sum(p.amount_minor) AS n FROM sale_payments p
           JOIN payment_methods m ON m.payment_method_id = p.payment_method_id
           WHERE m.kind <> 'credit'
             AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = p.sale_id)`
        )
        const repaymentsRaw = n(
          db,
          `SELECT sum(r.amount_minor) AS n FROM customer_receipts r
           WHERE NOT EXISTS (SELECT 1 FROM customer_credit_entries x
                             WHERE x.reverses_customer_receipt_id = r.customer_receipt_id)`
        )
        expect(repaymentsRaw).toBeGreaterThan(0)
        expect(collections.onSalesMinor).toBe(billsRaw)
        expect(collections.repaymentsMinor).toBe(repaymentsRaw)
        expect(collections.collectedMinor).toBe(billsRaw + repaymentsRaw)
        expect(collections.byMethod.every((r) => r.kind !== 'credit')).toBe(true)
        expect(collections.owedToStoreMinor).toBe(
          bed.reportService.receivables(bed.actor()).totalOwedMinor
        )
        expect(collections.owedByStoreMinor).toBe(
          bed.reportService.payables(bed.actor()).totalOwedMinor
        )
        // What is on bills is what the sales report collected, and credit is the rest of the bills.
        expect(sales.collectedMinor).toBe(billsRaw)
        expect(sales.collectedMinor + sales.soldOnCreditMinor).toBe(sales.billedMinor)

        // A repayment adds to what was collected and changes nothing in sales.
        bed.creditService.recordRepayment(bed.actor(), {
          requestKey: `extra-${++keys}`,
          customerId: customers[0]!,
          amountMinor: 123_00,
          paymentMethodId: cash,
          receivedOn: today(),
          reference: null,
          note: null,
          allocations: []
        })
        expect(bed.reportService.sales(bed.actor(), WHOLE_PERIOD).summary).toEqual(sales)
        const after = bed.reportService.collections(bed.actor(), WHOLE_PERIOD)
        expect(after.onSalesMinor).toBe(collections.onSalesMinor)
        expect(after.repaymentsMinor).toBe(collections.repaymentsMinor + 123_00)
      })

      it('Profit: sales before tax and cost equal the bill and return lines', () => {
        const raw = profitFromLines(getDb())
        const report = bed.reportService.profit(bed.actor(), WHOLE_PERIOD)
        expect(raw.revenue).toBeGreaterThan(0)
        const made = bed.reportService.sales(bed.actor(), WHOLE_PERIOD).summary
        expect(made.refundCount).toBeGreaterThan(0)
        expect(made.voidedCount).toBeGreaterThan(0)
        expect(report.summary.revenueMinor).toBe(raw.revenue)
        expect(report.summary.costMinor).toBe(raw.cost)
        expect(report.summary.profitMinor).toBe(raw.revenue - raw.cost)
        expect(report.summary.uncostedRevenueMinor).toBe(0)
        // And it ties back to the sales report.
        const sales = bed.reportService.sales(bed.actor(), WHOLE_PERIOD).summary
        expect(report.summary.revenueMinor).toBe(
          sales.billedMinor -
            sales.roundOffMinor -
            sales.taxMinor -
            (sales.refundsMinor - sales.refundedTaxMinor)
        )
        expect(report.days.reduce((sum, d) => sum + d.profitMinor, 0)).toBe(
          report.summary.profitMinor
        )
        expect(report.byProduct.reduce((sum, g) => sum + g.profitMinor, 0)).toBe(
          report.summary.profitMinor
        )
        expect(report.byCategory.reduce((sum, g) => sum + g.revenueMinor, 0)).toBe(
          report.summary.revenueMinor
        )
      })

      it('Sales by cashier, category and customer each equal the sales report', () => {
        const sales = bed.reportService.sales(bed.actor(), WHOLE_PERIOD).summary
        for (const by of ['cashier', 'category', 'customer'] as const) {
          const report = bed.reportService.salesBy(bed.actor(), { by, ...WHOLE_PERIOD })
          expect(report.totals).toMatchObject({
            billCount: sales.billCount,
            billedMinor: sales.billedMinor,
            refundsMinor: sales.refundsMinor,
            netSalesMinor: sales.netSalesMinor,
            discountMinor: sales.discountMinor,
            taxMinor: sales.taxMinor
          })
          expect(
            report.rows.reduce((sum, r) => sum + r.billedMinor, 0) + report.unallocatedRoundOffMinor
          ).toBe(sales.billedMinor)
          expect(report.rows.reduce((sum, r) => sum + r.refundsMinor, 0)).toBe(sales.refundsMinor)
          if (by !== 'category') {
            expect(report.rows.reduce((sum, r) => sum + r.billCount, 0)).toBe(sales.billCount)
            expect(report.rows.reduce((sum, r) => sum + (r.soldOnCreditMinor ?? 0), 0)).toBe(
              sales.soldOnCreditMinor
            )
          }
        }
      })
    })
  }
})
