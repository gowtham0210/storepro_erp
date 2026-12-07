import { beforeEach, describe, expect, it } from 'vitest'
import type { GoodsReceiptInput, ReceiptSerialsInput } from '@shared/ipc/contract'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M25-04: posting a goods receipt brings in one device per unit of a tracked item, in
 * the same transaction (docs/electronics.md §6.2).
 */
describe('Receiving devices on a goods receipt (M25-04)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let phone: number
  let tablet: number
  let cable: number

  const IMEI_A = '356938035643809'
  const IMEI_B = '490154203237518'

  const sn = (...values: string[]) => values.map((serialPrimary) => ({ serialPrimary }))
  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n

  const receipt = (
    lines: { variantId: number; quantity: number }[],
    serials?: ReceiptSerialsInput,
    extra: Partial<GoodsReceiptInput> = {}
  ): GoodsReceiptInput => ({
    supplierId,
    purchaseOrderId: null,
    supplierInvoiceNumber: null,
    supplierInvoiceDate: null,
    lines: lines.map((l) => ({
      variantId: l.variantId,
      quantityMilli: l.quantity * 1000,
      unitCostMinor: 8_000_00
    })),
    post: true,
    ...(serials ? { serials } : {}),
    ...extra
  })
  const post = (input: GoodsReceiptInput) => bed.purchaseService.saveReceipt(bed.actor(), input)
  const parity = () => getDb().all('SELECT * FROM v_serial_stock_parity')

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const actor = bed.actor()
    const gst = taxClassId(bed, 'GST 18%')
    const product = (name: string, sku: string, tracks: boolean): number => {
      const created = bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: gst,
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, unitCode: 'pcs', costPriceMinor: 8_000_00 })]
      })
      if (tracks) {
        bed.serialService.setTracking(actor, {
          productId: created.productId,
          tracksSerials: true,
          warrantyMonths: 12
        })
      }
      return created.variants[0]!.variantId
    }
    phone = product('Phone X', 'PHONE-X', true)
    tablet = product('Tablet Y', 'TABLET-Y', true)
    cable = product('USB Cable', 'CABLE', false)
    supplierId = bed.supplierService.create(actor, {
      name: 'Sri Balaji Traders',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
  })

  it('posts a receipt with one serial per unit: stock and devices agree', () => {
    const posted = post(
      receipt([{ variantId: phone, quantity: 3 }], {
        lines: [{ lineNumber: 1, entries: sn('sn-001', 'SN-002', 'SN-003') }]
      })
    )
    expect(posted.status).toBe('posted')
    expect(onHand(phone)).toBe(3000)
    expect(count('serial_units')).toBe(3)
    expect(getDb().all('SELECT DISTINCT event_type FROM serial_events')).toEqual([
      { event_type: 'RECEIVED' }
    ])
    expect(parity()).toEqual([])
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)

    // The devices are findable and name the receipt
    const [device] = bed.serialService.find(bed.actor(), 'SN-001')
    expect(bed.serialService.history(bed.actor(), device!.serialUnitId)[0]!.document).toEqual({
      type: 'goods_receipt',
      number: posted.receiptNumber
    })
  })

  it('lists the serials in the receipt’s audit entry, with the count', () => {
    post(
      receipt([{ variantId: phone, quantity: 2 }], {
        lines: [{ lineNumber: 1, entries: sn('SN-001', 'SN-002') }]
      })
    )
    const entry = bed.audit().find((e) => e.action === 'goods_receipt.posted')!
    expect(JSON.parse(entry.details!).serials).toEqual([
      { item: 'Phone X', count: 2, serials: ['SN-001', 'SN-002'] }
    ])
  })

  it('needs serials for a tracked line, and saves nothing without them', async () => {
    const error = await rejection(() => post(receipt([{ variantId: phone, quantity: 2 }])))
    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.message).toBe('Phone X: enter the serial number of each of the 2 devices')
    expect(count('goods_receipts')).toBe(0)
    expect(onHand(phone)).toBe(0)
  })

  it('needs exactly as many serials as units', async () => {
    const error = await rejection(() =>
      post(
        receipt([{ variantId: phone, quantity: 3 }], {
          lines: [{ lineNumber: 1, entries: sn('SN-001', 'SN-002') }]
        })
      )
    )
    expect(error.message).toMatch(/3 devices need 3 serial numbers, but 2 were given/)
    expect(error.details).toEqual([expect.objectContaining({ path: 'serials.lines.1.entries' })])
    expect(count('goods_receipts')).toBe(0)
    expect(count('serial_units')).toBe(0)
  })

  it('refuses a duplicate with the name of the existing device, and saves nothing at all', async () => {
    post(
      receipt([{ variantId: phone, quantity: 1 }], {
        lines: [{ lineNumber: 1, entries: sn('SN-001') }]
      })
    )
    const error = await rejection(() =>
      post(
        receipt(
          [
            { variantId: tablet, quantity: 1 },
            { variantId: phone, quantity: 2 }
          ],
          {
            lines: [
              { lineNumber: 1, entries: sn('T-1') },
              { lineNumber: 2, entries: sn('SN-009', 'SN-001') }
            ]
          }
        )
      )
    )
    expect(error.message).toBe('SN-001 is already in StorePro: Phone X, in stock')
    expect(error.details).toEqual([
      expect.objectContaining({ path: 'serials.lines.2.entries.1.serialPrimary' })
    ])
    // The first receipt only: the failed one left no receipt, no stock, no devices
    expect(count('goods_receipts')).toBe(1)
    expect(count('serial_units')).toBe(1)
    expect(onHand(tablet)).toBe(0)
    expect(onHand(phone)).toBe(1000)
    expect(parity()).toEqual([])
  })

  it('handles a receipt of tracked and plain items together', () => {
    post(
      receipt(
        [
          { variantId: phone, quantity: 1 },
          { variantId: cable, quantity: 20 }
        ],
        { lines: [{ lineNumber: 1, entries: sn('SN-001') }] }
      )
    )
    expect(onHand(cable)).toBe(20_000)
    expect(onHand(phone)).toBe(1000)
    expect(count('serial_units')).toBe(1)
  })

  it('refuses serials on a line that does not track them, and on an unknown line', async () => {
    const plain = await rejection(() =>
      post(
        receipt([{ variantId: cable, quantity: 1 }], {
          lines: [{ lineNumber: 1, entries: sn('SN-001') }]
        })
      )
    )
    expect(plain.message).toMatch(/does not track serial numbers/)
    const unknown = await rejection(() =>
      post(
        receipt([{ variantId: phone, quantity: 1 }], {
          lines: [
            { lineNumber: 1, entries: sn('SN-001') },
            { lineNumber: 4, entries: sn('SN-002') }
          ]
        })
      )
    )
    expect(unknown.message).toMatch(/Line 4 is not on this receipt/)
    expect(count('goods_receipts')).toBe(0)
  })

  it('does not take serials on a draft, and takes them when the draft is posted', async () => {
    const serials = { lines: [{ lineNumber: 1, entries: sn('SN-001', 'SN-002') }] }
    const refused = await rejection(() =>
      post(receipt([{ variantId: phone, quantity: 2 }], serials, { post: false }))
    )
    expect(refused.message).toMatch(/saved when the receipt is posted/)
    expect(count('goods_receipts')).toBe(0)

    const draft = post(receipt([{ variantId: phone, quantity: 2 }], undefined, { post: false }))
    expect(onHand(phone)).toBe(0)
    // Posting the draft with no serials fails, and the draft stays a draft
    const missing = await rejection(() =>
      bed.purchaseService.postReceipt(bed.actor(), { goodsReceiptId: draft.goodsReceiptId })
    )
    expect(missing.code).toBe('VALIDATION_FAILED')
    expect(bed.purchaseService.getReceipt(bed.actor(), draft).status).toBe('draft')

    const posted = bed.purchaseService.postReceipt(bed.actor(), {
      goodsReceiptId: draft.goodsReceiptId,
      serials
    })
    expect(posted.status).toBe('posted')
    expect(onHand(phone)).toBe(2000)
    expect(parity()).toEqual([])
  })

  it('keeps a Dual-SIM phone as one device with two IMEI numbers', () => {
    post(
      receipt([{ variantId: phone, quantity: 1 }], {
        lines: [{ lineNumber: 1, entries: [{ serialPrimary: IMEI_A, serialSecondary: IMEI_B }] }]
      })
    )
    expect(count('serial_units')).toBe(1)
    expect(bed.serialService.find(bed.actor(), IMEI_B)).toHaveLength(1)
  })

  it('warns about an IMEI that fails the check digit, and posts when confirmed', async () => {
    const serials = (confirm?: boolean): ReceiptSerialsInput => ({
      lines: [{ lineNumber: 1, entries: sn('356938035643808') }],
      ...(confirm ? { confirmImeiWarnings: true } : {})
    })
    const warned = await rejection(() =>
      post(receipt([{ variantId: phone, quantity: 1 }], serials()))
    )
    expect(warned.details).toMatchObject({ requiresConfirmation: true })
    expect(count('goods_receipts')).toBe(0)
    post(receipt([{ variantId: phone, quantity: 1 }], serials(true)))
    expect(count('serial_units')).toBe(1)
  })

  describe('a device with no serial number', () => {
    it('needs a reason and the serial.override permission', async () => {
      const input = (reason?: string): ReceiptSerialsInput => ({
        lines: [{ lineNumber: 1, entries: [{ serialPrimary: null }] }],
        ...(reason ? { placeholderReason: reason } : {})
      })
      const noReason = await rejection(() =>
        post(receipt([{ variantId: phone, quantity: 1 }], input()))
      )
      expect(noReason.message).toMatch(/reason/)

      await bed.signInAs('inventory_operator')
      const forbidden = await rejection(() =>
        post(receipt([{ variantId: phone, quantity: 1 }], input('no list')))
      )
      expect(['FORBIDDEN']).toContain(forbidden.code)
      expect(count('serial_units')).toBe(0)
    })

    it('becomes a placeholder in stock, and stock still equals devices', () => {
      post(
        receipt([{ variantId: phone, quantity: 2 }], {
          lines: [
            { lineNumber: 1, entries: [{ serialPrimary: 'SN-001' }, { serialPrimary: null }] }
          ],
          placeholderReason: 'Supplier sent no serial list'
        })
      )
      expect(
        getDb().get<{ n: number }>(
          "SELECT count(*) AS n FROM v_serial_current WHERE serial_primary LIKE 'PENDING-SERIAL-%'"
        )!.n
      ).toBe(1)
      expect(onHand(phone)).toBe(2000)
      expect(parity()).toEqual([])
    })
  })

  describe('when the Electronics module is off', () => {
    beforeEach(() => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    })

    it('posts a tracked item like any other, with no serials', () => {
      post(receipt([{ variantId: phone, quantity: 2 }]))
      expect(onHand(phone)).toBe(2000)
      expect(count('serial_units')).toBe(0)
    })

    it('refuses serials that are sent anyway', async () => {
      const error = await rejection(() =>
        post(
          receipt([{ variantId: phone, quantity: 1 }], {
            lines: [{ lineNumber: 1, entries: sn('SN-001') }]
          })
        )
      )
      expect(error.code).toBe('MODULE_DISABLED')
      expect(count('goods_receipts')).toBe(0)
    })

    it('shows no item as tracked', () => {
      expect(bed.serialService.trackedVariants(bed.actor(), [phone, cable])).toEqual([])
    })
  })

  it('says which items on a receipt carry serials', () => {
    expect(bed.serialService.trackedVariants(bed.actor(), [phone, cable, tablet])).toEqual([
      phone,
      tablet
    ])
  })

  it('leaves a store that tracks no product exactly as before', () => {
    const before = bed.audit().length
    post(receipt([{ variantId: cable, quantity: 5 }]))
    expect(onHand(cable)).toBe(5000)
    expect(count('serial_units')).toBe(0)
    expect(count('serial_events')).toBe(0)
    const entry = bed
      .audit()
      .slice(before)
      .find((e) => e.action === 'goods_receipt.posted')!
    expect(JSON.parse(entry.details!).serials).toBeUndefined()
  })
})
