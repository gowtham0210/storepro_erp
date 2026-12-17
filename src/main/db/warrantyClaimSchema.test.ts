import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTestLogger, useTempDir } from '../test/helpers'
import { Database } from './database'
import {
  insertAdjustment,
  insertBusiness,
  insertGoodsReceipt,
  insertProduct,
  insertReturn,
  insertSale,
  insertSupplier,
  insertSupplierCreditNote,
  insertSupplierLedgerEntry,
  insertTaxClass,
  insertUser,
  insertVoid,
  stockOnHand
} from './dev/builders'
import { openStoreDatabase } from './index'
import { checkIntegrity } from './integrity'
import { migrate } from './migrator'
import { migrations } from './migrations'
import { fixedClock, useMigratedDb } from './test/testDb'

/**
 * M25-18: migration 0025 rebuilds the device history for Release 1.2.2 and adds warranty
 * claims. The decisions are in docs/electronics.md (§2.2, §4, §6.2, §10) and
 * docs/planning/RELEASE_1_2_2_TASKS.md. No service writes these events yet, so the tests
 * write rows directly, as serialSchema.test.ts does for 0022.
 */

interface Shop {
  db: Database
  userId: number
  supplierId: number
  phone: { productId: number; variantId: number }
}

function setUpShop(db: Database): Shop {
  insertBusiness(db)
  const userId = insertUser(db, 'owner1', 'administrator')
  const supplierId = insertSupplier(db, 'Sri Balaji Traders')
  const { productId, variantIds } = insertProduct(db, {
    name: 'Phone X',
    taxClassId: insertTaxClass(db, 'GST 18%', 1800),
    variants: [{ sku: 'PHONE-X', priceMinor: 10_000_00 }]
  })
  db.run(
    'INSERT INTO serial_settings (product_id, tracks_serials, warranty_months) VALUES (?, 1, 12)',
    [productId]
  )
  return { db, userId, supplierId, phone: { productId, variantId: variantIds[0]! } }
}

let tick = 1_800_000_000_000

function addUnit(shop: Shop, primary: string): number {
  return shop.db.run(
    'INSERT INTO serial_units (variant_id, serial_primary, created_at) VALUES (?, ?, ?)',
    [shop.phone.variantId, primary, tick++]
  ).lastInsertRowid
}

interface EventSpec {
  unitId: number
  type: string
  goodsReceiptItemId?: number
  stockAdjustmentItemId?: number
  saleItemId?: number
  saleReturnItemId?: number
  creditNoteItemId?: number
  claimId?: number
  condition?: string
  reason?: string
}

/** Only the columns that 0022 had, so it also works on a schema-24 database. */
function addOldEvent(shop: Shop, spec: EventSpec): number {
  return shop.db.run(
    `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id,
       goods_receipt_item_id, stock_adjustment_item_id, sale_item_id, sale_return_item_id,
       return_condition, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      spec.unitId,
      spec.type,
      tick++,
      shop.userId,
      spec.goodsReceiptItemId ?? null,
      spec.stockAdjustmentItemId ?? null,
      spec.saleItemId ?? null,
      spec.saleReturnItemId ?? null,
      spec.condition ?? null,
      spec.reason ?? null
    ]
  ).lastInsertRowid
}

function addEvent(shop: Shop, spec: EventSpec): number {
  return shop.db.run(
    `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id,
       goods_receipt_item_id, stock_adjustment_item_id, sale_item_id, sale_return_item_id,
       supplier_credit_note_item_id, warranty_claim_id, return_condition, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      spec.unitId,
      spec.type,
      tick++,
      shop.userId,
      spec.goodsReceiptItemId ?? null,
      spec.stockAdjustmentItemId ?? null,
      spec.saleItemId ?? null,
      spec.saleReturnItemId ?? null,
      spec.creditNoteItemId ?? null,
      spec.claimId ?? null,
      spec.condition ?? null,
      spec.reason ?? null
    ]
  ).lastInsertRowid
}

const lastId = (db: Database, table: string, column: string): number =>
  db.get<{ id: number }>(`SELECT max(${column}) AS id FROM ${table}`)!.id

/** Receives one phone per serial on a new posted bill; returns the devices and the bill line. */
function receive(
  shop: Shop,
  serials: string[],
  receiptNumber: string,
  add = addOldEvent
): { unitIds: number[]; receiptItemId: number } {
  insertGoodsReceipt(shop.db, {
    receiptNumber,
    supplierId: shop.supplierId,
    userId: shop.userId,
    lines: [
      {
        variantId: shop.phone.variantId,
        quantityMilli: serials.length * 1000,
        unitCostMinor: 8_000_00
      }
    ]
  })
  const receiptItemId = lastId(shop.db, 'goods_receipt_items', 'goods_receipt_item_id')
  const unitIds = serials.map((s) => {
    const unitId = addUnit(shop, s)
    add(shop, { unitId, type: 'RECEIVED', goodsReceiptItemId: receiptItemId })
    return unitId
  })
  return { unitIds, receiptItemId }
}

