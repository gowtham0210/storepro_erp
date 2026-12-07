import { beforeEach, describe, expect, it, vi } from 'vitest'
import { returnPolicySchema } from '@shared/schemas/returns'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

describe('Return policy: the window and the manager override (M16-08)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>

  const lastAudit = (action: string) => bed.audit().findLast((e) => e.action === action)

  beforeEach(async () => {
    bed = await setUpStore(getDb())
  })

  it('starts with a 7 day window that a manager can override, and saves changes with an audit entry', () => {
    expect(bed.returnService.getPolicy(bed.actor())).toEqual({
      windowDays: 7,
      managerCanOverride: true,
      noInvoiceLimitMinor: null
    })
    const saved = bed.returnService.setPolicy(bed.actor(), {
      windowDays: 14,
      managerCanOverride: false,
      noInvoiceLimitMinor: 500_00
    })
    expect(saved).toEqual({
      windowDays: 14,
      managerCanOverride: false,
      noInvoiceLimitMinor: 500_00
    })
    expect(bed.returnService.getPolicy(bed.actor())).toEqual(saved)
    expect(JSON.parse(lastAudit('returns.policy_updated')?.details ?? '{}')).toEqual({
      changes: {
        returnWindow: { from: '7 days', to: '14 days' },
        managerCanOverride: { from: 'yes', to: 'no' },
        noInvoiceLimit: { from: 'off', to: '₹500.00' }
      }
    })

    // Saving the same again records nothing.
    bed.returnService.setPolicy(bed.actor(), saved)
    expect(bed.audit().filter((e) => e.action === 'returns.policy_updated')).toHaveLength(1)
  })

  it('can have no time limit at all', () => {
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: null
    })
    expect(bed.returnService.getPolicy(bed.actor()).windowDays).toBeNull()
    expect(JSON.parse(lastAudit('returns.policy_updated')?.details ?? '{}')).toEqual({
      changes: { returnWindow: { from: '7 days', to: 'no limit' } }
    })
  })

  it('checks the input', () => {
    const problems = (input: object): string[] => {
      const result = returnPolicySchema.safeParse({
        windowDays: 7,
        managerCanOverride: true,
        ...input
      })
      return result.success ? [] : result.error.issues.map((issue) => issue.message)
    }
    expect(problems({})).toEqual([])
    expect(problems({ windowDays: 0 })).toEqual([
      'Enter at least 1 day, or leave it empty for no limit'
    ])
    expect(problems({ windowDays: 3651 })).toEqual(['Enter at most 3650 days'])
    expect(problems({ windowDays: 1.5 })).toEqual(['Enter a whole number of days'])
  })

  it('saves nothing when the audit entry cannot be written', () => {
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() =>
      bed.returnService.setPolicy(bed.actor(), {
        windowDays: 30,
        managerCanOverride: true,
        noInvoiceLimitMinor: null
      })
    ).toThrow('disk full')
    expect(bed.returnService.getPolicy(bed.actor()).windowDays).toBe(7)
  })

  it('is changed only by those who can edit settings, and read by anyone who can see sales', async () => {
    const ipc = createRealIpc(bed)
    await bed.signInAs('manager')
    expect(await ipc.invoke('returns:get-policy')).toMatchObject({ windowDays: 7 })
    expect(
      (
        await rejection(() =>
          bed.returnService.setPolicy(bed.actor(), {
            windowDays: 1,
            managerCanOverride: true,
            noInvoiceLimitMinor: null
          })
        )
      ).code
    ).toBe('FORBIDDEN')
  })
})

describe('A product that cannot be returned (M16-08)', () => {
  const getDb = useMigratedDb()

  async function make(returnable?: boolean, bed?: Awaited<ReturnType<typeof setUpStore>>) {
    bed ??= await setUpStore(getDb())
    const created = bed.productService.create(bed.actor(), {
      name: `Fresh Paneer ${returnable === undefined ? 'default' : String(returnable)}`,
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: true,
      ...(returnable === undefined ? {} : { returnable }),
      variants: [variant({ sellingPriceMinor: 9000, mrpMinor: 9500 })]
    })
    return { bed, created }
  }
  const input = (bed: Awaited<ReturnType<typeof setUpStore>>, id: number) => {
    const found = bed.productService.get(bed.actor(), { productId: id })
    return {
      productId: id,
      name: found.name,
      categoryId: found.categoryId,
      taxClassId: found.taxClassId,
      hsnCode: found.hsnCode,
      tracksInventory: found.tracksInventory
    }
  }

  it('is returnable unless the product is marked otherwise', async () => {
    const { bed, created } = await make()
    expect(created.returnable).toBe(true)
    expect((await make(false, bed)).created.returnable).toBe(false)
  })

  it('can be changed, is audited, and is kept when an edit leaves it out', async () => {
    const { bed, created } = await make()
    const updated = bed.productService.update(bed.actor(), {
      ...input(bed, created.productId),
      returnable: false
    })
    expect(updated.returnable).toBe(false)
    expect(
      JSON.parse(bed.audit().findLast((e) => e.action === 'product.updated')?.details ?? '{}')
    ).toMatchObject({ changes: { returnable: { from: 'yes', to: 'no' } } })

    // An edit that doesn't mention it leaves it as it was.
    const renamed = bed.productService.update(bed.actor(), {
      ...input(bed, created.productId),
      name: 'Fresh Paneer 200 g'
    })
    expect(renamed.returnable).toBe(false)

    bed.productService.update(bed.actor(), { ...input(bed, created.productId), returnable: true })
    expect(bed.productService.get(bed.actor(), { productId: created.productId }).returnable).toBe(
      true
    )
  })
})
