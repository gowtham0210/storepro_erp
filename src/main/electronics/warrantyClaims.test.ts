import { beforeEach, describe, expect, it } from 'vitest'
import type { IpcChannel, RoleCode } from '@shared/ipc/contract'
import type { Actor } from '../auth/access'
import { OWNER } from '../auth/test/testbed'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, STAFF_PASSWORD, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * M25-19: warranty claims. Anyone who can sell opens one; the later steps, and a claim on a
 * device whose warranty has ended, need warranty.manage (D2, D3). A claim never moves stock or
 * changes the device. docs/electronics.md §2.2, §4 and §10.
 */
describe('Warranty claims (M25-19)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let charger: number
  let cash: number
  let key = 0
  const PRICE = 10_000_00

  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const statusOf = (serial: string): string | undefined =>
    bed.serialService.find(bed.actor(), serial)[0]?.status
  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const auditActions = (): string[] => bed.audit().map((e) => e.action)
  const healthy = (): void => {
    expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  }

  const sell = (variantId: number, ...serials: string[]) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      lines: [
        {
          variantId,
          quantityMilli: serials.length * 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: serials.map(unitId)
        }
      ],
      payments: [
        {
          paymentMethodId: cash,
          amountMinor: serials.length * PRICE,
          tenderedMinor: serials.length * PRICE
        }
      ]
    })
  const open = (
    serial: string,
    extra: { reason?: string; requestKey?: string } = {},
    actor?: Actor
  ) =>
    bed.warrantyClaimService.open(actor ?? bed.actor(), {
      serialUnitId: unitId(serial),
      problem: '  Does not charge  ',
      requestKey: extra.requestKey ?? `claim-${++key}`,
      ...(extra.reason === undefined ? {} : { reason: extra.reason })
    })
  /** Moves the clock past the 12-month warranty of a phone sold now. */
  const pastWarranty = (): void => {
    bed.clock.time += 400 * DAY_MS
  }

  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const make = (name: string, sku: string, months: number): number => {
      const created = bed.productService.create(bed.actor(), {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, unitCode: 'pcs', sellingPriceMinor: PRICE, mrpMinor: PRICE })]
      })
      bed.serialService.setTracking(bed.actor(), {
        productId: created.productId,
        tracksSerials: true,
        warrantyMonths: months
      })
      const variantId = created.variants[0]!.variantId
      return variantId
    }
    phone = make('Phone X', 'PHONE-X', 12)
    charger = make('Fast Charger', 'CHARGER', 0)
    for (const [variantId, serials] of [
      [phone, ['SN-1', 'SN-2', 'SN-3']],
      [charger, ['CH-1']]
    ] as const) {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId, quantityDeltaMilli: serials.length * 1000 }],
        serials: {
          lines: [{ variantId, add: serials.map((serialPrimary) => ({ serialPrimary })) }]
        }
      })
    }
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
  })

  describe('opening a claim', () => {
    it('opens a claim on a sold device in warranty, numbered WCL000001, without moving stock', () => {
      const sale = sell(phone, 'SN-1')
      const stockBefore = onHand(phone)
      const claim = open('SN-1')
      expect(claim).toMatchObject({
        claimNumber: 'WCL000001',
        status: 'OPEN',
        serialPrimary: 'SN-1',
        productName: 'Phone X',
        saleId: sale.saleId,
        invoiceNumber: sale.invoiceNumber,
        problem: 'Does not charge',
        outOfWarranty: false,
        reason: null,
        openedByUserName: OWNER.displayName,
        approvedByUserName: null,
        steps: []
      })
      expect(statusOf('SN-1')).toBe('SOLD')
      expect(onHand(phone)).toBe(stockBefore)
      const entry = bed.audit().find((e) => e.action === 'warranty.claim_opened')!
      expect(entry.entity_id).toBe(claim.claimId)
      expect(JSON.parse(entry.details!)).toMatchObject({
        claimNumber: 'WCL000001',
        serial: 'SN-1',
        invoice: sale.invoiceNumber,
        outOfWarranty: false
      })
      healthy()
    })

    it('refuses a device that is not with a customer, and a second open claim', async () => {
      expect((await rejection(() => open('SN-2'))).message).toMatch(
        /SN-2 is in stock. A warranty claim is only for a device a customer has bought/
      )
      sell(phone, 'SN-1')
      const first = open('SN-1')
      const again = await rejection(() => open('SN-1'))
      expect(again.code).toBe('CONFLICT')
      expect(again.message).toMatch(/already has an open warranty claim, WCL000001/)
      // Once finished, the device may have another claim.
      bed.warrantyClaimService.cancel(bed.actor(), { claimId: first.claimId, note: 'Works now' })
      expect(open('SN-1').claimNumber).toBe('WCL000002')
    })

    it('refuses a device whose sale was returned, and needs a problem', async () => {
      const sale = sell(phone, 'SN-1')
      bed.returnService.create(bed.actor(), {
        saleId: sale.saleId,
        reason: null,
        lines: [
          {
            saleItemId: sale.lines[0]!.saleItemId,
            quantityMilli: 1000,
            disposition: 'restock',
            serials: [{ serialUnitId: unitId('SN-1'), condition: 'sealed' }]
          }
        ],
        refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
      })
      expect((await rejection(() => open('SN-1'))).code).toBe('CONFLICT')
      sell(phone, 'SN-2')
      const blank = await rejection(() =>
        bed.warrantyClaimService.open(bed.actor(), {
          serialUnitId: unitId('SN-2'),
          problem: '   ',
          requestKey: 'k'
        })
      )
      expect(blank.code).toBe('VALIDATION_FAILED')
      expect(count('warranty_claims')).toBe(0)
    })

    it('returns the first claim for a repeated request key, and refuses the key for another device', async () => {
      sell(phone, 'SN-1', 'SN-2')
      const first = open('SN-1', { requestKey: 'form-7' })
      expect(open('SN-1', { requestKey: 'form-7' }).claimId).toBe(first.claimId)
      expect(count('warranty_claims')).toBe(1)
      expect(auditActions().filter((a) => a === 'warranty.claim_opened')).toHaveLength(1)
      expect((await rejection(() => open('SN-2', { requestKey: 'form-7' }))).code).toBe('CONFLICT')
    })

    it('opens a claim out of warranty only with a reason and warranty.manage (D2)', async () => {
      sell(phone, 'SN-1')
      pastWarranty()
      const noReason = await rejection(() => open('SN-1'))
      expect(noReason.code).toBe('VALIDATION_FAILED')
      expect(noReason.message).toMatch(/The warranty ended on \d{4}-\d{2}-\d{2}. Give a reason/)

      // A device with no warranty at all counts as out of warranty too.
      sell(charger, 'CH-1')
      expect((await rejection(() => open('CH-1'))).message).toMatch(/has no warranty/)

      const claim = open('SN-1', { reason: 'Regular customer, one month late' })
      expect(claim).toMatchObject({
        outOfWarranty: true,
        reason: 'Regular customer, one month late'
      })
      expect(JSON.parse(bed.audit().at(-1)!.details!)).toMatchObject({
        outOfWarranty: true,
        reason: 'Regular customer, one month late'
      })
    })

    it('lets a cashier open a claim in warranty, and out of warranty with a manager approval', async () => {
      sell(phone, 'SN-1', 'SN-2')
      await bed.signInAs('manager')
      const manager = bed.actor()
      await bed.signInAs('cashier')
      expect(open('SN-1').openedByUserName).toBe('cashier')

      pastWarranty()
      const denied = await rejection(() => open('SN-2', { reason: 'Goodwill' }))
      expect(denied.code).toBe('FORBIDDEN')
      expect(denied.details).toMatchObject({ permission: 'warranty.manage', overridable: true })
      expect(count('warranty_claims')).toBe(1)

      const cashier = bed.actor()
      const approved = open(
        'SN-2',
        { reason: 'Goodwill' },
        {
          ...cashier,
          permissions: new Set([...cashier.permissions, 'warranty.manage' as const]),
          override: {
            permission: 'warranty.manage',
            approvedBy: { userId: manager.userId, displayName: manager.displayName }
          }
        }
      )
      expect(approved).toMatchObject({
        outOfWarranty: true,
        openedByUserName: 'cashier',
        approvedByUserName: 'manager'
      })
    })
  })

  describe('the steps of a claim', () => {
    it('goes open, sent, repaired, handed back, with each step in the claim and the audit log', () => {
      sell(phone, 'SN-1')
      const { claimId } = open('SN-1')
      const sent = bed.warrantyClaimService.send(bed.actor(), {
        claimId,
        serviceCentre: '  Brand service centre, MG Road ',
        note: 'Box and charger kept at the shop'
      })
      expect(sent.status).toBe('SENT')
      expect(sent.steps).toEqual([
        expect.objectContaining({
          type: 'SENT',
          serviceCentre: 'Brand service centre, MG Road',
          note: 'Box and charger kept at the shop',
          byUserName: OWNER.displayName
        })
      ])
      expect(bed.warrantyClaimService.repaired(bed.actor(), { claimId }).status).toBe('REPAIRED')
      const done = bed.warrantyClaimService.handBack(bed.actor(), { claimId })
      expect(done.status).toBe('HANDED_BACK')
      expect(done.steps.map((s) => s.type)).toEqual(['SENT', 'REPAIRED', 'HANDED_BACK'])
      expect(auditActions().filter((a) => a.startsWith('warranty.'))).toEqual([
        'warranty.claim_opened',
        'warranty.claim_sent',
        'warranty.claim_repaired',
        'warranty.claim_handed_back'
      ])
      expect(statusOf('SN-1')).toBe('SOLD')
      healthy()
    })

    it('refuses a step out of order with a plain message', async () => {
      sell(phone, 'SN-1')
      const { claimId } = open('SN-1')
      const early = await rejection(() =>
        bed.warrantyClaimService.repaired(bed.actor(), { claimId })
      )
      expect(early.code).toBe('CONFLICT')
      expect(early.message).toBe(
        "Claim WCL000001 is open, so it can't be recorded as repaired now."
      )
      expect(
        (await rejection(() => bed.warrantyClaimService.handBack(bed.actor(), { claimId }))).code
      ).toBe('CONFLICT')
      bed.warrantyClaimService.send(bed.actor(), { claimId, serviceCentre: 'Service centre' })
      expect(
        (
          await rejection(() =>
            bed.warrantyClaimService.cancel(bed.actor(), { claimId, note: 'x' })
          )
        ).message
      ).toMatch(/is with the service centre, so it can't be cancelled now/)
      expect(
        (
          await rejection(() =>
            bed.warrantyClaimService.send(bed.actor(), { claimId, serviceCentre: 'Again' })
          )
        ).code
      ).toBe('CONFLICT')
      expect(count('warranty_claim_events')).toBe(1)
    })

    it('rejects from open or sent, and needs a note to reject or cancel', async () => {
      sell(phone, 'SN-1', 'SN-2')
      const a = open('SN-1')
      expect(
        (
          await rejection(() =>
            bed.warrantyClaimService.reject(bed.actor(), { claimId: a.claimId })
          )
        ).code
      ).toBe('VALIDATION_FAILED')
      expect(
        bed.warrantyClaimService.reject(bed.actor(), { claimId: a.claimId, note: 'Water damage' })
      ).toMatchObject({
        status: 'REJECTED',
        steps: [expect.objectContaining({ note: 'Water damage' })]
      })
      expect(bed.warrantyClaimService.handBack(bed.actor(), { claimId: a.claimId }).status).toBe(
        'HANDED_BACK'
      )

      const b = open('SN-2')
      bed.warrantyClaimService.send(bed.actor(), { claimId: b.claimId, serviceCentre: 'Centre' })
      expect(
        bed.warrantyClaimService.reject(bed.actor(), {
          claimId: b.claimId,
          note: 'Service centre found physical damage'
        }).status
      ).toBe('REJECTED')
      expect(
        (
          await rejection(() =>
            bed.warrantyClaimService.cancel(bed.actor(), { claimId: b.claimId })
          )
        ).code
      ).toBe('VALIDATION_FAILED')
    })

    it('needs a service centre to send, and an existing claim', async () => {
      sell(phone, 'SN-1')
      const { claimId } = open('SN-1')
      expect(
        (
          await rejection(() =>
            bed.warrantyClaimService.send(bed.actor(), { claimId, serviceCentre: ' ' })
          )
        ).code
      ).toBe('VALIDATION_FAILED')
      expect(
        (await rejection(() => bed.warrantyClaimService.repaired(bed.actor(), { claimId: 999 })))
          .code
      ).toBe('NOT_FOUND')
    })

    it('keeps a device with an open claim from being returned', async () => {
      const sale = sell(phone, 'SN-1')
      open('SN-1')
      const refused = await rejection(() =>
        bed.returnService.create(bed.actor(), {
          saleId: sale.saleId,
          reason: null,
          lines: [
            {
              saleItemId: sale.lines[0]!.saleItemId,
              quantityMilli: 1000,
              disposition: 'restock',
              serials: [{ serialUnitId: unitId('SN-1'), condition: 'sealed' }]
            }
          ],
          refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
        })
      ).catch((error: unknown) => error as Error)
      expect(String((refused as Error).message)).toMatch(/open warranty claim/)
      expect(statusOf('SN-1')).toBe('SOLD')
      healthy()
    })

    it('saves nothing when the audit entry cannot be written', async () => {
      sell(phone, 'SN-1', 'SN-2')
      const { claimId } = open('SN-1')
      getDb().run(
        `CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit down'); END`
      )
      expect(() =>
        bed.warrantyClaimService.send(bed.actor(), { claimId, serviceCentre: 'Centre' })
      ).toThrow('audit down')
      expect(count('warranty_claim_events')).toBe(0)
      expect(() => open('SN-2')).toThrow('audit down')
      expect(count('warranty_claims')).toBe(1)
    })
  })

  describe('reading claims', () => {
    it('lists claims newest first, by status and by device', () => {
      sell(phone, 'SN-1', 'SN-2', 'SN-3')
      const a = open('SN-1')
      const b = open('SN-2')
      const c = open('SN-3')
      bed.warrantyClaimService.cancel(bed.actor(), { claimId: a.claimId, note: 'Works now' })
      bed.warrantyClaimService.send(bed.actor(), { claimId: b.claimId, serviceCentre: 'Centre' })

      const all = bed.warrantyClaimService.list(bed.actor(), {})
      expect(all.total).toBe(3)
      expect(all.items.map((i) => i.claimNumber)).toEqual(['WCL000003', 'WCL000002', 'WCL000001'])
      expect(all.items[0]).not.toHaveProperty('steps')
      expect(
        bed.warrantyClaimService
          .list(bed.actor(), { status: 'unfinished' })
          .items.map((i) => i.claimId)
      ).toEqual([c.claimId, b.claimId])
      expect(bed.warrantyClaimService.list(bed.actor(), { status: 'SENT' }).items).toEqual([
        expect.objectContaining({ claimId: b.claimId, status: 'SENT' })
      ])
      expect(
        bed.warrantyClaimService.list(bed.actor(), { serialUnitId: unitId('SN-1') }).items
      ).toEqual([expect.objectContaining({ claimId: a.claimId, status: 'CANCELLED' })])
      expect(bed.warrantyClaimService.list(bed.actor(), { limit: 1, offset: 1 })).toMatchObject({
        total: 3,
        items: [expect.objectContaining({ claimId: b.claimId })]
      })
      expect(bed.warrantyClaimService.get(bed.actor(), b.claimId).steps).toHaveLength(1)
    })

    it('shows the claim number in the audit log', () => {
      sell(phone, 'SN-1')
      const { claimId } = open('SN-1')
      const page = bed.auditLogService.list(bed.actor(), { limit: 5 })
      expect(page.entries.find((e) => e.action === 'warranty.claim_opened')?.entity).toEqual({
        type: 'warranty_claim',
        id: claimId,
        label: 'WCL000001'
      })
    })

    it('is refused while the Electronics module is off', async () => {
      sell(phone, 'SN-1')
      const { claimId } = open('SN-1')
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      for (const call of [
        () => open('SN-1'),
        () => bed.warrantyClaimService.cancel(bed.actor(), { claimId, note: 'x' }),
        () => bed.warrantyClaimService.get(bed.actor(), claimId),
        () => bed.warrantyClaimService.list(bed.actor(), {})
      ]) {
        expect((await rejection(call)).code).toBe('MODULE_DISABLED')
      }
    })
  })

  it('gives each role what D3 says, through the real channels', async () => {
    sell(phone, 'SN-1')
    const claimId = open('SN-1').claimId
    const ipc = createRealIpc(bed)
    let n = 0
    // Each request is valid on its own; a business refusal still shows the role got past the
    // permission check.
    const requests: Partial<Record<IpcChannel, () => unknown>> = {
      'warranty:list': () => ({}),
      'warranty:get': () => ({ claimId }),
      'warranty:open': () => ({
        serialUnitId: unitId('SN-1'),
        problem: 'Screen flickers',
        requestKey: `role-${++n}`
      }),
      'warranty:send': () => ({ claimId, serviceCentre: 'Centre' }),
      'warranty:repaired': () => ({ claimId }),
      'warranty:replace': () => ({ claimId, serialPrimary: '356938035643809' }),
      'warranty:reject': () => ({ claimId, note: 'Role check' }),
      'warranty:hand-back': () => ({ claimId }),
      'warranty:cancel': () => ({ claimId, note: 'Role check' })
    }
    const everything = Object.keys(requests) as IpcChannel[]
    const reading: IpcChannel[] = ['warranty:list', 'warranty:get']
    const expected: Record<RoleCode, Partial<Record<IpcChannel, string>>> = {
      administrator: Object.fromEntries(everything.map((c) => [c, 'allowed'])),
      manager: Object.fromEntries(everything.map((c) => [c, 'allowed'])),
      cashier: Object.fromEntries(
        everything.map((c) => [
          c,
          reading.includes(c) ? 'allowed' : c === 'warranty:open' ? 'allowed' : 'needs approval'
        ])
      ),
      // Like sales:checkout, a role that cannot sell may still sell with a manager's approval.
      inventory_operator: Object.fromEntries(
        everything.map((c) => [c, reading.includes(c) ? 'allowed' : 'needs approval'])
      )
    }

    for (const role of Object.keys(expected) as RoleCode[]) {
      if (role === 'administrator') {
        bed.auth.signOut()
        await bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
      } else {
        await bed.signInAs(role)
      }
      for (const channel of everything) {
        const reply = (await ipc.send(channel, requests[channel]!() as never)) as {
          ok: boolean
          error?: { code: string; details?: { overridable?: boolean } }
        }
        const outcome = reply.ok
          ? 'allowed'
          : reply.error?.code === 'FORBIDDEN'
            ? reply.error.details?.overridable
              ? 'needs approval'
              : 'forbidden'
            : 'allowed'
        expect([role, channel, outcome]).toEqual([role, channel, expected[role][channel]])
      }
    }
  })

  it('takes a real manager approval through the channel for a claim out of warranty', async () => {
    sell(phone, 'SN-1')
    await bed.signInAs('manager')
    await bed.signInAs('cashier')
    pastWarranty()
    const ipc = createRealIpc(bed)
    const input = {
      serialUnitId: unitId('SN-1'),
      problem: 'Battery swells',
      reason: 'Goodwill',
      requestKey: 'approval-1'
    }
    const first = (await ipc.send('warranty:open', input)) as {
      ok: boolean
      error?: { code: string }
    }
    expect(first).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })

    const approval = await bed.auth.approveOverride(bed.actor(), {
      permission: 'warranty.manage',
      username: 'manager',
      password: STAFF_PASSWORD
    })
    const second = (await ipc.send('warranty:open', {
      ...input,
      overrideId: approval.overrideId
    })) as { ok: boolean; data?: { approvedByUserName: string; outOfWarranty: boolean } }
    expect(second.ok).toBe(true)
    expect(second.data).toMatchObject({ approvedByUserName: 'manager', outOfWarranty: true })
    const entry = bed.audit().find((e) => e.action === 'warranty.claim_opened')!
    expect(entry.approved_by_user_id).toBe(bed.users.findByUsername('manager')!.userId)
  })
})
