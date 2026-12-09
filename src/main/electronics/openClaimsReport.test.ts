import { beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '../auth/access'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { OWNER } from '../auth/test/testbed'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000
const NEW_IMEI = '356938035643809'

/**
 * M19-20: the warranty claims not yet finished, on the warranty report: oldest first, how long
 * each has waited (0–7, 8–30, 31–60, over 60 days), which products they are for, and as CSV.
 */
describe('Open warranty claims on the warranty report (M19-20)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let charger: number
  let cash: number
  let key = 0
  const PRICE = 10_000_00

  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId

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
  const report = () => bed.deviceReportService.openClaims(bed.actor())

  it('lists claims not finished, oldest first, with days open on the store calendar', () => {
    sell(phone, 'SN-1')
    sell(phone, 'SN-2')
    sell(phone, 'SN-3')
    const first = sent('SN-1')
    bed.clock.time += 10 * DAY_MS
    open('SN-2')
    const done = open('SN-3')
    bed.warrantyClaimService.cancel(bed.actor(), { claimId: done.claimId, note: 'Works now' })
    bed.clock.time += 2 * DAY_MS

    const result = report()
    expect(result.items.map((r) => [r.claimNumber, r.daysOpen, r.status])).toEqual([
      ['WCL000001', 12, 'SENT'],
      ['WCL000002', 2, 'OPEN']
    ])
    expect(result.items[0]).toEqual(
      expect.objectContaining({
        claimId: first,
        productName: 'Phone X',
        serialPrimary: 'SN-1',
        serviceCentre: 'Brand service centre',
        problem: 'Does not charge'
      })
    )
    expect(result.byAge).toEqual([
      { label: '0–7 days', count: 1 },
      { label: '8–30 days', count: 1 },
      { label: '31–60 days', count: 0 },
      { label: 'Over 60 days', count: 0 }
    ])
  })

  it('counts by product, most claims first, and counts claims out of warranty', () => {
    sell(phone, 'SN-1')
    sell(phone, 'SN-2')
    sell(charger, 'CH-1')
    open('SN-1')
    open('SN-2')
    open('CH-1', { reason: 'Good customer' })
    bed.clock.time += 70 * DAY_MS

    const result = report()
    expect(result.byProduct).toEqual([
      { productName: 'Phone X', variantName: null, count: 2, oldestDays: 70 },
      { productName: 'Fast Charger', variantName: null, count: 1, oldestDays: 70 }
    ])
    expect(result.byAge.at(-1)).toEqual({ label: 'Over 60 days', count: 3 })
    expect(result.outOfWarranty).toBe(1)
  })

  it('keeps a replaced claim until it is handed back', () => {
    sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    replace(claimId)
    expect(report().items.map((r) => [r.status, r.serialPrimary])).toEqual([['REPLACED', 'SN-1']])
    bed.warrantyClaimService.handBack(bed.actor(), { claimId })
    expect(report().items).toEqual([])
  })

  it('saves the list as CSV and audits it', async () => {
    sell(phone, 'SN-1')
    sent('SN-1')
    const result = await bed.reportService.exportReport(bed.actor(), { report: 'open-claims' })
    expect(result).toMatchObject({ status: 'saved', rows: 1 })
    const file = bed.savedFiles.at(-1)!
    expect(file.fileName).toMatch(/^open-warranty-claims_\d{4}-\d{2}-\d{2}\.csv$/)
    expect(file.content).toContain('Days open')
    expect(file.content).toContain('WCL000001')
    expect(file.content).toContain('With the service centre')
    expect(file.content).toContain('Brand service centre')
    const exported = bed
      .audit()
      .filter((e) => e.action === 'report.exported')
      .map((e) => JSON.parse(e.details as string).report)
    expect(exported).toEqual(['Open warranty claims'])
  })

  it('needs report.view, and is refused while the module is off', async () => {
    await bed.signInAs('cashier')
    const reply = (await createRealIpc(bed).send('reports:open-claims', undefined as never)) as {
      ok: boolean
      error?: { code: string }
    }
    expect(reply.error?.code).toBe('FORBIDDEN')
    await bed.signInAs('manager')
    expect(report().items).toEqual([])
    bed.auth.signOut()
    await bed.auth.signIn({ username: 'owner', password: OWNER.password })
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    expect((await rejection(() => report())).message).toMatch(/Electronics/)
  })
})
