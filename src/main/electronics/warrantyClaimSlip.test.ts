import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Actor } from '../auth/access'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000
const NEW_IMEI = '356938035643809'

/**
 * M25-21: the claim slip the customer takes home, on the receipt printer or on A4. It names the
 * claim, the device, the problem, where the claim stands and the shop's phone number. Printing
 * never changes the claim; each print is audited.
 */
describe('Warranty claim slip (M25-21)', () => {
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

  const slipAudits = () =>
    bed
      .audit()
      .filter((e) => e.action === 'warranty.claim_slip_printed')
      .map((e) => JSON.parse(e.details ?? '{}') as Record<string, unknown>)

  it('prints the claim, the device, the problem and the shop phone on the receipt printer', async () => {
    sell(phone, 'SN-1')
    const { claimId } = open('SN-1')
    const printed = vi.spyOn(bed.printingService, 'printDocument')
    const result = await bed.warrantyClaimService.printSlip(bed.actor(), { claimId })
    expect(result.printed).toBe(true)
    const text = printed.mock.calls[0]![0].lines.join('\n')
    expect(text).toContain('*** WARRANTY CLAIM ***')
    expect(text).toContain('Claim: WCL000001')
    expect(text).toContain('Device: Phone X')
    expect(text).toContain('Serial: SN-1')
    expect(text).toContain('Problem: Does not charge')
    expect(text).toContain('Status: Received at the shop')
    expect(text).toMatch(/To ask about it, call \S+/)
    expect(text.replace(/\s+/g, ' ')).toContain(
      'Keep this slip. Bring it when you collect your device.'
    )
    expect(slipAudits()).toEqual([{ claimNumber: 'WCL000001', status: 'OPEN', format: 'receipt' }])
    // Printing changes nothing about the claim.
    expect(bed.warrantyClaimService.get(bed.actor(), claimId).steps).toEqual([])
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  })

  it('shows the service centre, the new device and its warranty once replaced', async () => {
    sell(phone, 'SN-1')
    const claimId = sent('SN-1')
    replace(claimId, { warrantyEndsOn: '2030-01-31', note: 'Fresh warranty' })
    const printed = vi.spyOn(bed.printingService, 'printDocument')
    await bed.warrantyClaimService.printSlip(bed.actor(), { claimId })
    const text = printed.mock.calls[0]![0].lines.join('\n')
    expect(text).toContain('Status: Replaced, ready to collect')
    expect(text).toContain('Service centre: Brand service centre')
    expect(text).toContain(`New device: ${NEW_IMEI}`)
    expect(text).toContain('Warranty to: 31 Jan 2030')
  })

  it('says out of warranty and why', async () => {
    sell(phone, 'SN-1')
    pastWarranty()
    const { claimId } = open('SN-1', { reason: 'Regular customer' })
    const printed = vi.spyOn(bed.printingService, 'printDocument')
    await bed.warrantyClaimService.printSlip(bed.actor(), { claimId })
    expect(printed.mock.calls[0]![0].lines.join(' ')).toContain('Out of warranty: Regular customer')
  })

  describe('on A4', () => {
    let pages: string[]
    beforeEach(async () => {
      pages = []
      await createRealIpc(bed).invoke('printers:set-invoice-config', {
        enabled: true,
        printerName: 'System Default Printer',
        paperSize: 'A4',
        onlyPrinter: false,
        autoPrintAfterCheckout: 'none'
      })
    })

    it('prints one page with the same facts, and audits it as a4', async () => {
      vi.spyOn(bed.printingService, 'printA4Html').mockImplementation(async (html) => {
        pages.push(html)
        return { printed: true, printerName: 'HP LaserJet', paperSize: 'A4' }
      })
      sell(phone, 'SN-1')
      const claimId = sent('SN-1')
      const result = await bed.warrantyClaimService.printSlipA4(bed.actor(), { claimId })
      expect(result).toMatchObject({ printed: true, paperSize: 'A4' })
      const html = pages[0]!
      expect(html).toContain('WARRANTY CLAIM')
      expect(html).toContain('WCL000001')
      expect(html).toContain('Phone X')
      expect(html).toContain('SN-1')
      expect(html).toContain('Does not charge')
      expect(html).toContain('With the service centre')
      expect(html).toContain('Brand service centre')
      expect(html).toContain('To ask about it, call')
      expect(slipAudits()).toEqual([{ claimNumber: 'WCL000001', status: 'SENT', format: 'a4' }])
    })

    it('saves a PDF, and records nothing when the save window is closed', async () => {
      sell(phone, 'SN-1')
      const { claimId } = open('SN-1')
      const spy = vi
        .spyOn(bed.printingService, 'printA4Html')
        .mockResolvedValue({
          printed: true,
          printerName: 'Save as PDF',
          paperSize: 'A4',
          savedTo: 'x.pdf'
        })
      await bed.warrantyClaimService.printSlipA4(bed.actor(), { claimId, pdf: true })
      expect(spy.mock.calls[0]![1]).toEqual({ pdf: true, name: 'Warranty claim WCL000001' })
      expect(slipAudits().at(-1)).toMatchObject({ format: 'pdf' })
      spy.mockResolvedValue({
        printed: false,
        printerName: 'Save as PDF',
        paperSize: 'A4',
        savedTo: null
      })
      await bed.warrantyClaimService.printSlipA4(bed.actor(), { claimId, pdf: true })
      expect(slipAudits()).toHaveLength(1)
    })

    it('refuses with a plain message while A4 is switched off', async () => {
      await createRealIpc(bed).invoke('printers:set-invoice-config', {
        enabled: false,
        printerName: null,
        paperSize: 'A4',
        onlyPrinter: false,
        autoPrintAfterCheckout: 'none'
      })
      sell(phone, 'SN-1')
      const { claimId } = open('SN-1')
      const refused = await rejection(() =>
        bed.warrantyClaimService.printSlipA4(bed.actor(), { claimId })
      )
      expect(refused.code).toBe('SETUP_REQUIRED')
      expect(slipAudits()).toEqual([])
    })
  })

  it('lets a cashier print the slip of a claim they opened', async () => {
    sell(phone, 'SN-1')
    await bed.signInAs('cashier')
    const { claimId } = open('SN-1')
    const reply = (await createRealIpc(bed).send('warranty:print-slip', { claimId })) as {
      ok: boolean
    }
    expect(reply.ok).toBe(true)
  })
})
