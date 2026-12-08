import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckoutInput } from '@shared/ipc/contract'
import type { ReceiptDocument } from '@shared/receipt'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

/**
 * M25-16: the devices a customer bought, with warranty end dates, on their account page and
 * printed statement.
 */
describe('Devices bought by a customer (M25-16)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let cash: number
  let meena: number
  let key = 0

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
  const devicesOf = (customerId: number) =>
    bed.serialService.customerDevices(bed.actor(), customerId)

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

  it('lists the devices a customer bought, newest sale first, with the invoice and warranty end', () => {
    const first = sell(['SN-001'], { customerId: meena })
    const second = sell(['SN-002', 'SN-003'], { customerId: meena })
    const list = devicesOf(meena)
    expect(list.map((d) => d.serialPrimary).sort()).toEqual(['SN-001', 'SN-002', 'SN-003'])
    expect(list[0]!.invoiceNumber).toBe(second.invoiceNumber)
    expect(list[2]).toMatchObject({
      serialPrimary: 'SN-001',
      productName: 'Phone X',
      invoiceNumber: first.invoiceNumber,
      status: 'SOLD',
      warranty: { state: 'in_warranty', months: 12 }
    })
    expect(list[2]!.warranty.endsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('lists nothing for a customer who bought no device, or for a plain sale', () => {
    sell(['SN-001'])
    expect(devicesOf(meena)).toEqual([])
  })

  it('does not list a device on a voided sale, and moves a resold device to its new buyer', () => {
    const first = sell(['SN-001'], { customerId: meena })
    bed.salesService.voidSale(bed.actor(), { saleId: first.saleId, reason: 'Wrong bill' })
    expect(devicesOf(meena)).toEqual([])

    const other = bed.customerService.create(bed.actor(), {
      name: 'Ravi Traders',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    sell(['SN-001'], { customerId: other })
    expect(devicesOf(meena)).toEqual([])
    expect(devicesOf(other).map((d) => d.serialPrimary)).toEqual(['SN-001'])
  })

  it('keeps a returned device on the list, with its warranty marked as ended', () => {
    const sale = sell(['SN-001', 'SN-002'], { customerId: meena })
    bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock',
          serials: [{ serialUnitId: unitId('SN-001'), condition: 'sealed' }]
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 10_000_00 }]
    })
    const byName = Object.fromEntries(devicesOf(meena).map((d) => [d.serialPrimary, d]))
    expect(byName['SN-001']!.warranty.state).toBe('ended')
    expect(byName['SN-002']!.warranty.state).toBe('in_warranty')
  })

  it('shows nothing while the module is off', () => {
    sell(['SN-001'], { customerId: meena })
    expect(devicesOf(meena)).toHaveLength(1)
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    expect(devicesOf(meena)).toEqual([])
  })

  it('can be seen by a cashier, who can see customers', async () => {
    sell(['SN-001'], { customerId: meena })
    await bed.signInAs('cashier')
    expect(devicesOf(meena)).toHaveLength(1)
  })

  describe('on the printed statement', () => {
    let printed: ReceiptDocument[]
    beforeEach(() => {
      printed = []
      const real = bed.printingService.printDocument.bind(bed.printingService)
      vi.spyOn(bed.printingService, 'printDocument').mockImplementation(async (doc, options) => {
        printed.push(doc)
        return real(doc, options)
      })
    })

    it('lists each device with its serial number, invoice and warranty end date', async () => {
      const sale = sell(['SN-001', 'SN-002'], { customerId: meena })
      await bed.creditService.printStatement(bed.actor(), { customerId: meena })
      const text = printed[0]!.lines.join('\n')
      expect(text).toContain('DEVICES BOUGHT')
      expect(text).toContain('Phone X')
      expect(text).toMatch(/S\/N SN-00[12]/)
      expect(text).toContain(`${sale.invoiceNumber}: Warranty until`)
    })

    it('has no device section for a customer without devices, or with the module off', async () => {
      await bed.creditService.printStatement(bed.actor(), { customerId: meena })
      sell(['SN-001'], { customerId: meena })
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      await bed.creditService.printStatement(bed.actor(), { customerId: meena })
      for (const doc of printed) expect(doc.lines.join('\n')).not.toContain('DEVICES BOUGHT')
    })
  })
})
