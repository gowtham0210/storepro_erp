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
 * M25-01: the serial tables, the views that work out a device's status, and the rules
 * that stop a bad history even if a service has a bug. See docs/electronics.md §3 to §6.
 */

interface Shop {
  db: Database
  userId: number
  /** A tracked product (serial settings on) and a plain one. */
  phone: { productId: number; variantId: number }
  cable: { productId: number; variantId: number }
  /** A second tracked product, to test uniqueness per product. */
  tablet: { productId: number; variantId: number }
}

function setUpShop(db: Database): Shop {
  insertBusiness(db)
  const userId = insertUser(db, 'owner1', 'administrator')
  const taxClassId = insertTaxClass(db, 'GST 18%', 1800)
  const make = (name: string, sku: string): { productId: number; variantId: number } => {
    const { productId, variantIds } = insertProduct(db, {
      name,
      taxClassId,
      variants: [{ sku, priceMinor: 10_000_00 }]
    })
    return { productId, variantId: variantIds[0]! }
  }
  const phone = make('Phone X', 'PHONE-X')
  const cable = make('Cable', 'CABLE')
  const tablet = make('Tablet Y', 'TABLET-Y')
  for (const p of [phone, tablet]) {
    db.run(
      'INSERT INTO serial_settings (product_id, tracks_serials, warranty_months) VALUES (?, 1, 12)',
      [p.productId]
    )
  }
  return { db, userId, phone, cable, tablet }
}

let tick = 1_800_000_000_000
function addUnit(
  shop: Shop,
  variantId: number,
  primary: string,
  secondary: string | null = null
): number {
  return shop.db.run(
    'INSERT INTO serial_units (variant_id, serial_primary, serial_secondary, created_at) VALUES (?, ?, ?, ?)',
    [variantId, primary, secondary, tick++]
  ).lastInsertRowid
}

interface EventSpec {
  unitId: number
  type: string
  link?: Partial<{
    goodsReceiptItemId: number
    stockAdjustmentItemId: number
    saleItemId: number
    saleReturnItemId: number
  }>
  condition?: string
  reason?: string
  newPrimary?: string
  newSecondary?: string | null
}

