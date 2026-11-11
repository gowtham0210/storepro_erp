import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'

/**
 * M17-04: migration 0010 adds the store's "On account" method (kind 'credit').
 * Until pay on credit is built (M17-07), the counter, the payment settings and
 * expenses must not see or use it, and no other method may take its name.
 */
describe('the on-account payment method before pay on credit (M17-04)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let onAccountId: number

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    onAccountId = getDb().get<{ id: number }>(
      "SELECT payment_method_id AS id FROM payment_methods WHERE kind = 'credit'"
    )!.id
  })

  it('is left off the payment methods the app lists', () => {
    const methods = bed.paymentService.listMethods()
    expect(methods.map((m) => m.methodCode)).not.toContain('on_account')
    expect(methods.every((m) => (m.kind as string) !== 'credit')).toBe(true)
  })

  it('cannot be used to pay for a sale yet', async () => {
    const refused = await rejection(() =>
      bed.paymentService.validateSalePayments(100_00, [
        { paymentMethodId: onAccountId, amountMinor: 100_00 }
      ])
    )
    expect(refused.details).toEqual([
      { path: 'payments.0.paymentMethodId', message: 'That payment method does not exist' }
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