/** Sells the devices on one line of a new sale, with a 12-month warranty; returns the line. */
function sell(
  shop: Shop,
  unitIds: number[],
  invoice: string,
  add = addOldEvent
): {
  saleId: number
  saleItemId: number
} {
  const { saleId, saleItemIds } = insertSale(shop.db, {
    invoiceNumber: invoice,
    cashierId: shop.userId,
    lines: [
      {
        variantId: shop.phone.variantId,
        quantityMilli: unitIds.length * 1000,
        unitPriceMinor: 10_000_00
      }
    ],
    payments: [{ methodCode: 'cash', amountMinor: unitIds.length * 10_000_00 }]
  })
  const saleItemId = saleItemIds[0]!
  shop.db.run('INSERT INTO sale_item_warranties (sale_item_id, warranty_months) VALUES (?, 12)', [
    saleItemId
  ])
  for (const unitId of unitIds) add(shop, { unitId, type: 'SOLD', saleItemId })
  return { saleId, saleItemId }
}

function returnFaulty(
  shop: Shop,
  unitId: number,
  sale: { saleId: number; saleItemId: number },
  number: string
): void {
  insertReturn(shop.db, {
    returnNumber: number,
    saleId: sale.saleId,
    userId: shop.userId,
    items: [
      {
        saleItemId: sale.saleItemId,
        quantityMilli: 1000,
        disposition: 'quarantine',
        creditAmountMinor: 10_000_00
      }
    ],
    refunds: [{ methodCode: 'cash', amountMinor: 10_000_00 }]
  })
  addEvent(shop, {
    unitId,
    type: 'RETURNED_FAULTY',
    saleReturnItemId: lastId(shop.db, 'sale_return_items', 'sale_return_item_id'),
    condition: 'faulty'
  })
}

/** A purchase return of `quantity` phones from one bill line; returns the note and its line. */
function purchaseReturn(
  shop: Shop,
  receiptItemId: number,
  quantity: number,
  number: string
): { noteId: number; noteItemId: number } {
  const noteId = insertSupplierCreditNote(shop.db, {
    creditNoteNumber: number,
    supplierId: shop.supplierId,
    userId: shop.userId,
    lines: [
      {
        goodsReceiptItemId: receiptItemId,
        quantityMilli: quantity * 1000,
        creditAmountMinor: 8_000_00
      }
    ]
  })
  return {
    noteId,
    noteItemId: lastId(shop.db, 'supplier_credit_note_items', 'supplier_credit_note_item_id')
  }
}

function reverseNote(shop: Shop, noteId: number): void {
  insertSupplierLedgerEntry(shop.db, {
    supplierId: shop.supplierId,
    userId: shop.userId,
    kind: 'reversal',
    reverses: { creditNoteId: noteId }
  })
}

function openClaim(
  shop: Shop,
  unitId: number,
  saleItemId: number,
  extra: { outOfWarranty?: boolean; reason?: string } = {}
): number {
  const n = shop.db.get<{ n: number }>('SELECT count(*) AS n FROM warranty_claims')!.n + 1
  return shop.db.run(
    `INSERT INTO warranty_claims (claim_number, serial_unit_id, sale_item_id, problem,
       out_of_warranty, reason, opened_at, opened_by_user_id)
     VALUES (?, ?, ?, 'Does not charge', ?, ?, ?, ?)`,
    [
      `WCL${String(n).padStart(6, '0')}`,
      unitId,
      saleItemId,
      extra.outOfWarranty ? 1 : 0,
      extra.reason ?? null,
      tick++,
      shop.userId
    ]
  ).lastInsertRowid
}

