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
