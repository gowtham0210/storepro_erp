import { beforeEach, describe, expect, it } from 'vitest'
import type {
  CheckoutPaymentInput,
  CustomerReceiptAllocationInput,
  IpcChannel,
  RoleCode
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { OWNER } from '../auth/test/testbed'
import type { Database } from '../db/database'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { setUpStore, taxClassId, variant } from '../test/store'

/**
 * M17-18: customer credit as a whole. Each task's tests (M17-04 to M17-17)
 * check one action at a time; these check that after any mix of sales on
 * credit, repayments, reversals, returns, voids and opening balances, every
 * place that shows what a customer owes agrees with a figure worked out
 * separately from the raw rows, that credit is never counted as money
 * collected, and that repayments are never counted as sales.
 */

/** What the customer owes, worked out from the tables without the ledger views. */
function owedFromRawRows(db: Database, customerId: number): number {
  const one = (sql: string): number => db.get<{ n: number }>(sql, [customerId])?.n ?? 0
  const sold = one(
    `SELECT coalesce(sum(p.amount_minor), 0) AS n FROM sale_payments p
     JOIN sales s ON s.sale_id = p.sale_id
     JOIN payment_methods m ON m.payment_method_id = p.payment_method_id
     WHERE s.customer_id = ? AND m.kind = 'credit'
       AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = s.sale_id)`
  )
  const refunded = one(
    `SELECT coalesce(sum(f.amount_minor), 0) AS n FROM return_refunds f
     JOIN sale_returns r ON r.sale_return_id = f.sale_return_id
     JOIN sales s ON s.sale_id = r.sale_id
     JOIN payment_methods m ON m.payment_method_id = f.payment_method_id
     WHERE s.customer_id = ? AND m.kind = 'credit'`
  )
  const repaid = one(
    `SELECT coalesce(sum(r.amount_minor), 0) AS n FROM customer_receipts r
     WHERE r.customer_id = ? AND NOT EXISTS (
       SELECT 1 FROM customer_credit_entries x WHERE x.reverses_customer_receipt_id = r.customer_receipt_id)`
  )
  const other = one(
    `SELECT coalesce(sum(e.amount_minor), 0) AS n FROM customer_credit_entries e
     WHERE e.customer_id = ? AND e.kind <> 'reversal' AND NOT EXISTS (
       SELECT 1 FROM customer_credit_entries x
       WHERE x.reverses_customer_credit_entry_id = e.customer_credit_entry_id)`
  )
  return other + sold - refunded - repaid
}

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

describe('Customer credit: the whole account agrees (M17-18)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let cash: number
  let upi: number
  let onAccount: number
  let keys = 0
  const customers: number[] = []

  const addCustomer = (name: string, limitMinor = 20_000_00): number => {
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
      creditLimitMinor: limitMinor
    })
    return customerId
  }

  /** Soaps at ₹1.00 each, paid as told. */
  const sell = (customerId: number, amountMinor: number, payments: CheckoutPaymentInput[]) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${++keys}`,
      customerId,
      lines: [{ variantId, quantityMilli: (amountMinor / 100) * 1_000, unitPriceMinor: 100 }],
      payments
    })

  const repay = (
    customerId: number,
    amountMinor: number,
    allocations: CustomerReceiptAllocationInput[] = []
  ) =>
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: `rcp-${++keys}`,
      customerId,
      amountMinor,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: null,
      note: null,
      allocations
    })

  /** Every place that shows what a customer owes, against the raw rows. */
  const expectAgreement = (customerId: number): void => {
    const db = getDb()
    const expected = owedFromRawRows(db, customerId)
    const balances = db.get<{
      other: number
      sold: number
      refunded: number
      repaid: number
      balance: number
    }>(
      `SELECT opening_minor + adjustments_minor AS other, sold_on_credit_minor AS sold,
              refunded_minor AS refunded, repaid_minor AS repaid, balance_minor AS balance
       FROM v_customer_balances WHERE customer_id = ?`,
      [customerId]
    )
    if (!balances) throw new Error('The customer has no balance row')
    expect(balances.balance).toBe(expected)
    expect(balances.other + balances.sold - balances.refunded - balances.repaid).toBe(expected)

    const statement = bed.creditService.getStatement(bed.actor(), { customerId })
    expect(statement.closingBalanceMinor).toBe(expected)
    let running = statement.broughtForwardMinor
    for (const line of statement.entries) {
      running += line.amountMinor
      expect(line.balanceMinor).toBe(running)
    }
    expect(bed.creditService.getCreditStatus(bed.actor(), { customerId }).balanceMinor).toBe(
      expected
    )
    const listed = bed.customerService
      .list(bed.actor(), { status: 'all', limit: 200 })
      .items.find((c) => c.customerId === customerId)
    expect(listed?.balanceMinor).toBe(expected)

    for (const invoice of bed.creditService.listInvoices(bed.actor(), {
      customerId,
      status: 'all'
    })) {
      expect(invoice.outstandingMinor).toBe(
        Math.max(0, invoice.chargedMinor - invoice.returnedMinor - invoice.paidMinor)
      )
      expect(invoice.outstandingMinor).toBeGreaterThanOrEqual(0)
      expect(invoice.returnedMinor).toBeLessThanOrEqual(invoice.chargedMinor)
    }
    for (const receipt of bed.creditService.listRepayments(bed.actor(), { customerId, limit: 200 })
      .items) {
      expect(receipt.allocatedMinor).toBeLessThanOrEqual(receipt.amountMinor)
    }
  }

  /** Sales figures: credit is never collected money, repayments never sales. */
  const expectReportsHonest = (): void => {
    const db = getDb()
    const { summary } = bed.reportService.sales(bed.actor(), {
      from: '2026-09-01',
      to: '2026-10-19'
    })
    const realMoney = db.get<{ n: number }>(
      `SELECT coalesce(sum(p.amount_minor), 0) AS n FROM sale_payments p
       JOIN payment_methods m ON m.payment_method_id = p.payment_method_id
       WHERE m.kind <> 'credit'
         AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id = p.sale_id)`
    )?.n
    expect(summary.collectedMinor).toBe(realMoney)
    expect(summary.collectedMinor + summary.soldOnCreditMinor).toBe(summary.billedMinor)
    expect(summary.payments.every((p) => p.kind !== 'credit')).toBe(true)
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100, mrpMinor: 100 })]
    }).variants[0]!.variantId
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    upi = methods.find((m) => m.kind === 'upi')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    customers.length = 0
    customers.push(addCustomer('Meena Stores'), addCustomer('Ravi Kumar', 2_000_00))
  })

  it('agrees after each step of a month with a credit customer', () => {
    const [meena] = customers as [number]
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId: meena,
      amountMinor: 1_200_00,
      asOfDate: '2026-09-30'
    })
    expectAgreement(meena)

    // A split bill: ₹600 cash, ₹400 on account. The unpaid part posts exactly once.
    const split = sell(meena, 1_000_00, [
      { paymentMethodId: cash, amountMinor: 600_00 },
      { paymentMethodId: onAccount, amountMinor: 400_00 }
    ])
    expect(
      getDb().get(
        `SELECT count(*) AS n FROM v_customer_ledger_entries
         WHERE source_table = 'sales' AND source_id = ?`,
        [split.saleId]
      )
    ).toEqual({ n: 1 })
    expectAgreement(meena)

    const big = sell(meena, 2_000_00, [{ paymentMethodId: onAccount, amountMinor: 2_000_00 }])
    expectAgreement(meena)

    // A repayment part-pays the big invoice and keeps the rest on account; it is not a sale.
    const sales = getDb().get<{ n: number }>('SELECT count(*) AS n FROM sales')?.n
    const receipt = repay(meena, 1_500_00, [{ saleId: big.saleId, amountMinor: 1_000_00 }]).receipt
    expect(getDb().get<{ n: number }>('SELECT count(*) AS n FROM sales')?.n).toBe(sales)
    expectAgreement(meena)

    // A return on the big invoice goes back on the account first.
    bed.returnService.create(bed.actor(), {
      saleId: big.saleId,
      reason: null,
      lines: [
        { saleItemId: big.lines[0]!.saleItemId, quantityMilli: 300_000, disposition: 'restock' }
      ],
      refunds: [{ paymentMethodId: onAccount, amountMinor: 300_00 }]
    })
    expectAgreement(meena)

    // The repayment was a mistake: reversing it frees the invoice.
    bed.creditService.reverseRepayment(bed.actor(), {
      customerReceiptId: receipt.customerReceiptId,
      reason: 'Wrong customer'
    })
    expectAgreement(meena)

    // The split bill is voided: its ₹400 comes off the account.
    bed.salesService.voidSale(bed.actor(), { saleId: split.saleId, reason: 'Billed twice' })
    expectAgreement(meena)
    // 1,200 opening + 2,000 big − 300 returned = 2,900.
    expect(owedFromRawRows(getDb(), meena)).toBe(2_900_00)
    expectReportsHonest()
  })

  it('agrees after 300 random actions, and a refused action changes nothing', () => {
    const next = random(1718)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
    const amount = (max: number): number => (1 + Math.floor(next() * (max / 100))) * 100
    const db = getDb()
    const outcomes = { done: 0, refused: 0 }
    const counts = () =>
      db.get(
        `SELECT (SELECT count(*) FROM sales) AS sales,
                (SELECT count(*) FROM sale_voids) AS voids,
                (SELECT count(*) FROM sale_returns) AS returns,
                (SELECT count(*) FROM customer_receipts) AS receipts,
                (SELECT count(*) FROM customer_receipt_allocations) AS allocations,
                (SELECT count(*) FROM customer_credit_entries) AS entries,
                (SELECT count(*) FROM audit_logs) AS audits`
      )

    const attempt = (customerId: number, action: () => void): void => {
      const before = owedFromRawRows(db, customerId)
      const saved = counts()
      try {
        action()
        outcomes.done++
      } catch (error) {
        expect(error).toBeInstanceOf(AppError)
        expect(['VALIDATION_FAILED', 'CONFLICT', 'FORBIDDEN']).toContain((error as AppError).code)
        outcomes.refused++
        expect(owedFromRawRows(db, customerId)).toBe(before)
        expect(counts()).toEqual(saved)
      }
    }

    for (let step = 0; step < 300; step++) {
      const customerId = pick(customers)
      const roll = next()
      const invoices = bed.creditService.listInvoices(bed.actor(), { customerId })
      const randomAllocations = (): CustomerReceiptAllocationInput[] =>
        invoices
          .filter(() => next() < 0.5)
          .map((i) => ({
            saleId: i.saleId,
            amountMinor: Math.max(
              100,
              Math.floor((i.outstandingMinor * (next() < 0.9 ? 1 : 1.5)) / 100) * 100
            )
          }))

      if (roll < 0.3) {
        const total = amount(800_00)
        const onAccountPart = next() < 0.5 ? total : Math.floor((total * next()) / 100) * 100
        const payments: CheckoutPaymentInput[] = [
          ...(total > onAccountPart
            ? [{ paymentMethodId: next() < 0.5 ? cash : upi, amountMinor: total - onAccountPart }]
            : []),
          ...(onAccountPart > 0 ? [{ paymentMethodId: onAccount, amountMinor: onAccountPart }] : [])
        ]
        attempt(customerId, () => sell(customerId, total, payments))
      } else if (roll < 0.55) {
        const allocations = randomAllocations()
        const total = allocations.reduce((sum, a) => sum + a.amountMinor, 0)
        attempt(customerId, () =>
          repay(customerId, Math.max(100, total + amount(500_00) - 300_00), allocations)
        )
      } else if (roll < 0.65) {
        const receipts = bed.creditService.listRepayments(bed.actor(), {
          customerId,
          limit: 200
        }).items
        if (receipts.length > 0) {
          const receipt = pick(receipts)
          attempt(customerId, () =>
            bed.creditService.setRepaymentAllocations(bed.actor(), {
              customerReceiptId: receipt.customerReceiptId,
              allocations: randomAllocations()
            })
          )
        }
      } else if (roll < 0.73) {
        const receipts = bed.creditService.listRepayments(bed.actor(), {
          customerId,
          limit: 200
        }).items
        if (receipts.length > 0) {
          attempt(customerId, () =>
            bed.creditService.reverseRepayment(bed.actor(), {
              customerReceiptId: pick(receipts).customerReceiptId,
              reason: 'Random reversal'
            })
          )
        }
      } else if (roll < 0.85) {
        const all = bed.creditService.listInvoices(bed.actor(), { customerId, status: 'all' })
        if (all.length > 0) {
          const invoice = pick(all)
          const sale = bed.salesService.get(bed.actor(), invoice.saleId)
          const found = bed.returnService.findSale(bed.actor(), {
            invoiceNumber: sale.invoiceNumber
          })!
          const line = found.lines[0]!
          if (line.returnableMilli >= 1_000) {
            const units = 1 + Math.floor(next() * Math.min(50, line.returnableMilli / 1_000))
            const due = units * 100
            const toAccount = Math.min(due, found.onAccountOwedMinor)
            attempt(customerId, () =>
              bed.returnService.create(bed.actor(), {
                saleId: sale.saleId,
                reason: null,
                lines: [
                  {
                    saleItemId: line.saleItemId,
                    quantityMilli: units * 1_000,
                    disposition: 'restock'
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
      } else if (roll < 0.92) {
        const all = bed.creditService.listInvoices(bed.actor(), { customerId, status: 'all' })
        if (all.length > 0) {
          attempt(customerId, () =>
            bed.salesService.voidSale(bed.actor(), {
              saleId: pick(all).saleId,
              reason: 'Random void'
            })
          )
        }
      } else if (bed.creditService.getOpeningBalance(bed.actor(), { customerId })) {
        attempt(customerId, () =>
          bed.creditService.reverseOpeningBalance(bed.actor(), {
            customerId,
            reason: 'Re-entering'
          })
        )
      } else {
        attempt(customerId, () =>
          bed.creditService.setOpeningBalance(bed.actor(), {
            customerId,
            amountMinor: amount(3_000_00) - 1_000_00 || 100,
            asOfDate: '2026-09-30'
          })
        )
      }
      bed.clock.time += 60_000
      expectAgreement(customerId)
    }
    expectReportsHonest()
    expect(outcomes.done).toBeGreaterThan(100)
    expect(outcomes.refused).toBeGreaterThan(5)
  })

  it('lets each role do exactly what docs/permissions.md says', async () => {
    const [meena] = customers as [number]
    const sale = sell(meena, 500_00, [{ paymentMethodId: onAccount, amountMinor: 500_00 }])
    const receiptId = repay(meena, 100_00).receipt.customerReceiptId
    const ipc = createRealIpc(bed)
    let keyCount = 0

    const requests: Partial<Record<IpcChannel, () => unknown>> = {
      'customers:get-credit-status': () => ({ customerId: meena }),
      'customers:get-statement': () => ({ customerId: meena }),
      'customers:list-invoices': () => ({ customerId: meena }),
      'customers:list-repayments': () => ({ customerId: meena }),
      'customers:get-opening-balance': () => ({ customerId: meena }),
      'customers:record-repayment': () => ({
        requestKey: `role-${++keyCount}`,
        customerId: meena,
        amountMinor: 100,
        paymentMethodId: cash,
        receivedOn: '2026-10-19',
        reference: null,
        note: null
      }),
      'customers:set-repayment-allocations': () => ({
        customerReceiptId: receiptId,
        allocations: [{ saleId: sale.saleId, amountMinor: 100 }]
      }),
      'customers:set-credit': () => ({
        customerId: meena,
        allowCredit: true,
        creditLimitMinor: 25_000_00
      }),
      'customers:reverse-repayment': () => ({ customerReceiptId: receiptId, reason: 'Role check' }),
      'customers:set-opening-balance': () => ({
        customerId: meena,
        amountMinor: 100,
        asOfDate: '2026-09-30'
      }),
      'credit:set-settings': () => ({ defaultLimitMinor: null, overdueDays: 30 }),
      'reports:credit-reminders': () => ({ olderThanDays: 30 })
    }
    const view = [
      'customers:get-credit-status',
      'customers:get-statement',
      'customers:list-invoices',
      'customers:list-repayments',
      'customers:get-opening-balance'
    ] as IpcChannel[]
    const all = Object.keys(requests) as IpcChannel[]
    const allowed: Record<RoleCode, readonly IpcChannel[]> = {
      administrator: all,
      manager: all.filter((c) => c !== 'credit:set-settings'),
      cashier: [...view, 'customers:record-repayment', 'customers:set-repayment-allocations'],
      inventory_operator: []
    }
    // Approvable channels: a manager can approve the one request (docs/permissions.md §5).
    const needsApproval = new Set<string>(['customers:set-credit', 'customers:reverse-repayment'])

    for (const role of Object.keys(allowed) as RoleCode[]) {
      if (role === 'administrator') {
        bed.auth.signOut()
        await bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
      } else {
        await bed.signInAs(role)
      }
      for (const [channel, input] of Object.entries(requests)) {
        const reply = (await ipc.send(channel as IpcChannel, input() as never)) as {
          ok: boolean
          error?: { code: string; details?: { overridable?: boolean } }
        }
        const outcome = reply.ok
          ? 'allowed'
          : reply.error?.code === 'FORBIDDEN'
            ? reply.error.details?.overridable
              ? 'needs approval'
              : 'forbidden'
            : 'allowed' // a business refusal still got past the permission check
        const expected = (allowed[role] ?? []).includes(channel as IpcChannel)
          ? 'allowed'
          : needsApproval.has(channel)
            ? 'needs approval'
            : 'forbidden'
        expect([role, channel, outcome]).toEqual([role, channel, expected])
      }
    }
  })
})
