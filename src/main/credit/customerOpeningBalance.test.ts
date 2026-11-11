import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customerOpeningBalanceSchema } from '@shared/schemas/credit'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore } from '../test/store'

describe('CreditService: customer opening balance (M17-06)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let customerId: number

  const enter = (amountMinor = 1_250_00, asOfDate = '2026-10-01', id = customerId) =>
    bed.creditService.setOpeningBalance(bed.actor(), { customerId: id, amountMinor, asOfDate })
  const remove = (reason = 'Typed the wrong amount') =>
    bed.creditService.reverseOpeningBalance(bed.actor(), { customerId, reason })
  const opening = () => bed.creditService.getOpeningBalance(bed.actor(), { customerId })
  const lastAudit = (action: string) => bed.audit().findLast((e) => e.action === action)

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    customerId = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
  })

  it('has none until one is entered', () => {
    expect(opening()).toBeNull()
    expect(customerBalance(getDb(), customerId)).toBe(0)
  })

  it('records what is owed, dated at the start of the chosen day, and audits it', () => {
    const saved = enter()
    expect(saved).toMatchObject({
      customerId,
      amountMinor: 1_250_00,
      asOfDate: '2026-10-01',
      recordedByName: bed.actor().displayName
    })
    expect(opening()).toEqual(saved)
    expect(customerBalance(getDb(), customerId)).toBe(1_250_00)
    // 2026-10-01 00:00 in Asia/Kolkata.
    expect(
      getDb().get(
        "SELECT occurred_at FROM customer_credit_entries WHERE kind = 'opening' AND customer_id = ?",
        [customerId]
      )
    ).toEqual({ occurred_at: Date.UTC(2026, 8, 30, 18, 30) })
    expect(JSON.parse(lastAudit('customer.opening_balance_set')?.details ?? '{}')).toEqual({
      name: 'Meena Stores',
      amount: '₹1,250.00',
      owedBy: 'customer',
      asOf: '2026-10-01',
      balanceAfter: '₹1,250.00'
    })
  })

  it('accepts credit the store already holds for the customer, as a negative amount', () => {
    enter(-300_00)
    expect(customerBalance(getDb(), customerId)).toBe(-300_00)
    expect(JSON.parse(lastAudit('customer.opening_balance_set')?.details ?? '{}')).toMatchObject({
      amount: '₹300.00',
      owedBy: 'store'
    })
  })

  it('does not need the customer to be allowed credit: the debt already exists', () => {
    expect(bed.customerService.list(bed.actor()).items[0]?.allowCredit).toBe(false)
    enter()
    expect(customerBalance(getDb(), customerId)).toBe(1_250_00)
  })

  it('can be entered only once', async () => {
    enter()
    const again = await rejection(() => enter(1_00))
    expect(again.code).toBe('CONFLICT')
    expect(again.message).toContain('already has an opening balance')
  })

  it('rejects a future date, an archived customer and one that does not exist', async () => {
    const future = await rejection(() => enter(1_00, '2026-10-20'))
    expect(future.details).toEqual([
      { path: 'asOfDate', message: "The date can't be in the future" }
    ])
    expect((await rejection(() => enter(1_00, '2026-10-01', 9_999))).code).toBe('NOT_FOUND')
    bed.customerService.setActive(bed.actor(), { customerId, active: false })
    expect((await rejection(() => enter())).message).toContain('archived')
  })

  it('checks the amount and date', () => {
    const problems = (input: object): string[] => {
      const result = customerOpeningBalanceSchema.safeParse({
        customerId: 1,
        amountMinor: 100,
        asOfDate: '2026-10-01',
        ...input
      })
      return result.success ? [] : result.error.issues.map((i) => i.message)
    }
    expect(problems({ amountMinor: 0 })).toEqual(['Enter an amount above zero'])
    expect(problems({ asOfDate: '2026-02-30' })).toEqual(['Enter a real date'])
  })

  it('is corrected by removing it, which keeps the original, and entering it again', async () => {
    enter()
    remove()
    expect(opening()).toBeNull()
    expect(customerBalance(getDb(), customerId)).toBe(0)
    expect(JSON.parse(lastAudit('customer.opening_balance_reversed')?.details ?? '{}')).toEqual({
      name: 'Meena Stores',
      amount: '₹1,250.00',
      owedBy: 'customer',
      asOf: '2026-10-01',
      reason: 'Typed the wrong amount',
      balanceAfter: '₹0.00'
    })

    enter(1_520_00)
    expect(customerBalance(getDb(), customerId)).toBe(1_520_00)
    expect(
      getDb().all(
        `SELECT entry_type, component, amount_minor, balance_minor FROM v_customer_ledger
         WHERE customer_id = ? ORDER BY occurred_at, entry_type IN ('reversal', 'void'), source_table, source_id`,
        [customerId]
      )
    ).toEqual([
      {
        entry_type: 'opening',
        component: 'opening',
        amount_minor: 1_250_00,
        balance_minor: 1_250_00
      },
      {
        entry_type: 'opening',
        component: 'opening',
        amount_minor: 1_520_00,
        balance_minor: 2_770_00
      },
      {
        entry_type: 'reversal',
        component: 'opening',
        amount_minor: -1_250_00,
        balance_minor: 1_520_00
      }
    ])

    remove()
    const nothing = await rejection(() => remove())
    expect(nothing.code).toBe('CONFLICT')
    expect(nothing.message).toContain('no opening balance')
  })

  it('saves nothing when the audit entry cannot be written, and works on the retry', () => {
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => enter()).toThrow('disk full')
    expect(getDb().get('SELECT count(*) AS n FROM customer_credit_entries')).toEqual({ n: 0 })
    enter()

    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => remove()).toThrow('disk full')
    expect(customerBalance(getDb(), customerId)).toBe(1_250_00)
  })

  it('is entered by a manager; a cashier can only see it', async () => {
    const ipc = createRealIpc(bed)
    await bed.signInAs('manager')
    enter()

    await bed.signInAs('cashier')
    expect(await ipc.invoke('customers:get-opening-balance', { customerId })).toMatchObject({
      amountMinor: 1_250_00
    })
    for (const reply of [
      await ipc.send('customers:set-opening-balance', {
        customerId,
        amountMinor: 1_00,
        asOfDate: '2026-10-01'
      }),
      await ipc.send('customers:reverse-opening-balance', { customerId, reason: 'x' })
    ]) {
      // Go-live data, not a counter task: no manager approval is offered.
      expect(reply).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN', details: { permission: 'credit.override', overridable: false } }
      })
    }
  })
})
