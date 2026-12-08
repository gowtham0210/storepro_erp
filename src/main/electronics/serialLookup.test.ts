import { beforeEach, describe, expect, it } from 'vitest'
import type { CheckoutInput } from '@shared/ipc/contract'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M25-11: the warranty lookup. Find a device by serial, IMEI, invoice number or customer
 * phone; see its history, who bought it, and whether it is in warranty.
 */
describe('Warranty lookup (M25-11)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let cash: number
  let meena: number
  let key = 0
  const DAY = 24 * 60 * 60 * 1000

  const addDevices = (...serials: string[]) =>
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: serials.length * 1000 }],
      serials: {
        lines: [
          {
            variantId: phone,
            add: serials.map((serialPrimary) => ({ serialPrimary }))
          }
        ]
      }
    })
  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const sell = (serials: string[], extra: Partial<CheckoutInput> = {}) => {
    const total = serials.length * 10_000_00
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      lines: [
        {
          variantId: phone,
          quantityMilli: serials.length * 1000,
          unitPriceMinor: 10_000_00,
          serialUnitIds: serials.map(unitId)
        }
      ],
      payments: [{ paymentMethodId: cash, amountMinor: total, tenderedMinor: total }],
      ...extra
    })
  }
  const lookup = (query: string) => bed.serialService.lookup(bed.actor(), query)

  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const created = bed.productService.create(bed.actor(), {
      name: 'Phone X',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          sku: 'PHONE-X',
          unitCode: 'pcs',
          sellingPriceMinor: 10_000_00,
          mrpMinor: 10_000_00
        })
      ]
    })
    bed.serialService.setTracking(bed.actor(), {
      productId: created.productId,
      tracksSerials: true,
      warrantyMonths: 12
    })
    phone = created.variants[0]!.variantId
    addDevices('SN-001', 'SN-002', 'SN-003')
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
    meena = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: '+91 98765 43210',
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
  })

  it('finds a device in stock by serial, with its history and no sale', () => {
    const [device] = lookup(' sn-001 ').devices
    expect(device).toMatchObject({
      serialPrimary: 'SN-001',
      productName: 'Phone X',
      status: 'IN_STOCK',
      sale: null,
      warranty: null
    })
    expect(device!.history.map((h) => h.eventType)).toEqual(['ADJUSTED_IN'])
  })

  it('finds nothing for an unknown value', () => {
    expect(lookup('NOPE-1')).toEqual({ devices: [], truncated: false })
  })

  it('finds a sold device by serial, invoice number and customer phone, in warranty', () => {
    const sale = sell(['SN-001', 'SN-002'], { customerId: meena })
    const bySerial = lookup('SN-001').devices[0]!
    expect(bySerial.status).toBe('SOLD')
    expect(bySerial.sale).toMatchObject({
      invoiceNumber: sale.invoiceNumber,
      customerName: 'Meena Stores',
      customerPhone: '+91 98765 43210'
    })
    expect(bySerial.warranty).toMatchObject({ state: 'in_warranty', months: 12 })
    expect(bySerial.warranty?.endsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(bySerial.history.map((h) => h.eventType)).toEqual(['ADJUSTED_IN', 'SOLD'])
    expect(bySerial.history[1]!.document).toEqual({ type: 'sale', number: sale.invoiceNumber })

    const byInvoice = lookup(sale.invoiceNumber.toLowerCase()).devices
    expect(byInvoice.map((d) => d.serialPrimary)).toEqual(['SN-001', 'SN-002'])
    expect(lookup('98765 43210').devices).toHaveLength(2)
    expect(lookup('9876543210').devices).toHaveLength(2)
    expect(lookup('43210').devices).toHaveLength(2)
    // Too few digits is not treated as a phone number.
    expect(lookup('432').devices).toHaveLength(0)
  })

  it('says expired once the last covered day has passed, and counts that day as covered', () => {
    sell(['SN-001'])
    const start = bed.clock.now()
    const ends = lookup('SN-001').devices[0]!.warranty!.endsOn!
    const [y, m, d] = ends.split('-').map(Number)
    const endDayNoon = Date.UTC(y!, m! - 1, d!, 6, 0)
    bed.clock.time = endDayNoon
    expect(lookup('SN-001').devices[0]!.warranty?.state).toBe('in_warranty')
    bed.clock.time = endDayNoon + DAY
    expect(lookup('SN-001').devices[0]!.warranty?.state).toBe('expired')
    expect(start).toBeLessThan(endDayNoon)
  })

  it('keeps the months of the sale after the product warranty changes', () => {
    sell(['SN-001'])
    const productId = bed.serialService.find(bed.actor(), 'SN-001')[0]!.productId
    bed.serialService.setTracking(bed.actor(), {
      productId,
      tracksSerials: true,
      warrantyMonths: 0
    })
    expect(lookup('SN-001').devices[0]!.warranty).toMatchObject({
      state: 'in_warranty',
      months: 12
    })
  })

  it('shows no warranty for a sale with 0 months', () => {
    const productId = bed.serialService.find(bed.actor(), 'SN-001')[0]!.productId
    bed.serialService.setTracking(bed.actor(), {
      productId,
      tracksSerials: true,
      warrantyMonths: 0
    })
    sell(['SN-001'])
    expect(lookup('SN-001').devices[0]!.warranty).toEqual({
      state: 'none',
      months: 0,
      endsOn: null,
      note: null
    })
  })

  it('says why a voided sale gives no warranty, and shows the buyer of the next sale after it', () => {
    const first = sell(['SN-001'], { customerId: meena })
    bed.salesService.voidSale(bed.actor(), { saleId: first.saleId, reason: 'Wrong bill' })
    const voided = lookup('SN-001').devices[0]!
    expect(voided.status).toBe('IN_STOCK')
    expect(voided.warranty).toMatchObject({ state: 'ended' })
    expect(voided.warranty?.note).toContain('was voided')
    expect(voided.history.map((h) => h.eventType)).toEqual(['ADJUSTED_IN', 'SOLD', 'SALE_VOIDED'])

    const second = sell(['SN-001'])
    const resold = lookup('SN-001').devices[0]!
    expect(resold.sale?.invoiceNumber).toBe(second.invoiceNumber)
    expect(resold.sale?.customerName).toBeNull()
    expect(resold.warranty?.state).toBe('in_warranty')
  })

  it('finds a device by its corrected number and shows the correction in its history', () => {
    bed.serialService.correctSerial(bed.actor(), {
      serialUnitId: unitId('SN-001'),
      serialPrimary: 'SN-0010',
      reason: 'Typing mistake'
    })
    expect(lookup('SN-001').devices).toEqual([])
    const [device] = lookup('SN-0010').devices
    expect(device!.history.map((h) => h.eventType)).toEqual(['ADJUSTED_IN', 'SERIAL_CORRECTED'])
    expect(device!.history[1]).toMatchObject({
      newSerialPrimary: 'SN-0010',
      reason: 'Typing mistake'
    })
  })

  it('shows at most 25 devices and says when there are more', () => {
    const many = Array.from({ length: 30 }, (_, i) => `BULK-${String(i).padStart(2, '0')}`)
    addDevices(...many)
    const sale = sell(many)
    const result = lookup(sale.invoiceNumber)
    expect(result.devices).toHaveLength(25)
    expect(result.truncated).toBe(true)
    // A partial serial is not a match: only exact serials, invoices and phones are found.
    expect(lookup('BULK').devices).toEqual([])
  })

  it('needs permission and the module', async () => {
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    expect((await rejection(() => lookup('SN-001'))).code).toBe('MODULE_DISABLED')
  })
})