function claimStep(
  shop: Shop,
  claimId: number,
  type: string,
  extra: { serviceCentre?: string; replacementUnitId?: number; endsOn?: string; note?: string } = {}
): number {
  return shop.db.run(
    `INSERT INTO warranty_claim_events (warranty_claim_id, event_type, occurred_at, by_user_id,
       service_centre, replacement_serial_unit_id, warranty_ends_on, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      claimId,
      type,
      tick++,
      shop.userId,
      extra.serviceCentre ?? (type === 'SENT' ? 'Brand service centre, MG Road' : null),
      extra.replacementUnitId ?? null,
      extra.endsOn ?? null,
      extra.note ?? (type === 'REJECTED' || type === 'CANCELLED' ? 'Water damage' : null)
    ]
  ).lastInsertRowid
}

const status = (db: Database, unitId: number): string | undefined =>
  db.get<{ status: string }>('SELECT status FROM v_serial_status WHERE serial_unit_id = ?', [
    unitId
  ])?.status
const claimStatus = (db: Database, claimId: number): string | undefined =>
  db.get<{ status: string }>(
    'SELECT status FROM v_warranty_claim_status WHERE warranty_claim_id = ?',
    [claimId]
  )?.status
const parity = (db: Database): unknown[] => db.all('SELECT * FROM v_serial_stock_parity')

describe('migration 0025 (M25-18)', () => {
  const getDb = useMigratedDb()

  describe('devices back to the supplier', () => {
    it('sends a device on the shelf back on its bill line and reverses it, keeping stock equal to the devices', () => {
      const shop = setUpShop(getDb())
      const { unitIds, receiptItemId } = receive(shop, ['SN-1', 'SN-2'], 'GRN000001')
      const { noteId, noteItemId } = purchaseReturn(shop, receiptItemId, 1, 'PRT000001')

      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'RETURNED_TO_SUPPLIER',
        creditNoteItemId: noteItemId
      })
      expect(status(shop.db, unitIds[0]!)).toBe('WITH_SUPPLIER')
      expect(stockOnHand(shop.db, shop.phone.variantId)).toBe(1000)
      expect(parity(shop.db)).toEqual([])

      // A device with the supplier can't be sold.
      const { saleItemIds } = insertSale(shop.db, {
        invoiceNumber: 'INV000001',
        cashierId: shop.userId,
        lines: [
          { variantId: shop.phone.variantId, quantityMilli: 1000, unitPriceMinor: 10_000_00 }
        ],
        payments: [{ methodCode: 'cash', amountMinor: 10_000_00 }]
      })
      expect(() =>
        addEvent(shop, { unitId: unitIds[0]!, type: 'SOLD', saleItemId: saleItemIds[0]! })
      ).toThrow(/not allowed for the device in its current status/)
      // The bill is for the other phone.
      addEvent(shop, { unitId: unitIds[1]!, type: 'SOLD', saleItemId: saleItemIds[0]! })
      expect(parity(shop.db)).toEqual([])

      // Reversing needs the note reversed first, and the reversal of the right kind.
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'SUPPLIER_RETURN_REVERSED',
          creditNoteItemId: noteItemId
        })
      ).toThrow(/has not been reversed/)
      reverseNote(shop, noteId)
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'FAULTY_SUPPLIER_RETURN_REVERSED',
          creditNoteItemId: noteItemId
        })
      ).toThrow(/not allowed for the device in its current status/)
      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'SUPPLIER_RETURN_REVERSED',
        creditNoteItemId: noteItemId
      })
      expect(status(shop.db, unitIds[0]!)).toBe('IN_STOCK')
      expect(stockOnHand(shop.db, shop.phone.variantId)).toBe(1000)
      expect(parity(shop.db)).toEqual([])
    })

    it('sends a faulty device back and reverses it to faulty', () => {
      const shop = setUpShop(getDb())
      const { unitIds, receiptItemId } = receive(shop, ['SN-1'], 'GRN000001')
      const sale = sell(shop, unitIds, 'INV000001')
      returnFaulty(shop, unitIds[0]!, sale, 'RET000001')
      expect(status(shop.db, unitIds[0]!)).toBe('FAULTY')

      // A device on the shelf can't take the faulty step, nor the other way round.
      const { noteId, noteItemId } = purchaseReturn(shop, receiptItemId, 1, 'PRT000001')
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'RETURNED_TO_SUPPLIER',
          creditNoteItemId: noteItemId
        })
      ).toThrow(/not allowed for the device in its current status/)
      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'FAULTY_TO_SUPPLIER',
        creditNoteItemId: noteItemId
      })
      expect(status(shop.db, unitIds[0]!)).toBe('WITH_SUPPLIER')

      reverseNote(shop, noteId)
      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'FAULTY_SUPPLIER_RETURN_REVERSED',
        creditNoteItemId: noteItemId
      })
      expect(status(shop.db, unitIds[0]!)).toBe('FAULTY')
    })

    it('does not take a faulty device out of stock again on the purchase return (D5, migration 0027)', () => {
      // The stock side is the purchase return's own movement (v_inventory_movements). Since
      // migration 0027 it leaves out the line's FAULTY_TO_SUPPLIER devices, so stock and devices
      // in stock still agree. (Before M15-20 this test showed the gap.)
      const shop = setUpShop(getDb())
      const { unitIds, receiptItemId } = receive(shop, ['SN-1', 'SN-2'], 'GRN000001')
      const sale = sell(shop, [unitIds[0]!], 'INV000001')
      returnFaulty(shop, unitIds[0]!, sale, 'RET000001')
      const { noteItemId } = purchaseReturn(shop, receiptItemId, 1, 'PRT000001')
      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'FAULTY_TO_SUPPLIER',
        creditNoteItemId: noteItemId
      })
      expect(parity(shop.db)).toEqual([])
    })

    it('refuses a device from another bill line, one with no bill, too many devices, and a reversed note', () => {
      const shop = setUpShop(getDb())
      const first = receive(shop, ['SN-1', 'SN-2'], 'GRN000001')
      const second = receive(shop, ['SN-3'], 'GRN000002')
      const { noteId, noteItemId } = purchaseReturn(shop, first.receiptItemId, 1, 'PRT000001')

      expect(() =>
        addEvent(shop, {
          unitId: second.unitIds[0]!,
          type: 'RETURNED_TO_SUPPLIER',
          creditNoteItemId: noteItemId
        })
      ).toThrow(/did not come in on this bill line/)

      // A device brought in by a stock adjustment has no bill (D6).
      insertAdjustment(shop.db, {
        adjustmentNumber: 'ADJ000001',
        reasonCode: 'count_correction',
        userId: shop.userId,
        lines: [{ variantId: shop.phone.variantId, quantityDeltaMilli: 1000 }]
      })
      const opening = addUnit(shop, 'SN-OPEN')
      addEvent(shop, {
        unitId: opening,
        type: 'ADJUSTED_IN',
        stockAdjustmentItemId: lastId(shop.db, 'stock_adjustment_items', 'stock_adjustment_item_id')
      })
      expect(() =>
        addEvent(shop, {
          unitId: opening,
          type: 'RETURNED_TO_SUPPLIER',
          creditNoteItemId: noteItemId
        })
      ).toThrow(/did not come in on a supplier bill/)

      addEvent(shop, {
        unitId: first.unitIds[0]!,
        type: 'RETURNED_TO_SUPPLIER',
        creditNoteItemId: noteItemId
      })
      expect(() =>
        addEvent(shop, {
          unitId: first.unitIds[1]!,
          type: 'RETURNED_TO_SUPPLIER',
          creditNoteItemId: noteItemId
        })
      ).toThrow(/more serial numbers than the purchase return line quantity/)

      const other = purchaseReturn(shop, first.receiptItemId, 1, 'PRT000002')
      reverseNote(shop, other.noteId)
      expect(() =>
        addEvent(shop, {
          unitId: first.unitIds[1]!,
          type: 'RETURNED_TO_SUPPLIER',
          creditNoteItemId: other.noteItemId
        })
      ).toThrow(/reversed credit note cannot be changed/)

      // A reversal names the line the device went back on.
      reverseNote(shop, noteId)
      expect(() =>
        addEvent(shop, {
          unitId: first.unitIds[0]!,
          type: 'SUPPLIER_RETURN_REVERSED',
          creditNoteItemId: other.noteItemId
        })
      ).toThrow(/did not go back on this purchase return/)
    })

    it('refuses the wrong links for each kind of event', () => {
      const shop = setUpShop(getDb())
      const { unitIds, receiptItemId } = receive(shop, ['SN-1'], 'GRN000001')
      const { noteItemId } = purchaseReturn(shop, receiptItemId, 1, 'PRT000001')
      // With no line the rules (which run before the CHECK) already refuse it.
      expect(() => addEvent(shop, { unitId: unitIds[0]!, type: 'RETURNED_TO_SUPPLIER' })).toThrow(
        /did not come in on this bill line/
      )
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'RETURNED_TO_SUPPLIER',
          creditNoteItemId: noteItemId,
          goodsReceiptItemId: receiptItemId
        })
      ).toThrow(/CHECK constraint failed/)
      // An old event type can't carry a new link.
      const { saleItemIds } = insertSale(shop.db, {
        invoiceNumber: 'INV000001',
        cashierId: shop.userId,
        lines: [
          { variantId: shop.phone.variantId, quantityMilli: 1000, unitPriceMinor: 10_000_00 }
        ],
        payments: [{ methodCode: 'cash', amountMinor: 10_000_00 }]
      })
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'SOLD',
          saleItemId: saleItemIds[0]!,
          creditNoteItemId: noteItemId
        })
      ).toThrow(/CHECK constraint failed/)
    })
  })

  describe('warranty claims', () => {
    it('goes OPEN, SENT, REPAIRED, HANDED_BACK without touching the device or stock', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'], 'GRN000001')
      const { saleItemId } = sell(shop, unitIds, 'INV000001')
      const claimId = openClaim(shop, unitIds[0]!, saleItemId)
      expect(claimStatus(shop.db, claimId)).toBe('OPEN')

      expect(() => claimStep(shop, claimId, 'REPAIRED')).toThrow(
        /not allowed for the warranty claim/
      )
      expect(() => claimStep(shop, claimId, 'HANDED_BACK')).toThrow(
        /not allowed for the warranty claim/
      )
      claimStep(shop, claimId, 'SENT')
      expect(() => claimStep(shop, claimId, 'CANCELLED')).toThrow(
        /not allowed for the warranty claim/
      )
      claimStep(shop, claimId, 'REPAIRED')
      claimStep(shop, claimId, 'HANDED_BACK')
      expect(claimStatus(shop.db, claimId)).toBe('HANDED_BACK')
      expect(() => claimStep(shop, claimId, 'SENT')).toThrow(/not allowed for the warranty claim/)

      expect(status(shop.db, unitIds[0]!)).toBe('SOLD')
      expect(stockOnHand(shop.db, shop.phone.variantId)).toBe(0)
      expect(parity(shop.db)).toEqual([])

      // Finished: the same device may have a new claim.
      expect(claimStatus(shop.db, openClaim(shop, unitIds[0]!, saleItemId))).toBe('OPEN')
    })

    it('opens a claim only on a sold device, on its own sale line, one at a time', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1', 'SN-2'], 'GRN000001')
      const first = sell(shop, [unitIds[0]!], 'INV000001')
      const second = sell(shop, [unitIds[1]!], 'INV000002')

      const onShelf = receive(shop, ['SN-3'], 'GRN000002').unitIds[0]!
      expect(() => openClaim(shop, onShelf, first.saleItemId)).toThrow(
        /needs a device that has been sold/
      )
      expect(() => openClaim(shop, unitIds[0]!, second.saleItemId)).toThrow(
        /not sold on this sale line/
      )

      const claimId = openClaim(shop, unitIds[0]!, first.saleItemId)
      expect(() => openClaim(shop, unitIds[0]!, first.saleItemId)).toThrow(
        /already has an open warranty claim/
      )
      // Rejected but not yet handed back is still open.
      claimStep(shop, claimId, 'REJECTED')
      expect(() => openClaim(shop, unitIds[0]!, first.saleItemId)).toThrow(
        /already has an open warranty claim/
      )
    })

    it('needs a reason out of warranty, and a note to reject or cancel', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'], 'GRN000001')
      const { saleItemId } = sell(shop, unitIds, 'INV000001')
      expect(() => openClaim(shop, unitIds[0]!, saleItemId, { outOfWarranty: true })).toThrow(
        /CHECK constraint failed/
      )
      const claimId = openClaim(shop, unitIds[0]!, saleItemId, {
        outOfWarranty: true,
        reason: 'Regular customer, one month late'
      })
      expect(() =>
        shop.db.run(
          `INSERT INTO warranty_claim_events (warranty_claim_id, event_type, occurred_at, by_user_id)
           VALUES (?, 'CANCELLED', ?, ?)`,
          [claimId, tick++, shop.userId]
        )
      ).toThrow(/CHECK constraint failed/)
      claimStep(shop, claimId, 'CANCELLED', { note: 'Customer took the phone home' })
      expect(claimStatus(shop.db, claimId)).toBe('CANCELLED')
    })

    it('stops a return or a void while the claim is open', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1', 'SN-2'], 'GRN000001')
      const returned = sell(shop, [unitIds[0]!], 'INV000001')
      openClaim(shop, unitIds[0]!, returned.saleItemId)
      expect(() => returnFaulty(shop, unitIds[0]!, returned, 'RET000001')).toThrow(
        /has an open warranty claim/
      )
      const voided = sell(shop, [unitIds[1]!], 'INV000002')
      openClaim(shop, unitIds[1]!, voided.saleItemId)
      insertVoid(shop.db, voided.saleId, shop.userId)
      expect(() =>
        addEvent(shop, { unitId: unitIds[1]!, type: 'SALE_VOIDED', saleItemId: voided.saleItemId })
      ).toThrow(/has an open warranty claim/)
    })

    it('replaces a device from the service centre: same sale line, new end date, no stock change', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'], 'GRN000001')
      const sale = sell(shop, unitIds, 'INV000001')
      const old = unitIds[0]!
      const claimId = openClaim(shop, old, sale.saleItemId)
      const fresh = addUnit(shop, 'SN-NEW')

      // Not before the device is with the service centre.
      expect(() => addEvent(shop, { unitId: old, type: 'WARRANTY_REPLACED_OUT', claimId })).toThrow(
        /not with the service centre/
      )
      claimStep(shop, claimId, 'SENT')

      // The new device comes in only after the old one went out, on the claim's sale line.
      expect(() =>
        addEvent(shop, {
          unitId: fresh,
          type: 'WARRANTY_REPLACEMENT_IN',
          claimId,
          saleItemId: sale.saleItemId
        })
      ).toThrow(/must be replaced out first/)
      // Another customer's phone, sold on another invoice.
      const other = receive(shop, ['SN-9'], 'GRN000002').unitIds[0]!
      const otherSale = sell(shop, [other], 'INV000002')
      expect(() =>
        addEvent(shop, { unitId: other, type: 'WARRANTY_REPLACED_OUT', claimId })
      ).toThrow(/claim is for a different device/)
      expect(() =>
        claimStep(shop, claimId, 'REPLACED', { replacementUnitId: fresh, endsOn: '2027-12-07' })
      ).toThrow(/has not been replaced out/)

      addEvent(shop, { unitId: old, type: 'WARRANTY_REPLACED_OUT', claimId })
      expect(() =>
        addEvent(shop, {
          unitId: fresh,
          type: 'WARRANTY_REPLACEMENT_IN',
          claimId,
          saleItemId: otherSale.saleItemId
        })
      ).toThrow(/held under the sale line of its claim/)
      expect(() =>
        claimStep(shop, claimId, 'REPLACED', { replacementUnitId: fresh, endsOn: '2027-12-07' })
      ).toThrow(/did not come in on this claim/)
      addEvent(shop, {
        unitId: fresh,
        type: 'WARRANTY_REPLACEMENT_IN',
        claimId,
        saleItemId: sale.saleItemId
      })
      const another = addUnit(shop, 'SN-NEW-2')
      expect(() =>
        addEvent(shop, {
          unitId: another,
          type: 'WARRANTY_REPLACEMENT_IN',
          claimId,
          saleItemId: sale.saleItemId
        })
      ).toThrow(/already has a replacement device/)
      expect(() =>
        claimStep(shop, claimId, 'REPLACED', { replacementUnitId: fresh, endsOn: '2027-02-30' })
      ).toThrow(/CHECK constraint failed/)
      claimStep(shop, claimId, 'REPLACED', { replacementUnitId: fresh, endsOn: '2027-12-07' })
      claimStep(shop, claimId, 'HANDED_BACK')

      expect(status(shop.db, old)).toBe('REPLACED')
      expect(status(shop.db, fresh)).toBe('SOLD')
      expect(stockOnHand(shop.db, shop.phone.variantId)).toBe(0)
      expect(parity(shop.db)).toEqual([])

      // The warranty now belongs to the new device, with the end date from the claim.
      expect(
        shop.db.all(
          'SELECT serial_unit_id, sale_item_id, warranty_ends_on FROM v_serial_warranty WHERE sale_item_id = ?',
          [sale.saleItemId]
        )
      ).toEqual([
        { serial_unit_id: fresh, sale_item_id: sale.saleItemId, warranty_ends_on: '2027-12-07' }
      ])

      // The replacement is held under the original invoice: it can have its own claim, and
      // be returned on that invoice; the old device can do neither.
      expect(() => openClaim(shop, old, sale.saleItemId)).toThrow(
        /needs a device that has been sold/
      )
      returnFaulty(shop, fresh, sale, 'RET000001')
      expect(status(shop.db, fresh)).toBe('FAULTY')
    })

    it('keeps claims and their steps append-only', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'], 'GRN000001')
      const { saleItemId } = sell(shop, unitIds, 'INV000001')
      const claimId = openClaim(shop, unitIds[0]!, saleItemId)
      const stepId = claimStep(shop, claimId, 'SENT')
      expect(() => shop.db.run("UPDATE warranty_claims SET problem = 'x'")).toThrow(/immutable/)
      expect(() => shop.db.run('DELETE FROM warranty_claims')).toThrow(/immutable/)
      expect(() =>
        shop.db.run('UPDATE warranty_claim_events SET note = ? WHERE warranty_claim_event_id = ?', [
          'x',
          stepId
        ])
      ).toThrow(/immutable/)
      expect(() => shop.db.run('DELETE FROM warranty_claim_events')).toThrow(/immutable/)
      expect(() => shop.db.run('DELETE FROM serial_events')).toThrow(/immutable/)
    })
  })

  it('numbers claims WCL and gives warranty.manage to managers and administrators only', () => {
    const db = getDb()
    expect(
      db.get(
        "SELECT prefix, next_number FROM document_sequences WHERE document_type = 'warranty_claim'"
      )
    ).toEqual({ prefix: 'WCL', next_number: 1 })
    const holders = db
      .all<{ role_code: string }>(
        `SELECT r.role_code FROM role_permissions rp JOIN roles r ON r.role_id = rp.role_id
         WHERE rp.permission_code = 'warranty.manage' ORDER BY r.role_code`
      )
      .map((r) => r.role_code)
    expect(holders).toEqual(['administrator', 'manager'])
  })

  it('uses the indexes for a device status and a claim status', () => {
    const db = getDb()
    const plan = (sql: string): string =>
      db
        .all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, [1])
        .map((r) => r.detail)
        .join('\n')
    expect(plan('SELECT status FROM v_serial_status WHERE serial_unit_id = ?')).toMatch(
      /serial_events_serial_unit_id/
    )
    expect(plan('SELECT status FROM v_warranty_claim_status WHERE serial_unit_id = ?')).toMatch(
      /warranty_claims_serial_unit_id/
    )
  })
})

describe('upgrade from 0024 to 0025 (M25-18)', () => {
  const getTempDir = useTempDir()

  it('keeps every device event, status and warranty of a store with real device history', () => {
    const userData = getTempDir()
    const dbPath = join(userData, 'data', 'storepro.db')
    const backupDir = join(userData, 'backups')
    mkdirSync(dirname(dbPath), { recursive: true })

    // 1. A Release 1.2.1 store (schema 24): devices received, sold, voided, returned in
    //    stock and faulty, written off, a corrected serial and a placeholder.
    const old = Database.open(dbPath)
    migrate(old, migrations.slice(0, 24), {
      appVersion: '1.2.1',
      backupDir,
      clock: fixedClock,
      logger: createTestLogger()
    })
    const shop = setUpShop(old)
    const { unitIds } = receive(shop, ['SN-1', 'SN-2', 'SN-3', 'SN-4', 'SN-5'], 'GRN000001')
    const [a, b, c, d, e] = unitIds as [number, number, number, number, number]
    const saleOne = sell(shop, [a, b], 'INV000001')
    insertReturn(old, {
      returnNumber: 'RET000001',
      saleId: saleOne.saleId,
      userId: shop.userId,
      items: [
        { saleItemId: saleOne.saleItemId, quantityMilli: 1000, creditAmountMinor: 10_000_00 }
      ],
      refunds: [{ methodCode: 'cash', amountMinor: 10_000_00 }]
    })
    addOldEvent(shop, {
      unitId: b,
      type: 'RETURNED_RESTOCK',
      saleReturnItemId: lastId(old, 'sale_return_items', 'sale_return_item_id'),
      condition: 'sealed'
    })
    const saleTwo = sell(shop, [c], 'INV000002')
    insertVoid(old, saleTwo.saleId, shop.userId)
    addOldEvent(shop, { unitId: c, type: 'SALE_VOIDED', saleItemId: saleTwo.saleItemId })
    const saleThree = sell(shop, [d], 'INV000003')
    insertReturn(old, {
      returnNumber: 'RET000002',
      saleId: saleThree.saleId,
      userId: shop.userId,
      items: [
        {
          saleItemId: saleThree.saleItemId,
          quantityMilli: 1000,
          disposition: 'quarantine',
          creditAmountMinor: 10_000_00
        }
      ],
      refunds: [{ methodCode: 'cash', amountMinor: 10_000_00 }]
    })
    addOldEvent(shop, {
      unitId: d,
      type: 'RETURNED_FAULTY',
      saleReturnItemId: lastId(old, 'sale_return_items', 'sale_return_item_id'),
      condition: 'faulty'
    })
    addOldEvent(shop, { unitId: d, type: 'FAULTY_WRITTEN_OFF', reason: 'Screen broken' })
    old.run(
      `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id,
         new_serial_primary, reason) VALUES (?, 'SERIAL_CORRECTED', ?, ?, 'SN-5-FIXED', 'Typo')`,
      [e, tick++, shop.userId]
    )
    // A placeholder device, received with a reason.
    insertGoodsReceipt(old, {
      receiptNumber: 'GRN000002',
      supplierId: shop.supplierId,
      userId: shop.userId,
      lines: [{ variantId: shop.phone.variantId, quantityMilli: 1000, unitCostMinor: 8_000_00 }]
    })
    const placeholder = old.run(
      'INSERT INTO serial_units (variant_id, serial_primary, created_at) VALUES (?, ?, ?)',
      [
        shop.phone.variantId,
        'PENDING-SERIAL-' + (lastId(old, 'serial_units', 'serial_unit_id') + 1),
        tick++
      ]
    ).lastInsertRowid
    addOldEvent(shop, {
      unitId: placeholder,
      type: 'RECEIVED',
      goodsReceiptItemId: lastId(old, 'goods_receipt_items', 'goods_receipt_item_id'),
      reason: 'Box had no label'
    })

    const snapshot = (db: Database) => ({
      events: db.all(
        `SELECT serial_event_id, serial_unit_id, event_type, occurred_at, by_user_id,
           approved_by_user_id, goods_receipt_item_id, stock_adjustment_item_id, sale_item_id,
           sale_return_item_id, return_condition, new_serial_primary, new_serial_secondary, reason
         FROM serial_events ORDER BY serial_event_id`
      ),
      current: db.all('SELECT * FROM v_serial_current ORDER BY serial_unit_id'),
      status: db.all('SELECT * FROM v_serial_status ORDER BY serial_unit_id'),
      warranty: db.all(
        `SELECT serial_unit_id, sale_item_id, sale_id, invoice_number, sold_at, warranty_months
         FROM v_serial_warranty ORDER BY serial_unit_id`
      ),
      stock: stockOnHand(db, shop.phone.variantId),
      sequences: db.all(
        "SELECT * FROM document_sequences WHERE document_type NOT IN ('warranty_claim', 'estimate', 'sale_order', 'delivery_challan') ORDER BY 1"
      )
    })
    const before = snapshot(old)
    expect(before.status).toEqual([
      expect.objectContaining({ serial_unit_id: a, status: 'SOLD' }),
      expect.objectContaining({ serial_unit_id: b, status: 'IN_STOCK' }),
      expect.objectContaining({ serial_unit_id: c, status: 'IN_STOCK' }),
      expect.objectContaining({ serial_unit_id: d, status: 'WRITTEN_OFF' }),
      expect.objectContaining({ serial_unit_id: e, status: 'IN_STOCK' }),
      expect.objectContaining({ serial_unit_id: placeholder, status: 'IN_STOCK' })
    ])
    expect(old.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    old.close()

    // 2. Release 1.2.2 opens it.
    const { db, migration } = openStoreDatabase({
      path: dbPath,
      backupDir,
      appVersion: '1.2.2',
      verifyIntegrity: true,
      clock: fixedClock,
      logger: createTestLogger()
    })
    try {
      expect(migration.fromVersion).toBe(24)
      expect(migration.applied).toEqual([
        25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39
      ])
      expect(migration.backupPath).toContain('pre-migration-v24-to-v39')
      expect(existsSync(migration.backupPath!)).toBe(true)

      // Every event kept with its id; every status, name and warranty the same.
      expect(snapshot(db)).toEqual(before)
      expect(db.all('SELECT DISTINCT warranty_ends_on FROM v_serial_warranty')).toEqual([
        { warranty_ends_on: null }
      ])
      expect(
        db.get(
          `SELECT count(*) AS n FROM serial_events
           WHERE supplier_credit_note_item_id IS NOT NULL OR warranty_claim_id IS NOT NULL`
        )
      ).toEqual({ n: 0 })
      expect(db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
      expect(db.get('SELECT count(*) AS n FROM warranty_claims')).toEqual({ n: 0 })
      expect(checkIntegrity(db, 'full').ok).toBe(true)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])

      // The rules still hold after the rebuild.
      const upgraded = { ...shop, db }
      const next = insertSale(db, {
        invoiceNumber: 'INV000004',
        cashierId: shop.userId,
        lines: [
          { variantId: shop.phone.variantId, quantityMilli: 1000, unitPriceMinor: 10_000_00 }
        ],
        payments: [{ methodCode: 'cash', amountMinor: 10_000_00 }]
      })
      expect(() =>
        addEvent(upgraded, { unitId: a, type: 'SOLD', saleItemId: next.saleItemIds[0]! })
      ).toThrow(/not allowed for the device in its current status/)
      expect(() =>
        db.run('UPDATE serial_events SET reason = ? WHERE serial_event_id = 1', ['x'])
      ).toThrow(/immutable/)
      expect(() =>
        db.run(
          'INSERT INTO serial_units (variant_id, serial_primary, created_at) VALUES (?, ?, 1)',
          [shop.phone.variantId, 'SN-5-FIXED']
        )
      ).toThrow(/already belongs to another device of this product/)

      // A device sold before the upgrade can have a warranty claim.
      const claimId = openClaim(upgraded, a, saleOne.saleItemId)
      expect(claimStatus(db, claimId)).toBe('OPEN')
    } finally {
      db.close()
    }
  })
})
