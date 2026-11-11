import { beforeEach, describe, expect, it, vi } from 'vitest'
import { creditSettingsSchema, customerCreditSchema } from '@shared/schemas/credit'
import { OWNER } from '../auth/test/testbed'
import { insertProduct, insertSale, insertTaxClass, ON_ACCOUNT } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore } from '../test/store'

describe('CreditService: who may buy on credit, and up to what limit (M17-05)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let meenaId: number

  const lastAudit = (action: string) => bed.audit().findLast((e) => e.action === action)
  const allow = (creditLimitMinor: number | null, customerId = meenaId) =>
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId,
      allowCredit: true,
      creditLimitMinor
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    meenaId = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: '9840012345',
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
  })

  describe('store-wide settings', () => {
    it('start with no default limit and 30 days to overdue, and save changes with an audit entry', () => {
      expect(bed.creditService.getSettings(bed.actor())).toEqual({
        defaultLimitMinor: null,
        overdueDays: 30
      })
      const saved = bed.creditService.setSettings(bed.actor(), {
        defaultLimitMinor: 5_000_00,
        overdueDays: 45
      })
      expect(saved).toEqual({ defaultLimitMinor: 5_000_00, overdueDays: 45 })
      expect(bed.creditService.getSettings(bed.actor())).toEqual(saved)
      expect(JSON.parse(lastAudit('credit.settings_updated')?.details ?? '{}')).toEqual({
        changes: {
          defaultLimit: { from: 'none', to: '₹5,000.00' },
          overdueDays: { from: '30 days', to: '45 days' }
        }
      })

      // Saving the same again records nothing.
      bed.creditService.setSettings(bed.actor(), saved)
      expect(bed.audit().filter((e) => e.action === 'credit.settings_updated')).toHaveLength(1)
    })

    it('keep the default limit while a customer relies on it', async () => {
      bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: 5_000_00, overdueDays: 30 })
      allow(null)
      const refused = await rejection(() =>
        bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: null, overdueDays: 30 })
      )
      expect(refused.details).toEqual([
        {
          path: 'defaultLimitMinor',
          message: '1 customer uses the default limit. Give them a limit of their own first.'
        }
      ])
      // Changing the amount is fine; so is clearing it once nobody relies on it.
      bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: 8_000_00, overdueDays: 30 })
      allow(3_000_00)
      bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: null, overdueDays: 30 })
    })

    it('check the input', () => {
      const problems = (input: object): string[] => {
        const result = creditSettingsSchema.safeParse({
          defaultLimitMinor: 100,
          overdueDays: 30,
          ...input
        })
        return result.success ? [] : result.error.issues.map((i) => i.message)
      }
      expect(problems({})).toEqual([])
      expect(problems({ defaultLimitMinor: null })).toEqual([])
      expect(problems({ defaultLimitMinor: 0 })).toEqual(['Enter a limit above zero'])
      expect(problems({ overdueDays: 0 })).toEqual(['Enter at least 1 day'])
      expect(problems({ overdueDays: 366 })).toEqual(['Enter at most 365 days'])
      expect(problems({ overdueDays: 1.5 })).toEqual(['Enter a whole number of days'])
    })

    it('are changed only by administrators', async () => {
      await bed.signInAs('manager')
      expect(bed.creditService.getSettings(bed.actor()).overdueDays).toBe(30)
      expect(
        (
          await rejection(() =>
            bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: 1, overdueDays: 30 })
          )
        ).code
      ).toBe('FORBIDDEN')
    })
  })

  describe('a customer’s credit', () => {
    it('is off until allowed, then has a limit of its own, audited with what it was', () => {
      expect(bed.customerService.list(bed.actor()).items[0]).toMatchObject({
        allowCredit: false,
        creditLimitMinor: null
      })
      expect(allow(5_000_00)).toMatchObject({ allowCredit: true, creditLimitMinor: 5_000_00 })
      expect(JSON.parse(lastAudit('customer.credit_limit_changed')?.details ?? '{}')).toEqual({
        name: 'Meena Stores',
        before: { allowCredit: false },
        after: { allowCredit: true, limit: '₹5,000.00' }
      })

      // The same again changes nothing and records nothing.
      allow(5_000_00)
      expect(bed.audit().filter((e) => e.action === 'customer.credit_limit_changed')).toHaveLength(
        1
      )
    })

    it('can use the store default limit, but not when there is none', async () => {
      const refused = await rejection(() => allow(null))
      expect(refused.details).toEqual([
        {
          path: 'creditLimitMinor',
          message: 'Enter a limit, or set a default limit for the store in Settings first'
        }
      ])
      bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: 2_000_00, overdueDays: 30 })
      expect(allow(null)).toMatchObject({ allowCredit: true, creditLimitMinor: null })
      expect(JSON.parse(lastAudit('customer.credit_limit_changed')?.details ?? '{}').after).toEqual(
        { allowCredit: true, limit: 'store default' }
      )
    })

    it('can be stopped, keeping the limit for next time', () => {
      allow(5_000_00)
      const stopped = bed.creditService.setCustomerCredit(bed.actor(), {
        customerId: meenaId,
        allowCredit: false,
        creditLimitMinor: 5_000_00
      })
      expect(stopped).toMatchObject({ allowCredit: false, creditLimitMinor: 5_000_00 })
      expect(JSON.parse(lastAudit('customer.credit_limit_changed')?.details ?? '{}').after).toEqual(
        { allowCredit: false }
      )
    })

    it('is what lets the database accept a sale on account', () => {
      const db = getDb()
      const variantId = insertProduct(db, {
        name: 'Neem Soap',
        taxClassId: insertTaxClass(db, 'Test 5%', 500),
        variants: [{ sku: 'SOAP-100', priceMinor: 45_00 }]
      }).variantIds[0]!
      const sale = (invoiceNumber: string) =>
        insertSale(db, {
          invoiceNumber,
          cashierId: bed.actor().userId,
          customerId: meenaId,
          lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: 45_00 }],
          payments: [{ methodCode: ON_ACCOUNT, amountMinor: 45_00 }]
        })
      expect(() => sale('INV-T1')).toThrow(/not allowed to buy on credit/)
      allow(1_000_00)
      expect(sale('INV-T2').saleId).toBeGreaterThan(0)
    })

    it('is refused for an archived customer and one that does not exist', async () => {
      bed.customerService.setActive(bed.actor(), { customerId: meenaId, active: false })
      expect((await rejection(() => allow(1_000_00))).message).toContain('archived')
      expect((await rejection(() => allow(1_000_00, 9_999))).code).toBe('NOT_FOUND')
    })

    it('needs a limit above zero', () => {
      const result = customerCreditSchema.safeParse({
        customerId: 1,
        allowCredit: true,
        creditLimitMinor: 0
      })
      expect(result.success ? [] : result.error.issues.map((i) => i.message)).toEqual([
        'Enter a limit above zero'
      ])
    })

    it('saves nothing when the audit entry cannot be written', () => {
      vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
        throw new Error('disk full')
      })
      expect(() => allow(5_000_00)).toThrow('disk full')
      expect(bed.customerService.list(bed.actor()).items[0]?.allowCredit).toBe(false)
    })

    it('needs a manager’s approval when a cashier changes it, and records the approver', async () => {
      const ipc = createRealIpc(bed)
      await bed.signInAs('cashier')
      const request = { customerId: meenaId, allowCredit: true, creditLimitMinor: 3_000_00 }
      expect(await ipc.send('customers:set-credit', request)).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN', details: { permission: 'credit.override', overridable: true } }
      })
      const approval = await ipc.invoke('auth:approve-override', {
        permission: 'credit.override',
        username: OWNER.username,
        password: OWNER.password
      })
      expect(
        await ipc.invoke('customers:set-credit', { ...request, overrideId: approval.overrideId })
      ).toMatchObject({ allowCredit: true, creditLimitMinor: 3_000_00 })
      expect(lastAudit('customer.credit_limit_changed')?.approved_by_user_id).toBe(1)

      // Anyone who can see customers can read the store settings.
      expect(await ipc.invoke('credit:get-settings')).toMatchObject({ overdueDays: 30 })
    })
  })
})
