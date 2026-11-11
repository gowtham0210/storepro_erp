import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'

/**
 * M17-04, M17-07: the store's "On account" method (kind 'credit'). Billing can
 * use it; expenses, returns and the method settings never see it, and no
 * other method may take its name.
 */
describe('the on-account payment method (M17-04, M17-07)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let onAccountId: number

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    onAccountId = getDb().get<{ id: number }>(
      "SELECT payment_method_id AS id FROM payment_methods WHERE kind = 'credit'"
    )!.id
  })

  it('is listed for billing only, not for expenses, returns or method settings', () => {
    const counter = bed.paymentService.listMethods({ includeCredit: true })
    expect(counter.find((m) => m.methodCode === 'on_account')).toMatchObject({
      kind: 'credit',
      active: true
    })
    const others = bed.paymentService.listMethods()
    expect(others.map((m) => m.methodCode)).not.toContain('on_account')
  })

  it('pays a sale (M17-07), but never an expense', async () => {
    expect(
      bed.paymentService.validateSalePayments(100_00, [
        { paymentMethodId: onAccountId, amountMinor: 100_00 }
      ])
    ).toMatchObject([{ kind: 'credit', amountMinor: 100_00, tenderedMinor: null, changeMinor: 0 }])
    const refused = await rejection(() =>
      bed.expenseService.record(bed.actor(), {
        expenseCategoryId: getDb().get<{ id: number }>(
          'SELECT min(expense_category_id) AS id FROM expense_categories'
        )!.id,
        expenseDate: '2026-10-19',
        amountMinor: 500_00,
        paymentMethodId: onAccountId,
        description: null
      })
    )
    expect(refused.details).toEqual([
      { path: 'paymentMethodId', message: 'Choose how it was paid' }
    ])
  })

  it('keeps its name and code: a new method can’t take them', async () => {
    const byName = await rejection(() =>
      bed.paymentService.createMethod(bed.actor(), {
        methodCode: 'khata',
        name: 'on account',
        kind: 'other'
      })
    )
    expect(byName.details).toEqual([
      { path: 'name', message: 'There is already a payment method called “On account”' }
    ])
    const byCode = await rejection(() =>
      bed.paymentService.createMethod(bed.actor(), {
        methodCode: 'on_account',
        name: 'Khata',
        kind: 'other'
      })
    )
    expect(byCode.code).toBe('CONFLICT')
  })
})
