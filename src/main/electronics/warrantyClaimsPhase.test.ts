import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcChannel, RoleCode } from '@shared/ipc/contract'
import type { Actor } from '../auth/access'
import { OWNER } from '../auth/test/testbed'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const NEW_IMEI = '356938035643809'
const SECOND_IMEI = '490154203237518'

/** The tables a sale, a return, a void, a receipt or an adjustment writes to move stock. */
const STOCK_TABLES = [
  'sale_items',
  'sale_voids',
  'sale_return_items',
  'goods_receipt_items',
  'stock_adjustment_items'
] as const

/** Everything a warranty step could write. A refused step must leave all of it as it was. */
const CLAIM_TABLES = [
  ...STOCK_TABLES,
  'warranty_claims',
  'warranty_claim_events',
  'serial_units',
  'serial_events',
  'audit_logs'
] as const

/**
 * M25-22: the phase tests for warranty claims (Release 1.2.2, phase 18). They walk every way a
 * claim can go and check the promises of docs/electronics.md §2.2, §4 and §10 together: a claim
 * never moves stock; after a replacement, stock still equals the devices in stock; a refused step
 * saves nothing; each role gets what D3 says on every warranty channel; and each step leaves one
 * audit entry about its claim.
 */
describe('Warranty claims, the whole phase (M25-22)', () => {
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

  const sent = (serial: string, extra: { reason?: string } = {}): number => {
    const { claimId } = open(serial, extra)
    bed.warrantyClaimService.send(bed.actor(), { claimId, serviceCentre: 'Brand service centre' })
    return claimId
  }
  const replace = (
    claimId: number,
    extra: { serialPrimary?: string; warrantyEndsOn?: string; note?: string } = {}
  ) =>
    bed.warrantyClaimService.replace(bed.actor(), {
      claimId,
      serialPrimary: extra.serialPrimary ?? NEW_IMEI,
      ...(extra.warrantyEndsOn === undefined ? {} : { warrantyEndsOn: extra.warrantyEndsOn }),
      ...(extra.note === undefined ? {} : { note: extra.note })
    })
  const returnDevice = (
    sale: { saleId: number; lines: { saleItemId: number }[] },
    serial: string
  ) =>
    bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock',
          serials: [{ serialUnitId: unitId(serial), condition: 'sealed' }]
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
    })

  const snapshot = (tables: readonly string[]) =>
    Object.fromEntries(tables.map((t) => [t, count(t)]))
  /** Stock as the books keep it, and the devices the serial records say are in the shop. */
  const stock = () => ({
    phone: onHand(phone),
    charger: onHand(charger),
    phonesInStock: devicesInStock(phone),
    chargersInStock: devicesInStock(charger),
    rows: snapshot(STOCK_TABLES)
  })
  const devicesInStock = (variantId: number): number =>
    getDb().get<{ n: number }>(
      `SELECT count(*) AS n FROM serial_units u
       JOIN v_serial_status s ON s.serial_unit_id = u.serial_unit_id
       WHERE u.variant_id = ? AND s.status = 'IN_STOCK'`,
      [variantId]
    )!.n
  /** Stock on hand equals the devices in stock for every tracked product, and the data is sound. */
  const inBalance = (): void => {
    expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    expect(onHand(phone)).toBe(devicesInStock(phone) * 1000)
    expect(onHand(charger)).toBe(devicesInStock(charger) * 1000)
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  }
  const claimAudits = () =>
    bed
      .audit()
      .filter((e) => e.action.startsWith('warranty.'))
      .map((e) => ({
        action: e.action,
        claimId: e.entity_id,
        details: JSON.parse(e.details ?? '{}') as Record<string, unknown>
      }))

  describe('stock never moves on a claim', () => {
    it('stays the same down every path a claim can take', () => {
      sell(phone, 'SN-1', 'SN-2', 'SN-3')
      sell(charger, 'CH-1')
      const before = stock()
      const statuses = () => ['SN-1', 'SN-2', 'SN-3', 'CH-1'].map(statusOf)

      // Repaired and handed back.
      const repaired = sent('SN-1')
      bed.warrantyClaimService.repaired(bed.actor(), { claimId: repaired })
      bed.warrantyClaimService.handBack(bed.actor(), { claimId: repaired })
      // Rejected by the service centre, and handed back.
      const rejected = sent('SN-2')
      bed.warrantyClaimService.reject(bed.actor(), { claimId: rejected, note: 'Water damage' })
      bed.warrantyClaimService.handBack(bed.actor(), { claimId: rejected })
      // Rejected at the counter, before it was sent.
      const refusedAtCounter = open('SN-3').claimId
      bed.warrantyClaimService.reject(bed.actor(), {
        claimId: refusedAtCounter,
        note: 'Seal broken'
      })
      bed.warrantyClaimService.handBack(bed.actor(), { claimId: refusedAtCounter })
      // Cancelled; and a device with no warranty, out of warranty with a reason.
      const cancelled = open('SN-1').claimId
      bed.warrantyClaimService.cancel(bed.actor(), { claimId: cancelled, note: 'Works now' })
      const noWarranty = sent('CH-1', { reason: 'Regular customer' })
      bed.warrantyClaimService.repaired(bed.actor(), { claimId: noWarranty })

      expect(stock()).toEqual(before)
      expect(statuses()).toEqual(['SOLD', 'SOLD', 'SOLD', 'SOLD'])
      inBalance()
    })

    it('does not move stock on a replacement either: the new device goes straight to the customer', () => {
      sell(phone, 'SN-1')
      const before = stock()
      const claimId = sent('SN-1')
      replace(claimId)
      bed.warrantyClaimService.handBack(bed.actor(), { claimId })
      expect(stock()).toEqual(before)
      expect([statusOf('SN-1'), statusOf(NEW_IMEI)]).toEqual(['REPLACED', 'SOLD'])
      inBalance()
    })

    it('prints slips and reports without changing anything', async () => {
      sell(phone, 'SN-1')
      const claimId = sent('SN-1')
      vi.spyOn(bed.printingService, 'printDocument')
      const before = snapshot(CLAIM_TABLES.filter((t) => t !== 'audit_logs'))
      await bed.warrantyClaimService.printSlip(bed.actor(), { claimId })
      bed.deviceReportService.openClaims(bed.actor())
      expect(snapshot(CLAIM_TABLES.filter((t) => t !== 'audit_logs'))).toEqual(before)
    })
  })

  describe('a replacement keeps stock equal to the devices in stock', () => {
    it('through a second claim on the new device, its own replacement, and a return', () => {
      const sale = sell(phone, 'SN-1')
      const first = sent('SN-1')
      replace(first)
      bed.warrantyClaimService.handBack(bed.actor(), { claimId: first })
      inBalance()

      // The new device fails too; the service centre replaces it again.
      const second = sent(NEW_IMEI)
      replace(second, { serialPrimary: SECOND_IMEI })
      bed.warrantyClaimService.handBack(bed.actor(), { claimId: second })
      expect([NEW_IMEI, SECOND_IMEI].map(statusOf)).toEqual(['REPLACED', 'SOLD'])
      inBalance()

      // The customer returns the device they hold now, on the original invoice.
      const stockBefore = onHand(phone)!
      returnDevice(sale, SECOND_IMEI)
      expect(statusOf(SECOND_IMEI)).toBe('IN_STOCK')
      expect(['SN-1', NEW_IMEI].map(statusOf)).toEqual(['REPLACED', 'REPLACED'])
      expect(onHand(phone)).toBe(stockBefore + 1000)
      inBalance()
    })

    it('after a void of the original sale', () => {
      const sale = sell(phone, 'SN-1')
      const claimId = sent('SN-1')
      replace(claimId)
      bed.warrantyClaimService.handBack(bed.actor(), { claimId })
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
      expect([statusOf('SN-1'), statusOf(NEW_IMEI)]).toEqual(['REPLACED', 'IN_STOCK'])
      inBalance()
    })
  })

  describe('a refused step saves nothing', () => {
    it('leaves every table as it was, whatever the reason', async () => {
      sell(phone, 'SN-1', 'SN-2')
      const openClaim = open('SN-1').claimId
      const sentClaim = sent('SN-2')
      const svc = bed.warrantyClaimService
      const cashier = async (): Promise<Actor> => {
        await bed.signInAs('cashier')
        return bed.actor()
      }
      const refusals: [string, () => unknown][] = [
        ['open a device in stock', () => open('SN-3')],
        ['open a second claim', () => open('SN-1')],
        [
          'open with no problem',
          () =>
            svc.open(bed.actor(), {
              serialUnitId: unitId('SN-1'),
              problem: '   ',
              requestKey: 'blank'
            })
        ],
        [
          'send a sent claim',
          () => svc.send(bed.actor(), { claimId: sentClaim, serviceCentre: 'X' })
        ],
        [
          'send with no centre',
          () => svc.send(bed.actor(), { claimId: openClaim, serviceCentre: ' ' })
        ],
        ['repair an open claim', () => svc.repaired(bed.actor(), { claimId: openClaim })],
        ['replace an open claim', () => replace(openClaim)],
        ['replace with a serial in stock', () => replace(sentClaim, { serialPrimary: 'SN-3' })],
        ['replace with the old serial', () => replace(sentClaim, { serialPrimary: 'SN-2' })],
        [
          'replace with a new date and no note',
          () => replace(sentClaim, { warrantyEndsOn: '2031-01-01' })
        ],
        ['reject with no note', () => svc.reject(bed.actor(), { claimId: sentClaim, note: ' ' })],
        ['hand back an open claim', () => svc.handBack(bed.actor(), { claimId: openClaim })],
        ['cancel a sent claim', () => svc.cancel(bed.actor(), { claimId: sentClaim, note: 'x' })],
        ['a claim that does not exist', () => svc.repaired(bed.actor(), { claimId: 999 })]
      ]
      const before = snapshot(CLAIM_TABLES)
      for (const [what, step] of refusals) {
        const refused = await rejection(async () => step())
        expect([what, refused.code]).not.toEqual([what, undefined])
        expect([what, snapshot(CLAIM_TABLES)]).toEqual([what, before])
      }

      // A cashier without a manager's approval, on every step that needs warranty.manage.
      // Signing in is audited, so compare with the tables as they are after it.
      const actor = await cashier()
      const signedIn = snapshot(CLAIM_TABLES)
      const steps: [string, () => unknown][] = [
        ['send', () => svc.send(actor, { claimId: openClaim, serviceCentre: 'Centre' })],
        ['repaired', () => svc.repaired(actor, { claimId: sentClaim })],
        ['replace', () => svc.replace(actor, { claimId: sentClaim, serialPrimary: NEW_IMEI })],
        ['reject', () => svc.reject(actor, { claimId: sentClaim, note: 'No' })],
        ['cancel', () => svc.cancel(actor, { claimId: openClaim, note: 'No' })]
      ]
      for (const [what, step] of steps) {
        const refused = await rejection(async () => step())
        expect([what, refused.code]).toEqual([what, 'FORBIDDEN'])
        expect([what, snapshot(CLAIM_TABLES)]).toEqual([what, signedIn])
      }
      expect([statusOf('SN-1'), statusOf('SN-2')]).toEqual(['SOLD', 'SOLD'])
      inBalance()
    })

    it('rolls a replacement back whole when its audit entry cannot be written', () => {
      sell(phone, 'SN-1')
      const claimId = sent('SN-1')
      const before = snapshot(CLAIM_TABLES)
      getDb().run(
        `CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit down'); END`
      )
      expect(() => replace(claimId)).toThrow('audit down')
      expect(() => bed.warrantyClaimService.cancel(bed.actor(), { claimId, note: 'x' })).toThrow()
      getDb().run('DROP TRIGGER fail_audit')
      expect(snapshot(CLAIM_TABLES)).toEqual(before)
      expect(bed.serialService.find(bed.actor(), NEW_IMEI)).toEqual([])
      inBalance()
    })
  })

  it('gives each of the four roles what D3 says on every warranty channel', async () => {
    sell(phone, 'SN-1')
    const claimId = open('SN-1').claimId
    vi.spyOn(bed.printingService, 'printDocument')
    vi.spyOn(bed.printingService, 'printA4Html').mockResolvedValue({
      printed: true,
      printerName: 'HP LaserJet',
      paperSize: 'A4'
    })
    const ipc = createRealIpc(bed)
    let n = 0
    // Each request is valid on its own; a business refusal still shows the role got past the
    // permission check.
    const requests: Partial<Record<IpcChannel, () => unknown>> = {
      'warranty:list': () => ({}),
      'warranty:get': () => ({ claimId }),
      'warranty:print-slip': () => ({ claimId }),
      'warranty:print-slip-a4': () => ({ claimId }),
      'reports:open-claims': () => undefined,
      'warranty:open': () => ({
        serialUnitId: unitId('SN-1'),
        problem: 'Screen flickers',
        requestKey: `role-${++n}`
      }),
      'warranty:send': () => ({ claimId, serviceCentre: 'Centre' }),
      'warranty:repaired': () => ({ claimId }),
      'warranty:replace': () => ({ claimId, serialPrimary: NEW_IMEI }),
      'warranty:reject': () => ({ claimId, note: 'Role check' }),
      'warranty:hand-back': () => ({ claimId }),
      'warranty:cancel': () => ({ claimId, note: 'Role check' })
    }
    const channels = Object.keys(requests) as IpcChannel[]
    const looking: IpcChannel[] = [
      'warranty:list',
      'warranty:get',
      'warranty:print-slip',
      'warranty:print-slip-a4'
    ]
    const steps = channels.filter(
      (c) => !looking.includes(c) && c !== 'reports:open-claims' && c !== 'warranty:open'
    )
    const expected: Record<RoleCode, Record<string, string>> = {
      administrator: Object.fromEntries(channels.map((c) => [c, 'allowed'])),
      manager: Object.fromEntries(channels.map((c) => [c, 'allowed'])),
      cashier: {
        ...Object.fromEntries(looking.map((c) => [c, 'allowed'])),
        'warranty:open': 'allowed',
        ...Object.fromEntries(steps.map((c) => [c, 'needs approval'])),
        'reports:open-claims': 'forbidden'
      },
      inventory_operator: {
        ...Object.fromEntries(looking.map((c) => [c, 'allowed'])),
        'warranty:open': 'needs approval',
        ...Object.fromEntries(steps.map((c) => [c, 'needs approval'])),
        'reports:open-claims': 'forbidden'
      }
    }

    for (const role of Object.keys(expected) as RoleCode[]) {
      if (role === 'administrator') {
        bed.auth.signOut()
        await bed.auth.signIn({ username: OWNER.username, password: OWNER.password })
      } else {
        await bed.signInAs(role)
      }
      const got: Record<string, string> = {}
      for (const channel of channels) {
        const reply = (await ipc.send(channel, requests[channel]!() as never)) as {
          ok: boolean
          error?: { code: string; details?: { overridable?: boolean } }
        }
        got[channel] =
          !reply.ok && reply.error?.code === 'FORBIDDEN'
            ? reply.error.details?.overridable
              ? 'needs approval'
              : 'forbidden'
            : 'allowed'
      }
      expect([role, got]).toEqual([role, expected[role]])
    }
  })

  it('leaves one audit entry for each step, about its claim, and none for a refusal', async () => {
    sell(phone, 'SN-1', 'SN-2', 'SN-3')
    const repaired = sent('SN-1')
    bed.warrantyClaimService.repaired(bed.actor(), { claimId: repaired })
    bed.warrantyClaimService.handBack(bed.actor(), { claimId: repaired })
    const replaced = sent('SN-2')
    replace(replaced, { warrantyEndsOn: '2030-06-30', note: 'New warranty card' })
    bed.warrantyClaimService.handBack(bed.actor(), { claimId: replaced })
    const rejected = open('SN-3').claimId
    bed.warrantyClaimService.reject(bed.actor(), { claimId: rejected, note: 'Seal broken' })
    bed.warrantyClaimService.handBack(bed.actor(), { claimId: rejected })
    const cancelled = open('SN-1').claimId
    bed.warrantyClaimService.cancel(bed.actor(), { claimId: cancelled, note: 'Works now' })
    vi.spyOn(bed.printingService, 'printDocument')
    await bed.warrantyClaimService.printSlip(bed.actor(), { claimId: replaced })
    await rejection(async () =>
      bed.warrantyClaimService.repaired(bed.actor(), { claimId: cancelled })
    )

    const trail = claimAudits()
    expect(trail.map((e) => [e.action, e.claimId])).toEqual([
      ['warranty.claim_opened', repaired],
      ['warranty.claim_sent', repaired],
      ['warranty.claim_repaired', repaired],
      ['warranty.claim_handed_back', repaired],
      ['warranty.claim_opened', replaced],
      ['warranty.claim_sent', replaced],
      ['warranty.claim_replaced', replaced],
      ['warranty.claim_handed_back', replaced],
      ['warranty.claim_opened', rejected],
      ['warranty.claim_rejected', rejected],
      ['warranty.claim_handed_back', rejected],
      ['warranty.claim_opened', cancelled],
      ['warranty.claim_cancelled', cancelled],
      ['warranty.claim_slip_printed', replaced]
    ])
    expect(trail.find((e) => e.action === 'warranty.claim_replaced')!.details).toMatchObject({
      oldSerial: 'SN-2',
      newSerial: NEW_IMEI,
      warrantyEndsOn: '2030-06-30'
    })
    expect(trail.find((e) => e.action === 'warranty.claim_cancelled')!.details).toMatchObject({
      note: 'Works now'
    })
    // Each entry names the person who did it.
    expect(
      bed
        .audit()
        .filter((e) => e.action.startsWith('warranty.'))
        .every((e) => e.user_id !== null)
    ).toBe(true)
  })
})
