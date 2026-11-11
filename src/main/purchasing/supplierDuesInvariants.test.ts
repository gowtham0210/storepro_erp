import { beforeEach, describe, expect, it } from 'vitest'
import type { IpcChannel, RoleCode, SupplierPaymentAllocationInput } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { multiplyByQuantity } from '@shared/money'
import {
  insertGoodsReceipt,
  insertProduct,
  insertSupplierCreditNote,
  insertTaxClass,
  stockOnHand
} from '../db/dev/builders'
import type { Database } from '../db/database'
import { OWNER } from '../auth/test/testbed'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { setUpStore } from '../test/store'

/**
 * M15-19: the supplier account as a whole. The tests for each task (M15-08 to
 * M15-17) check one action at a time; these check that, after any mix of
 * actions, every place that shows what is owed agrees with a figure worked
 * out separately from the raw rows.
 */

/** What the store owes, worked out from the tables without the ledger views. */
function owedFromRawRows(db: Database, supplierId: number): number {
  const lines = db.all<{ unit_cost_minor: number; quantity_milli: number }>(
    `SELECT i.unit_cost_minor, i.quantity_milli FROM goods_receipt_items i
     JOIN goods_receipts g ON g.goods_receipt_id = i.goods_receipt_id
     WHERE g.supplier_id = ? AND g.posted_at IS NOT NULL`,
    [supplierId]
  )
  const billed = lines.reduce(
    (sum, l) => sum + multiplyByQuantity(l.unit_cost_minor, l.quantity_milli),
    0
  )
  const one = (sql: string): number => db.get<{ n: number }>(sql, [supplierId])?.n ?? 0
  const paid = one(
    `SELECT coalesce(sum(p.amount_minor), 0) AS n FROM supplier_payments p
     WHERE p.supplier_id = ? AND NOT EXISTS (
       SELECT 1 FROM supplier_ledger_entries r WHERE r.reverses_supplier_payment_id = p.supplier_payment_id)`
  )
  const credited = one(
    `SELECT coalesce(sum(i.credit_amount_minor), 0) AS n FROM supplier_credit_note_items i
     JOIN supplier_credit_notes n ON n.supplier_credit_note_id = i.supplier_credit_note_id
     WHERE n.supplier_id = ? AND NOT EXISTS (
       SELECT 1 FROM supplier_ledger_entries r
       WHERE r.reverses_supplier_credit_note_id = n.supplier_credit_note_id)`
  )
  const other = one(
    `SELECT coalesce(sum(e.amount_minor), 0) AS n FROM supplier_ledger_entries e
     WHERE e.supplier_id = ? AND e.kind <> 'reversal' AND NOT EXISTS (
       SELECT 1 FROM supplier_ledger_entries r
       WHERE r.reverses_supplier_ledger_entry_id = e.supplier_ledger_entry_id)`
  )
  return other + billed - paid - credited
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

describe('Supplier dues: the whole account agrees (M15-19)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let counter = 0
  const suppliers: number[] = []

  const addSupplier = (name: string): number =>
    bed.supplierService.create(bed.actor(), {
      name,
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId

  const bill = (supplierId: number, quantityMilli: number, unitCostMinor: number): number =>
    insertGoodsReceipt(getDb(), {
      receiptNumber: `GRN-R${++counter}`,
      supplierId,
      userId: bed.actor().userId,
      paymentDueDate: '2026-10-15',
      lines: [{ variantId, quantityMilli, unitCostMinor }]
    })

  const pay = (
    supplierId: number,
    amountMinor: number,
    allocations: SupplierPaymentAllocationInput[] = []
  ) =>
    bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: `key-${++counter}`,
      supplierId,
      amountMinor,
      method: 'cash',
      paidOn: '2026-10-19',
      reference: null,
      note: null,
      allocations
    })

  /** Every place that shows the balance, and the bills, against the raw rows. */
  const expectAgreement = (supplierId: number): void => {
    const db = getDb()
    const expected = owedFromRawRows(db, supplierId)
    const balances = db.get<{
      other: number
      billed: number
      paid: number
      credited: number
      balance: number
    }>(
      `SELECT opening_minor + adjustments_minor AS other, billed_minor AS billed,
              paid_minor AS paid, credited_minor AS credited, balance_minor AS balance
       FROM v_supplier_balances WHERE supplier_id = ?`,
      [supplierId]
    )
    if (!balances) throw new Error('The supplier has no balance row')
    expect(balances.balance).toBe(expected)
    expect(balances.other + balances.billed - balances.paid - balances.credited).toBe(expected)

    const statement = bed.supplierAccountService.getStatement(bed.actor(), { supplierId })
    expect(statement.closingBalanceMinor).toBe(expected)
    let running = statement.broughtForwardMinor
    for (const line of statement.entries) {
      running += line.amountMinor
      expect(line.balanceMinor).toBe(running)
    }
    const listed = bed.supplierService
      .list(bed.actor(), { status: 'all', limit: 200 })
      .items.find((s) => s.supplierId === supplierId)
    expect(listed?.balanceMinor).toBe(expected)

    // Each bill: what is left is the total less live allocations, never below zero,
    // and its status follows from it.
    for (const b of bed.supplierAccountService.listBills(bed.actor(), {
      supplierId,
      status: 'all'
    })) {
      expect(b.outstandingMinor).toBe(b.totalMinor - b.paidMinor)
      expect(b.outstandingMinor).toBeGreaterThanOrEqual(0)
      expect(b.paymentStatus).toBe(
        b.paidMinor === 0 ? 'unpaid' : b.outstandingMinor === 0 ? 'paid' : 'part_paid'
      )
    }
    // Each payment: never set against more than its amount.
    const payments = bed.supplierAccountService.listPayments(bed.actor(), {
      supplierId,
      limit: 200
    }).items
    for (const p of payments) expect(p.allocatedMinor).toBeLessThanOrEqual(p.amountMinor)
  }

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = insertProduct(getDb(), {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(getDb(), 'Test 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    suppliers.length = 0
    suppliers.push(addSupplier('Anand Wholesale'), addSupplier('Sri Balaji Traders'))
  })

  it('agrees after each step of a month with a supplier', () => {
    const [anand] = suppliers as [number]
    const db = getDb()
    const steps: [string, () => void][] = [
      [
        'opening balance',
        () =>
          bed.supplierAccountService.setOpeningBalance(bed.actor(), {
            supplierId: anand,
            amountMinor: 1_200_00,
            asOfDate: '2026-09-30'
          })
      ],
      ['a bill of 333 at ₹12.345, rounded per line', () => bill(anand, 333_000, 1235)],
      ['a second bill', () => bill(anand, 10_000, 250_00)]
    ]
    for (const [, step] of steps) {
      step()
      expectAgreement(anand)
    }

    const [first, second] = bed.supplierAccountService.listBills(bed.actor(), {
      supplierId: anand
    })
    const stockBefore = stockOnHand(db, variantId)

    // Part-pays the first bill and keeps the rest on account.
    const part = pay(anand, 3_000_00, [
      { goodsReceiptId: first!.goodsReceiptId, amountMinor: 1_000_00 }
    ])
    expectAgreement(anand)
    expect(
      bed.supplierAccountService
        .listBills(bed.actor(), { supplierId: anand, status: 'all' })
        .map((b) => b.paymentStatus)
    ).toEqual(['part_paid', 'unpaid'])

    // Moves the payment onto the second bill in full.
    bed.supplierAccountService.setPaymentAllocations(bed.actor(), {
      supplierPaymentId: part.payment.supplierPaymentId,
      allocations: [{ goodsReceiptId: second!.goodsReceiptId, amountMinor: 2_500_00 }]
    })
    expectAgreement(anand)

    // A credit note from the supplier (recorded directly until M15-14 has a service).
    insertSupplierCreditNote(db, {
      creditNoteNumber: 'SCN-T1',
      supplierId: anand,
      userId: bed.actor().userId,
      issuedAt: bed.clock.now(),
      lines: [{ description: 'Damaged cartons', creditAmountMinor: 150_00 }]
    })
    expectAgreement(anand)

    // The payment bounced: reversing it frees the second bill.
    bed.supplierAccountService.reversePayment(bed.actor(), {
      supplierPaymentId: part.payment.supplierPaymentId,
      reason: 'Cheque bounced'
    })
    expectAgreement(anand)
    expect(
      bed.supplierAccountService
        .listBills(bed.actor(), { supplierId: anand, status: 'all' })
        .map((b) => b.paymentStatus)
    ).toEqual(['unpaid', 'unpaid'])

    // An advance: paying more than is owed leaves a negative balance.
    const owed = owedFromRawRows(db, anand)
    pay(anand, owed + 500_00)
    expectAgreement(anand)
    expect(owedFromRawRows(db, anand)).toBe(-500_00)

    // None of it touched stock.
    expect(stockOnHand(db, variantId)).toBe(stockBefore)
  })

  it('agrees after 300 random actions, and a refused action changes nothing', () => {
    const next = random(1915)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
    const amount = (max: number): number => 1 + Math.floor(next() * max)
    const db = getDb()
    let stock = stockOnHand(db, variantId)
    const outcomes = { done: 0, refused: 0 }

    const attempt = (supplierId: number, action: () => void): void => {
      const before = owedFromRawRows(db, supplierId)
      const counts = db.get<Record<string, number>>(
        `SELECT (SELECT count(*) FROM supplier_payments) AS payments,
                (SELECT count(*) FROM supplier_payment_allocations) AS allocations,
                (SELECT count(*) FROM supplier_ledger_entries) AS entries,
                (SELECT count(*) FROM audit_logs) AS audits`
      )
      try {
        action()
        outcomes.done++
      } catch (error) {
        // Only the refusals the screens explain; anything else is a bug.
        expect(error).toBeInstanceOf(AppError)
        expect(['VALIDATION_FAILED', 'CONFLICT']).toContain((error as AppError).code)
        outcomes.refused++
        expect(owedFromRawRows(db, supplierId)).toBe(before)
        expect(
          db.get(
            `SELECT (SELECT count(*) FROM supplier_payments) AS payments,
                    (SELECT count(*) FROM supplier_payment_allocations) AS allocations,
                    (SELECT count(*) FROM supplier_ledger_entries) AS entries,
                    (SELECT count(*) FROM audit_logs) AS audits`
          )
        ).toEqual(counts)
      }
    }

    for (let step = 0; step < 300; step++) {
      const supplierId = pick(suppliers)
      const bills = bed.supplierAccountService.listBills(bed.actor(), { supplierId })
      const payments = bed.supplierAccountService.listPayments(bed.actor(), {
        supplierId,
        limit: 200
      }).items
      const randomAllocations = (): SupplierPaymentAllocationInput[] =>
        bills
          .filter(() => next() < 0.5)
          // Sometimes more than the bill still needs, which must be refused.
          .map((b) => ({
            goodsReceiptId: b.goodsReceiptId,
            amountMinor: amount(b.outstandingMinor * (next() < 0.9 ? 1 : 1.5))
          }))

      const roll = next()
      if (roll < 0.25) {
        bill(supplierId, amount(50) * 1_000, amount(500_00))
        stock = stockOnHand(db, variantId)
      } else if (roll < 0.6) {
        const allocations = randomAllocations()
        const total = allocations.reduce((sum, a) => sum + a.amountMinor, 0)
        attempt(supplierId, () =>
          pay(supplierId, Math.max(1, total + amount(2_000_00) - 1_000_00), allocations)
        )
      } else if (roll < 0.75 && payments.length > 0) {
        const payment = pick(payments)
        attempt(supplierId, () =>
          bed.supplierAccountService.setPaymentAllocations(bed.actor(), {
            supplierPaymentId: payment.supplierPaymentId,
            allocations: randomAllocations()
          })
        )
      } else if (roll < 0.85 && payments.length > 0) {
        const payment = pick(payments)
        attempt(supplierId, () =>
          bed.supplierAccountService.reversePayment(bed.actor(), {
            supplierPaymentId: payment.supplierPaymentId,
            reason: 'Random reversal'
          })
        )
      } else if (roll < 0.92) {
        insertSupplierCreditNote(db, {
          creditNoteNumber: `SCN-R${++counter}`,
          supplierId,
          userId: bed.actor().userId,
          issuedAt: bed.clock.now(),
          lines: [{ description: 'Rate difference', creditAmountMinor: amount(300_00) }]
        })
      } else if (bed.supplierAccountService.getOpeningBalance(bed.actor(), { supplierId })) {
        attempt(supplierId, () =>
          bed.supplierAccountService.reverseOpeningBalance(bed.actor(), {
            supplierId,
            reason: 'Re-entering'
          })
        )
      } else {
        attempt(supplierId, () =>
          bed.supplierAccountService.setOpeningBalance(bed.actor(), {
            supplierId,
            amountMinor: amount(5_000_00) - 1_000_00 || 1,
            asOfDate: '2026-09-30'
          })
        )
      }
      // Time moves on, so the statement order is the order things happened.
      bed.clock.time += 60_000
      expectAgreement(supplierId)
      expect(stockOnHand(db, variantId)).toBe(stock)
    }
    // Both kinds of outcome were exercised.
    expect(outcomes.done).toBeGreaterThan(50)
    expect(outcomes.refused).toBeGreaterThan(5)
  })

  it('lets each role do exactly what docs/permissions.md says', async () => {
    const [anand] = suppliers as [number]
    const billId = bill(anand, 10_000, 100_00)
    const ipc = createRealIpc(bed)
    const paymentId = pay(anand, 100_00).payment.supplierPaymentId

    let keys = 0
    const requests: Partial<Record<IpcChannel, () => unknown>> = {
      'suppliers:list': () => ({}),
      'suppliers:get-opening-balance': () => ({ supplierId: anand }),
      'suppliers:list-payments': () => ({ supplierId: anand }),
      'suppliers:get-payment': () => ({ supplierPaymentId: paymentId }),
      'suppliers:list-bills': () => ({ supplierId: anand }),
      'suppliers:get-statement': () => ({ supplierId: anand }),
      'suppliers:record-payment': () => ({
        requestKey: `role-${++keys}`,
        supplierId: anand,
        amountMinor: 1_00,
        method: 'cash',
        paidOn: '2026-10-19',
        reference: null,
        note: null
      }),
      'suppliers:set-payment-allocations': () => ({
        supplierPaymentId: paymentId,
        allocations: [{ goodsReceiptId: billId, amountMinor: 1_00 }]
      }),
      'suppliers:set-opening-balance': () => ({
        supplierId: anand,
        amountMinor: 1_00,
        asOfDate: '2026-09-30'
      }),
      'suppliers:reverse-payment': () => ({ supplierPaymentId: paymentId, reason: 'Role check' })
    }
    const allowed: Record<RoleCode, readonly IpcChannel[]> = {
      administrator: Object.keys(requests) as IpcChannel[],
      manager: Object.keys(requests) as IpcChannel[],
      inventory_operator: [
        'suppliers:list',
        'suppliers:get-opening-balance',
        'suppliers:list-payments',
        'suppliers:get-payment',
        'suppliers:list-bills',
        'suppliers:get-statement'
      ],
      cashier: []
    }

    const outcome: Record<string, Record<string, string>> = {}
    for (const role of Object.keys(allowed) as RoleCode[]) {
      if (role === 'administrator') {
        bed.auth.signOut()
        await bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
      } else {
        await bed.signInAs(role)
      }
      outcome[role] = {}
      for (const [channel, input] of Object.entries(requests)) {
        const reply = (await ipc.send(channel as IpcChannel, input() as never)) as {
          ok: boolean
          error?: { code: string; details?: { overridable?: boolean } }
        }
        outcome[role][channel] = reply.ok
          ? 'allowed'
          : reply.error?.code === 'FORBIDDEN'
            ? reply.error.details?.overridable
              ? 'needs approval'
              : 'forbidden'
            : `allowed (${reply.error?.code})`
      }
    }

    for (const role of Object.keys(allowed) as RoleCode[]) {
      for (const channel of Object.keys(requests)) {
        const expected = (allowed[role] ?? []).includes(channel as IpcChannel)
          ? 'allowed'
          : channel === 'suppliers:reverse-payment'
            ? 'needs approval'
            : 'forbidden'
        // A business refusal (an opening balance already entered, a payment already
        // reversed) still means the role got past the permission check.
        expect([role, channel, outcome[role]![channel]!.split(' (')[0]]).toEqual([
          role,
          channel,
          expected
        ])
      }
    }
  })
})
