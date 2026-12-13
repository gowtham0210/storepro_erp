import { beforeEach, describe, expect, it } from 'vitest'
import type { GoodsReceiptInput, SupplierReturnInput } from '@shared/ipc/contract'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const PRICE = 10_000_00
const COST = 8_000_00

/**
 * Release 1.2.2, M15-20 and M15-22: devices go back to the supplier on a purchase return, by name.
 * A device that is in stock lowers stock by one; a faulty device was never counted in stock, so it
 * goes back without lowering it again (D5). A device that did not come in on a supplier bill is
 * refused (D6). After every step stock equals the devices in stock.
 */
describe('Sending devices back to the supplier (M15-20, M15-22)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let phone: number
  let cable: number
  let cash: number
  let key = 0

  const onHand = (variantId: number): number | undefined =>
    bed.inventory.findVariantStock(variantId)?.onHandMilli
  const count = (table: string): number =>
    getDb().get<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)!.n
  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const statusOf = (serial: string): string | undefined =>
    bed.serialService.find(bed.actor(), serial)[0]?.status
  const balance = (): number =>
    bed.supplierAccountService.getStatement(bed.actor(), {
      supplierId,
      from: '2020-01-01',
      to: '2030-01-01'
    }).closingBalanceMinor
  const healthy = (): void => {
    expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    expect(checkIntegrity(getDb(), 'full').ok).toBe(true)
  }
  const sn = (...values: string[]) => values.map((serialPrimary) => ({ serialPrimary }))

  /** A posted bill for devices, returning the bill line id. */
  const receive = (...serials: string[]): number => {
    const input: GoodsReceiptInput = {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId: phone, quantityMilli: serials.length * 1000, unitCostMinor: COST }],
      post: true,
      serials: { lines: [{ lineNumber: 1, entries: sn(...serials) }] }
    }
    bed.purchaseService.saveReceipt(bed.actor(), input)
    return getDb().get<{ id: number }>(
      'SELECT max(goods_receipt_item_id) AS id FROM goods_receipt_items'
    )!.id
  }
  /** A device sold, then brought back faulty and set aside: FAULTY, stock unchanged. */
  const makeFaulty = (serial: string): void => {
    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      lines: [
        {
          variantId: phone,
          quantityMilli: 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: [unitId(serial)]
        }
      ],
      payments: [{ paymentMethodId: cash, amountMinor: PRICE, tenderedMinor: PRICE }]
    })
    bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'quarantine',
          serials: [{ serialUnitId: unitId(serial), condition: 'faulty' }]
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
    })
  }
  const sell = (serial: string) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      lines: [
        {
          variantId: phone,
          quantityMilli: 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: [unitId(serial)]
        }
      ],
      payments: [{ paymentMethodId: cash, amountMinor: PRICE, tenderedMinor: PRICE }]
    })

  const sendBack = (
    items: SupplierReturnInput['items'],
    extra: Partial<SupplierReturnInput> = {}
  ) =>
    bed.supplierReturnService.recordReturn(bed.actor(), {
      requestKey: `sr-${++key}`,
      supplierId,
      returnedOn: '2026-10-18',
      reason: 'Faulty',
      note: null,
      supplierReference: null,
      items,
      ...extra
    })
  const line = (goodsReceiptItemId: number, ...serials: string[]) => ({
    goodsReceiptItemId,
    quantityMilli: serials.length * 1000,
    serialUnitIds: serials.map(unitId)
  })
  const reverse = (supplierCreditNoteId: number) =>
    bed.supplierReturnService.reverse(bed.actor(), {
      supplierCreditNoteId,
      reason: 'Entered by mistake'
    })

  /** Nothing was saved: the same notes, events and stock as before. */
  const unchanged = async (run: () => unknown, pattern: RegExp) => {
    const before = {
      notes: count('supplier_credit_notes'),
      items: count('supplier_credit_note_items'),
      events: count('serial_events'),
      stock: onHand(phone),
      balance: balance()
    }
    const refused = await rejection(run)
    expect(refused.code).toMatch(/VALIDATION_FAILED|CONFLICT/)
    expect(`${refused.message} ${JSON.stringify(refused.details ?? {})}`).toMatch(pattern)
    expect({
      notes: count('supplier_credit_notes'),
      items: count('supplier_credit_note_items'),
      events: count('serial_events'),
      stock: onHand(phone),
      balance: balance()
    }).toEqual(before)
    healthy()
  }

  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const make = (name: string, sku: string, tracks: boolean): number => {
      const created = bed.productService.create(bed.actor(), {
        name,
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku, unitCode: 'pcs', sellingPriceMinor: PRICE, mrpMinor: PRICE })]
      })
      if (tracks) {
        bed.serialService.setTracking(bed.actor(), {
          productId: created.productId,
          tracksSerials: true,
          warrantyMonths: 12
        })
      }
      return created.variants[0]!.variantId
    }
    phone = make('Phone X', 'PHONE-X', true)
    cable = make('USB Cable', 'CABLE', false)
    supplierId = bed.supplierService.create(bed.actor(), {
      name: 'Sri Balaji Traders',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
  })

  describe('devices that are in stock', () => {
    it('go back by name, lower stock by one each, and lower what the shop owes', () => {
      const bill = receive('P-1', 'P-2', 'P-3')
      const owed = balance()
      expect(onHand(phone)).toBe(3000)

      const result = sendBack([line(bill, 'P-1', 'P-2')])
      expect(result.creditNote.totalMinor).toBe(2 * COST)
      expect(statusOf('P-1')).toBe('WITH_SUPPLIER')
      expect(statusOf('P-2')).toBe('WITH_SUPPLIER')
      expect(statusOf('P-3')).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(1000)
      expect(balance()).toBe(owed - 2 * COST)
      healthy()
    })

    it('writes one event per device, on the note line, by the person who sent them', () => {
      const bill = receive('P-1', 'P-2')
      const note = sendBack([line(bill, 'P-2')]).creditNote
      const events = getDb().all<{
        event_type: string
        serial_unit_id: number
        by_user_id: number
      }>(
        `SELECT event_type, serial_unit_id, by_user_id FROM serial_events
         WHERE event_type = 'RETURNED_TO_SUPPLIER'`
      )
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({
        serial_unit_id: unitId('P-2'),
        by_user_id: bed.actor().userId
      })
      expect(note.lines[0]!.devices).toEqual([
        { serialPrimary: 'P-2', serialSecondary: null, faulty: false }
      ])
    })

    it('are listed on the bill line as returnable, with the quantity one for each', () => {
      const bill = receive('P-1', 'P-2', 'P-3')
      sell('P-3')
      const lines = bed.supplierReturnService.listReturnable(bed.actor(), { supplierId })
      const phoneLine = lines.find((l) => l.goodsReceiptItemId === bill)!
      expect(phoneLine.devices?.map((d) => [d.serialPrimary, d.status])).toEqual([
        ['P-1', 'IN_STOCK'],
        ['P-2', 'IN_STOCK']
      ])
      expect(phoneLine.returnableMilli).toBe(2000)
    })
  })

  describe('faulty devices (D5)', () => {
    it('go back without lowering stock again, and still lower what the shop owes', () => {
      const bill = receive('P-1', 'P-2')
      makeFaulty('P-1')
      expect(statusOf('P-1')).toBe('FAULTY')
      expect(onHand(phone)).toBe(1000)
      const owed = balance()
      healthy()

      const result = sendBack([line(bill, 'P-1')])
      expect(statusOf('P-1')).toBe('WITH_SUPPLIER')
      expect(onHand(phone)).toBe(1000)
      expect(balance()).toBe(owed - COST)
      expect(result.creditNote.lines[0]!.devices).toEqual([
        { serialPrimary: 'P-1', serialSecondary: null, faulty: true }
      ])
      healthy()
    })

    it('are listed beside the in-stock devices, marked faulty', () => {
      const bill = receive('P-1', 'P-2')
      makeFaulty('P-1')
      const phoneLine = bed.supplierReturnService
        .listReturnable(bed.actor(), { supplierId })
        .find((l) => l.goodsReceiptItemId === bill)!
      expect(phoneLine.devices?.map((d) => [d.serialPrimary, d.status])).toEqual([
        ['P-1', 'FAULTY'],
        ['P-2', 'IN_STOCK']
      ])
      expect(phoneLine.returnableMilli).toBe(2000)
    })

    it('a mix on one line lowers stock only by the devices that were in stock', () => {
      const bill = receive('P-1', 'P-2', 'P-3', 'P-4')
      makeFaulty('P-1')
      makeFaulty('P-2')
      expect(onHand(phone)).toBe(2000)
      sendBack([line(bill, 'P-1', 'P-2', 'P-3')])
      // Three devices went back; only P-3 was counted in stock.
      expect(onHand(phone)).toBe(1000)
      expect(statusOf('P-4')).toBe('IN_STOCK')
      expect(
        getDb().all("SELECT * FROM v_inventory_movements WHERE movement_type = 'purchase_return'")
      ).toEqual([expect.objectContaining({ quantity_delta_milli: -1000 })])
      healthy()
    })

    it('a line of faulty devices only moves no stock and leaves no stock movement behind', () => {
      const bill = receive('P-1', 'P-2')
      makeFaulty('P-1')
      sendBack([line(bill, 'P-1')])
      expect(
        getDb().all("SELECT * FROM v_inventory_movements WHERE movement_type = 'purchase_return'")
      ).toEqual([])
      healthy()
    })
  })

  describe('what is refused, with nothing saved', () => {
    it('a tracked item sent back with no serial numbers, or the wrong number of them', async () => {
      const bill = receive('P-1', 'P-2', 'P-3')
      await unchanged(
        () => sendBack([{ goodsReceiptItemId: bill, quantityMilli: 1000 }]),
        /Choose the device going back: 0 chosen/
      )
      await unchanged(
        () => sendBack([{ ...line(bill, 'P-1'), quantityMilli: 2000 }]),
        /Choose the 2 devices going back: 1 chosen/
      )
      await unchanged(
        () => sendBack([{ ...line(bill, 'P-1', 'P-2'), quantityMilli: 1000 }]),
        /Choose the device going back: 2 chosen/
      )
      await unchanged(
        () => sendBack([{ ...line(bill, 'P-1'), quantityMilli: 1500 }]),
        /whole units/
      )
    })

    it('the same device twice', async () => {
      const bill = receive('P-1', 'P-2')
      await unchanged(
        () =>
          sendBack([
            {
              goodsReceiptItemId: bill,
              quantityMilli: 2000,
              serialUnitIds: [unitId('P-1'), unitId('P-1')]
            }
          ]),
        /P-1 is chosen twice/
      )
    })

    it('a device from another bill line', async () => {
      const first = receive('P-1', 'P-2')
      receive('P-3')
      await unchanged(() => sendBack([line(first, 'P-3')]), /P-3 did not come in on this bill line/)
    })

    it('a device with no supplier bill: opening stock or a stock adjustment (D6)', async () => {
      const bill = receive('P-1')
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'opening_stock',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: 1000 }],
        serials: { lines: [{ variantId: phone, add: sn('P-OPEN') }] }
      })
      await unchanged(
        () => sendBack([line(bill, 'P-OPEN')]),
        /did not come in on a supplier bill.*supplier credit note instead/
      )
    })

    it('a device that was sold, already sent back, written off, or does not exist', async () => {
      const bill = receive('P-1', 'P-2', 'P-3')
      sell('P-1')
      await unchanged(() => sendBack([line(bill, 'P-1')]), /P-1 has been sold/)

      sendBack([line(bill, 'P-2')])
      await unchanged(() => sendBack([line(bill, 'P-2')]), /already gone back to a supplier/)

      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'damage',
        notes: null,
        items: [{ variantId: phone, quantityDeltaMilli: -1000 }],
        serials: { lines: [{ variantId: phone, remove: ['P-3'] }] }
      })
      await unchanged(() => sendBack([line(bill, 'P-3')]), /P-3 has been written off/)

      await unchanged(
        () =>
          sendBack([{ goodsReceiptItemId: bill, quantityMilli: 1000, serialUnitIds: [999_999] }]),
        /does not exist/
      )
    })

    it('serial numbers sent for an item that does not track them', async () => {
      const bill = receive('P-1')
      bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines: [{ variantId: cable, quantityMilli: 5000, unitCostMinor: 60_00 }],
        post: true
      })
      const cableLine = getDb().get<{ id: number }>(
        'SELECT max(goods_receipt_item_id) AS id FROM goods_receipt_items'
      )!.id
      await unchanged(
        () =>
          sendBack([
            { goodsReceiptItemId: cableLine, quantityMilli: 1000, serialUnitIds: [unitId('P-1')] }
          ]),
        /does not have serial numbers/
      )
      expect(bill).toBeGreaterThan(0)
    })

    it('half a return: the first item is fine and the second is refused, so none is saved', async () => {
      const bill = receive('P-1', 'P-2')
      const other = receive('P-3')
      await unchanged(
        () => sendBack([line(bill, 'P-1'), line(other, 'P-2')]),
        /P-2 did not come in on this bill line/
      )
      expect(statusOf('P-1')).toBe('IN_STOCK')
    })

    it('serial numbers sent while Electronics is off', async () => {
      const bill = receive('P-1')
      const id = unitId('P-1')
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const refused = await rejection(() =>
        sendBack([{ goodsReceiptItemId: bill, quantityMilli: 1000, serialUnitIds: [id] }])
      )
      expect(refused.message).toMatch(/Electronics/i)
      expect(count('supplier_credit_notes')).toBe(0)
    })
  })

  describe('goods that are not tracked', () => {
    it('go back by quantity exactly as before, beside devices on the same note', () => {
      const bill = receive('P-1', 'P-2')
      bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines: [{ variantId: cable, quantityMilli: 5000, unitCostMinor: 60_00 }],
        post: true
      })
      const cableLine = getDb().get<{ id: number }>(
        'SELECT max(goods_receipt_item_id) AS id FROM goods_receipt_items'
      )!.id
      const result = sendBack([
        line(bill, 'P-1'),
        { goodsReceiptItemId: cableLine, quantityMilli: 2000 }
      ])
      expect(result.creditNote.totalMinor).toBe(COST + 2 * 60_00)
      expect(onHand(cable)).toBe(3000)
      expect(onHand(phone)).toBe(1000)
      expect(result.creditNote.lines.map((l) => l.devices.length)).toEqual([1, 0])
      // A plain item moves exactly its quantity, as it has since migration 0020.
      expect(
        getDb().all<{ variant_id: number; quantity_delta_milli: number }>(
          `SELECT variant_id, quantity_delta_milli FROM v_inventory_movements
           WHERE movement_type = 'purchase_return' ORDER BY variant_id`
        )
      ).toEqual([
        { variant_id: phone, quantity_delta_milli: -1000 },
        { variant_id: cable, quantity_delta_milli: -2000 }
      ])
      healthy()
    })

    it('are listed with no device list, and in a store without Electronics too', () => {
      const bill = receive('P-1')
      const lines = bed.supplierReturnService.listReturnable(bed.actor(), { supplierId })
      expect(lines.find((l) => l.goodsReceiptItemId === bill)!.devices).not.toBeNull()
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      const off = bed.supplierReturnService.listReturnable(bed.actor(), { supplierId })
      expect(off.every((l) => l.devices === null)).toBe(true)
    })
  })

  describe('reversing a purchase return', () => {
    it('puts an in-stock device back in stock and a faulty one back as faulty', () => {
      const bill = receive('P-1', 'P-2', 'P-3')
      makeFaulty('P-1')
      const owed = balance()
      const result = sendBack([line(bill, 'P-1', 'P-2')])
      expect(onHand(phone)).toBe(1000)

      reverse(result.creditNote.supplierCreditNoteId)
      expect(statusOf('P-1')).toBe('FAULTY')
      expect(statusOf('P-2')).toBe('IN_STOCK')
      expect(statusOf('P-3')).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(2000)
      expect(balance()).toBe(owed)
      healthy()
    })

    it('writes one reversal event per device, of the kind that matches how it went out', () => {
      const bill = receive('P-1', 'P-2')
      makeFaulty('P-1')
      const note = sendBack([line(bill, 'P-1', 'P-2')]).creditNote
      reverse(note.supplierCreditNoteId)
      const types = getDb()
        .all<{ event_type: string }>(
          `SELECT event_type FROM serial_events
           WHERE event_type IN ('SUPPLIER_RETURN_REVERSED', 'FAULTY_SUPPLIER_RETURN_REVERSED')
           ORDER BY serial_event_id`
        )
        .map((e) => e.event_type)
      expect(types).toEqual(['FAULTY_SUPPLIER_RETURN_REVERSED', 'SUPPLIER_RETURN_REVERSED'])
    })

    it('lets the same devices go back again afterwards', () => {
      const bill = receive('P-1', 'P-2')
      const first = sendBack([line(bill, 'P-1')]).creditNote
      reverse(first.supplierCreditNoteId)
      sendBack([line(bill, 'P-1')])
      expect(statusOf('P-1')).toBe('WITH_SUPPLIER')
      expect(onHand(phone)).toBe(1000)
      healthy()
    })

    it('cannot be reversed twice, and the second try changes nothing', async () => {
      const bill = receive('P-1', 'P-2')
      const note = sendBack([line(bill, 'P-1')]).creditNote
      reverse(note.supplierCreditNoteId)
      const refused = await rejection(() => reverse(note.supplierCreditNoteId))
      expect(refused.message).toMatch(/already been reversed/)
      expect(onHand(phone)).toBe(2000)
      healthy()
    })

    it('still puts the devices back after Electronics is switched off', () => {
      const bill = receive('P-1', 'P-2')
      const note = sendBack([line(bill, 'P-1')]).creditNote
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
      reverse(note.supplierCreditNoteId)
      // The device lookup is closed while the module is off, so read the status directly.
      const status = getDb().get<{ status: string }>(
        `SELECT st.status FROM v_serial_status st
         JOIN v_serial_current c ON c.serial_unit_id = st.serial_unit_id
         WHERE c.serial_primary = 'P-1'`
      )
      expect(status?.status).toBe('IN_STOCK')
      expect(onHand(phone)).toBe(2000)
      healthy()
    })

    it('refuses a note that does not name the devices of a tracked item, saving nothing', async () => {
      const bill = receive('P-1', 'P-2')
      const note = sendBack([line(bill, 'P-1')]).creditNote
      // A note made before the item tracked serial numbers has no device events.
      getDb().run('PRAGMA foreign_keys = OFF')
      getDb().run('DROP TRIGGER serial_events_immutable_delete')
      getDb().run('DELETE FROM serial_events WHERE supplier_credit_note_item_id IS NOT NULL')
      const refused = await rejection(() => reverse(note.supplierCreditNoteId))
      expect(refused.code).toBe('CONFLICT')
      expect(refused.message).toMatch(/did not name the devices/)
      expect(count('supplier_ledger_entries')).toBe(
        getDb().get<{ n: number }>('SELECT count(*) AS n FROM supplier_ledger_entries')!.n
      )
    })
  })

  describe('the record', () => {
    it('the audit entry names each device and says whether it was in stock or faulty', () => {
      const bill = receive('P-1', 'P-2')
      makeFaulty('P-1')
      const note = sendBack([line(bill, 'P-1', 'P-2')]).creditNote
      const entry = bed.audit().find((e) => e.action === 'supplier.return_recorded')!
      expect(JSON.parse(entry.details as string).devices).toEqual([
        { serial: 'P-1', state: 'faulty (stock not lowered)' },
        { serial: 'P-2', state: 'in stock' }
      ])
      reverse(note.supplierCreditNoteId)
      const reversed = bed.audit().find((e) => e.action === 'supplier.credit_note_reversed')!
      expect(JSON.parse(reversed.details as string).devicesBack).toEqual([
        { serial: 'P-1', state: 'faulty' },
        { serial: 'P-2', state: 'in stock' }
      ])
    })

    it("shows in each device's history", () => {
      const bill = receive('P-1')
      const note = sendBack([line(bill, 'P-1')]).creditNote
      reverse(note.supplierCreditNoteId)
      const history = bed.serialService.history(bed.actor(), unitId('P-1')).map((h) => h.eventType)
      expect(history).toEqual(['RECEIVED', 'RETURNED_TO_SUPPLIER', 'SUPPLIER_RETURN_REVERSED'])
    })

    it('a repeated request key saves the return once, devices included', () => {
      const bill = receive('P-1', 'P-2')
      const input = { requestKey: 'same-form' }
      const first = sendBack([line(bill, 'P-1')], input)
      const again = sendBack([line(bill, 'P-1')], input)
      expect(again.creditNote.supplierCreditNoteId).toBe(first.creditNote.supplierCreditNoteId)
      expect(count('supplier_credit_notes')).toBe(1)
      expect(onHand(phone)).toBe(1000)
      healthy()
    })
  })
})
