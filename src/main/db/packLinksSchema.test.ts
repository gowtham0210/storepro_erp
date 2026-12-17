import { afterEach, describe, expect, it } from 'vitest'
import { createTestLogger } from '../test/helpers'
import { Database } from './database'
import {
  BASE_TIME,
  insertAdjustment,
  insertBusiness,
  insertCustomer,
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
import { checkIntegrity } from './integrity'
import { migrate } from './migrator'
import { migrations } from './migrations'
import { fixedClock, useMigratedDb } from './test/testDb'

function migrateOpts(appVersion: string) {
  return {
    appVersion,
    backupDir: null,
    clock: fixedClock,
    logger: createTestLogger()
  }
}

function useV37Db(): () => Database {
  let db: Database | undefined
  afterEach(() => {
    db?.close()
    db = undefined
  })
  return () => {
    if (!db) {
      db = Database.open(':memory:')
      migrate(db, migrations.slice(0, 37), migrateOpts('1.2.3'))
    }
    return db
  }
}

function assertSound(db: Database): void {
  expect(db.all('PRAGMA foreign_key_check')).toEqual([])
  expect(checkIntegrity(db, 'full')).toMatchObject({ ok: true })
}

function linkPacks(
  db: Database,
  variantId: number,
  stockVariantId: number,
  factorMilli: number
): void {
  db.run(
    `INSERT INTO pack_links (variant_id, stock_variant_id, factor_milli, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
    [variantId, stockVariantId, factorMilli, BASE_TIME, BASE_TIME]
  )
}

function lineAmountMinor(quantityMilli: number, unitPriceMinor: number): number {
  const scaled = quantityMilli * unitPriceMinor + 500
  return (scaled - (scaled % 1000)) / 1000
}

function insertLinkedSale(
  db: Database,
  spec: {
    invoiceNumber: string
    cashierId: number
    variantId: number
    stockVariantId: number
    factorMilli: number
    quantityMilli: number
    unitPriceMinor: number
  }
): { saleId: number; saleItemId: number } {
  const totalMinor = lineAmountMinor(spec.quantityMilli, spec.unitPriceMinor)
  const saleId = db.run(
    `INSERT INTO sales (invoice_number, checkout_key, completed_at, cashier_user_id,
       prices_include_tax, round_off_minor)
     VALUES (?, ?, ?, ?, 1, 0)`,
    [spec.invoiceNumber, `chk-${spec.invoiceNumber}`, BASE_TIME, spec.cashierId]
  ).lastInsertRowid
  const saleItemId = db.run(
    `INSERT INTO sale_items (sale_id, line_number, variant_id, description, unit_code,
       quantity_milli, unit_price_minor, stock_variant_id, pack_factor_milli)
     VALUES (?, 1, ?, 'Biscuit Box', 'box', ?, ?, ?, ?)`,
    [
      saleId,
      spec.variantId,
      spec.quantityMilli,
      spec.unitPriceMinor,
      spec.stockVariantId,
      spec.factorMilli
    ]
  ).lastInsertRowid
  db.run(
    `INSERT INTO sale_payments (sale_id, payment_method_id, amount_minor)
     SELECT ?, payment_method_id, ? FROM payment_methods WHERE method_code = 'cash'`,
    [saleId, totalMinor]
  )
  return { saleId, saleItemId }
}

function insertLinkedReceipt(
  db: Database,
  spec: {
    receiptNumber: string
    supplierId: number
    userId: number
    variantId: number
    stockVariantId: number
    factorMilli: number
    quantityMilli: number
    unitCostMinor: number
  }
): number {
  const receiptId = db.run(
    `INSERT INTO goods_receipts (receipt_number, supplier_id, created_by_user_id,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
    [spec.receiptNumber, spec.supplierId, spec.userId, BASE_TIME, BASE_TIME]
  ).lastInsertRowid
  const receiptItemId = db.run(
    `INSERT INTO goods_receipt_items (goods_receipt_id, line_number, variant_id,
       quantity_milli, unit_cost_minor, stock_variant_id, pack_factor_milli)
     VALUES (?, 1, ?, ?, ?, ?, ?)`,
    [
      receiptId,
      spec.variantId,
      spec.quantityMilli,
      spec.unitCostMinor,
      spec.stockVariantId,
      spec.factorMilli
    ]
  ).lastInsertRowid
  db.run(
    'UPDATE goods_receipts SET posted_at = ?, posted_by_user_id = ? WHERE goods_receipt_id = ?',
    [BASE_TIME, spec.userId, receiptId]
  )
  return receiptItemId
}

function insertLinkedAdjustment(
  db: Database,
  spec: {
    adjustmentNumber: string
    userId: number
    variantId: number
    stockVariantId: number
    factorMilli: number
    quantityDeltaMilli: number
  }
): number {
  const adjustmentId = db.run(
    `INSERT INTO stock_adjustments (adjustment_number, adjustment_reason_code, adjusted_at,
       adjusted_by_user_id)
     VALUES (?, 'count_correction', ?, ?)`,
    [spec.adjustmentNumber, BASE_TIME, spec.userId]
  ).lastInsertRowid
  return db.run(
    `INSERT INTO stock_adjustment_items (stock_adjustment_id, variant_id, quantity_delta_milli,
       stock_variant_id, pack_factor_milli)
     VALUES (?, ?, ?, ?, ?)`,
    [adjustmentId, spec.variantId, spec.quantityDeltaMilli, spec.stockVariantId, spec.factorMilli]
  ).lastInsertRowid
}

function insertOrderOrChallan(
  db: Database,
  spec: {
    kind: 'sale_order' | 'delivery_challan'
    documentNumber: string
    customerId: number
    userId: number
    variantId: number
    stockVariantId: number | null
    factorMilli: number | null
    quantityMilli: number
    unitPriceMinor: number
  }
): { documentId: number; documentItemId: number } {
  const totalMinor = lineAmountMinor(spec.quantityMilli, spec.unitPriceMinor)
  const documentId = db.run(
    `INSERT INTO sales_documents (kind, document_number, customer_id, issued_at, status,
       prices_include_tax, created_by_user_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'open', 1, ?, ?, ?)`,
    [spec.kind, spec.documentNumber, spec.customerId, BASE_TIME, spec.userId, BASE_TIME, BASE_TIME]
  ).lastInsertRowid
  const documentItemId = db.run(
    `INSERT INTO sales_document_items (sales_document_id, line_number, variant_id, description,
       unit_code, quantity_milli, unit_price_minor, taxable_minor, total_minor,
       stock_variant_id, pack_factor_milli)
     VALUES (?, 1, ?, 'Biscuit Box', 'box', ?, ?, ?, ?, ?, ?)`,
    [
      documentId,
      spec.variantId,
      spec.quantityMilli,
      spec.unitPriceMinor,
      totalMinor,
      totalMinor,
      spec.stockVariantId,
      spec.factorMilli
    ]
  ).lastInsertRowid
  return { documentId, documentItemId }
}

interface ShopFixture {
  userId: number
  supplierId: number
  customerId: number
  taxClassId: number
  pieceId: number
  boxId: number
  cartonId: number
}

function setUpShop(db: Database): ShopFixture {
  insertBusiness(db)
  const userId = insertUser(db, 'owner1', 'administrator')
  const supplierId = insertSupplier(db, 'Kaveri Distributors')
  const customerId = insertCustomer(db, 'Meena Stores')
  const taxClassId = insertTaxClass(db, 'GST 5%', 500)
  const { variantIds } = insertProduct(db, {
    name: 'Biscuit',
    taxClassId,
    variants: [
      { variantName: 'Piece', sku: 'BISC-PC', unitCode: 'pcs', priceMinor: 10_00 },
      { variantName: 'Box', sku: 'BISC-BOX', unitCode: 'box', priceMinor: 115_00 },
      { variantName: 'Carton', sku: 'BISC-CTN', unitCode: 'box', priceMinor: 1_300_00 }
    ]
  })
  const [pieceId, boxId, cartonId] = variantIds as [number, number, number]
  return { userId, supplierId, customerId, taxClassId, pieceId, boxId, cartonId }
}

describe('migration 0038 (pack_links)', () => {
  const getV37Db = useV37Db()
  const getDb = useMigratedDb()

  it('preserves every movement and stock figure when upgrading from v37 to v38', () => {
    const db = getV37Db()
    const { userId, supplierId, taxClassId, pieceId, boxId } = setUpShop(db)
    const oil = insertProduct(db, {
      name: 'Sunflower Oil',
      taxClassId,
      variants: [{ variantName: '1 L', sku: 'OIL-1L', unitCode: 'l', priceMinor: 180_00 }]
    })
    const oilId = oil.variantIds[0]!

    insertGoodsReceipt(db, {
      receiptNumber: 'GRN000001',
      supplierId,
      userId,
      lines: [
        { variantId: pieceId, quantityMilli: 50_000, unitCostMinor: 8_00 },
        { variantId: oilId, quantityMilli: 20_000, unitCostMinor: 150_00 }
      ]
    })
    insertAdjustment(db, {
      adjustmentNumber: 'ADJ000001',
      reasonCode: 'opening_stock',
      userId,
      lines: [
        { variantId: boxId, quantityDeltaMilli: 5_000 },
        { variantId: pieceId, quantityDeltaMilli: -2_000 }
      ]
    })
    const returnedSale = insertSale(db, {
      invoiceNumber: 'INV000001',
      cashierId: userId,
      lines: [{ variantId: pieceId, quantityMilli: 4_000, unitPriceMinor: 10_00 }],
      payments: [{ methodCode: 'cash', amountMinor: 40_00 }]
    })
    insertReturn(db, {
      returnNumber: 'CN000001',
      saleId: returnedSale.saleId,
      userId,
      items: [
        {
          saleItemId: returnedSale.saleItemIds[0]!,
          quantityMilli: 1_000,
          disposition: 'restock',
          creditAmountMinor: 10_00
        }
      ],
      refunds: [{ methodCode: 'cash', amountMinor: 10_00 }]
    })
    const voidedSale = insertSale(db, {
      invoiceNumber: 'INV000002',
      cashierId: userId,
      lines: [{ variantId: oilId, quantityMilli: 3_000, unitPriceMinor: 180_00 }],
      payments: [{ methodCode: 'cash', amountMinor: 540_00 }]
    })
    insertVoid(db, voidedSale.saleId, userId)

    const movementsSql = `SELECT movement_type, occurred_at, variant_id, quantity_delta_milli,
                            source_table, source_id, document_number
                          FROM v_inventory_movements
                          ORDER BY source_table, source_id, movement_type`
    const stockSql = 'SELECT variant_id, on_hand_milli FROM v_stock_on_hand ORDER BY variant_id'

    const movementsBefore = db.all(movementsSql)
    const stockBefore = db.all(stockSql)
    expect(movementsBefore.length).toBeGreaterThan(0)

    const result = migrate(db, migrations.slice(0, 38), migrateOpts('1.2.4'))
    expect(result.applied).toEqual([38])

    expect(db.all(movementsSql)).toEqual(movementsBefore)
    expect(db.all(stockSql)).toEqual(stockBefore)
    assertSound(db)
  })

  it('refuses cross-product links, two-level chains, and changing link variants', () => {
    const db = getDb()
    const { taxClassId, pieceId, boxId, cartonId } = setUpShop(db)
    const other = insertProduct(db, {
      name: 'Soap',
      taxClassId,
      variants: [
        { variantName: 'Piece', sku: 'SOAP-PC', unitCode: 'pcs', priceMinor: 30_00 },
        { variantName: 'Box', sku: 'SOAP-BOX', unitCode: 'box', priceMinor: 340_00 },
        { variantName: 'Carton', sku: 'SOAP-CTN', unitCode: 'box', priceMinor: 3_900_00 }
      ]
    })
    const [otherPiece, otherBox, otherCarton] = other.variantIds as [number, number, number]

    // Different product
    expect(() => linkPacks(db, boxId, otherPiece, 12_000)).toThrow(/same product/)

    // Two levels: box -> piece already linked, so carton -> box is refused
    linkPacks(db, boxId, pieceId, 12_000)
    expect(() => linkPacks(db, cartonId, boxId, 10_000)).toThrow(/one level only/)

    // Two levels in the reverse order: carton -> box already linked, so box -> piece is refused
    linkPacks(db, otherCarton, otherBox, 10_000)
    expect(() => linkPacks(db, otherBox, otherPiece, 12_000)).toThrow(/one level only/)

    // Reassigning variants in place is refused, while updating the rate is allowed
    expect(() =>
      db.run('UPDATE pack_links SET stock_variant_id = ? WHERE variant_id = ?', [cartonId, boxId])
    ).toThrow(/cannot be changed/)
    expect(() =>
      db.run('UPDATE pack_links SET variant_id = ? WHERE variant_id = ?', [cartonId, boxId])
    ).toThrow(/cannot be changed/)
    expect(() =>
      db.run('UPDATE pack_links SET factor_milli = 10000 WHERE variant_id = ?', [boxId])
    ).not.toThrow()

    assertSound(db)
  })

  it('refuses rows on any of the five line tables with only one link column set', () => {
    const db = getDb()
    const { userId, supplierId, customerId, pieceId, boxId } = setUpShop(db)

    const { saleId } = insertSale(db, {
      invoiceNumber: 'INV000001',
      cashierId: userId,
      lines: [{ variantId: pieceId, quantityMilli: 1_000, unitPriceMinor: 10_00 }],
      payments: [{ methodCode: 'cash', amountMinor: 10_00 }]
    })
    const receiptId = insertGoodsReceipt(db, {
      receiptNumber: 'GRN000001',
      supplierId,
      userId,
      post: false,
      lines: [{ variantId: pieceId, quantityMilli: 1_000, unitCostMinor: 8_00 }]
    })
    const adjustmentId = insertAdjustment(db, {
      adjustmentNumber: 'ADJ000001',
      reasonCode: 'opening_stock',
      userId,
      lines: [{ variantId: pieceId, quantityDeltaMilli: 1_000 }]
    })
    const docId = db.run(
      `INSERT INTO sales_documents (kind, document_number, customer_id, issued_at, status,
         prices_include_tax, created_by_user_id, created_at, updated_at)
       VALUES ('sale_order', 'SO000001', ?, ?, 'open', 1, ?, ?, ?)`,
      [customerId, BASE_TIME, userId, BASE_TIME, BASE_TIME]
    ).lastInsertRowid
    const noInvReturnId = db.run(
      `INSERT INTO no_invoice_returns (return_number, returned_at, processed_by_user_id, reason)
       VALUES ('CN000001', ?, ?, 'Damaged')`,
      [BASE_TIME, userId]
    ).lastInsertRowid

    const cases: { sql: string; params: (number | null)[] }[] = [
      {
        sql: `INSERT INTO sale_items (sale_id, line_number, variant_id, description, unit_code,
                quantity_milli, unit_price_minor, stock_variant_id, pack_factor_milli)
              VALUES (?, 2, ?, 'Biscuit Box', 'box', 1000, 11500, ?, ?)`,
        params: [saleId, boxId]
      },
      {
        sql: `INSERT INTO goods_receipt_items (goods_receipt_id, line_number, variant_id,
                quantity_milli, unit_cost_minor, stock_variant_id, pack_factor_milli)
              VALUES (?, 2, ?, 1000, 9600, ?, ?)`,
        params: [receiptId, boxId]
      },
      {
        sql: `INSERT INTO stock_adjustment_items (stock_adjustment_id, variant_id,
                quantity_delta_milli, stock_variant_id, pack_factor_milli)
              VALUES (?, ?, 1000, ?, ?)`,
        params: [adjustmentId, boxId]
      },
      {
        sql: `INSERT INTO sales_document_items (sales_document_id, line_number, variant_id,
                description, unit_code, quantity_milli, unit_price_minor, taxable_minor, total_minor,
                stock_variant_id, pack_factor_milli)
              VALUES (?, 1, ?, 'Biscuit Box', 'box', 1000, 11500, 10952, 11500, ?, ?)`,
        params: [docId, boxId]
      },
      {
        sql: `INSERT INTO no_invoice_return_items (no_invoice_return_id, variant_id, description,
                unit_code, disposition, quantity_milli, catalogue_unit_price_minor,
                credit_amount_minor, stock_variant_id, pack_factor_milli)
              VALUES (?, ?, 'Biscuit Box', 'box', 'restock', 1000, 11500, 11500, ?, ?)`,
        params: [noInvReturnId, boxId]
      }
    ]

    for (const c of cases) {
      expect(() => db.run(c.sql, [...c.params, pieceId, null])).toThrow(/CHECK/)
      expect(() => db.run(c.sql, [...c.params, null, 12_000])).toThrow(/CHECK/)
      expect(() => db.run(c.sql, [...c.params, pieceId, 0])).toThrow(/CHECK/)
    }
  })

  it('counts all ten movement types on the smaller pack and skips duplicate challan sales', () => {
    const db = getDb()
    const { userId, supplierId, customerId, pieceId, boxId } = setUpShop(db)
    linkPacks(db, boxId, pieceId, 12_000)

    // 1. goods_receipt: +5 boxes = +60 pcs
    const receiptItemId = insertLinkedReceipt(db, {
      receiptNumber: 'GRN000001',
      supplierId,
      userId,
      variantId: boxId,
      stockVariantId: pieceId,
      factorMilli: 12_000,
      quantityMilli: 5_000,
      unitCostMinor: 96_00
    })

    // 2. purchase_return: -1 box = -12 pcs
    insertSupplierCreditNote(db, {
      creditNoteNumber: 'PRT000001',
      supplierId,
      userId,
      lines: [{ goodsReceiptItemId: receiptItemId, quantityMilli: 1_000, creditAmountMinor: 96_00 }]
    })

    // 3. purchase_return_void: -1 box = -12 pcs, reversed = +12 pcs
    const reversedNoteId = insertSupplierCreditNote(db, {
      creditNoteNumber: 'PRT000002',
      supplierId,
      userId,
      lines: [{ goodsReceiptItemId: receiptItemId, quantityMilli: 1_000, creditAmountMinor: 96_00 }]
    })
    insertSupplierLedgerEntry(db, {
      supplierId,
      userId,
      kind: 'reversal',
      reverses: { creditNoteId: reversedNoteId }
    })

    // 4. adjustment: +2 boxes = +24 pcs
    const adjItemId = insertLinkedAdjustment(db, {
      adjustmentNumber: 'ADJ000001',
      userId,
      variantId: boxId,
      stockVariantId: pieceId,
      factorMilli: 12_000,
      quantityDeltaMilli: 2_000
    })

    // 5. sale: -2 boxes = -24 pcs; 6. sale_return (from invoice): +1 box = +12 pcs
    const sale1 = insertLinkedSale(db, {
      invoiceNumber: 'INV000001',
      cashierId: userId,
      variantId: boxId,
      stockVariantId: pieceId,
      factorMilli: 12_000,
      quantityMilli: 2_000,
      unitPriceMinor: 115_00
    })
    insertReturn(db, {
      returnNumber: 'CN000001',
      saleId: sale1.saleId,
      userId,
      items: [
        {
          saleItemId: sale1.saleItemId,
          quantityMilli: 1_000,
          disposition: 'restock',
          creditAmountMinor: 115_00
        }
      ],
      refunds: [{ methodCode: 'cash', amountMinor: 115_00 }]
    })

    // 7. sale_void: -1 box = -12 pcs, voided = +12 pcs
    const sale2 = insertLinkedSale(db, {
      invoiceNumber: 'INV000002',
      cashierId: userId,
      variantId: boxId,
      stockVariantId: pieceId,
      factorMilli: 12_000,
      quantityMilli: 1_000,
      unitPriceMinor: 115_00
    })
    insertVoid(db, sale2.saleId, userId)

    // 8. sale_return (no invoice): +1 box = +12 pcs
    const noInvId = db.run(
      `INSERT INTO no_invoice_returns (return_number, returned_at, processed_by_user_id, reason)
       VALUES ('CN000002', ?, ?, 'Sealed box')`,
      [BASE_TIME, userId]
    ).lastInsertRowid
    const noInvItemId = db.run(
      `INSERT INTO no_invoice_return_items (no_invoice_return_id, variant_id, description,
         unit_code, disposition, quantity_milli, catalogue_unit_price_minor, credit_amount_minor,
         stock_variant_id, pack_factor_milli)
       VALUES (?, ?, 'Biscuit Box', 'box', 'restock', 1000, 11500, 11500, ?, 12000)`,
      [noInvId, boxId, pieceId]
    ).lastInsertRowid
    db.run(
      `INSERT INTO no_invoice_return_refunds (no_invoice_return_id, payment_method_id, amount_minor)
       SELECT ?, payment_method_id, 11500 FROM payment_methods WHERE method_code = 'cash'`,
      [noInvId]
    )

    // 9. challan: -1 box = -12 pcs, plus a bill from that challan so it is not taken twice
    const challan1 = insertOrderOrChallan(db, {
      kind: 'delivery_challan',
      documentNumber: 'DC000001',
      customerId,
      userId,
      variantId: boxId,
      stockVariantId: pieceId,
      factorMilli: 12_000,
      quantityMilli: 1_000,
      unitPriceMinor: 115_00
    })
    const billedChallan = insertLinkedSale(db, {
      invoiceNumber: 'INV000003',
      cashierId: userId,
      variantId: boxId,
      stockVariantId: pieceId,
      factorMilli: 12_000,
      quantityMilli: 1_000,
      unitPriceMinor: 115_00
    })
    db.run(
      `INSERT INTO document_links (sales_document_item_id, sale_item_id, quantity_milli)
       VALUES (?, ?, 1000)`,
      [challan1.documentItemId, billedChallan.saleItemId]
    )

    // 10. challan_cancel: -1 box = -12 pcs, cancelled = +12 pcs
    const challan2 = insertOrderOrChallan(db, {
      kind: 'delivery_challan',
      documentNumber: 'DC000002',
      customerId,
      userId,
      variantId: boxId,
      stockVariantId: pieceId,
      factorMilli: 12_000,
      quantityMilli: 1_000,
      unitPriceMinor: 115_00
    })
    db.run(
      "UPDATE sales_documents SET status = 'cancelled', cancelled_at = ? WHERE sales_document_id = ?",
      [BASE_TIME, challan2.documentId]
    )

    expect(db.all('SELECT * FROM v_inventory_movements WHERE variant_id = ?', [boxId])).toEqual([])

    const pieceMovements = db.all<{
      movement_type: string
      quantity_delta_milli: number
      source_table: string
      source_id: number
      document_number: string
    }>(
      `SELECT movement_type, quantity_delta_milli, source_table, source_id, document_number
       FROM v_inventory_movements WHERE variant_id = ?`,
      [pieceId]
    )
    expect(pieceMovements).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          movement_type: 'goods_receipt',
          quantity_delta_milli: 60_000,
          source_table: 'goods_receipt_item',
          source_id: receiptItemId
        }),
        expect.objectContaining({
          movement_type: 'purchase_return',
          quantity_delta_milli: -12_000,
          document_number: 'PRT000001'
        }),
        expect.objectContaining({
          movement_type: 'purchase_return',
          quantity_delta_milli: -12_000,
          document_number: 'PRT000002'
        }),
        expect.objectContaining({
          movement_type: 'purchase_return_void',
          quantity_delta_milli: 12_000,
          document_number: 'PRT000002'
        }),
        expect.objectContaining({
          movement_type: 'adjustment',
          quantity_delta_milli: 24_000,
          source_table: 'stock_adjustment_item',
          source_id: adjItemId
        }),
        expect.objectContaining({
          movement_type: 'sale',
          quantity_delta_milli: -24_000,
          source_table: 'sale_item',
          source_id: sale1.saleItemId
        }),
        expect.objectContaining({
          movement_type: 'sale_return',
          quantity_delta_milli: 12_000,
          source_table: 'sale_return_item'
        }),
        expect.objectContaining({
          movement_type: 'sale',
          quantity_delta_milli: -12_000,
          source_table: 'sale_item',
          source_id: sale2.saleItemId
        }),
        expect.objectContaining({
          movement_type: 'sale_void',
          quantity_delta_milli: 12_000,
          source_table: 'sale_item',
          source_id: sale2.saleItemId
        }),
        expect.objectContaining({
          movement_type: 'sale_return',
          quantity_delta_milli: 12_000,
          source_table: 'no_invoice_return_item',
          source_id: noInvItemId
        }),
        expect.objectContaining({
          movement_type: 'challan',
          quantity_delta_milli: -12_000,
          source_table: 'sales_document_item',
          source_id: challan1.documentItemId
        }),
        expect.objectContaining({
          movement_type: 'challan',
          quantity_delta_milli: -12_000,
          source_table: 'sales_document_item',
          source_id: challan2.documentItemId
        }),
        expect.objectContaining({
          movement_type: 'challan_cancel',
          quantity_delta_milli: 12_000,
          source_table: 'sales_document_item',
          source_id: challan2.documentItemId
        })
      ])
    )
    expect(pieceMovements).toHaveLength(13)
    // The invoice made from DC000001 must not produce a second 'sale' movement.
    expect(
      pieceMovements.filter(
        (m) => m.source_table === 'sale_item' && m.source_id === billedChallan.saleItemId
      )
    ).toEqual([])
    // +60 - 12 - 12 + 12 + 24 - 24 + 12 - 12 + 12 + 12 - 12 - 12 + 12 = +60 pcs
    expect(stockOnHand(db, pieceId)).toBe(60_000)
    expect(stockOnHand(db, boxId)).toBe(0)
    assertSound(db)
  })

  it('uses the rate stored on each line even when pack_links has a different rate', () => {
    const db = getDb()
    const { userId, pieceId, boxId } = setUpShop(db)
    linkPacks(db, boxId, pieceId, 12_000)

    insertLinkedAdjustment(db, {
      adjustmentNumber: 'ADJ000001',
      userId,
      variantId: boxId,
      stockVariantId: pieceId,
      factorMilli: 10_000,
      quantityDeltaMilli: 2_000
    })

    expect(stockOnHand(db, pieceId)).toBe(20_000)
    assertSound(db)
  })

  it('handles fractional factors such as 250 milli (0.25 kg) in exact thousandths', () => {
    const db = getDb()
    const { userId, supplierId, taxClassId } = setUpShop(db)
    const atta = insertProduct(db, {
      name: 'Atta',
      taxClassId,
      variants: [
        { variantName: 'Loose', sku: 'ATTA-KG', unitCode: 'kg', priceMinor: 60_00 },
        { variantName: 'Packet 250g', sku: 'ATTA-PKT', unitCode: 'pack', priceMinor: 16_00 }
      ]
    })
    const [kgId, packetId] = atta.variantIds as [number, number]
    linkPacks(db, packetId, kgId, 250)

    insertLinkedReceipt(db, {
      receiptNumber: 'GRN000001',
      supplierId,
      userId,
      variantId: packetId,
      stockVariantId: kgId,
      factorMilli: 250,
      quantityMilli: 3_000,
      unitCostMinor: 12_00
    })
    insertLinkedSale(db, {
      invoiceNumber: 'INV000001',
      cashierId: userId,
      variantId: packetId,
      stockVariantId: kgId,
      factorMilli: 250,
      quantityMilli: 1_000,
      unitPriceMinor: 16_00
    })

    expect(stockOnHand(db, kgId)).toBe(500)
    expect(
      db.get<{ on_hand_milli: number }>(
        'SELECT on_hand_milli FROM v_stock_on_hand WHERE variant_id = ?',
        [kgId]
      )
    ).toEqual({ on_hand_milli: 500 })
    assertSound(db)
  })

  it('hides linked packs from v_stock_on_hand and reserves open orders via pack_links', () => {
    const db = getDb()
    const { userId, customerId, pieceId, boxId } = setUpShop(db)

    // Order written before linking (stock_variant_id NULL).
    insertOrderOrChallan(db, {
      kind: 'sale_order',
      documentNumber: 'SO000001',
      customerId,
      userId,
      variantId: boxId,
      stockVariantId: null,
      factorMilli: null,
      quantityMilli: 2_000,
      unitPriceMinor: 115_00
    })

    linkPacks(db, boxId, pieceId, 12_000)

    expect(db.get('SELECT * FROM v_stock_on_hand WHERE variant_id = ?', [boxId])).toBeUndefined()
    expect(db.get('SELECT * FROM v_stock_on_hand WHERE variant_id = ?', [pieceId])).toEqual({
      variant_id: pieceId,
      on_hand_milli: 0
    })
    expect(db.all('SELECT variant_id, reserved_milli FROM v_reserved_stock')).toEqual([
      { variant_id: pieceId, reserved_milli: 24_000 }
    ])
    assertSound(db)
  })

  it('reports a linked pack that still has own stock in the integrity check', () => {
    const db = getDb()
    const { userId, pieceId, boxId } = setUpShop(db)

    insertAdjustment(db, {
      adjustmentNumber: 'ADJ000001',
      reasonCode: 'opening_stock',
      userId,
      lines: [{ variantId: boxId, quantityDeltaMilli: 3_000 }]
    })
    linkPacks(db, boxId, pieceId, 12_000)

    const report = checkIntegrity(db, 'full')
    expect(report.ok).toBe(false)
    expect(report.consistencyViolations).toEqual([{ check: 'linked_pack_has_own_stock', count: 1 }])
  })
})