function addEvent(shop: Shop, spec: EventSpec): number {
  const l = spec.link ?? {}
  return shop.db.run(
    `INSERT INTO serial_events (serial_unit_id, event_type, occurred_at, by_user_id,
       goods_receipt_item_id, stock_adjustment_item_id, sale_item_id, sale_return_item_id,
       return_condition, new_serial_primary, new_serial_secondary, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      spec.unitId,
      spec.type,
      tick++,
      shop.userId,
      l.goodsReceiptItemId ?? null,
      l.stockAdjustmentItemId ?? null,
      l.saleItemId ?? null,
      l.saleReturnItemId ?? null,
      spec.condition ?? null,
      spec.newPrimary ?? null,
      spec.newSecondary ?? null,
      spec.reason ?? null
    ]
  ).lastInsertRowid
}

/** Receives `serials.length` phones in one posted receipt. */
function receive(
  shop: Shop,
  serials: string[],
  variantId = shop.phone.variantId,
  receiptNumber = 'GRN000001'
): { unitIds: number[]; receiptItemId: number } {
  const supplierId = shop.db.get<{ n: number }>('SELECT count(*) AS n FROM suppliers')!.n
    ? 1
    : insertSupplier(shop.db, 'Sri Balaji Traders')
  insertGoodsReceipt(shop.db, {
    receiptNumber,
    supplierId,
    userId: shop.userId,
    lines: [{ variantId, quantityMilli: serials.length * 1000, unitCostMinor: 8_000_00 }]
  })
  const receiptItemId = shop.db.get<{ id: number }>(
    'SELECT max(goods_receipt_item_id) AS id FROM goods_receipt_items'
  )!.id
  const unitIds = serials.map((s) => {
    const unitId = addUnit(shop, variantId, s)
    addEvent(shop, { unitId, type: 'RECEIVED', link: { goodsReceiptItemId: receiptItemId } })
    return unitId
  })
  return { unitIds, receiptItemId }
}

function sell(shop: Shop, variantId: number, quantity: number, invoice = 'INV000001'): number[] {
  return insertSale(shop.db, {
    invoiceNumber: invoice,
    cashierId: shop.userId,
    lines: [{ variantId, quantityMilli: quantity * 1000, unitPriceMinor: 10_000_00 }],
    payments: [{ methodCode: 'cash', amountMinor: quantity * 10_000_00 }]
  }).saleItemIds
}

const status = (db: Database, unitId: number): string | undefined =>
  db.get<{ status: string }>('SELECT status FROM v_serial_status WHERE serial_unit_id = ?', [
    unitId
  ])?.status
const parity = (db: Database): unknown[] => db.all('SELECT * FROM v_serial_stock_parity')

describe('serial tables (M25-01)', () => {
  const getDb = useMigratedDb()

  describe('devices and uniqueness', () => {
    it('accepts a device and finds it by its current identifiers', () => {
      const shop = setUpShop(getDb())
      const unitId = addUnit(shop, shop.phone.variantId, '356938035643809', '490154203237518')
      expect(
        shop.db.get(
          'SELECT serial_primary, serial_secondary FROM v_serial_current WHERE serial_unit_id = ?',
          [unitId]
        )
      ).toEqual({ serial_primary: '356938035643809', serial_secondary: '490154203237518' })
    })

    it('refuses a device whose product does not track serial numbers', () => {
      const shop = setUpShop(getDb())
      expect(() => addUnit(shop, shop.cable.variantId, 'ABC123')).toThrow(/does not track serial/)
      shop.db.run('UPDATE serial_settings SET tracks_serials = 0 WHERE product_id = ?', [
        shop.phone.productId
      ])
      expect(() => addUnit(shop, shop.phone.variantId, 'ABC123')).toThrow(/does not track serial/)
    })

    it('makes a 15-digit IMEI unique across the whole store, in either slot', () => {
      const shop = setUpShop(getDb())
      addUnit(shop, shop.phone.variantId, '356938035643809', '490154203237518')
      // Same product, another product: both refused
      expect(() => addUnit(shop, shop.phone.variantId, '356938035643809')).toThrow(
        /already belongs/
      )
      expect(() => addUnit(shop, shop.tablet.variantId, '356938035643809')).toThrow(
        /already belongs/
      )
      // The first device's second slot is taken too
      expect(() => addUnit(shop, shop.tablet.variantId, '490154203237518')).toThrow(
        /already belongs/
      )
      expect(() =>
        addUnit(shop, shop.tablet.variantId, '356938035643817', '490154203237518')
      ).toThrow(/second identifier already belongs/)
      expect(() =>
        addUnit(shop, shop.tablet.variantId, '356938035643817', '356938035643809')
      ).toThrow(/second identifier already belongs/)
    })

    it('makes any other serial unique per product only', () => {
      const shop = setUpShop(getDb())
      addUnit(shop, shop.phone.variantId, 'SN-100')
      expect(() => addUnit(shop, shop.phone.variantId, 'SN-100')).toThrow(/of this product/)
      expect(() => addUnit(shop, shop.tablet.variantId, 'SN-100')).not.toThrow()
    })

    it('shares uniqueness across the variants of one product', () => {
      const shop = setUpShop(getDb())
      const second = shop.db.run(
        `INSERT INTO product_variants (product_id, variant_name, sku, unit_code, selling_price_minor,
           created_at, updated_at) VALUES (?, '256 GB', 'PHONE-X-256', 'pcs', 1000000, 1, 1)`,
        [shop.phone.productId]
      ).lastInsertRowid
      addUnit(shop, shop.phone.variantId, 'SN-200')
      expect(() => addUnit(shop, second, 'SN-200')).toThrow(/of this product/)
    })

    it('needs an IMEI first for a second identifier, and a different one', () => {
      const shop = setUpShop(getDb())
      expect(() => addUnit(shop, shop.phone.variantId, 'SN-300', '490154203237518')).toThrow(
        /needs a 15-digit IMEI/
      )
      expect(() =>
        addUnit(shop, shop.phone.variantId, '490154203237518', '490154203237518')
      ).toThrow(/must differ/)
      // The column itself only holds 15 digits
      expect(() => addUnit(shop, shop.phone.variantId, '356938035643809', 'ABC')).toThrow()
    })

    it('reserves the PENDING-SERIAL- prefix for the device with that id', () => {
      const shop = setUpShop(getDb())
      expect(() => addUnit(shop, shop.phone.variantId, 'PENDING-SERIAL-999')).toThrow(
        /only made by StorePro/
      )
      const nextId = shop.db.get<{ n: number }>(
        'SELECT coalesce(max(serial_unit_id), 0) + 1 AS n FROM serial_units'
      )!.n
      expect(() => addUnit(shop, shop.phone.variantId, `PENDING-SERIAL-${nextId}`)).not.toThrow()
    })

    it('rejects too short and too long identifiers', () => {
      const shop = setUpShop(getDb())
      expect(() => addUnit(shop, shop.phone.variantId, 'AB')).toThrow()
      expect(() => addUnit(shop, shop.phone.variantId, 'A'.repeat(65))).toThrow()
    })
  })

  describe('append-only', () => {
    it('does not allow a device, an event or a warranty to be changed or deleted', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'])
      expect(() => shop.db.run("UPDATE serial_units SET serial_primary = 'X-X'")).toThrow(
        /immutable/
      )
      expect(() => shop.db.run('DELETE FROM serial_units')).toThrow(/immutable/)
      expect(() => shop.db.run("UPDATE serial_events SET reason = 'x'")).toThrow(/immutable/)
      expect(() => shop.db.run('DELETE FROM serial_events')).toThrow(/immutable/)

      const saleItemId = sell(shop, shop.phone.variantId, 1)[0]!
      shop.db.run(
        'INSERT INTO sale_item_warranties (sale_item_id, warranty_months) VALUES (?, 12)',
        [saleItemId]
      )
      expect(() => shop.db.run('UPDATE sale_item_warranties SET warranty_months = 1')).toThrow(
        /immutable/
      )
      expect(() => shop.db.run('DELETE FROM sale_item_warranties')).toThrow(/immutable/)
      expect(unitIds).toHaveLength(1)
    })
  })

  describe('statuses and legal steps', () => {
    it('works the status out from the latest event, and not from a stored column', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'])
      const unit = unitIds[0]!
      expect(status(shop.db, unit)).toBe('IN_STOCK')

      const saleItemId = sell(shop, shop.phone.variantId, 1)[0]!
      addEvent(shop, { unitId: unit, type: 'SOLD', link: { saleItemId } })
      expect(status(shop.db, unit)).toBe('SOLD')

      // A correction does not change the status
      addEvent(shop, {
        unitId: unit,
        type: 'SERIAL_CORRECTED',
        newPrimary: 'SN-1B',
        reason: 'typo'
      })
      expect(status(shop.db, unit)).toBe('SOLD')
    })

    it('refuses to sell a device twice, or one that is not in stock', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1', 'SN-2'])
      const saleItemId = sell(shop, shop.phone.variantId, 2)[0]!
      addEvent(shop, { unitId: unitIds[0]!, type: 'SOLD', link: { saleItemId } })
      expect(() =>
        addEvent(shop, { unitId: unitIds[0]!, type: 'SOLD', link: { saleItemId } })
      ).toThrow(/not allowed for the device/)
      // A second sale of the same device on another invoice
      const other = sell(shop, shop.phone.variantId, 1, 'INV000002')[0]!
      expect(() =>
        addEvent(shop, { unitId: unitIds[0]!, type: 'SOLD', link: { saleItemId: other } })
      ).toThrow(/not allowed for the device/)
    })

    it('refuses to receive a device twice', () => {
      const shop = setUpShop(getDb())
      const { unitIds, receiptItemId } = receive(shop, ['SN-1', 'SN-2'])
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'RECEIVED',
          link: { goodsReceiptItemId: receiptItemId }
        })
      ).toThrow(/not allowed for the device/)
    })

    it('refuses a correction on a device with no history', () => {
      const shop = setUpShop(getDb())
      const unit = addUnit(shop, shop.phone.variantId, 'SN-1')
      expect(() =>
        addEvent(shop, {
          unitId: unit,
          type: 'SERIAL_CORRECTED',
          newPrimary: 'SN-2',
          reason: 'typo'
        })
      ).toThrow(/no history yet/)
    })

    it('checks each event names the right kind of document, and only that', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'])
      const saleItemId = sell(shop, shop.phone.variantId, 1)[0]!
      // SOLD without a sale line, and with a receipt line
      expect(() => addEvent(shop, { unitId: unitIds[0]!, type: 'SOLD' })).toThrow()
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'SOLD',
          link: { saleItemId, goodsReceiptItemId: 1 }
        })
      ).toThrow()
      // A faulty write-off and a correction need a reason; a correction needs new values
      expect(() => addEvent(shop, { unitId: unitIds[0]!, type: 'FAULTY_WRITTEN_OFF' })).toThrow()
      expect(() =>
        addEvent(shop, { unitId: unitIds[0]!, type: 'SERIAL_CORRECTED', reason: 'x' })
      ).toThrow()
      expect(() => addEvent(shop, { unitId: unitIds[0]!, type: 'NOT_A_THING' })).toThrow()
      // A blank reason is no reason
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'SERIAL_CORRECTED',
          newPrimary: 'SN-9',
          reason: '  '
        })
      ).toThrow()
    })

    it('checks the line is for the same product and has room for the device', () => {
      const shop = setUpShop(getDb())
      // A receipt line for the tablet cannot receive a phone
      const tabletReceipt = receive(shop, ['T-1'], shop.tablet.variantId)
      const phone = addUnit(shop, shop.phone.variantId, 'SN-1')
      expect(() =>
        addEvent(shop, {
          unitId: phone,
          type: 'RECEIVED',
          link: { goodsReceiptItemId: tabletReceipt.receiptItemId }
        })
      ).toThrow(/different product/)
      // A line of 1 has room for 1 device only
      const extra = addUnit(shop, shop.tablet.variantId, 'T-2')
      expect(() =>
        addEvent(shop, {
          unitId: extra,
          type: 'RECEIVED',
          link: { goodsReceiptItemId: tabletReceipt.receiptItemId }
        })
      ).toThrow(/more serial numbers than the receipt line/)
      // A sale line of 1
      const received = receive(shop, ['SN-A', 'SN-B'], shop.phone.variantId, 'GRN000002')
      const saleItemId = sell(shop, shop.phone.variantId, 1)[0]!
      addEvent(shop, { unitId: received.unitIds[0]!, type: 'SOLD', link: { saleItemId } })
      expect(() =>
        addEvent(shop, { unitId: received.unitIds[1]!, type: 'SOLD', link: { saleItemId } })
      ).toThrow(/more serial numbers than the sale line/)
      // A sale line for another product
      const tabletSale = sell(shop, shop.tablet.variantId, 1, 'INV000002')[0]!
      expect(() =>
        addEvent(shop, {
          unitId: received.unitIds[1]!,
          type: 'SOLD',
          link: { saleItemId: tabletSale }
        })
      ).toThrow(/different product/)
    })

    it('needs a reason for a device with a placeholder serial', () => {
      const shop = setUpShop(getDb())
      const nextId = shop.db.get<{ n: number }>(
        'SELECT coalesce(max(serial_unit_id), 0) + 1 AS n FROM serial_units'
      )!.n
      const unit = addUnit(shop, shop.phone.variantId, `PENDING-SERIAL-${nextId}`)
      insertGoodsReceipt(shop.db, {
        receiptNumber: 'GRN000001',
        supplierId: insertSupplier(shop.db, 'Sri Balaji Traders'),
        userId: shop.userId,
        lines: [{ variantId: shop.phone.variantId, quantityMilli: 1000, unitCostMinor: 1 }]
      })
      const link = { goodsReceiptItemId: 1 }
      expect(() => addEvent(shop, { unitId: unit, type: 'RECEIVED', link })).toThrow(
        /needs a reason/
      )
      addEvent(shop, {
        unitId: unit,
        type: 'RECEIVED',
        link,
        reason: 'supplier sent no serial list'
      })
      const saleItemId = sell(shop, shop.phone.variantId, 1)[0]!
      expect(() => addEvent(shop, { unitId: unit, type: 'SOLD', link: { saleItemId } })).toThrow(
        /needs a reason/
      )
      addEvent(shop, {
        unitId: unit,
        type: 'SOLD',
        link: { saleItemId },
        reason: 'sold before the box was opened'
      })
      expect(status(shop.db, unit)).toBe('SOLD')
    })
  })

  describe('corrections', () => {
    it('frees the old value and keeps the old entry', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1', 'SN-2'])
      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'SERIAL_CORRECTED',
        newPrimary: 'SN-1B',
        reason: 'typo'
      })
      expect(
        shop.db.get('SELECT serial_primary FROM v_serial_current WHERE serial_unit_id = ?', [
          unitIds[0]!
        ])
      ).toEqual({ serial_primary: 'SN-1B' })
      // The old value is free again (for the same product), the new one is taken
      expect(() => addUnit(shop, shop.phone.variantId, 'SN-1')).not.toThrow()
      expect(() => addUnit(shop, shop.phone.variantId, 'SN-1B')).toThrow(/of this product/)
      // The first entry is still there
      expect(
        shop.db.get<{ n: number }>(
          'SELECT count(*) AS n FROM serial_events WHERE serial_unit_id = ?',
          [unitIds[0]!]
        )!.n
      ).toBe(2)
    })

    it('follows the latest correction only', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'])
      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'SERIAL_CORRECTED',
        newPrimary: 'SN-1B',
        reason: 'typo'
      })
      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'SERIAL_CORRECTED',
        newPrimary: 'SN-1C',
        reason: 'typo again'
      })
      expect(shop.db.all('SELECT serial_primary FROM v_serial_current')).toEqual([
        { serial_primary: 'SN-1C' }
      ])
      expect(() => addUnit(shop, shop.phone.variantId, 'SN-1B')).not.toThrow()
    })

    it('applies the uniqueness rules to the new values', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1', 'SN-2', '356938035643809'])
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'SERIAL_CORRECTED',
          newPrimary: 'SN-2',
          reason: 'x'
        })
      ).toThrow(/of this product/)
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'SERIAL_CORRECTED',
          newPrimary: '356938035643809',
          reason: 'x'
        })
      ).toThrow(/already belongs/)
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[1]!,
          type: 'SERIAL_CORRECTED',
          newPrimary: '490154203237518',
          newSecondary: '356938035643809',
          reason: 'x'
        })
      ).toThrow(/second identifier already belongs/)
      // Correcting a device to the value it already has is not a clash with itself
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[2]!,
          type: 'SERIAL_CORRECTED',
          newPrimary: '356938035643809',
          newSecondary: '490154203237518',
          reason: 'add second IMEI'
        })
      ).not.toThrow()
    })

    it('refuses the placeholder prefix, and a second identifier without an IMEI', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'])
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'SERIAL_CORRECTED',
          newPrimary: 'PENDING-SERIAL-1',
          reason: 'x'
        })
      ).toThrow(/only made by StorePro/)
      expect(() =>
        addEvent(shop, {
          unitId: unitIds[0]!,
          type: 'SERIAL_CORRECTED',
          newPrimary: 'SN-1B',
          newSecondary: '490154203237518',
          reason: 'x'
        })
      ).toThrow(/needs a 15-digit IMEI/)
    })

    it('lets a placeholder be filled in with its real serial', () => {
      const shop = setUpShop(getDb())
      const nextId = shop.db.get<{ n: number }>(
        'SELECT coalesce(max(serial_unit_id), 0) + 1 AS n FROM serial_units'
      )!.n
      const unit = addUnit(shop, shop.phone.variantId, `PENDING-SERIAL-${nextId}`)
      insertGoodsReceipt(shop.db, {
        receiptNumber: 'GRN000001',
        supplierId: insertSupplier(shop.db, 'Sri Balaji Traders'),
        userId: shop.userId,
        lines: [{ variantId: shop.phone.variantId, quantityMilli: 1000, unitCostMinor: 1 }]
      })
      addEvent(shop, {
        unitId: unit,
        type: 'RECEIVED',
        link: { goodsReceiptItemId: 1 },
        reason: 'no serial list'
      })
      addEvent(shop, {
        unitId: unit,
        type: 'SERIAL_CORRECTED',
        newPrimary: 'REAL-123',
        reason: 'backfill'
      })
      expect(
        shop.db.get('SELECT serial_primary FROM v_serial_current WHERE serial_unit_id = ?', [unit])
      ).toEqual({
        serial_primary: 'REAL-123'
      })
    })
  })

  describe('sale, void and return', () => {
    function sold(
      shop: Shop,
      count: number
    ): { unitIds: number[]; saleId: number; saleItemId: number } {
      const { unitIds } = receive(
        shop,
        Array.from({ length: count }, (_, i) => `SN-${i + 1}`)
      )
      const sale = insertSale(shop.db, {
        invoiceNumber: 'INV000001',
        cashierId: shop.userId,
        lines: [
          {
            variantId: shop.phone.variantId,
            quantityMilli: count * 1000,
            unitPriceMinor: 10_000_00
          }
        ],
        payments: [{ methodCode: 'cash', amountMinor: count * 10_000_00 }]
      })
      const saleItemId = sale.saleItemIds[0]!
      for (const unitId of unitIds) addEvent(shop, { unitId, type: 'SOLD', link: { saleItemId } })
      return { unitIds, saleId: sale.saleId, saleItemId }
    }

    it('returns a device only on the invoice that sold it, as the return line says', () => {
      const shop = setUpShop(getDb())
      const first = sold(shop, 1)
      const otherSale = insertSale(shop.db, {
        invoiceNumber: 'INV000002',
        cashierId: shop.userId,
        lines: [
          { variantId: shop.phone.variantId, quantityMilli: 1000, unitPriceMinor: 10_000_00 }
        ],
        payments: [{ methodCode: 'cash', amountMinor: 10_000_00 }]
      })
      // A return on the other invoice names the first invoice's device: refused
      const wrongReturn = insertReturn(shop.db, {
        returnNumber: 'RET000001',
        saleId: otherSale.saleId,
        userId: shop.userId,
        items: [
          {
            saleItemId: otherSale.saleItemIds[0]!,
            quantityMilli: 1000,
            creditAmountMinor: 10_000_00
          }
        ]
      })
      const wrongItem = shop.db.get<{ id: number }>(
        'SELECT sale_return_item_id AS id FROM sale_return_items WHERE sale_return_id = ?',
        [wrongReturn]
      )!.id
      expect(() =>
        addEvent(shop, {
          unitId: first.unitIds[0]!,
          type: 'RETURNED_RESTOCK',
          condition: 'sealed',
          link: { saleReturnItemId: wrongItem }
        })
      ).toThrow(/only be returned on the invoice that sold it/)

      // The right invoice, but the wrong choice for the goods
      const returnId = insertReturn(shop.db, {
        returnNumber: 'RET000002',
        saleId: first.saleId,
        userId: shop.userId,
        items: [
          {
            saleItemId: first.saleItemId,
            quantityMilli: 1000,
            creditAmountMinor: 10_000_00,
            disposition: 'quarantine'
          }
        ]
      })
      const itemId = shop.db.get<{ id: number }>(
        'SELECT sale_return_item_id AS id FROM sale_return_items WHERE sale_return_id = ?',
        [returnId]
      )!.id
      expect(() =>
        addEvent(shop, {
          unitId: first.unitIds[0]!,
          type: 'RETURNED_RESTOCK',
          condition: 'sealed',
          link: { saleReturnItemId: itemId }
        })
      ).toThrow(/does not match the return line/)
      addEvent(shop, {
        unitId: first.unitIds[0]!,
        type: 'RETURNED_FAULTY',
        condition: 'faulty',
        link: { saleReturnItemId: itemId }
      })
      expect(status(shop.db, first.unitIds[0]!)).toBe('FAULTY')
      // And it cannot be returned a second time
      expect(() =>
        addEvent(shop, {
          unitId: first.unitIds[0]!,
          type: 'RETURNED_FAULTY',
          condition: 'faulty',
          link: { saleReturnItemId: itemId }
        })
      ).toThrow(/not allowed for the device/)
    })

    it('never puts a faulty device back in stock', () => {
      const shop = setUpShop(getDb())
      const s = sold(shop, 1)
      const returnId = insertReturn(shop.db, {
        returnNumber: 'RET000001',
        saleId: s.saleId,
        userId: shop.userId,
        items: [{ saleItemId: s.saleItemId, quantityMilli: 1000, creditAmountMinor: 10_000_00 }]
      })
      const itemId = shop.db.get<{ id: number }>(
        'SELECT sale_return_item_id AS id FROM sale_return_items WHERE sale_return_id = ?',
        [returnId]
      )!.id
      expect(() =>
        addEvent(shop, {
          unitId: s.unitIds[0]!,
          type: 'RETURNED_RESTOCK',
          condition: 'faulty',
          link: { saleReturnItemId: itemId }
        })
      ).toThrow()
      expect(() =>
        addEvent(shop, {
          unitId: s.unitIds[0]!,
          type: 'RETURNED_RESTOCK',
          link: { saleReturnItemId: itemId }
        })
      ).toThrow()
    })

    it('voids a sale only after the sale was voided, on the line that sold the device', () => {
      const shop = setUpShop(getDb())
      const s = sold(shop, 1)
      expect(() =>
        addEvent(shop, {
          unitId: s.unitIds[0]!,
          type: 'SALE_VOIDED',
          link: { saleItemId: s.saleItemId }
        })
      ).toThrow(/has not been voided/)
      insertVoid(shop.db, s.saleId, shop.userId)
      addEvent(shop, {
        unitId: s.unitIds[0]!,
        type: 'SALE_VOIDED',
        link: { saleItemId: s.saleItemId }
      })
      expect(status(shop.db, s.unitIds[0]!)).toBe('IN_STOCK')
    })

    it('keeps stock equal to the devices on the shelf after receive, sell, void and return', () => {
      const shop = setUpShop(getDb())
      expect(parity(shop.db)).toEqual([])
      const s = sold(shop, 3)
      expect(stockOnHand(shop.db, shop.phone.variantId)).toBe(0)
      expect(parity(shop.db)).toEqual([])

      // Return one back to stock
      const returnId = insertReturn(shop.db, {
        returnNumber: 'RET000001',
        saleId: s.saleId,
        userId: shop.userId,
        items: [{ saleItemId: s.saleItemId, quantityMilli: 1000, creditAmountMinor: 10_000_00 }]
      })
      // Stock moved but the device is still SOLD: parity must show it
      expect(parity(shop.db)).toEqual([
        { variant_id: shop.phone.variantId, on_hand_milli: 1000, serial_milli: 0 }
      ])
      const itemId = shop.db.get<{ id: number }>(
        'SELECT sale_return_item_id AS id FROM sale_return_items WHERE sale_return_id = ?',
        [returnId]
      )!.id
      addEvent(shop, {
        unitId: s.unitIds[0]!,
        type: 'RETURNED_RESTOCK',
        condition: 'sealed',
        link: { saleReturnItemId: itemId }
      })
      expect(parity(shop.db)).toEqual([])
      expect(shop.db.get('SELECT count(*) AS n FROM v_serial_warranty')).toEqual({ n: 0 })
    })

    it('keeps parity after a stock adjustment that names its devices', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1', 'SN-2'])
      // Damage: one device out
      insertAdjustment(shop.db, {
        adjustmentNumber: 'ADJ000001',
        reasonCode: 'damage',
        userId: shop.userId,
        lines: [{ variantId: shop.phone.variantId, quantityDeltaMilli: -1000 }]
      })
      const outItem = shop.db.get<{ id: number }>(
        'SELECT max(stock_adjustment_item_id) AS id FROM stock_adjustment_items'
      )!.id
      expect(parity(shop.db)).toHaveLength(1)
      // Wrong direction is refused
      const fresh = addUnit(shop, shop.phone.variantId, 'SN-9')
      expect(() =>
        addEvent(shop, {
          unitId: fresh,
          type: 'ADJUSTED_IN',
          link: { stockAdjustmentItemId: outItem }
        })
      ).toThrow(/does not add stock/)
      addEvent(shop, {
        unitId: unitIds[0]!,
        type: 'ADJUSTED_OUT',
        link: { stockAdjustmentItemId: outItem }
      })
      expect(parity(shop.db)).toEqual([])
      expect(status(shop.db, unitIds[0]!)).toBe('WRITTEN_OFF')
      // A written-off device's serial stays reserved
      expect(() => addUnit(shop, shop.phone.variantId, 'SN-1')).toThrow(/of this product/)
    })

    it('lists a sale in the warranty view until the device is voided or returned', () => {
      const shop = setUpShop(getDb())
      const s = sold(shop, 1)
      expect(shop.db.all('SELECT * FROM v_serial_warranty')).toEqual([])
      shop.db.run(
        'INSERT INTO sale_item_warranties (sale_item_id, warranty_months) VALUES (?, 12)',
        [s.saleItemId]
      )
      expect(
        shop.db.all('SELECT serial_unit_id, invoice_number, warranty_months FROM v_serial_warranty')
      ).toEqual([
        { serial_unit_id: s.unitIds[0], invoice_number: 'INV000001', warranty_months: 12 }
      ])
      insertVoid(shop.db, s.saleId, shop.userId)
      addEvent(shop, {
        unitId: s.unitIds[0]!,
        type: 'SALE_VOIDED',
        link: { saleItemId: s.saleItemId }
      })
      expect(shop.db.all('SELECT * FROM v_serial_warranty')).toEqual([])
    })

    it('writes off a faulty device only with a reason, and only from faulty', () => {
      const shop = setUpShop(getDb())
      const s = sold(shop, 1)
      expect(() =>
        addEvent(shop, { unitId: s.unitIds[0]!, type: 'FAULTY_WRITTEN_OFF', reason: 'x' })
      ).toThrow(/not allowed for the device/)
    })
  })

  describe('held bills', () => {
    it('keeps serials on a held line, only for devices of that line’s product', () => {
      const shop = setUpShop(getDb())
      const { unitIds } = receive(shop, ['SN-1'])
      const tabletUnit = addUnit(shop, shop.tablet.variantId, 'T-1')
      const heldId = shop.db.run(
        `INSERT INTO held_bills (label, held_by_user_id, held_at) VALUES ('Table 1', ?, 1)`,
        [shop.userId]
      ).lastInsertRowid
      const lineId = shop.db.run(
        `INSERT INTO held_bill_items (held_bill_id, line_number, variant_id, quantity_milli)
         VALUES (?, 1, ?, 1000)`,
        [heldId, shop.phone.variantId]
      ).lastInsertRowid
      shop.db.run(
        'INSERT INTO held_bill_item_serials (held_bill_item_id, serial_unit_id) VALUES (?, ?)',
        [lineId, unitIds[0]!]
      )
      expect(() =>
        shop.db.run(
          'INSERT INTO held_bill_item_serials (held_bill_item_id, serial_unit_id) VALUES (?, ?)',
          [lineId, tabletUnit]
        )
      ).toThrow(/different product/)
      // Deleting the held bill removes its serials, not the device
      shop.db.run('DELETE FROM held_bills WHERE held_bill_id = ?', [heldId])
      expect(shop.db.get('SELECT count(*) AS n FROM held_bill_item_serials')).toEqual({ n: 0 })
      expect(shop.db.get('SELECT count(*) AS n FROM serial_units')).toEqual({ n: 2 })
    })
  })

  describe('lookups use the indexes', () => {
    it('finds a device by serial, IMEI or either slot without scanning every device', () => {
      const shop = setUpShop(getDb())
      receive(shop, ['SN-1'])
      const plan = (sql: string): string =>
        shop.db
          .all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ['SN-1'])
          .map((r) => r.detail)
          .join('\n')
      const byPrimary = plan('SELECT serial_unit_id FROM v_serial_current WHERE serial_primary = ?')
      expect(byPrimary).toMatch(/SEARCH .*serial_units_serial_primary/)
      expect(byPrimary).toMatch(/SEARCH .*serial_events_new_serial_primary/)
      const bySecondary = plan(
        'SELECT serial_unit_id FROM v_serial_current WHERE serial_secondary = ?'
      )
      expect(bySecondary).toMatch(/serial_units_serial_secondary/)
      const statusPlan = plan('SELECT status FROM v_serial_status WHERE serial_unit_id = ?')
      expect(statusPlan).toMatch(/serial_events_serial_unit_id/)
    })
  })

  it('has no foreign key violations and passes the integrity check', () => {
    const shop = setUpShop(getDb())
    receive(shop, ['SN-1'])
    expect(shop.db.all('PRAGMA foreign_key_check')).toEqual([])
    expect(checkIntegrity(shop.db, 'full').ok).toBe(true)
  })
})

describe('upgrade from 0021 to 0022 (M25-01)', () => {
  const getTempDir = useTempDir()

  it('adds empty serial tables and changes nothing a grocery store sees', () => {
    const userData = getTempDir()
    const dbPath = join(userData, 'data', 'storepro.db')
    const backupDir = join(userData, 'backups')
    mkdirSync(dirname(dbPath), { recursive: true })

    // 1. A store on schema 0021 with stock, a sale, a return and a held bill
    const old = Database.open(dbPath)
    migrate(old, migrations.slice(0, 21), {
      appVersion: '1.2.0',
      backupDir,
      clock: fixedClock,
      logger: createTestLogger()
    })
    insertBusiness(old)
    const userId = insertUser(old, 'owner1', 'administrator')
    const supplierId = insertSupplier(old, 'Sri Balaji Traders')
    const { variantIds } = insertProduct(old, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(old, 'GST 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    })
    const variantId = variantIds[0]!
    insertGoodsReceipt(old, {
      receiptNumber: 'GRN000001',
      supplierId,
      userId,
      lines: [{ variantId, quantityMilli: 12_000, unitCostMinor: 3_050 }]
    })
    const sale = insertSale(old, {
      invoiceNumber: 'INV000001',
      cashierId: userId,
      lines: [{ variantId, quantityMilli: 2_000, unitPriceMinor: 4500 }],
      payments: [{ methodCode: 'cash', amountMinor: 9000 }]
    })
    insertReturn(old, {
      returnNumber: 'RET000001',
      saleId: sale.saleId,
      userId,
      items: [{ saleItemId: sale.saleItemIds[0]!, quantityMilli: 1_000, creditAmountMinor: 4500 }]
    })
    const stockBefore = stockOnHand(old, variantId)
    const salesBefore = old.all('SELECT * FROM sales')
    old.close()

    // 2. Open it with this release
    const { db, migration } = openStoreDatabase({
      path: dbPath,
      backupDir,
      appVersion: '1.2.0',
      verifyIntegrity: true,
      clock: fixedClock,
      logger: createTestLogger()
    })
    try {
      expect(migration.fromVersion).toBe(21)
      expect(migration.applied).toEqual(migrations.slice(21).map((m) => m.version))
      expect(existsSync(migration.backupPath!)).toBe(true)

      // Nothing changed
      expect(stockOnHand(db, variantId)).toBe(stockBefore)
      // The sales rows are the same; the place of supply (0028) is a new column, empty on old rows.
      expect(
        db
          .all<Record<string, unknown>>('SELECT * FROM sales')
          .map(({ place_of_supply_code: place, payment_terms_days: terms, ...rest }) => {
            expect(place).toBeNull()
            expect(terms).toBeNull()
            return rest
          })
      ).toEqual(salesBefore)

      // The new tables are there and empty, and the views work
      for (const table of [
        'serial_settings',
        'serial_units',
        'serial_events',
        'sale_item_warranties',
        'held_bill_item_serials'
      ]) {
        expect(db.get(`SELECT count(*) AS n FROM ${table}`)).toEqual({ n: 0 })
      }
      for (const view of [
        'v_serial_current',
        'v_serial_status',
        'v_serial_warranty',
        'v_serial_stock_parity'
      ]) {
        expect(db.all(`SELECT * FROM ${view}`)).toEqual([])
      }

      // A product can now be set up for serials, and a device received
      const productId = db.get<{ product_id: number }>(
        'SELECT product_id FROM product_variants WHERE variant_id = ?',
        [variantId]
      )!.product_id
      db.run('INSERT INTO serial_settings (product_id, tracks_serials) VALUES (?, 1)', [productId])
      db.run('INSERT INTO serial_units (variant_id, serial_primary, created_at) VALUES (?, ?, 1)', [
        variantId,
        'SOAP-1'
      ])

      expect(checkIntegrity(db, 'full').ok).toBe(true)
      expect(db.all('PRAGMA foreign_key_check')).toEqual([])
    } finally {
      db.close()
    }
  })
})
