import { beforeEach, describe, expect, it } from 'vitest'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'
import type { Actor } from '../auth/access'

const DAY_MS = 24 * 60 * 60 * 1000
const NEW_IMEI = '356938035643809'

/**
 * M25-20: the service centre gives a new device in place of the claimed one (D1). The old
 * device becomes REPLACED, the new one is held under the customer's original sale line, the
 * warranty keeps the old end date unless the service centre gave a new one (D4), and stock
 * never moves. docs/electronics.md §2.2, §4 and §10.
 */
describe('Warranty replacement (M25-20)', () => {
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
  const lookupOne = (query: string, serial: string) =>
    bed.serialService.lookup(bed.actor(), query).devices.find((d) => d.serialPrimary === serial)

  it('records the new device, keeps the old end date, and leaves stock alone', () => {
    const sale = sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    const stockBefore = onHand(phone)
    const oldEnd = lookupOne('SN-1', 'SN-1')!.warranty!.endsOn

    const claim = replace(claimId)

    expect(claim.status).toBe('REPLACED')
    const step = claim.steps.at(-1)!
    expect(step).toEqual(
      expect.objectContaining({
        type: 'REPLACED',
        replacementSerialUnitId: unitId(NEW_IMEI),
        replacementSerial: NEW_IMEI,
        warrantyEndsOn: oldEnd,
        note: null
      })
    )
    expect(statusOf('SN-1')).toBe('REPLACED')
    expect(statusOf(NEW_IMEI)).toBe('SOLD')
    expect(onHand(phone)).toBe(stockBefore)
    expect(auditActions()).toContain('warranty.claim_replaced')
    const entry = bed.audit().find((e) => e.action === 'warranty.claim_replaced')!
    expect(JSON.parse(String(entry.details))).toEqual(
      expect.objectContaining({
        claimNumber: 'WCL000001',
        oldSerial: 'SN-1',
        newSerial: NEW_IMEI,
        invoice: sale.invoiceNumber,
        warrantyEndsOn: oldEnd
      })
    )
    // The claim is finished by handing the new device over.
    expect(bed.warrantyClaimService.handBack(bed.actor(), { claimId }).status).toBe('HANDED_BACK')
    healthy()
  })

  it('shows the whole story when either serial or the invoice is looked up', () => {
    const sale = sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    replace(claimId)

    const old = lookupOne('SN-1', 'SN-1')!
    expect(old.status).toBe('REPLACED')
    expect(old.warranty).toEqual(
      expect.objectContaining({ state: 'ended', note: 'Replaced under warranty claim WCL000001' })
    )
    expect(old.history.map((h) => h.eventType)).toContain('WARRANTY_REPLACED_OUT')

    const fresh = lookupOne(NEW_IMEI, NEW_IMEI)!
    expect(fresh.status).toBe('SOLD')
    expect(fresh.sale).toEqual(expect.objectContaining({ invoiceNumber: sale.invoiceNumber }))
    expect(fresh.warranty).toEqual(
      expect.objectContaining({ state: 'in_warranty', endsOn: old.warranty!.endsOn })
    )

    // The claim is found from either device.
    for (const serial of ['SN-1', NEW_IMEI]) {
      const found = bed.warrantyClaimService.list(bed.actor(), { serialUnitId: unitId(serial) })
      expect(found.items.map((c) => c.claimNumber)).toEqual(['WCL000001'])
    }

    const onInvoice = bed.serialService
      .lookup(bed.actor(), sale.invoiceNumber)
      .devices.map((d) => d.serialPrimary)
    expect(onInvoice).toEqual(expect.arrayContaining(['SN-1', NEW_IMEI]))
  })

  it('keeps a new end date from the service centre only with a note, and uses it afterwards', async () => {
    sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    const noNote = await rejection(() => replace(claimId, { warrantyEndsOn: '2030-01-31' }))
    expect(noNote.code).toBe('VALIDATION_FAILED')
    expect(noNote.message).toMatch(/Say why the new device's end date is different/)
    expect(count('serial_units')).toBe(3 + 1)

    const claim = replace(claimId, {
      warrantyEndsOn: '2030-01-31',
      note: 'Service centre gave a fresh 12 months'
    })
    expect(claim.steps.at(-1)!.warrantyEndsOn).toBe('2030-01-31')
    bed.warrantyClaimService.handBack(bed.actor(), { claimId })

    // A year and more later the old warranty would have ended; the new date still covers it.
    pastWarranty()
    expect(lookupOne(NEW_IMEI, NEW_IMEI)!.warranty).toEqual(
      expect.objectContaining({ state: 'in_warranty', endsOn: '2030-01-31' })
    )
    // So a second claim on the new device opens without a reason.
    expect(open(NEW_IMEI).outOfWarranty).toBe(false)
    healthy()
  })

  it('refuses a claim not with the service centre, a serial already in StorePro, or the old serial', async () => {
    sell(phone, 'SN-1')
    sell(phone, 'SN-2')
    const { claimId } = open('SN-1')
    const notSent = await rejection(() => replace(claimId))
    expect(notSent.code).toBe('CONFLICT')
    expect(notSent.message).toMatch(/is open, so it can't be recorded as replaced now/)

    bed.warrantyClaimService.send(bed.actor(), { claimId, serviceCentre: 'Centre' })
    const taken = await rejection(() => replace(claimId, { serialPrimary: 'SN-3' }))
    expect(taken.code).toBe('VALIDATION_FAILED')
    expect(taken.message).toMatch(/SN-3 is already in StorePro/)
    const same = await rejection(() => replace(claimId, { serialPrimary: 'SN-1' }))
    expect(same.message).toMatch(/is the device being replaced/)
    const blank = await rejection(() => replace(claimId, { serialPrimary: '   ' }))
    expect(blank.code).toBe('VALIDATION_FAILED')

    expect(count('serial_units')).toBe(4)
    expect(count('warranty_claim_events')).toBe(1)
    expect(statusOf('SN-1')).toBe('SOLD')
    healthy()
  })

  it('needs warranty.manage, which a cashier can bring as a manager approval', async () => {
    sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    await bed.signInAs('cashier')
    const refused = await rejection(() => replace(claimId))
    expect(refused.code).toBe('FORBIDDEN')
    expect(refused.details).toEqual(expect.objectContaining({ overridable: true }))
    expect(count('serial_units')).toBe(4)
  })

  it('asks for an end date when the old device had no warranty', async () => {
    sell(charger, 'CH-1')
    const claimId = sent('CH-1', { reason: 'Good customer' })
    const noDate = await rejection(() => replace(claimId, { serialPrimary: 'CH-NEW' }))
    expect(noDate.code).toBe('VALIDATION_FAILED')
    expect(noDate.message).toMatch(/had no warranty/)
    const claim = replace(claimId, {
      serialPrimary: 'CH-NEW',
      warrantyEndsOn: '2027-06-30',
      note: 'Brand gave 6 months'
    })
    expect(claim.steps.at(-1)!.warrantyEndsOn).toBe('2027-06-30')
    healthy()
  })

  it('lets the replacement come back on the original invoice, but not the old device', async () => {
    const sale = sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    replace(claimId)
    bed.warrantyClaimService.handBack(bed.actor(), { claimId })

    const lines = bed.serialService.returnableDevices(sale.saleId).get(sale.lines[0]!.saleItemId)!
    expect(lines).toEqual([
      expect.objectContaining({
        serialPrimary: 'SN-1',
        returnable: false,
        problem: 'Replaced under a warranty claim'
      }),
      expect.objectContaining({ serialPrimary: NEW_IMEI, returnable: true, problem: null })
    ])
    const old = await rejection(() => returnDevice(sale, 'SN-1'))
    expect(old.message).toMatch(/was replaced under a warranty claim/)

    const stockBefore = onHand(phone)!
    returnDevice(sale, NEW_IMEI)
    expect(statusOf(NEW_IMEI)).toBe('IN_STOCK')
    expect(statusOf('SN-1')).toBe('REPLACED')
    expect(onHand(phone)).toBe(stockBefore + 1000)
    healthy()
  })

  it('puts the replacement in stock when the sale is voided, and keeps the old device replaced', () => {
    const sale = sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    replace(claimId)
    bed.warrantyClaimService.handBack(bed.actor(), { claimId })
    const stockBefore = onHand(phone)!
    bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong bill' })
    expect(statusOf(NEW_IMEI)).toBe('IN_STOCK')
    expect(statusOf('SN-1')).toBe('REPLACED')
    expect(onHand(phone)).toBe(stockBefore + 1000)
    healthy()
  })

  it('lists the replacement on the warranty report with the date on its claim', () => {
    sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    const today = bed.deviceReportService.warranty(bed.actor(), { withinDays: 90 }).asOf
    const soon = new Date(Date.parse(today) + 20 * DAY_MS).toISOString().slice(0, 10)
    replace(claimId, { warrantyEndsOn: soon, note: 'Brand gave a short warranty' })
    const report = bed.deviceReportService.warranty(bed.actor(), { withinDays: 30 })
    expect(report.items.map((r) => [r.serialPrimary, r.endsOn])).toEqual([[NEW_IMEI, soon]])
  })

  it('saves nothing when the audit entry cannot be written', () => {
    sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    getDb().run(
      `CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit down'); END`
    )
    expect(() => replace(claimId)).toThrow('audit down')
    expect(count('serial_units')).toBe(4)
    expect(statusOf('SN-1')).toBe('SOLD')
    expect(count('warranty_claim_events')).toBe(1)
  })
})
