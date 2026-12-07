import { beforeEach, describe, expect, it } from 'vitest'
import {
  insertAdjustment,
  insertGoodsReceipt,
  insertProduct,
  insertSupplier,
  insertTaxClass,
  insertUser
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'
import { AUDIT_SERIAL_LIMIT, serialAuditSummary } from './serialService'

/**
 * M25-02: bringing devices in, finding a device, its history and status, and the
 * validation of serial and IMEI numbers (docs/electronics.md §2.1, §6, §7).
 */
describe('SerialService (M25-02)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let phone: { productId: number; variantId: number }
  let tablet: { productId: number; variantId: number }
  let cable: { productId: number; variantId: number }
  let receipts = 0
  let adjustments = 0

  const IMEI_A = '356938035643809'
  const IMEI_B = '490154203237518'
  const IMEI_BAD = '356938035643808' // fails the check digit

  /** A posted receipt of `quantity` units; returns the id of its one line. */
  const receiptLine = (variantId: number, quantity: number): number => {
    insertGoodsReceipt(getDb(), {
      receiptNumber: `GRN${String(++receipts).padStart(6, '0')}`,
      supplierId,
      userId: bed.actor().userId,
      lines: [{ variantId, quantityMilli: quantity * 1000, unitCostMinor: 8_000_00 }]
    })
    return getDb().get<{ id: number }>(
      'SELECT max(goods_receipt_item_id) AS id FROM goods_receipt_items'
    )!.id
  }

  const receive = (
    variantId: number,
    entries: { serialPrimary: string | null; serialSecondary?: string | null }[],
    extra: { placeholderReason?: string; confirmImeiWarnings?: boolean } = {}
  ) =>
    bed.serialService.addDevices(bed.actor(), {
      source: { kind: 'receipt', goodsReceiptItemId: receiptLine(variantId, entries.length) },
      entries,
      ...extra
    })

  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const auditActions = (): string[] => bed.audit().map((e) => e.action)

  beforeEach(async () => {
    receipts = 0
    adjustments = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const db = getDb()
    supplierId = insertSupplier(db, 'Sri Balaji Traders')
    const taxClassId = insertTaxClass(db, 'Test 18%', 1800)
    const make = (name: string, sku: string, tracks: boolean) => {
      const { productId, variantIds } = insertProduct(db, {
        name,
        taxClassId,
        variants: [{ sku, priceMinor: 10_000_00 }]
      })
      if (tracks) {
        db.run(
          'INSERT INTO serial_settings (product_id, tracks_serials, warranty_months) VALUES (?, 1, 12)',
          [productId]
        )
      }
      return { productId, variantId: variantIds[0]! }
    }
    phone = make('Phone X', 'PHONE-X', true)
    tablet = make('Tablet Y', 'TABLET-Y', true)
    cable = make('Cable', 'CABLE', false)
  })

  describe('bringing devices in on a goods receipt', () => {
    it('saves one device and one RECEIVED entry for each serial, in stock', () => {
      const devices = receive(phone.variantId, [
        { serialPrimary: 'sn-001' },
        { serialPrimary: 'SN-002' }
      ])
      expect(devices.map((d) => [d.serialPrimary, d.status, d.isPlaceholder])).toEqual([
        ['SN-001', 'IN_STOCK', false],
        ['SN-002', 'IN_STOCK', false]
      ])
      expect(count('serial_units')).toBe(2)
      expect(getDb().all('SELECT event_type FROM serial_events')).toEqual([
        { event_type: 'RECEIVED' },
        { event_type: 'RECEIVED' }
      ])
      // Stock and devices agree
      expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    })

    it('shows the receipt in the device history', () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      const history = bed.serialService.history(bed.actor(), device!.serialUnitId)
      expect(history).toHaveLength(1)
      expect(history[0]).toMatchObject({
        eventType: 'RECEIVED',
        byUserName: 'Ravi Kumar',
        document: { type: 'goods_receipt', number: 'GRN000001' },
        reason: null
      })
    })

    it('needs one serial for every unit on the line', async () => {
      const line = receiptLine(phone.variantId, 3)
      const error = await rejection(() =>
        bed.serialService.addDevices(bed.actor(), {
          source: { kind: 'receipt', goodsReceiptItemId: line },
          entries: [{ serialPrimary: 'SN-001' }, { serialPrimary: 'SN-002' }]
        })
      )
      expect(error.message).toMatch(/3 devices need 3 serial numbers, but 2 were given/)
      expect(count('serial_units')).toBe(0)
    })

    it('refuses the same line twice', async () => {
      const line = receiptLine(phone.variantId, 1)
      const input = {
        source: { kind: 'receipt' as const, goodsReceiptItemId: line },
        entries: [{ serialPrimary: 'SN-001' }]
      }
      bed.serialService.addDevices(bed.actor(), input)
      const error = await rejection(() =>
        bed.serialService.addDevices(bed.actor(), {
          ...input,
          entries: [{ serialPrimary: 'SN-002' }]
        })
      )
      expect(error.message).toMatch(/already saved for this line/)
      expect(count('serial_units')).toBe(1)
    })

    it('refuses a blank serial, a bad shape and a space inside', async () => {
      for (const bad of ['  ', 'AB', 'SN 001', 'SN#1', 'PENDING-SERIAL-5']) {
        const error = await rejection(() => receive(phone.variantId, [{ serialPrimary: bad }]))
        // A blank one is a "no serial" request, which a manager needs a reason for
        expect(['VALIDATION_FAILED']).toContain(error.code)
      }
      expect(count('serial_units')).toBe(0)
    })

    it('refuses a product that does not track serial numbers', async () => {
      const error = await rejection(() => receive(cable.variantId, [{ serialPrimary: 'SN-001' }]))
      expect(error.code).toBe('CONFLICT')
      expect(error.message).toMatch(/does not track serial numbers/)
    })

    it('refuses while the Electronics module is off, and changes nothing', async () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const error = await rejection(() => receive(phone.variantId, [{ serialPrimary: 'SN-001' }]))
      expect(error.code).toBe('MODULE_DISABLED')
      expect(count('serial_units')).toBe(0)
    })

    it('saves nothing if one serial of several is wrong', async () => {
      const line = receiptLine(phone.variantId, 3)
      const error = await rejection(() =>
        bed.serialService.addDevices(bed.actor(), {
          source: { kind: 'receipt', goodsReceiptItemId: line },
          entries: [
            { serialPrimary: 'SN-001' },
            { serialPrimary: 'SN-002' },
            { serialPrimary: 'X' }
          ]
        })
      )
      expect(error.code).toBe('VALIDATION_FAILED')
      expect(count('serial_units')).toBe(0)
      expect(count('serial_events')).toBe(0)
    })
  })

  describe('duplicates', () => {
    it('refuses a serial entered twice in the list, naming the rows', async () => {
      const error = await rejection(() =>
        receive(phone.variantId, [{ serialPrimary: 'SN-001' }, { serialPrimary: 'sn-001' }])
      )
      expect(error.message).toBe('SN-001 is entered twice (rows 1 and 2)')
    })

    it('refuses an IMEI entered in both slots of two rows', async () => {
      const error = await rejection(() =>
        receive(phone.variantId, [
          { serialPrimary: IMEI_A, serialSecondary: IMEI_B },
          { serialPrimary: IMEI_B }
        ])
      )
      expect(error.message).toMatch(/entered twice/)
    })

    it('names the existing device and where it is', async () => {
      receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      const error = await rejection(() => receive(phone.variantId, [{ serialPrimary: 'SN-001' }]))
      expect(error.message).toBe('SN-001 is already in StorePro: Phone X, in stock')
      expect(count('serial_units')).toBe(1)
    })

    it('allows the same ordinary serial on another product', () => {
      receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      expect(() => receive(tablet.variantId, [{ serialPrimary: 'SN-001' }])).not.toThrow()
    })

    it('keeps an IMEI unique across the store, and finds it in the second slot too', async () => {
      receive(phone.variantId, [{ serialPrimary: IMEI_A, serialSecondary: IMEI_B }])
      for (const taken of [IMEI_A, IMEI_B]) {
        const error = await rejection(() => receive(tablet.variantId, [{ serialPrimary: taken }]))
        expect(error.message).toMatch(/already in StorePro: Phone X, in stock/)
      }
      const error = await rejection(() =>
        receive(tablet.variantId, [{ serialPrimary: '356938035643817', serialSecondary: IMEI_B }])
      )
      expect(error.message).toMatch(new RegExp(`${IMEI_B} is already in StorePro`))
    })

    it('keeps a written-off device’s serial reserved', async () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      insertAdjustment(getDb(), {
        adjustmentNumber: 'ADJ000001',
        reasonCode: 'damage',
        userId: bed.actor().userId,
        lines: [{ variantId: phone.variantId, quantityDeltaMilli: -1000 }]
      })
      const itemId = getDb().get<{ id: number }>(
        'SELECT max(stock_adjustment_item_id) AS id FROM stock_adjustment_items'
      )!.id
      getDb().run(
        `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, stock_adjustment_item_id)
         VALUES (?, 'ADJUSTED_OUT', 1, ?, ?)`,
        [device!.serialUnitId, bed.actor().userId, itemId]
      )
      expect(bed.serialService.get(bed.actor(), device!.serialUnitId).status).toBe('WRITTEN_OFF')
      const error = await rejection(() => receive(phone.variantId, [{ serialPrimary: 'SN-001' }]))
      expect(error.message).toBe('SN-001 is already in StorePro: Phone X, written off')
    })
  })

  describe('IMEI numbers', () => {
    it('stores a typed IMEI as 15 digits', () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: '35-693803-564380-9' }])
      expect(device!.serialPrimary).toBe(IMEI_A)
    })

    it('warns about a failed check digit and goes on only when confirmed', async () => {
      const error = await rejection(() => receive(phone.variantId, [{ serialPrimary: IMEI_BAD }]))
      expect(error.code).toBe('CONFLICT')
      expect(error.details).toMatchObject({ requiresConfirmation: true })
      expect(count('serial_units')).toBe(0)

      const [device] = receive(phone.variantId, [{ serialPrimary: IMEI_BAD }], {
        confirmImeiWarnings: true
      })
      expect(device!.serialPrimary).toBe(IMEI_BAD)
      expect(auditActions()).toContain('serial.imei_warning_confirmed')
    })

    it('takes a Dual-SIM phone as one device found by either IMEI', () => {
      const [device] = receive(phone.variantId, [
        { serialPrimary: IMEI_A, serialSecondary: IMEI_B }
      ])
      expect(device!.serialSecondary).toBe(IMEI_B)
      expect(count('serial_units')).toBe(1)
      for (const typed of [IMEI_A, IMEI_B, '49 0154 2032 37518']) {
        expect(bed.serialService.find(bed.actor(), typed).map((d) => d.serialUnitId)).toEqual([
          device!.serialUnitId
        ])
      }
    })

    it('refuses a second IMEI on a device whose first is not an IMEI', async () => {
      const error = await rejection(() =>
        receive(phone.variantId, [{ serialPrimary: 'SN-001', serialSecondary: IMEI_B }])
      )
      expect(error.code).toBe('VALIDATION_FAILED')
    })
  })

  describe('devices with no serial number', () => {
    it('is refused for a role without serial.override', async () => {
      await bed.signInAs('cashier')
      const error = await rejection(() =>
        receive(phone.variantId, [{ serialPrimary: null }], { placeholderReason: 'no list' })
      )
      expect(error.code).toBe('FORBIDDEN')
      expect(count('serial_units')).toBe(0)
    })

    it('needs a reason', async () => {
      const error = await rejection(() => receive(phone.variantId, [{ serialPrimary: null }]))
      expect(error.code).toBe('VALIDATION_FAILED')
      expect(error.message).toMatch(/reason/)
    })

    it('makes a placeholder, in stock, with the reason kept and audited', () => {
      const devices = receive(
        phone.variantId,
        [{ serialPrimary: 'SN-001' }, { serialPrimary: null }, { serialPrimary: '  ' }],
        { placeholderReason: 'Supplier sent no serial list' }
      )
      const placeholders = devices.filter((d) => d.isPlaceholder)
      expect(placeholders.map((d) => d.serialPrimary)).toEqual([
        `PENDING-SERIAL-${placeholders[0]!.serialUnitId}`,
        `PENDING-SERIAL-${placeholders[1]!.serialUnitId}`
      ])
      expect(devices.every((d) => d.status === 'IN_STOCK')).toBe(true)
      expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])

      const history = bed.serialService.history(bed.actor(), placeholders[0]!.serialUnitId)
      expect(history[0]!.reason).toBe('Supplier sent no serial list')
      // The real device keeps no reason
      expect(bed.serialService.history(bed.actor(), devices[0]!.serialUnitId)[0]!.reason).toBeNull()

      expect(auditActions()).toEqual(
        expect.arrayContaining(['serial.placeholder_created', 'serial.override_used'])
      )
    })

    it('records who approved it when a manager approved a cashier’s request', () => {
      const approver = { userId: insertUser(getDb(), 'mgr1', 'manager'), displayName: 'Mgr' }
      const cashierLike = {
        ...bed.actor(),
        override: { permission: 'serial.override' as const, approvedBy: approver }
      }
      const line = receiptLine(phone.variantId, 1)
      bed.serialService.addDevices(cashierLike, {
        source: { kind: 'receipt', goodsReceiptItemId: line },
        entries: [{ serialPrimary: null }],
        placeholderReason: 'No box serial'
      })
      expect(
        getDb().get<{ approved_by_user_id: number }>(
          'SELECT approved_by_user_id FROM serial_events'
        )
      ).toEqual({ approved_by_user_id: approver.userId })
    })

    it('refuses an IMEI on a device with no serial', async () => {
      const error = await rejection(() =>
        receive(phone.variantId, [{ serialPrimary: null, serialSecondary: IMEI_A }], {
          placeholderReason: 'x'
        })
      )
      expect(error.code).toBe('VALIDATION_FAILED')
    })
  })

  describe('on a stock adjustment', () => {
    const adjustmentLine = (variantId: number, deltaMilli: number): number => {
      insertAdjustment(getDb(), {
        adjustmentNumber: `ADJ${String(++adjustments).padStart(6, '0')}`,
        reasonCode: 'opening_stock',
        userId: bed.actor().userId,
        lines: [{ variantId, quantityDeltaMilli: deltaMilli }]
      })
      return getDb().get<{ id: number }>(
        'SELECT max(stock_adjustment_item_id) AS id FROM stock_adjustment_items'
      )!.id
    }

    it('records ADJUSTED_IN for opening stock', () => {
      const devices = bed.serialService.addDevices(bed.actor(), {
        source: {
          kind: 'adjustment',
          stockAdjustmentItemId: adjustmentLine(phone.variantId, 2000)
        },
        entries: [{ serialPrimary: 'SN-001' }, { serialPrimary: 'SN-002' }]
      })
      expect(devices).toHaveLength(2)
      expect(getDb().all('SELECT DISTINCT event_type FROM serial_events')).toEqual([
        { event_type: 'ADJUSTED_IN' }
      ])
      expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
      expect(bed.serialService.history(bed.actor(), devices[0]!.serialUnitId)[0]!.document).toEqual(
        { type: 'stock_adjustment', number: 'ADJ000001' }
      )
    })

    it('refuses a line that removes stock', async () => {
      const error = await rejection(() =>
        bed.serialService.addDevices(bed.actor(), {
          source: {
            kind: 'adjustment',
            stockAdjustmentItemId: adjustmentLine(phone.variantId, -1000)
          },
          entries: [{ serialPrimary: 'SN-001' }]
        })
      )
      expect(error.code).toBe('CONFLICT')
      expect(count('serial_units')).toBe(0)
    })
  })

  describe('finding a device', () => {
    it('cleans what was typed, and finds nothing for an unknown or empty value', () => {
      receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      expect(bed.serialService.find(bed.actor(), '  sn-001 ').map((d) => d.serialPrimary)).toEqual([
        'SN-001'
      ])
      expect(bed.serialService.find(bed.actor(), 'SN-999')).toEqual([])
      expect(bed.serialService.find(bed.actor(), '   ')).toEqual([])
      expect(bed.serialService.find(bed.actor(), 'bad value')).toEqual([])
    })

    it('finds every product that has the same ordinary serial', () => {
      receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      receive(tablet.variantId, [{ serialPrimary: 'SN-001' }])
      expect(bed.serialService.find(bed.actor(), 'SN-001').map((d) => d.productName)).toEqual([
        'Phone X',
        'Tablet Y'
      ])
    })

    it('finds a placeholder by its PENDING-SERIAL number', () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: null }], {
        placeholderReason: 'x'
      })
      expect(
        bed.serialService.find(bed.actor(), device!.serialPrimary.toLowerCase())[0]!.serialUnitId
      ).toBe(device!.serialUnitId)
    })

    it('says a device is not found, by id', async () => {
      const error = await rejection(() => bed.serialService.get(bed.actor(), 999))
      expect(error.code).toBe('NOT_FOUND')
    })

    it('needs permission to view stock and the module on', async () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      expect((await rejection(() => bed.serialService.find(bed.actor(), 'SN-001'))).code).toBe(
        'MODULE_DISABLED'
      )
    })
  })

  describe('switching tracking on a product (M25-03)', () => {
    let plain: { productId: number; variantId: number }
    const setTracking = (productId: number, tracksSerials: boolean, warrantyMonths = 12) =>
      bed.serialService.setTracking(bed.actor(), { productId, tracksSerials, warrantyMonths })

    beforeEach(() => {
      const db = getDb()
      const { productId, variantIds } = insertProduct(db, {
        name: 'Charger',
        taxClassId: db.get<{ id: number }>('SELECT tax_class_id AS id FROM tax_classes LIMIT 1')!
          .id,
        variants: [{ sku: 'CHARGER', priceMinor: 500_00 }]
      })
      plain = { productId, variantId: variantIds[0]! }
    })

    it('switches on at zero stock, with the warranty, and audits the change', () => {
      const settings = setTracking(plain.productId, true, 24)
      expect(settings).toMatchObject({
        tracksSerials: true,
        warrantyMonths: 24,
        cannotEnableReason: null
      })
      const entry = bed
        .audit()
        .filter((e) => e.action === 'product.updated')
        .at(-1)!
      expect(JSON.parse(entry.details!).changes).toEqual({
        tracksSerials: { from: 'no', to: 'yes' },
        warrantyMonths: { from: 0, to: 24 }
      })
    })

    it('changes only the warranty months without a fuss, and does nothing when nothing changed', () => {
      setTracking(plain.productId, true, 12)
      const before = bed.audit().length
      setTracking(plain.productId, true, 12)
      expect(bed.audit()).toHaveLength(before)
      expect(setTracking(plain.productId, true, 6).warrantyMonths).toBe(6)
    })

    it('refuses to switch on while there is stock, and points to the Enable serial tracking flow', async () => {
      insertGoodsReceipt(getDb(), {
        receiptNumber: 'GRN-PLAIN',
        supplierId,
        userId: bed.actor().userId,
        lines: [{ variantId: plain.variantId, quantityMilli: 5000, unitCostMinor: 100_00 }]
      })
      const settings = bed.serialService.getSettings(bed.actor(), plain.productId)
      expect(settings).toMatchObject({ tracksSerials: false, needsEnableFlow: true })
      expect(settings.cannotEnableReason).toMatch(/5 in stock.*Enable serial tracking/)
      const error = await rejection(() => setTracking(plain.productId, true))
      expect(error.code).toBe('CONFLICT')
      expect(error.details).toMatchObject({ needsEnableFlow: true })
      expect(
        getDb().get('SELECT count(*) AS n FROM serial_settings WHERE product_id = ?', [
          plain.productId
        ])
      ).toEqual({ n: 0 })
    })

    it('refuses negative stock, a product that does not track stock, and a unit with fractions', async () => {
      insertAdjustment(getDb(), {
        adjustmentNumber: 'ADJ-NEG',
        reasonCode: 'damage',
        userId: bed.actor().userId,
        lines: [{ variantId: plain.variantId, quantityDeltaMilli: -1000 }]
      })
      expect((await rejection(() => setTracking(plain.productId, true))).message).toMatch(
        /negative stock/
      )

      const db = getDb()
      const taxClassId = db.get<{ id: number }>(
        'SELECT tax_class_id AS id FROM tax_classes LIMIT 1'
      )!.id
      const noStock = insertProduct(db, {
        name: 'Service fee',
        taxClassId,
        tracksInventory: false,
        variants: [{ sku: 'FEE', priceMinor: 100 }]
      })
      expect((await rejection(() => setTracking(noStock.productId, true))).message).toMatch(
        /does not track stock/
      )

      const loose = insertProduct(db, {
        name: 'Loose wire',
        taxClassId,
        variants: [{ sku: 'WIRE', priceMinor: 100, unitCode: 'kg' }]
      })
      expect((await rejection(() => setTracking(loose.productId, true))).message).toMatch(
        /allows fractions/
      )
    })

    it('refuses to switch off while a device is in stock, and allows it once none is', async () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      const error = await rejection(() => setTracking(phone.productId, false))
      expect(error.message).toMatch(/still has devices in stock/)

      // Sold: nothing in stock or faulty, so tracking can go off
      const sale = getDb()
      sale.run(
        `INSERT INTO sales (invoice_number, checkout_key, completed_at, cashier_user_id, prices_include_tax, round_off_minor)
         VALUES ('INV000001', 'k', 1, ?, 1, 0)`,
        [bed.actor().userId]
      )
      const saleItemId = sale.run(
        `INSERT INTO sale_items (sale_id, line_number, variant_id, description, unit_code, quantity_milli, unit_price_minor)
         VALUES (1, 1, ?, 'Phone X', 'pcs', 1000, 100)`,
        [phone.variantId]
      ).lastInsertRowid
      sale.run(
        `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id, sale_item_id)
         VALUES (?, 'SOLD', 2, ?, ?)`,
        [device!.serialUnitId, bed.actor().userId, saleItemId]
      )
      expect(setTracking(phone.productId, false).tracksSerials).toBe(false)
    })

    it('checks the warranty is 0 to 120 whole months', async () => {
      for (const bad of [-1, 121, 1.5]) {
        expect((await rejection(() => setTracking(plain.productId, true, bad))).code).toBe(
          'VALIDATION_FAILED'
        )
      }
    })

    it('needs product.manage, and the module on', async () => {
      await bed.signInAs('cashier')
      expect((await rejection(() => setTracking(plain.productId, true))).code).toBe('FORBIDDEN')
    })

    it('is refused while the module is off, and the product rules stop applying', async () => {
      setTracking(plain.productId, true)
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      expect((await rejection(() => setTracking(plain.productId, false))).code).toBe(
        'MODULE_DISABLED'
      )
      expect(bed.serialService.tracksSerials(plain.productId)).toBe(false)
    })

    describe('what a tracked product may not become', () => {
      const edit = (tracksInventory: boolean) => {
        const p = bed.productService.get(bed.actor(), { productId: phone.productId })
        return bed.productService.update(bed.actor(), {
          productId: p.productId,
          name: p.name,
          categoryId: p.categoryId,
          taxClassId: p.taxClassId,
          hsnCode: p.hsnCode,
          tracksInventory
        })
      }

      it('keeps tracking stock', async () => {
        expect((await rejection(() => edit(false))).message).toMatch(/stock must stay tracked/)
        expect(() => edit(true)).not.toThrow()
      })

      it('is counted in whole units for every pack size', async () => {
        const variant = {
          variantName: '1 kg',
          sku: null,
          unitCode: 'kg',
          sellingPriceMinor: 100,
          mrpMinor: null,
          costPriceMinor: null,
          reorderLevelMilli: null,
          barcodes: []
        }
        const error = await rejection(() =>
          bed.productService.addVariant(bed.actor(), { productId: phone.productId, ...variant })
        )
        expect(error.message).toMatch(/whole units/)
        // A product that does not track serials may still use kg
        expect(() =>
          bed.productService.addVariant(bed.actor(), { productId: cable.productId, ...variant })
        ).not.toThrow()
      })
    })
  })

  describe('correcting a serial number (M25-09)', () => {
    const correct = (
      serialUnitId: number,
      serialPrimary: string,
      extra: { serialSecondary?: string | null; reason?: string; confirmImeiWarnings?: boolean } = {
        reason: 'Typing mistake'
      }
    ) => bed.serialService.correctSerial(bed.actor(), { serialUnitId, serialPrimary, ...extra })

    it('adds a history entry with the new values, keeps the old ones, and audits it', () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: 'SN-0O1' }])
      const result = correct(device!.serialUnitId, 'sn-001')
      expect(result).toMatchObject({ serialPrimary: 'SN-001', wasPlaceholder: false })

      const now = bed.serialService.get(bed.actor(), device!.serialUnitId)
      expect(now.serialPrimary).toBe('SN-001')
      expect(bed.serialService.find(bed.actor(), 'SN-001')).toHaveLength(1)
      expect(bed.serialService.find(bed.actor(), 'SN-0O1')).toEqual([])

      const history = bed.serialService.history(bed.actor(), device!.serialUnitId)
      expect(history.map((h) => h.eventType)).toEqual(['RECEIVED', 'SERIAL_CORRECTED'])
      expect(history[1]).toMatchObject({
        newSerialPrimary: 'SN-001',
        reason: 'Typing mistake'
      })
      // The value first entered is still on the device record.
      expect(
        getDb().get<{ serial_primary: string }>('SELECT serial_primary FROM serial_units')
      ).toEqual({ serial_primary: 'SN-0O1' })
      expect(bed.serialService.get(bed.actor(), device!.serialUnitId).status).toBe('IN_STOCK')

      const entry = bed.audit().find((e) => e.action === 'serial.corrected')!
      expect(JSON.parse(entry.details as string)).toMatchObject({
        product: 'Phone X',
        from: { serialPrimary: 'SN-0O1' },
        to: { serialPrimary: 'SN-001' },
        reason: 'Typing mistake',
        backfill: false
      })
      expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    })

    it('can correct, add or remove the second IMEI, and a later correction wins', () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: IMEI_A }])
      correct(device!.serialUnitId, IMEI_A, { serialSecondary: IMEI_B, reason: 'Dual SIM' })
      expect(bed.serialService.get(bed.actor(), device!.serialUnitId).serialSecondary).toBe(IMEI_B)
      expect(bed.serialService.find(bed.actor(), IMEI_B)).toHaveLength(1)
      correct(device!.serialUnitId, IMEI_A, { reason: 'Only one IMEI' })
      expect(bed.serialService.get(bed.actor(), device!.serialUnitId).serialSecondary).toBeNull()
      expect(bed.serialService.find(bed.actor(), IMEI_B)).toEqual([])
    })

    it('needs a reason, and refuses a value that did not change', async () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      const noReason = await rejection(() =>
        correct(device!.serialUnitId, 'SN-002', { reason: '  ' })
      )
      expect(noReason.code).toBe('VALIDATION_FAILED')
      expect(noReason.message).toMatch(/reason/)
      const same = await rejection(() => correct(device!.serialUnitId, 'sn-001'))
      expect(same.code).toBe('VALIDATION_FAILED')
      expect(count('serial_events')).toBe(1)
    })

    it('refuses a serial another device of the product already has, but not its own', async () => {
      const [a, b] = receive(phone.variantId, [
        { serialPrimary: 'SN-001' },
        { serialPrimary: 'SN-002' }
      ])
      const clash = await rejection(() => correct(b!.serialUnitId, 'SN-001'))
      expect(clash.code).toBe('VALIDATION_FAILED')
      expect(clash.message).toMatch(/already in StorePro/)
      // The same serial on another product is allowed (docs/electronics.md §2.1).
      expect(() => correct(a!.serialUnitId, 'SN-009')).not.toThrow()
      const [other] = receive(tablet.variantId, [{ serialPrimary: 'TAB-1' }])
      expect(() => correct(other!.serialUnitId, 'SN-002')).not.toThrow()
    })

    it('keeps an IMEI unique across the store and asks before keeping a failed check digit', async () => {
      const [a] = receive(phone.variantId, [{ serialPrimary: IMEI_A }])
      const [t] = receive(tablet.variantId, [{ serialPrimary: 'TAB-1' }])
      const clash = await rejection(() => correct(t!.serialUnitId, IMEI_A))
      expect(clash.code).toBe('VALIDATION_FAILED')

      const warned = await rejection(() => correct(a!.serialUnitId, IMEI_BAD))
      expect(warned.code).toBe('CONFLICT')
      expect(bed.serialService.get(bed.actor(), a!.serialUnitId).serialPrimary).toBe(IMEI_A)
      correct(a!.serialUnitId, IMEI_BAD, {
        reason: 'As printed on the box',
        confirmImeiWarnings: true
      })
      expect(bed.serialService.get(bed.actor(), a!.serialUnitId).serialPrimary).toBe(IMEI_BAD)
      expect(auditActions()).toContain('serial.imei_warning_confirmed')
    })

    it('refuses a value that looks like a placeholder, and a bad value', async () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      expect((await rejection(() => correct(device!.serialUnitId, 'PENDING-SERIAL-9'))).code).toBe(
        'VALIDATION_FAILED'
      )
      expect((await rejection(() => correct(device!.serialUnitId, 'has space'))).code).toBe(
        'VALIDATION_FAILED'
      )
    })

    it('gives a placeholder its real serial, as a backfill, keeping its history and sale link', () => {
      const [placeholder] = receive(phone.variantId, [{ serialPrimary: null }], {
        placeholderReason: 'No serial list'
      })
      const result = correct(placeholder!.serialUnitId, 'SN-777', {})
      expect(result.wasPlaceholder).toBe(true)
      const device = bed.serialService.get(bed.actor(), placeholder!.serialUnitId)
      expect(device).toMatchObject({ serialPrimary: 'SN-777', isPlaceholder: false })
      const history = bed.serialService.history(bed.actor(), placeholder!.serialUnitId)
      expect(history.map((h) => h.eventType)).toEqual(['RECEIVED', 'SERIAL_CORRECTED'])
      expect(history[0]!.reason).toBe('No serial list')
      expect(history[1]!.reason).toBe('backfill')
      const entry = bed.audit().find((e) => e.action === 'serial.corrected')!
      expect(JSON.parse(entry.details as string)).toMatchObject({ backfill: true })
    })

    it('needs serial.edit, and records the manager who approved a cashier’s request', async () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      await bed.signInAs('cashier')
      const denied = await rejection(() => correct(device!.serialUnitId, 'SN-002'))
      expect(denied.code).toBe('FORBIDDEN')
      expect(denied.details).toMatchObject({ permission: 'serial.edit', overridable: true })
      expect(count('serial_events')).toBe(1)

      const approver = { userId: insertUser(getDb(), 'mgr2', 'manager'), displayName: 'Mgr' }
      bed.serialService.correctSerial(
        {
          ...bed.actor(),
          permissions: new Set([...bed.actor().permissions, 'serial.edit' as const]),
          override: { permission: 'serial.edit' as const, approvedBy: approver }
        },
        { serialUnitId: device!.serialUnitId, serialPrimary: 'SN-002', reason: 'Typo' }
      )
      expect(
        getDb().get<{ approved_by_user_id: number }>(
          `SELECT approved_by_user_id FROM serial_events WHERE event_type = 'SERIAL_CORRECTED'`
        )
      ).toEqual({ approved_by_user_id: approver.userId })
    })

    it('needs the Electronics module and an existing device', async () => {
      expect((await rejection(() => correct(999, 'SN-5'))).code).toBe('NOT_FOUND')
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      expect((await rejection(() => correct(1, 'SN-5'))).code).toBe('MODULE_DISABLED')
    })

    it('saves nothing when the audit entry cannot be written', () => {
      const [device] = receive(phone.variantId, [{ serialPrimary: 'SN-001' }])
      getDb().run(
        `CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit down'); END`
      )
      expect(() => correct(device!.serialUnitId, 'SN-002')).toThrow('audit down')
      expect(count('serial_events')).toBe(1)
      expect(bed.serialService.get(bed.actor(), device!.serialUnitId).serialPrimary).toBe('SN-001')
    })
  })

  describe('audit summary', () => {
    it('lists the first serials and the count', () => {
      const entries = Array.from({ length: AUDIT_SERIAL_LIMIT + 5 }, (_, i) => ({
        serialPrimary: `SN-${String(i).padStart(3, '0')}`
      }))
      const devices = receive(phone.variantId, entries)
      const summary = serialAuditSummary(devices)
      expect(summary.count).toBe(AUDIT_SERIAL_LIMIT + 5)
      expect(summary.serials).toHaveLength(AUDIT_SERIAL_LIMIT)
      expect(summary.serials[0]).toBe('SN-000')
    })
  })
})
