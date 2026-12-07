import { beforeEach, describe, expect, it } from 'vitest'
import type { CheckoutInput } from '@shared/ipc/contract'
import { businessDateOf } from '@shared/storeTime'
import { insertUser } from '../db/dev/builders'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M25-06 and M25-07: billing names the devices; checkout marks them sold in the same
 * transaction, keeps stock equal to the devices in stock, and a void gives them back
 * (docs/electronics.md §6.2 to §6.4).
 */
describe('Selling devices (M25-06, M25-07)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let tablet: number
  let cable: number
  let cash: number
  let key = 0

  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const parity = () => getDb().all('SELECT * FROM v_serial_stock_parity')
  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const statusOf = (serial: string): string | undefined =>
    bed.serialService.find(bed.actor(), serial)[0]?.status

  const bill = (
    lines: { variantId: number; quantity: number; serials?: string[] }[],
    extra: Partial<CheckoutInput> = {}
  ): CheckoutInput => {
    const total = lines.reduce(
      (sum, l) => sum + l.quantity * (l.variantId === cable ? 100_00 : 10_000_00),
      0
    )
    return {
      checkoutKey: `chk-${++key}`,
      lines: lines.map((l) => ({
        variantId: l.variantId,
        quantityMilli: l.quantity * 1000,
        unitPriceMinor: l.variantId === cable ? 100_00 : 10_000_00,
        ...(l.serials ? { serialUnitIds: l.serials.map(unitId) } : {})
      })),
      payments: [{ paymentMethodId: cash, amountMinor: total, tenderedMinor: total }],
      ...extra
    }
  }
  const sell = (
    lines: { variantId: number; quantity: number; serials?: string[] }[],
    extra: Partial<CheckoutInput> = {}
  ) => bed.salesService.checkout(bed.actor(), bill(lines, extra))

  const addDevices = (variantId: number, ...serials: string[]) =>
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId, quantityDeltaMilli: serials.length * 1000 }],
      serials: {
        lines: [{ variantId, add: serials.map((serialPrimary) => ({ serialPrimary })) }]
      }
    })

  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const actor = bed.actor()
    const gst = taxClassId(bed, 'GST 18%')
    const product = (name: string, sku: string, price: number, tracks: boolean): number => {
      const created = bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: gst,
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, unitCode: 'pcs', sellingPriceMinor: price, mrpMinor: price })]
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
    phone = product('Phone X', 'PHONE-X', 10_000_00, true)
    tablet = product('Tablet Y', 'TABLET-Y', 10_000_00, true)
    cable = product('USB Cable', 'CABLE', 100_00, false)
    addDevices(phone, 'SN-001', 'SN-002', 'SN-003')
    addDevices(tablet, 'TAB-001')
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: cable, quantityDeltaMilli: 10_000 }]
    })
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
  })

  describe('checkout', () => {
    it('marks each device sold on its line, with the warranty, and stock follows', () => {
      const sale = sell([{ variantId: phone, quantity: 2, serials: ['SN-001', 'SN-003'] }])
      expect(statusOf('SN-001')).toBe('SOLD')
      expect(statusOf('SN-003')).toBe('SOLD')
      expect(statusOf('SN-002')).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(1000)
      const events = getDb().all<{ event_type: string; sale_item_id: number }>(
        `SELECT event_type, sale_item_id FROM serial_events WHERE event_type = 'SOLD'`
      )
      expect(events).toHaveLength(2)
      expect(new Set(events.map((e) => e.sale_item_id)).size).toBe(1)
      expect(
        getDb().all<{ warranty_months: number }>('SELECT warranty_months FROM sale_item_warranties')
      ).toEqual([{ warranty_months: 12 }])
      expect(
        getDb().all<{ invoice_number: string }>(
          `SELECT invoice_number FROM v_serial_warranty WHERE serial_unit_id = ${unitId('SN-001')}`
        )
      ).toEqual([{ invoice_number: sale.invoiceNumber }])
      expect(parity()).toEqual([])
      expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
    })

    it('sells a mixed bill: devices and plain goods together', () => {
      sell([
        { variantId: phone, quantity: 1, serials: ['SN-002'] },
        { variantId: cable, quantity: 3 }
      ])
      expect(statusOf('SN-002')).toBe('SOLD')
      expect(onHand(cable)).toBe(7000)
      expect(count('sale_item_warranties')).toBe(1)
      expect(parity()).toEqual([])
    })

    it('copies the months onto the line: a later change never alters a device already sold', () => {
      sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      const productId = bed.serialService.getSettings(
        bed.actor(),
        bed.inventory.findVariantStock(phone)!.productId
      ).productId
      bed.serialService.setTracking(bed.actor(), {
        productId,
        tracksSerials: true,
        warrantyMonths: 24
      })
      sell([{ variantId: phone, quantity: 1, serials: ['SN-002'] }])
      expect(
        getDb().all<{ warranty_months: number }>(
          'SELECT warranty_months FROM sale_item_warranties ORDER BY sale_item_id'
        )
      ).toEqual([{ warranty_months: 12 }, { warranty_months: 24 }])
    })

    it('lists the devices in the sale’s audit entry', () => {
      sell([{ variantId: phone, quantity: 2, serials: ['SN-001', 'SN-002'] }])
      const entry = bed.audit().find((e) => e.action === 'sale.created')!
      expect(JSON.parse(entry.details!).devices).toEqual([
        { item: 'Phone X', count: 2, serials: ['SN-001', 'SN-002'] }
      ])
    })

    it('is refused without the devices named, and saves nothing', async () => {
      const error = await rejection(() => sell([{ variantId: phone, quantity: 2 }]))
      expect(error.code).toBe('VALIDATION_FAILED')
      expect(error.message).toBe('Phone X: 2 devices need 2 serial numbers, but 0 were chosen')
      expect(error.details).toEqual([expect.objectContaining({ path: 'lines.0.serialUnitIds' })])
      expect(count('sales')).toBe(0)
      expect(onHand(phone)).toBe(3000)
    })

    it('needs as many devices as units', async () => {
      const error = await rejection(() =>
        sell([{ variantId: phone, quantity: 2, serials: ['SN-001'] }])
      )
      expect(error.message).toMatch(/2 devices need 2 serial numbers, but 1 was chosen/)
      expect(count('sales')).toBe(0)
    })

    it('refuses the same device twice on one bill', async () => {
      const error = await rejection(() =>
        bed.salesService.checkout(bed.actor(), {
          ...bill([{ variantId: phone, quantity: 2, serials: ['SN-001', 'SN-001'] }])
        })
      )
      expect(error.message).toMatch(/SN-001 is on the bill twice/)
      expect(count('sales')).toBe(0)
    })

    it('refuses a device of another product', async () => {
      const error = await rejection(() =>
        sell([{ variantId: phone, quantity: 1, serials: ['TAB-001'] }])
      )
      expect(error.message).toMatch(/TAB-001 is a Tablet Y, not a Phone X/)
      expect(count('sales')).toBe(0)
    })

    it('refuses a device sold in the meantime, naming its status', async () => {
      // Two counters picked SN-001; the first to pay wins.
      const second = bill([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      const error = await rejection(() => bed.salesService.checkout(bed.actor(), second))
      expect(error.message).toBe('SN-001 is not in stock: sold')
      expect(count('sales')).toBe(1)
      expect(onHand(phone)).toBe(2000)
      expect(parity()).toEqual([])
    })

    it('refuses a device that was written off', async () => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'damage',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: -1000 }],
        serials: { lines: [{ variantId: phone, remove: ['SN-001'] }] }
      })
      const error = await rejection(() =>
        sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      )
      expect(error.message).toBe('SN-001 is not in stock: written off')
    })

    it('refuses devices named for an item that does not track serials', async () => {
      const error = await rejection(() =>
        bed.salesService.checkout(bed.actor(), {
          ...bill([{ variantId: cable, quantity: 1 }]),
          lines: [
            {
              variantId: cable,
              quantityMilli: 1000,
              unitPriceMinor: 100_00,
              serialUnitIds: [unitId('SN-001')]
            }
          ]
        })
      )
      expect(error.message).toBe('USB Cable does not track serial numbers')
    })

    it('saves nothing at all when a later step fails: no sale, no invoice number, no events', () => {
      // A failure on the second device, after the sale lines and the first event exist.
      getDb().exec(
        `CREATE TRIGGER boom BEFORE INSERT ON serial_events
         WHEN NEW.event_type = 'SOLD' AND NEW.serial_unit_id = ${unitId('SN-002')}
         BEGIN SELECT RAISE(ABORT, 'injected failure'); END`
      )
      expect(() =>
        sell([{ variantId: phone, quantity: 2, serials: ['SN-001', 'SN-002'] }])
      ).toThrow('injected failure')
      expect(count('sales')).toBe(0)
      expect(count('sale_items')).toBe(0)
      expect(count('sale_item_warranties')).toBe(0)
      expect(getDb().all(`SELECT * FROM serial_events WHERE event_type = 'SOLD'`)).toEqual([])
      expect(statusOf('SN-001')).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(3000)
      expect(parity()).toEqual([])
      // The next bill takes the first invoice number: none was used up.
      getDb().exec('DROP TRIGGER boom')
      expect(sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }]).invoiceNumber).toBe(
        'INV000001'
      )
    })

    it('repeating the same checkout key sells the devices only once', () => {
      const input = bill([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      const first = bed.salesService.checkout(bed.actor(), input)
      const again = bed.salesService.checkout(bed.actor(), input)
      expect(again.saleId).toBe(first.saleId)
      expect(getDb().all(`SELECT * FROM serial_events WHERE event_type = 'SOLD'`)).toHaveLength(1)
    })
  })

  describe('devices with no serial number', () => {
    const make = (): void => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: tablet, quantityDeltaMilli: 1000 }],
        serials: {
          lines: [{ variantId: tablet, add: [{ serialPrimary: null }] }],
          placeholderReason: 'No list from the supplier'
        }
      })
    }
    const placeholderSerial = (): string =>
      getDb().get<{ s: string }>(
        `SELECT serial_primary AS s FROM v_serial_current WHERE serial_primary LIKE 'PENDING-SERIAL-%'`
      )!.s

    it('is sold with serial.override and a reason, and the reason is kept on the sale', () => {
      make()
      sell([{ variantId: tablet, quantity: 1, serials: [placeholderSerial()] }], {
        serialReason: 'Customer waited; serial to be filled in later'
      })
      const [device] = bed.serialService.find(bed.actor(), placeholderSerial())
      expect(device!.status).toBe('SOLD')
      const sold = bed.serialService
        .history(bed.actor(), device!.serialUnitId)
        .find((h) => h.eventType === 'SOLD')!
      expect(sold.reason).toBe('Customer waited; serial to be filled in later')
      expect(bed.audit().map((e) => e.action)).toContain('serial.override_used')
    })

    it('needs a reason', async () => {
      make()
      const error = await rejection(() =>
        sell([{ variantId: tablet, quantity: 1, serials: [placeholderSerial()] }])
      )
      expect(error.message).toBe('Give a reason for selling a device with no serial number')
      expect(count('sales')).toBe(0)
    })

    it('is refused for a cashier without serial.override', async () => {
      make()
      const name = placeholderSerial()
      await bed.signInAs('cashier')
      const error = await rejection(() =>
        sell([{ variantId: tablet, quantity: 1, serials: [name] }], { serialReason: 'in a hurry' })
      )
      expect(error.code).toBe('FORBIDDEN')
      expect(count('sales')).toBe(0)
    })

    it('records the manager who approved a cashier’s sale', async () => {
      make()
      const name = placeholderSerial()
      const approver = { userId: insertUser(getDb(), 'mgr1', 'manager'), displayName: 'Mgr' }
      const input = bill([{ variantId: tablet, quantity: 1, serials: [name] }], {
        serialReason: 'approved at the counter'
      })
      bed.salesService.checkout(
        {
          ...bed.actor(),
          override: { permission: 'serial.override' as const, approvedBy: approver }
        },
        input
      )
      expect(
        getDb().get<{ approved_by_user_id: number }>(
          `SELECT approved_by_user_id FROM serial_events WHERE event_type = 'SOLD' AND serial_unit_id = ${unitId(name)}`
        )!.approved_by_user_id
      ).toBe(approver.userId)
    })
  })

  describe('finding a device on the bill', () => {
    it('finds a device by serial or IMEI and says whether it can be sold', () => {
      sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      const sellable = bed.serialService.findForSale(bed.actor(), 'sn-002')
      expect(sellable).toEqual([
        expect.objectContaining({
          name: 'Phone X',
          sku: 'PHONE-X',
          serialPrimary: 'SN-002',
          sellable: true,
          problem: null
        })
      ])
      expect(bed.serialService.findForSale(bed.actor(), 'SN-001')).toEqual([
        expect.objectContaining({ sellable: false, problem: 'not in stock: sold' })
      ])
      expect(bed.serialService.findForSale(bed.actor(), 'NOPE')).toEqual([])
    })

    it('is refused while the module is off', async () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      expect(
        (await rejection(() => bed.serialService.findForSale(bed.actor(), 'SN-001'))).code
      ).toBe('MODULE_DISABLED')
    })
  })

  describe('held bills', () => {
    const hold = (
      items: { variantId: number; quantity: number; serials?: string[] }[],
      extra: { replacesHeldBillId?: number } = {}
    ) =>
      bed.salesService.holdBill(bed.actor(), {
        label: null,
        items: items.map((i) => ({
          variantId: i.variantId,
          quantityMilli: i.quantity * 1000,
          ...(i.serials ? { serialUnitIds: i.serials.map(unitId) } : {})
        })),
        ...extra
      })

    it('keeps the devices picked, and gives them back on resume', () => {
      const held = hold([
        { variantId: phone, quantity: 2, serials: ['SN-001'] },
        { variantId: cable, quantity: 1 }
      ])
      const resumed = bed.salesService.resumeHeldBill(bed.actor(), held.heldBillId)
      expect(resumed.items[0]!.serials).toEqual([
        expect.objectContaining({ serialPrimary: 'SN-001', available: true, problem: null })
      ])
      expect(resumed.items[1]!.serials).toEqual([])
    })

    it('reserves nothing: another sale can take the device, and resume marks it', () => {
      const held = hold([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      const resumed = bed.salesService.resumeHeldBill(bed.actor(), held.heldBillId)
      expect(resumed.items[0]!.serials).toEqual([
        expect.objectContaining({
          available: false,
          problem: 'Serial not available: sold'
        })
      ])
    })

    it('two held bills may name the same device; only one can be paid', async () => {
      hold([{ variantId: phone, quantity: 1, serials: ['SN-002'] }])
      hold([{ variantId: phone, quantity: 1, serials: ['SN-002'] }])
      expect(count('held_bill_item_serials')).toBe(2)
      sell([{ variantId: phone, quantity: 1, serials: ['SN-002'] }])
      const error = await rejection(() =>
        sell([{ variantId: phone, quantity: 1, serials: ['SN-002'] }])
      )
      expect(error.message).toBe('SN-002 is not in stock: sold')
    })

    it('can be held with fewer devices than units, to finish later', () => {
      const held = hold([{ variantId: phone, quantity: 3, serials: ['SN-001'] }])
      expect(
        bed.salesService.resumeHeldBill(bed.actor(), held.heldBillId).items[0]!.serials
      ).toHaveLength(1)
    })

    it('is refused for a device that is not in stock, and saves nothing', async () => {
      sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      const before = count('held_bills')
      const error = await rejection(() =>
        hold([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      )
      expect(error.message).toBe('SN-001 is not in stock: sold')
      expect(count('held_bills')).toBe(before)
    })

    it('holding again replaces the held bill and keeps its devices', () => {
      const first = hold([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      const second = hold([{ variantId: phone, quantity: 1, serials: ['SN-003'] }], {
        replacesHeldBillId: first.heldBillId
      })
      expect(count('held_bills')).toBe(1)
      expect(
        bed.salesService.resumeHeldBill(bed.actor(), second.heldBillId).items[0]!.serials![0]!
          .serialPrimary
      ).toBe('SN-003')
    })

    it('paying a resumed held bill sells its devices and clears the held bill', () => {
      const held = hold([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }], {
        heldBillId: held.heldBillId
      })
      expect(count('held_bills')).toBe(0)
      expect(count('held_bill_item_serials')).toBe(0)
      expect(statusOf('SN-001')).toBe('SOLD')
    })
  })

  describe('voiding a sale', () => {
    it('puts each device back in stock, in the same step, and stock follows', () => {
      const sale = sell([
        { variantId: phone, quantity: 2, serials: ['SN-001', 'SN-002'] },
        { variantId: cable, quantity: 1 }
      ])
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong customer' })
      expect(statusOf('SN-001')).toBe('IN_STOCK')
      expect(statusOf('SN-002')).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(3000)
      expect(onHand(cable)).toBe(10_000)
      const device = bed.serialService.find(bed.actor(), 'SN-001')[0]!
      expect(
        bed.serialService.history(bed.actor(), device.serialUnitId).map((h) => h.eventType)
      ).toEqual(['ADJUSTED_IN', 'SOLD', 'SALE_VOIDED'])
      // A voided sale gives no warranty.
      expect(getDb().all('SELECT * FROM v_serial_warranty')).toEqual([])
      expect(parity()).toEqual([])
      expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
      const entry = bed.audit().find((e) => e.action === 'sale.voided')!
      expect(JSON.parse(entry.details!).devicesBackInStock).toBe(2)
    })

    it('lets the device be sold again afterwards', () => {
      const sale = sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Changed mind' })
      sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      expect(statusOf('SN-001')).toBe('SOLD')
      expect(parity()).toEqual([])
    })

    it('saves nothing when a device cannot go back: the sale stays', () => {
      const sale = sell([{ variantId: phone, quantity: 2, serials: ['SN-001', 'SN-002'] }])
      getDb().exec(
        `CREATE TRIGGER boom BEFORE INSERT ON serial_events
         WHEN NEW.event_type = 'SALE_VOIDED' AND NEW.serial_unit_id = ${unitId('SN-002')}
         BEGIN SELECT RAISE(ABORT, 'injected failure'); END`
      )
      expect(() =>
        bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Test' })
      ).toThrow('injected failure')
      expect(count('sale_voids')).toBe(0)
      expect(statusOf('SN-001')).toBe('SOLD')
      expect(onHand(phone)).toBe(1000)
      expect(parity()).toEqual([])
    })
  })

  describe('on the invoice and the receipt (M25-08)', () => {
    it('shows the serial numbers and the warranty end date on the sale', () => {
      const sale = sell([{ variantId: phone, quantity: 2, serials: ['SN-001', 'SN-003'] }])
      const line = bed.salesService.get(bed.actor(), sale.saleId).lines[0]!
      expect(line.serials?.map((d) => d.serialPrimary)).toEqual(['SN-001', 'SN-003'])
      expect(line.serials?.every((d) => d.warrantyMonths === 12)).toBe(true)
      const soldOn = businessDateOf(sale.completedAt, 'Asia/Kolkata')
      const [y, m, d] = soldOn.split('-')
      expect(line.serials?.[0]?.warrantyEndsOn).toBe(`${Number(y) + 1}-${m}-${d}`)
      expect(
        bed.salesService.findByInvoice(bed.actor(), sale.invoiceNumber)?.lines[0]?.serials
      ).toHaveLength(2)
    })

    it('shows a corrected serial number on the invoice, and finds the device by the new one', () => {
      const sale = sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      bed.serialService.correctSerial(bed.actor(), {
        serialUnitId: unitId('SN-001'),
        serialPrimary: 'SN-0010',
        reason: 'Typing mistake'
      })
      const line = bed.salesService.get(bed.actor(), sale.saleId).lines[0]!
      expect(line.serials?.[0]?.serialPrimary).toBe('SN-0010')
      expect(statusOf('SN-0010')).toBe('SOLD')
      expect(statusOf('SN-001')).toBeUndefined()
      expect(parity()).toEqual([])
    })

    it('keeps the months of the sale when the product warranty changes later', () => {
      const sale = sell([{ variantId: phone, quantity: 1, serials: ['SN-001'] }])
      const productId = bed.serialService.find(bed.actor(), 'SN-001')[0]!.productId
      bed.serialService.setTracking(bed.actor(), {
        productId,
        tracksSerials: true,
        warrantyMonths: 3
      })
      const line = bed.salesService.get(bed.actor(), sale.saleId).lines[0]!
      expect(line.serials?.[0]?.warrantyMonths).toBe(12)
    })

    it('prints the devices on the receipt, also for a voided sale', () => {
      const sale = sell([
        { variantId: phone, quantity: 1, serials: ['SN-002'] },
        { variantId: cable, quantity: 1 }
      ])
      const lines = bed.printingService.previewReceipt(bed.actor(), { saleId: sale.saleId }).lines
      expect(lines.some((l) => l.includes('S/N: SN-002'))).toBe(true)
      expect(lines.some((l) => l.includes('Warranty: 12 months, till'))).toBe(true)
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Test' })
      const voided = bed.printingService.previewReceipt(bed.actor(), { saleId: sale.saleId }).lines
      expect(voided.some((l) => l.includes('S/N: SN-002'))).toBe(true)
      expect(voided.some((l) => l.includes('VOIDED INVOICE'))).toBe(true)
    })

    it('shows no serial lines for a sale of plain goods', () => {
      const sale = sell([{ variantId: cable, quantity: 1 }])
      expect(bed.salesService.get(bed.actor(), sale.saleId).lines[0]).not.toHaveProperty('serials')
      const lines = bed.printingService.previewReceipt(bed.actor(), { saleId: sale.saleId }).lines
      expect(lines.join('\n')).not.toMatch(/S\/N|IMEI|arranty/)
    })

    it('shows no serial lines when the module is off', () => {
      const sale = sell([{ variantId: phone, quantity: 1, serials: ['SN-002'] }])
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      expect(bed.salesService.get(bed.actor(), sale.saleId).lines[0]).not.toHaveProperty('serials')
      const lines = bed.printingService.previewReceipt(bed.actor(), { saleId: sale.saleId }).lines
      expect(lines.join('\n')).not.toMatch(/S\/N|IMEI|arranty/)
    })
  })

  describe('with the module off', () => {
    it('refuses devices named on a bill', async () => {
      const input = bill([{ variantId: cable, quantity: 1 }])
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const error = await rejection(() =>
        bed.salesService.checkout(bed.actor(), {
          ...input,
          lines: [{ ...input.lines[0]!, serialUnitIds: [1] }]
        })
      )
      expect(error.code).toBe('MODULE_DISABLED')
      expect(count('sales')).toBe(0)
    })

    it('sells and voids plain goods exactly as before', () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const sale = sell([{ variantId: cable, quantity: 2 }])
      expect(onHand(cable)).toBe(8000)
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Test' })
      expect(onHand(cable)).toBe(10_000)
      expect(count('sale_item_warranties')).toBe(0)
    })
  })
})
