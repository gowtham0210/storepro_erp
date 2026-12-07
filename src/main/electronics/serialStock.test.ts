import { beforeEach, describe, expect, it } from 'vitest'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M25-05: opening stock, adjustments and count corrections name the devices; the Enable
 * serial tracking flow and the serial CSV import (docs/electronics.md §6.2 and §8).
 */
describe('Serial numbers in stock changes (M25-05)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let phone: number
  let phoneProduct: number
  let cable: number
  let legacy: number
  let legacyProduct: number

  const IMEI_OK = '490154203237518'
  const IMEI_BAD = '490154203237519'

  const sn = (...values: string[]) => values.map((serialPrimary) => ({ serialPrimary }))
  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const parity = () => getDb().all('SELECT * FROM v_serial_stock_parity')
  const statusOf = (value: string): string | undefined =>
    bed.serialService.find(bed.actor(), value)[0]?.status

  const addPhones = (...serials: string[]) =>
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: serials.length * 1000 }],
      serials: { lines: [{ variantId: phone, add: sn(...serials) }] }
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const actor = bed.actor()
    const gst = taxClassId(bed, 'GST 18%')
    const product = (name: string, sku: string, tracks: boolean) => {
      const created = bed.productService.create(actor, {
        name,
        categoryId: null,
        taxClassId: gst,
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, unitCode: 'pcs' })]
      })
      if (tracks) {
        bed.serialService.setTracking(actor, {
          productId: created.productId,
          tracksSerials: true,
          warrantyMonths: 12
        })
      }
      return { variantId: created.variants[0]!.variantId, productId: created.productId }
    }
    const p = product('Phone X', 'PHONE-X', true)
    phone = p.variantId
    phoneProduct = p.productId
    cable = product('USB Cable', 'CABLE', false).variantId
    const l = product('Old Radio', 'RADIO', false)
    legacy = l.variantId
    legacyProduct = l.productId
  })

  describe('adding stock', () => {
    it('brings in one device per unit: stock and devices agree', () => {
      const created = addPhones('SN-001', 'SN-002')
      expect(created.items[0]!.onHandAfterMilli).toBe(2000)
      expect(onHand(phone)).toBe(2000)
      expect(statusOf('SN-001')).toBe('IN_STOCK')
      expect(getDb().all('SELECT DISTINCT event_type FROM serial_events')).toEqual([
        { event_type: 'ADJUSTED_IN' }
      ])
      const [device] = bed.serialService.find(bed.actor(), 'SN-002')
      expect(bed.serialService.history(bed.actor(), device!.serialUnitId)[0]!.document).toEqual({
        type: 'stock_adjustment',
        number: created.adjustmentNumber
      })
      expect(parity()).toEqual([])
      expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
    })

    it('lists the devices in the adjustment’s audit entry', () => {
      addPhones('SN-001', 'SN-002')
      const entry = bed.audit().find((e) => e.action === 'stock.adjusted')!
      expect(JSON.parse(entry.details!).devices).toEqual([
        { item: 'Phone X', direction: 'in', count: 2, serials: ['SN-001', 'SN-002'] }
      ])
    })

    it('is refused without serial numbers, and nothing is saved', async () => {
      const error = await rejection(() =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'opening_stock',
          notes: null,
          items: [{ variantId: phone, quantityDeltaMilli: 2000 }]
        })
      )
      expect(error.code).toBe('VALIDATION_FAILED')
      expect(error.message).toBe(
        'Phone X: enter the serial number of each of the 2 devices coming in'
      )
      expect(count('stock_adjustments')).toBe(0)
      expect(onHand(phone)).toBe(0)
    })

    it('needs exactly as many serial numbers as units', async () => {
      const error = await rejection(() =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'opening_stock',
          notes: null,
          items: [{ variantId: phone, quantityDeltaMilli: 3000 }],
          serials: { lines: [{ variantId: phone, add: sn('SN-001', 'SN-002') }] }
        })
      )
      expect(error.message).toMatch(/3 devices need 3 serial numbers, but 2 were given/)
      expect(error.details).toEqual([
        expect.objectContaining({ path: `serials.lines.${phone}.entries` })
      ])
      expect(count('stock_adjustments')).toBe(0)
      expect(count('serial_units')).toBe(0)
    })

    it('refuses a serial that is already in StorePro, naming the device', async () => {
      addPhones('SN-001')
      const error = await rejection(() => addPhones('SN-001'))
      expect(error.message).toMatch(/SN-001 is already in StorePro: Phone X, in stock/)
      expect(onHand(phone)).toBe(1000)
      expect(count('stock_adjustments')).toBe(1)
    })

    it('refuses serial numbers for an item that does not track them', async () => {
      const error = await rejection(() =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'opening_stock',
          notes: null,
          items: [{ variantId: cable, quantityDeltaMilli: 1000 }],
          serials: { lines: [{ variantId: cable, add: sn('SN-001') }] }
        })
      )
      expect(error.message).toBe('USB Cable does not track serial numbers')
      expect(count('stock_adjustments')).toBe(0)
    })

    it('leaves a plain item exactly as before', () => {
      const created = bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: cable, quantityDeltaMilli: 5000 }]
      })
      expect(created.items[0]!.onHandAfterMilli).toBe(5000)
      expect(count('serial_units')).toBe(0)
    })

    it('makes a placeholder for a unit with no serial, with a reason', async () => {
      const make = (reason?: string) =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'opening_stock',
          notes: null,
          items: [{ variantId: phone, quantityDeltaMilli: 1000 }],
          serials: {
            lines: [{ variantId: phone, add: [{ serialPrimary: null }] }],
            ...(reason ? { placeholderReason: reason } : {})
          }
        })
      const missing = await rejection(() => make())
      expect(missing.message).toMatch(/reason/)
      make('Boxes had no list')
      expect(bed.serialService.find(bed.actor(), 'PENDING-SERIAL-1')).toHaveLength(1)
      expect(parity()).toEqual([])
    })
  })

  describe('removing stock', () => {
    beforeEach(() => {
      addPhones('SN-001', 'SN-002', 'SN-003')
    })

    it('names the devices that go: they are written off and stock follows', () => {
      const created = bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'damage',
        notes: 'Dropped',
        items: [{ variantId: phone, quantityDeltaMilli: -2000 }],
        serials: { lines: [{ variantId: phone, remove: ['sn-001', 'SN-003'] }] }
      })
      expect(created.items[0]!.onHandAfterMilli).toBe(1000)
      expect(statusOf('SN-001')).toBe('WRITTEN_OFF')
      expect(statusOf('SN-003')).toBe('WRITTEN_OFF')
      expect(statusOf('SN-002')).toBe('IN_STOCK')
      const [gone] = bed.serialService.find(bed.actor(), 'SN-001')
      expect(
        bed.serialService.history(bed.actor(), gone!.serialUnitId).map((h) => h.eventType)
      ).toEqual(['ADJUSTED_IN', 'ADJUSTED_OUT'])
      expect(parity()).toEqual([])
      const entry = bed
        .audit()
        .filter((e) => e.action === 'stock.adjusted')
        .pop()!
      expect(JSON.parse(entry.details!).devices).toEqual([
        { item: 'Phone X', direction: 'out', count: 2, serials: ['SN-001', 'SN-003'] }
      ])
    })

    it('is refused without naming the devices, and nothing changes', async () => {
      const error = await rejection(() =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'theft_loss',
          notes: null,
          items: [{ variantId: phone, quantityDeltaMilli: -1000 }]
        })
      )
      expect(error.message).toBe('Phone X: name the 1 device going out')
      expect(onHand(phone)).toBe(3000)
      expect(count('stock_adjustments')).toBe(1)
    })

    it.each([
      ['the wrong number', ['SN-001'], -2000, /2 devices go out, but 1 was named/],
      ['a device twice', ['SN-001', 'SN-001'], -2000, /SN-001 is named twice/],
      ['an unknown device', ['SN-999'], -1000, /SN-999 is not a device of Phone X/]
    ])('refuses %s', async (_name, remove, delta, message) => {
      const error = await rejection(() =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'damage',
          notes: null,
          items: [{ variantId: phone, quantityDeltaMilli: delta }],
          serials: { lines: [{ variantId: phone, remove }] }
        })
      )
      expect(error.message).toMatch(message)
      expect(onHand(phone)).toBe(3000)
      expect(parity()).toEqual([])
    })

    it('refuses a device that is no longer in stock', async () => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'damage',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: -1000 }],
        serials: { lines: [{ variantId: phone, remove: ['SN-001'] }] }
      })
      const error = await rejection(() =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'damage',
          notes: null,
          items: [{ variantId: phone, quantityDeltaMilli: -1000 }],
          serials: { lines: [{ variantId: phone, remove: ['SN-001'] }] }
        })
      )
      expect(error.message).toMatch(/SN-001 is not in stock: written off/)
      expect(onHand(phone)).toBe(2000)
    })

    it('does not take stock out through a device of another product', async () => {
      const other = bed.productService.create(bed.actor(), {
        name: 'Tablet',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku: 'TAB', unitCode: 'pcs' })]
      })
      bed.serialService.setTracking(bed.actor(), {
        productId: other.productId,
        tracksSerials: true,
        warrantyMonths: 0
      })
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: other.variants[0]!.variantId, quantityDeltaMilli: 1000 }],
        serials: { lines: [{ variantId: other.variants[0]!.variantId, add: sn('TAB-1') }] }
      })
      const error = await rejection(() =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'damage',
          notes: null,
          items: [{ variantId: phone, quantityDeltaMilli: -1000 }],
          serials: { lines: [{ variantId: phone, remove: ['TAB-1'] }] }
        })
      )
      expect(error.message).toMatch(/TAB-1 belongs to a different item: Tablet/)
    })
  })

  describe('count corrections', () => {
    beforeEach(() => {
      addPhones('SN-001', 'SN-002', 'SN-003')
    })

    it('takes the missing devices out, by name', () => {
      const created = bed.inventoryService.reconcile(bed.actor(), {
        notes: null,
        items: [{ variantId: phone, countedMilli: 2000 }],
        serials: { lines: [{ variantId: phone, remove: ['SN-002'] }] }
      })
      expect(created!.reasonCode).toBe('count_correction')
      expect(statusOf('SN-002')).toBe('WRITTEN_OFF')
      expect(onHand(phone)).toBe(2000)
      expect(parity()).toEqual([])
    })

    it('brings in the devices found, with their serial numbers', () => {
      bed.inventoryService.reconcile(bed.actor(), {
        notes: null,
        items: [{ variantId: phone, countedMilli: 4000 }],
        serials: { lines: [{ variantId: phone, add: sn('SN-004') }] }
      })
      expect(statusOf('SN-004')).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(4000)
      expect(parity()).toEqual([])
    })

    it('is refused without the devices, and saves nothing', async () => {
      const before = count('stock_adjustments')
      const error = await rejection(() =>
        bed.inventoryService.reconcile(bed.actor(), {
          notes: null,
          items: [{ variantId: phone, countedMilli: 2000 }]
        })
      )
      expect(error.message).toBe('Phone X: name the 1 device going out')
      expect(count('stock_adjustments')).toBe(before)
      expect(onHand(phone)).toBe(3000)
    })

    it('needs nothing when the count matches', () => {
      expect(
        bed.inventoryService.reconcile(bed.actor(), {
          notes: null,
          items: [{ variantId: phone, countedMilli: 3000 }]
        })
      ).toBeNull()
    })
  })

  describe('with the module off', () => {
    it('refuses serial numbers and changes nothing', async () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const error = await rejection(() =>
        bed.inventoryService.adjust(bed.actor(), {
          reasonCode: 'opening_stock',
          notes: null,
          items: [{ variantId: cable, quantityDeltaMilli: 1000 }],
          serials: { lines: [{ variantId: cable, add: sn('SN-001') }] }
        })
      )
      expect(error.code).toBe('MODULE_DISABLED')
      expect(count('stock_adjustments')).toBe(0)
    })

    it('adjusts plain stock as before', () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: cable, quantityDeltaMilli: 2000 }]
      })
      expect(onHand(cable)).toBe(2000)
    })
  })

  describe('Enable serial tracking for a product that has stock', () => {
    beforeEach(() => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: legacy, quantityDeltaMilli: 3000 }]
      })
    })
    const enable = (entries: { serialPrimary: string | null }[], extra = {}) =>
      bed.serialStockService.enableTracking(bed.actor(), {
        productId: legacyProduct,
        warrantyMonths: 24,
        lines: [{ variantId: legacy, entries }],
        ...extra
      })

    it('counts out, switches on and counts in, with a device for every unit', () => {
      const settings = enable(sn('R-1', 'R-2', 'R-3'))
      expect(settings.tracksSerials).toBe(true)
      expect(settings.warrantyMonths).toBe(24)
      expect(onHand(legacy)).toBe(3000)
      expect(count('serial_units')).toBe(3)
      expect(parity()).toEqual([])
      // The history honestly shows the count out and the count in.
      const reasons = getDb().all<{ r: string; d: number }>(
        `SELECT a.adjustment_reason_code AS r, i.quantity_delta_milli AS d
         FROM stock_adjustments a JOIN stock_adjustment_items i USING (stock_adjustment_id)
         WHERE i.variant_id = ${legacy} ORDER BY a.stock_adjustment_id`
      )
      expect(reasons).toEqual([
        { r: 'opening_stock', d: 3000 },
        { r: 'other', d: -3000 },
        { r: 'opening_stock', d: 3000 }
      ])
      expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
    })

    it('makes the number of serials entered the new stock, when it differs', () => {
      enable(sn('R-1', 'R-2'))
      expect(onHand(legacy)).toBe(2000)
      expect(parity()).toEqual([])
    })

    it('saves nothing at all when a serial is refused: stock and tracking stay as they were', async () => {
      enable(sn('R-1'))
      // A second product cannot reuse R-1 only within its own product, so use an IMEI instead.
      const before = {
        adjustments: count('stock_adjustments'),
        devices: count('serial_units')
      }
      const second = bed.productService.create(bed.actor(), {
        name: 'Old TV',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku: 'TV', unitCode: 'pcs' })]
      })
      const tv = second.variants[0]!.variantId
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: tv, quantityDeltaMilli: 2000 }]
      })
      const adjustmentsBefore = count('stock_adjustments')
      const error = await rejection(() =>
        bed.serialStockService.enableTracking(bed.actor(), {
          productId: second.productId,
          warrantyMonths: 0,
          lines: [{ variantId: tv, entries: sn('TV-1', 'TV-1') }]
        })
      )
      expect(error.message).toMatch(/TV-1 is entered twice/)
      expect(onHand(tv)).toBe(2000)
      expect(bed.serialService.getSettings(bed.actor(), second.productId).tracksSerials).toBe(false)
      expect(count('stock_adjustments')).toBe(adjustmentsBefore)
      expect(count('serial_units')).toBe(before.devices)
      expect(before.adjustments).toBeGreaterThan(0)
    })

    it('needs serials for every unit it counts out', async () => {
      const error = await rejection(() => enable([]))
      expect(error.message).toBe(
        'Old Radio: enter the serial number of each of the 3 devices in stock'
      )
      expect(onHand(legacy)).toBe(3000)
      expect(bed.serialService.getSettings(bed.actor(), legacyProduct).tracksSerials).toBe(false)
    })

    it('is refused for a product with negative stock', async () => {
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'damage',
        notes: null,
        items: [{ variantId: legacy, quantityDeltaMilli: -3000 }]
      })
      getDb().run(
        `INSERT INTO stock_adjustments (adjustment_number, adjustment_reason_code, adjusted_at, adjusted_by_user_id)
         VALUES ('SA-NEG', 'other', 1, 1)`
      )
      const id = getDb().get<{ id: number }>(
        'SELECT max(stock_adjustment_id) AS id FROM stock_adjustments'
      )!.id
      getDb().run(
        `INSERT INTO stock_adjustment_items (stock_adjustment_id, variant_id, quantity_delta_milli)
         VALUES (?, ?, -1000)`,
        [id, legacy]
      )
      const error = await rejection(() => enable(sn('R-1')))
      expect(error.message).toMatch(/negative stock/)
    })

    it('is refused for a product that already tracks serial numbers', async () => {
      const error = await rejection(() =>
        bed.serialStockService.enableTracking(bed.actor(), {
          productId: phoneProduct,
          warrantyMonths: 0,
          lines: []
        })
      )
      expect(error.message).toMatch(/already tracks serial numbers/)
    })

    it('needs the stock.adjust permission as well', async () => {
      await bed.signInAs('cashier')
      const error = await rejection(() => enable(sn('R-1', 'R-2', 'R-3')))
      expect(error.code).toBe('FORBIDDEN')
    })
  })

  describe('CSV import of serial numbers', () => {
    const csv = (...lines: string[]) => ['sku,serial_primary,serial_secondary', ...lines].join('\n')
    const preview = (text: string) =>
      bed.serialStockService.previewImport(bed.actor(), { csv: text })
    const commit = (text: string, confirmImeiWarnings?: boolean) =>
      bed.serialStockService.commitImport(bed.actor(), {
        csv: text,
        ...(confirmImeiWarnings === undefined ? {} : { confirmImeiWarnings })
      })

    it('brings every device in as one opening-stock adjustment', () => {
      const text = csv(`PHONE-X,SN-001,`, `PHONE-X,${IMEI_OK},356938035643809`, 'PHONE-X,SN-003,')
      const shown = preview(text)
      expect(shown).toMatchObject({
        rowCount: 3,
        deviceCount: 3,
        products: [{ name: 'Phone X', count: 3 }],
        errors: [],
        warnings: [],
        canImport: true
      })
      expect(count('serial_units')).toBe(0)

      const result = commit(text)
      expect(result.deviceCount).toBe(3)
      expect(count('stock_adjustments')).toBe(1)
      expect(onHand(phone)).toBe(3000)
      expect(parity()).toEqual([])
      const [dual] = bed.serialService.find(bed.actor(), '356938035643809')
      expect(dual).toMatchObject({ serialPrimary: IMEI_OK, serialSecondary: '356938035643809' })
    })

    it('finds the product by barcode, ignores the case of a SKU, and reads other header names', () => {
      getDb().run('INSERT INTO barcodes (barcode, variant_id, created_at) VALUES (?, ?, 1)', [
        '8901234567890',
        phone
      ])
      const shown = preview('Product,Serial Number\n8901234567890,SN-1\nphone-x,SN-2')
      expect(shown.errors).toEqual([])
      expect(shown).toMatchObject({ deviceCount: 2, canImport: true })
    })

    it('lists every problem with its row, and imports nothing', async () => {
      addPhones('SN-001')
      const text = csv(
        'PHONE-X,SN-001,', // already in StorePro
        'PHONE-X,SN-010,',
        'PHONE-X,SN-010,', // twice in the file
        'NOPE,SN-011,', // unknown product
        'CABLE,SN-012,', // product does not track serials
        'PHONE-X,,', // empty serial
        `PHONE-X,SN-013,${IMEI_OK}` // second IMEI needs a first that is an IMEI
      )
      const shown = preview(text)
      expect(shown.canImport).toBe(false)
      expect(shown.deviceCount).toBe(0)
      expect(shown.errors.map((e) => [e.rowNumber, e.message])).toEqual([
        [2, 'SN-001 is already in StorePro: Phone X, in stock'],
        [4, 'SN-010 is also on row 3'],
        [5, 'No product has the SKU or barcode NOPE'],
        [6, 'USB Cable does not track serial numbers'],
        [7, expect.stringMatching(/serial number is empty/)],
        [8, 'A second IMEI needs a 15-digit IMEI as the first']
      ])
      const before = count('stock_adjustments')
      const error = await rejection(() => commit(text))
      expect(error.code).toBe('VALIDATION_FAILED')
      expect(error.message).toMatch(/6 problems. Nothing was imported/)
      expect(count('stock_adjustments')).toBe(before)
      expect(count('serial_units')).toBe(1)
    })

    it('warns about an IMEI that fails the check digit, and needs a confirmation', async () => {
      const text = csv(`PHONE-X,${IMEI_BAD},`, `PHONE-X,${IMEI_OK},`)
      const shown = preview(text)
      expect(shown.canImport).toBe(true)
      expect(shown.warnings).toEqual([
        { rowNumber: 2, message: `${IMEI_BAD} does not pass the IMEI check digit test` }
      ])
      const error = await rejection(() => commit(text))
      expect(error.code).toBe('CONFLICT')
      expect(error.details).toMatchObject({ requiresConfirmation: true })
      expect(count('serial_units')).toBe(0)
      expect(commit(text, true).deviceCount).toBe(2)
    })

    it('refuses a file without the right columns', () => {
      const shown = preview('name,colour\nPhone,red')
      expect(shown.canImport).toBe(false)
      expect(shown.errors[0]!.message).toMatch(/must name the columns/)
    })

    it('refuses an empty file', async () => {
      expect(preview(csv()).canImport).toBe(false)
      const error = await rejection(() => commit(csv()))
      expect(error.message).toMatch(/no devices/)
    })

    it('needs the data.import permission, and the module on', async () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      expect((await rejection(() => preview(csv('PHONE-X,SN-1,')))).code).toBe('MODULE_DISABLED')
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
      await bed.signInAs('cashier')
      expect((await rejection(() => preview(csv('PHONE-X,SN-1,')))).code).toBe('FORBIDDEN')
    })
  })
})
