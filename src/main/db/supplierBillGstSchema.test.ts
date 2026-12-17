import { afterEach, describe, expect, it } from 'vitest'
import { TEST_STORE } from '@shared/test/stores'
import { createTestbed, OWNER } from '../auth/test/testbed'
import { createTestLogger } from '../test/helpers'
import { Database } from './database'
import {
  BASE_TIME,
  insertBusiness,
  insertGoodsReceipt,
  insertProduct,
  insertSupplier,
  insertSupplierCreditNote,
  insertSupplierLedgerEntry,
  insertSupplierPayment,
  insertTaxClass,
  insertUser,
  supplierBalance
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

function useV38Db(): () => Database {
  let db: Database | undefined
  afterEach(() => {
    db?.close()
    db = undefined
  })
  return () => {
    if (!db) {
      db = Database.open(':memory:')
      migrate(db, migrations.slice(0, 38), migrateOpts('1.2.4'))
    }
    return db
  }
}

function assertSound(db: Database): void {
  expect(db.all('PRAGMA foreign_key_check')).toEqual([])
  expect(checkIntegrity(db, 'full')).toMatchObject({ ok: true })
}

function insertV38ReceiptWithGst(
  db: Database,
  spec: {
    receiptNumber: string
    supplierId: number
    userId: number
    post?: boolean
    lines: {
      variantId: number
      quantityMilli: number
      unitCostMinor: number
      gstRateBp: number | null
    }[]
  }
): { receiptId: number; itemIds: number[] } {
  const receiptId = insertGoodsReceipt(db, {
    receiptNumber: spec.receiptNumber,
    supplierId: spec.supplierId,
    userId: spec.userId,
    post: false,
    lines: spec.lines.map((l) => ({
      variantId: l.variantId,
      quantityMilli: l.quantityMilli,
      unitCostMinor: l.unitCostMinor
    }))
  })
  spec.lines.forEach((line, index) => {
    db.run(
      `UPDATE goods_receipt_items SET gst_rate_bp = ?
       WHERE goods_receipt_id = ? AND line_number = ?`,
      [line.gstRateBp, receiptId, index + 1]
    )
  })
  if (spec.post !== false) {
    db.run(
      'UPDATE goods_receipts SET posted_at = ?, posted_by_user_id = ? WHERE goods_receipt_id = ?',
      [BASE_TIME, spec.userId, receiptId]
    )
  }
  const itemIds = db
    .all<{ goods_receipt_item_id: number }>(
      `SELECT goods_receipt_item_id FROM goods_receipt_items
       WHERE goods_receipt_id = ? ORDER BY line_number`,
      [receiptId]
    )
    .map((r) => r.goods_receipt_item_id)
  return { receiptId, itemIds }
}

function insertV39Receipt(
  db: Database,
  spec: {
    receiptNumber: string
    supplierId: number
    userId: number
    post?: boolean
    totalIncludesGst?: 0 | 1
    roundOffMinor?: number
    lines: {
      variantId: number
      quantityMilli: number
      unitCostMinor: number
      gstRateBp: number | null
    }[]
  }
): { receiptId: number; itemIds: number[] } {
  const receiptId = db.run(
    `INSERT INTO goods_receipts (receipt_number, supplier_id, created_by_user_id,
       total_includes_gst, round_off_minor, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      spec.receiptNumber,
      spec.supplierId,
      spec.userId,
      spec.totalIncludesGst ?? 1,
      spec.roundOffMinor ?? 0,
      BASE_TIME,
      BASE_TIME
    ]
  ).lastInsertRowid
  const itemIds = spec.lines.map(
    (line, index) =>
      db.run(
        `INSERT INTO goods_receipt_items (goods_receipt_id, line_number, variant_id,
         quantity_milli, unit_cost_minor, gst_rate_bp)
       VALUES (?, ?, ?, ?, ?, ?)`,
        [
          receiptId,
          index + 1,
          line.variantId,
          line.quantityMilli,
          line.unitCostMinor,
          line.gstRateBp
        ]
      ).lastInsertRowid
  )
  if (spec.post !== false) {
    db.run(
      'UPDATE goods_receipts SET posted_at = ?, posted_by_user_id = ? WHERE goods_receipt_id = ?',
      [BASE_TIME, spec.userId, receiptId]
    )
  }
  return { receiptId, itemIds }
}

describe('migration 0039 (supplier_bill_gst)', () => {
  const getV38Db = useV38Db()
  const getDb = useMigratedDb()

  it('keeps balances, bill totals, statuses and ledger unchanged on upgrade from v38', () => {
    const db = getV38Db()
    insertBusiness(db)
    const userId = insertUser(db, 'owner1', 'administrator')
    const tax5 = insertTaxClass(db, 'GST 5%', 500)
    const tax18 = insertTaxClass(db, 'GST 18%', 1800)

    const rice = insertProduct(db, {
      name: 'Ponni Rice',
      taxClassId: tax5,
      hsnCode: '1006',
      variants: [{ variantName: '5 kg', sku: 'RICE-5KG', priceMinor: 350_00 }]
    }).variantIds[0]!
    const soap = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: tax18,
      hsnCode: '3401',
      variants: [{ sku: 'SOAP-1', priceMinor: 45_00 }]
    }).variantIds[0]!

    const anandId = insertSupplier(db, 'Anand Wholesale')
    db.run('UPDATE suppliers SET tax_registration_number = ? WHERE supplier_id = ?', [
      '33AAPFU0939F1Z2',
      anandId
    ])
    const balajiId = insertSupplier(db, 'Balaji Traders')

    insertSupplierLedgerEntry(db, {
      supplierId: anandId,
      userId,
      kind: 'opening',
      amountMinor: 500_00
    })

    // Bill 1: paid in full
    const bill1 = insertV38ReceiptWithGst(db, {
      receiptNumber: 'GRN000001',
      supplierId: anandId,
      userId,
      lines: [{ variantId: rice, quantityMilli: 10_000, unitCostMinor: 280_00, gstRateBp: 500 }]
    })
    insertSupplierPayment(db, {
      paymentNumber: 'PV000001',
      supplierId: anandId,
      userId,
      amountMinor: 2_800_00,
      allocations: [{ goodsReceiptId: bill1.receiptId, amountMinor: 2_800_00 }]
    })

    // Bill 2: part paid, with a purchase return and a reversed payment
    const bill2 = insertV38ReceiptWithGst(db, {
      receiptNumber: 'GRN000002',
      supplierId: anandId,
      userId,
      lines: [
        { variantId: rice, quantityMilli: 5_000, unitCostMinor: 280_00, gstRateBp: 500 },
        { variantId: soap, quantityMilli: 10_000, unitCostMinor: 30_00, gstRateBp: 1800 }
      ]
    })
    insertSupplierPayment(db, {
      paymentNumber: 'PV000002',
      supplierId: anandId,
      userId,
      amountMinor: 500_00,
      allocations: [{ goodsReceiptId: bill2.receiptId, amountMinor: 500_00 }]
    })
    const reversedPayId = insertSupplierPayment(db, {
      paymentNumber: 'PV000003',
      supplierId: anandId,
      userId,
      amountMinor: 400_00,
      allocations: [{ goodsReceiptId: bill2.receiptId, amountMinor: 400_00 }]
    })
    insertSupplierLedgerEntry(db, {
      supplierId: anandId,
      userId,
      kind: 'reversal',
      reverses: { paymentId: reversedPayId }
    })
    const noteId = insertSupplierCreditNote(db, {
      creditNoteNumber: 'PRT000001',
      supplierId: anandId,
      userId,
      lines: [
        {
          goodsReceiptItemId: bill2.itemIds[1]!,
          quantityMilli: 2_000,
          creditAmountMinor: 60_00
        }
      ]
    })
    db.run(
      `INSERT INTO supplier_credit_note_allocations (supplier_credit_note_id, goods_receipt_id,
         amount_minor, allocated_by_user_id, allocated_at)
       VALUES (?, ?, 6000, ?, ?)`,
      [noteId, bill2.receiptId, userId, BASE_TIME]
    )

    // Supplier 2: unpaid posted bill + draft receipt
    const bill3 = insertV38ReceiptWithGst(db, {
      receiptNumber: 'GRN000003',
      supplierId: balajiId,
      userId,
      lines: [{ variantId: soap, quantityMilli: 20_000, unitCostMinor: 30_00, gstRateBp: 1800 }]
    })
    const draft = insertV38ReceiptWithGst(db, {
      receiptNumber: 'GRN000004',
      supplierId: balajiId,
      userId,
      post: false,
      lines: [{ variantId: soap, quantityMilli: 10_000, unitCostMinor: 30_00, gstRateBp: 1800 }]
    })

    const billsSql = `SELECT goods_receipt_id, receipt_number, supplier_id, supplier_invoice_number,
                             supplier_invoice_date, posted_at, payment_due_date, total_minor,
                             allocated_minor, outstanding_minor, payment_status
                      FROM v_supplier_bills ORDER BY goods_receipt_id`
    const balancesSql = 'SELECT * FROM v_supplier_balances ORDER BY supplier_id'
    const ledgerSql = `SELECT * FROM v_supplier_ledger
                       ORDER BY supplier_id, occurred_at, entry_type = 'reversal',
                                source_table, source_id`

    const balancesBefore = db.all(balancesSql)
    const billsBefore = db.all(billsSql)
    const ledgerBefore = db.all(ledgerSql)
    expect(billsBefore).toMatchObject([
      { receipt_number: 'GRN000001', total_minor: 2_800_00, payment_status: 'paid' },
      {
        receipt_number: 'GRN000002',
        total_minor: 1_700_00,
        allocated_minor: 560_00,
        outstanding_minor: 1_140_00,
        payment_status: 'part_paid'
      },
      { receipt_number: 'GRN000003', total_minor: 600_00, payment_status: 'unpaid' }
    ])

    const result = migrate(db, migrations, migrateOpts('1.3.0'))
    expect(result.applied).toEqual([39])

    expect(db.all(balancesSql)).toEqual(balancesBefore)
    expect(db.all(billsSql)).toEqual(billsBefore)
    expect(db.all(ledgerSql)).toEqual(ledgerBefore)

    // Pre-v39 posted bills keep GST out of their totals and are flagged; drafts count GST.
    expect(
      db.get('SELECT * FROM v_goods_receipt_totals WHERE goods_receipt_id = ?', [bill3.receiptId])
    ).toEqual({
      goods_receipt_id: bill3.receiptId,
      goods_minor: 600_00,
      gst_minor: 0,
      round_off_minor: 0,
      total_minor: 600_00,
      gst_missing_lines: 0,
      gst_not_included: 1
    })
    expect(
      db.get('SELECT * FROM v_goods_receipt_totals WHERE goods_receipt_id = ?', [draft.receiptId])
    ).toEqual({
      goods_receipt_id: draft.receiptId,
      goods_minor: 300_00,
      gst_minor: 54_00,
      round_off_minor: 0,
      total_minor: 354_00,
      gst_missing_lines: 0,
      gst_not_included: 0
    })
    assertSound(db)
  })

  it('snapshots posted receipts once, leaves drafts NULL, and keeps posted receipts immutable', () => {
    const db = getV38Db()
    insertBusiness(db)
    const userId = insertUser(db, 'owner1', 'administrator')
    const tax5 = insertTaxClass(db, 'GST 5%', 500)
    const supplierId = insertSupplier(db, 'Kaveri Wholesale')
    db.run('UPDATE suppliers SET tax_registration_number = ? WHERE supplier_id = ?', [
      '33AAPFU0939F1Z2',
      supplierId
    ])

    const rice = insertProduct(db, {
      name: 'Basmati Rice',
      taxClassId: tax5,
      hsnCode: '10063020',
      variants: [{ variantName: '5 kg', sku: 'RICE-5', priceMinor: 400_00 }]
    })
    const salt = insertProduct(db, {
      name: 'Sea Salt',
      taxClassId: tax5,
      hsnCode: null,
      variants: [{ sku: 'SALT-1', priceMinor: 20_00 }]
    })

    const posted = insertV38ReceiptWithGst(db, {
      receiptNumber: 'GRN000001',
      supplierId,
      userId,
      lines: [
        {
          variantId: rice.variantIds[0]!,
          quantityMilli: 10_000,
          unitCostMinor: 320_00,
          gstRateBp: 500
        },
        {
          variantId: salt.variantIds[0]!,
          quantityMilli: 5_000,
          unitCostMinor: 15_00,
          gstRateBp: null
        }
      ]
    })
    const draft = insertV38ReceiptWithGst(db, {
      receiptNumber: 'GRN000002',
      supplierId,
      userId,
      post: false,
      lines: [
        {
          variantId: rice.variantIds[0]!,
          quantityMilli: 2_000,
          unitCostMinor: 320_00,
          gstRateBp: 500
        }
      ]
    })

    migrate(db, migrations, migrateOpts('1.3.0'))

    expect(
      db.get(
        `SELECT total_includes_gst, round_off_minor, supplier_name, supplier_tax_number
         FROM goods_receipts WHERE goods_receipt_id = ?`,
        [posted.receiptId]
      )
    ).toEqual({
      total_includes_gst: 0,
      round_off_minor: 0,
      supplier_name: 'Kaveri Wholesale',
      supplier_tax_number: '33AAPFU0939F1Z2'
    })
    expect(
      db.all(
        `SELECT item_name, hsn_code FROM goods_receipt_items
         WHERE goods_receipt_id = ? ORDER BY line_number`,
        [posted.receiptId]
      )
    ).toEqual([
      { item_name: 'Basmati Rice 5 kg', hsn_code: '10063020' },
      { item_name: 'Sea Salt', hsn_code: null }
    ])

    expect(
      db.get(
        `SELECT total_includes_gst, round_off_minor, supplier_name, supplier_tax_number
         FROM goods_receipts WHERE goods_receipt_id = ?`,
        [draft.receiptId]
      )
    ).toEqual({
      total_includes_gst: 0,
      round_off_minor: 0,
      supplier_name: null,
      supplier_tax_number: null
    })
    expect(
      db.all('SELECT item_name, hsn_code FROM goods_receipt_items WHERE goods_receipt_id = ?', [
        draft.receiptId
      ])
    ).toEqual([{ item_name: null, hsn_code: null }])

    // Renaming the supplier or changing the product later leaves posted snapshots unchanged.
    db.run('UPDATE suppliers SET name = ?, tax_registration_number = ? WHERE supplier_id = ?', [
      'Renamed Wholesale',
      '27AAPFU0939F1ZV',
      supplierId
    ])
    db.run('UPDATE products SET name = ?, hsn_code = ? WHERE product_id = ?', [
      'Sona Rice',
      '10061010',
      rice.productId
    ])
    db.run('UPDATE product_variants SET variant_name = ? WHERE variant_id = ?', [
      '10 kg',
      rice.variantIds[0]!
    ])

    expect(
      db.get(
        'SELECT supplier_name, supplier_tax_number FROM goods_receipts WHERE goods_receipt_id = ?',
        [posted.receiptId]
      )
    ).toEqual({
      supplier_name: 'Kaveri Wholesale',
      supplier_tax_number: '33AAPFU0939F1Z2'
    })
    expect(
      db.get(
        'SELECT item_name, hsn_code FROM goods_receipt_items WHERE goods_receipt_item_id = ?',
        [posted.itemIds[0]!]
      )
    ).toEqual({ item_name: 'Basmati Rice 5 kg', hsn_code: '10063020' })

    // Posted receipts and their lines remain immutable.
    expect(() =>
      db.run('UPDATE goods_receipts SET round_off_minor = 10 WHERE goods_receipt_id = ?', [
        posted.receiptId
      ])
    ).toThrow(/immutable/)
    expect(() =>
      db.run('DELETE FROM goods_receipts WHERE goods_receipt_id = ?', [posted.receiptId])
    ).toThrow(/immutable/)
    expect(() =>
      db.run("UPDATE goods_receipt_items SET item_name = 'Changed' WHERE goods_receipt_id = ?", [
        posted.receiptId
      ])
    ).toThrow(/immutable/)
    expect(() =>
      db.run('DELETE FROM goods_receipt_items WHERE goods_receipt_id = ?', [posted.receiptId])
    ).toThrow(/immutable/)

    assertSound(db)
  })

  it('computes GST, rounding, missing rates and round-off, and settles a GST bill', () => {
    const db = getDb()
    insertBusiness(db)
    const userId = insertUser(db, 'owner1', 'administrator')
    const supplierId = insertSupplier(db, 'Anand Wholesale')
    const tax18 = insertTaxClass(db, 'GST 18%', 1800)
    const v1 = insertProduct(db, {
      name: 'Item A',
      taxClassId: tax18,
      variants: [{ sku: 'A', priceMinor: 150_00 }]
    }).variantIds[0]!
    const v2 = insertProduct(db, {
      name: 'Item B',
      taxClassId: tax18,
      variants: [{ sku: 'B', priceMinor: 50_00 }]
    }).variantIds[0]!
    const v3 = insertProduct(db, {
      name: 'Item C',
      taxClassId: tax18,
      variants: [{ sku: 'C', priceMinor: 1_00 }]
    }).variantIds[0]!
    const v4 = insertProduct(db, {
      name: 'Item D',
      taxClassId: tax18,
      variants: [{ sku: 'D', priceMinor: 80_00 }]
    }).variantIds[0]!

    // Single line: 100.00 at 18% -> total 118.00, cleared by a 118.00 payment.
    const simple = insertV39Receipt(db, {
      receiptNumber: 'GRN000001',
      supplierId,
      userId,
      totalIncludesGst: 1,
      lines: [{ variantId: v1, quantityMilli: 1000, unitCostMinor: 100_00, gstRateBp: 1800 }]
    })
    expect(
      db.get('SELECT * FROM v_goods_receipt_item_amounts WHERE goods_receipt_item_id = ?', [
        simple.itemIds[0]!
      ])
    ).toEqual({
      goods_receipt_item_id: simple.itemIds[0]!,
      goods_receipt_id: simple.receiptId,
      goods_minor: 100_00,
      gst_minor: 18_00
    })
    expect(
      db.get('SELECT * FROM v_goods_receipt_totals WHERE goods_receipt_id = ?', [simple.receiptId])
    ).toEqual({
      goods_receipt_id: simple.receiptId,
      goods_minor: 100_00,
      gst_minor: 18_00,
      round_off_minor: 0,
      total_minor: 118_00,
      gst_missing_lines: 0,
      gst_not_included: 0
    })
    insertSupplierPayment(db, {
      paymentNumber: 'PV000001',
      supplierId,
      userId,
      amountMinor: 118_00,
      allocations: [{ goodsReceiptId: simple.receiptId, amountMinor: 118_00 }]
    })
    expect(
      db.get(
        `SELECT total_minor, allocated_minor, outstanding_minor, payment_status,
                goods_minor, gst_minor, round_off_minor, gst_not_included
         FROM v_supplier_bills WHERE goods_receipt_id = ?`,
        [simple.receiptId]
      )
    ).toEqual({
      total_minor: 118_00,
      allocated_minor: 118_00,
      outstanding_minor: 0,
      payment_status: 'paid',
      goods_minor: 100_00,
      gst_minor: 18_00,
      round_off_minor: 0,
      gst_not_included: 0
    })
    expect(supplierBalance(db, supplierId)).toBe(0)

    // Several rates, paise rounding matching Math.round, NULL rate, and +0.40 round-off.
    const mixed = insertV39Receipt(db, {
      receiptNumber: 'GRN000002',
      supplierId,
      userId,
      totalIncludesGst: 1,
      roundOffMinor: 40,
      lines: [
        // 33.33 at 5% = 1.6665 -> 1.67
        { variantId: v1, quantityMilli: 1000, unitCostMinor: 33_33, gstRateBp: 500 },
        // 33.33 at 18% = 5.9994 -> 6.00
        { variantId: v2, quantityMilli: 1000, unitCostMinor: 33_33, gstRateBp: 1800 },
        // 0.10 at 5% = 0.005 -> 0.01 (half rounds up)
        { variantId: v3, quantityMilli: 1000, unitCostMinor: 10, gstRateBp: 500 },
        // NULL rate: adds 0 and counts as missing
        { variantId: v4, quantityMilli: 1000, unitCostMinor: 50_00, gstRateBp: null }
      ]
    })
    expect(
      db.all<{ goods_minor: number; gst_minor: number }>(
        `SELECT goods_minor, gst_minor FROM v_goods_receipt_item_amounts
         WHERE goods_receipt_id = ? ORDER BY goods_receipt_item_id`,
        [mixed.receiptId]
      )
    ).toEqual([
      { goods_minor: 33_33, gst_minor: Math.round((33_33 * 500) / 10_000) },
      { goods_minor: 33_33, gst_minor: Math.round((33_33 * 1800) / 10_000) },
      { goods_minor: 10, gst_minor: Math.round((10 * 500) / 10_000) },
      { goods_minor: 50_00, gst_minor: 0 }
    ])
    expect(
      db.get('SELECT * FROM v_goods_receipt_totals WHERE goods_receipt_id = ?', [mixed.receiptId])
    ).toEqual({
      goods_receipt_id: mixed.receiptId,
      goods_minor: 116_76,
      gst_minor: 7_68,
      round_off_minor: 40,
      total_minor: 124_84,
      gst_missing_lines: 1,
      gst_not_included: 0
    })

    // Round-off -0.40
    const negRound = insertV39Receipt(db, {
      receiptNumber: 'GRN000003',
      supplierId,
      userId,
      totalIncludesGst: 1,
      roundOffMinor: -40,
      lines: [{ variantId: v1, quantityMilli: 1000, unitCostMinor: 100_00, gstRateBp: 1800 }]
    })
    expect(
      db.get(
        'SELECT total_minor, round_off_minor FROM v_goods_receipt_totals WHERE goods_receipt_id = ?',
        [negRound.receiptId]
      )
    ).toEqual({ total_minor: 117_60, round_off_minor: -40 })

    // Round-off outside +/-10.00 is refused.
    expect(() =>
      db.run(
        `INSERT INTO goods_receipts (receipt_number, supplier_id, created_by_user_id,
           round_off_minor, created_at, updated_at)
         VALUES ('GRN000098', ?, ?, 1001, ?, ?)`,
        [supplierId, userId, BASE_TIME, BASE_TIME]
      )
    ).toThrow(/CHECK constraint failed/)
    expect(() =>
      db.run(
        `INSERT INTO goods_receipts (receipt_number, supplier_id, created_by_user_id,
           round_off_minor, created_at, updated_at)
         VALUES ('GRN000099', ?, ?, -1001, ?, ?)`,
        [supplierId, userId, BASE_TIME, BASE_TIME]
      )
    ).toThrow(/CHECK constraint failed/)

    // supplier_credit_note_items.gst_minor rejects negatives and accepts non-negative integers.
    const noteId = db.run(
      `INSERT INTO supplier_credit_notes (credit_note_number, supplier_id, issued_at,
         recorded_by_user_id, recorded_at)
       VALUES ('PRT000001', ?, ?, ?, ?)`,
      [supplierId, BASE_TIME, userId, BASE_TIME]
    ).lastInsertRowid
    expect(() =>
      db.run(
        `INSERT INTO supplier_credit_note_items (supplier_credit_note_id, line_number,
           goods_receipt_item_id, quantity_milli, credit_amount_minor, gst_minor)
         VALUES (?, 1, ?, 500, 5900, -1)`,
        [noteId, simple.itemIds[0]!]
      )
    ).toThrow(/CHECK constraint failed/)
    db.run(
      `INSERT INTO supplier_credit_note_items (supplier_credit_note_id, line_number,
         goods_receipt_item_id, quantity_milli, credit_amount_minor, gst_minor)
       VALUES (?, 1, ?, 500, 5900, 900)`,
      [noteId, simple.itemIds[0]!]
    )

    assertSound(db)
  })

  it('uses indexes with no SCAN of goods_receipt_items when reading one receipt by id', () => {
    const db = getDb()
    const plan = (sql: string): string =>
      db
        .all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, [1])
        .map((r) => r.detail)
        .join('\n')

    const totalsPlan = plan('SELECT * FROM v_goods_receipt_totals WHERE goods_receipt_id = ?')
    expect(totalsPlan).toContain('sqlite_autoindex_goods_receipt_items_1')
    expect(totalsPlan).not.toMatch(/\bSCAN\b/)

    const billsPlan = plan('SELECT * FROM v_supplier_bills WHERE goods_receipt_id = ?')
    expect(billsPlan).toContain('sqlite_autoindex_goods_receipt_items_1')
    expect(billsPlan).not.toMatch(/\bSCAN\b/)

    assertSound(db)
  })

  it('writes snapshots and total_includes_gst = 1 when posting through PurchaseService', async () => {
    const db = getDb()
    const bed = createTestbed(db)
    await bed.storeService.completeSetup({ store: TEST_STORE, administrator: OWNER })
    const actor = bed.actor()

    const supplier = bed.supplierService.create(actor, {
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '33AAPFU0939F1Z2'
    })
    const gst5 = bed.taxClasses.findByName('GST 5%')!.taxClassId
    const rice = bed.productService.create(actor, {
      name: 'Ponni Rice',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: '1006',
      tracksInventory: true,
      variants: [
        {
          variantName: '5 kg',
          sku: 'RICE-5KG',
          unitCode: 'pcs',
          sellingPriceMinor: 350_00,
          mrpMinor: 360_00,
          costPriceMinor: 280_00,
          reorderLevelMilli: null,
          barcodes: []
        }
      ]
    })
    const salt = bed.productService.create(actor, {
      name: 'Sea Salt',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        {
          variantName: null,
          sku: 'SALT-1KG',
          unitCode: 'pcs',
          sellingPriceMinor: 25_00,
          mrpMinor: null,
          costPriceMinor: 20_00,
          reorderLevelMilli: null,
          barcodes: []
        }
      ]
    })
    const riceVariantId = rice.variants[0]!.variantId
    const saltVariantId = salt.variants[0]!.variantId

    const draft = bed.purchaseService.saveReceipt(actor, {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'AW-100',
      supplierInvoiceDate: '2026-10-18',
      lines: [
        { variantId: riceVariantId, quantityMilli: 2_000, unitCostMinor: 100_00, gstRateBp: 500 },
        { variantId: saltVariantId, quantityMilli: 1_000, unitCostMinor: 20_00, gstRateBp: null }
      ],
      post: false
    })

    // Draft keeps snapshot columns NULL and total_includes_gst = 0.
    expect(
      db.get(
        `SELECT total_includes_gst, supplier_name, supplier_tax_number
         FROM goods_receipts WHERE goods_receipt_id = ?`,
        [draft.goodsReceiptId]
      )
    ).toEqual({ total_includes_gst: 0, supplier_name: null, supplier_tax_number: null })
    expect(
      db.all('SELECT item_name, hsn_code FROM goods_receipt_items WHERE goods_receipt_id = ?', [
        draft.goodsReceiptId
      ])
    ).toEqual([
      { item_name: null, hsn_code: null },
      { item_name: null, hsn_code: null }
    ])

    bed.purchaseService.postReceipt(actor, { goodsReceiptId: draft.goodsReceiptId })

    expect(
      db.get(
        `SELECT total_includes_gst, supplier_name, supplier_tax_number
         FROM goods_receipts WHERE goods_receipt_id = ?`,
        [draft.goodsReceiptId]
      )
    ).toEqual({
      total_includes_gst: 1,
      supplier_name: 'Anand Wholesale',
      supplier_tax_number: '33AAPFU0939F1Z2'
    })
    expect(
      db.all(
        `SELECT item_name, hsn_code FROM goods_receipt_items
         WHERE goods_receipt_id = ? ORDER BY line_number`,
        [draft.goodsReceiptId]
      )
    ).toEqual([
      { item_name: 'Ponni Rice 5 kg', hsn_code: '1006' },
      { item_name: 'Sea Salt', hsn_code: null }
    ])
    expect(
      db.get('SELECT * FROM v_goods_receipt_totals WHERE goods_receipt_id = ?', [
        draft.goodsReceiptId
      ])
    ).toEqual({
      goods_receipt_id: draft.goodsReceiptId,
      goods_minor: 220_00,
      gst_minor: 10_00,
      round_off_minor: 0,
      total_minor: 230_00,
      gst_missing_lines: 1,
      gst_not_included: 0
    })

    // Later edits to supplier or product do not alter the posted receipt's snapshots.
    bed.supplierService.update(actor, {
      supplierId: supplier.supplierId,
      name: 'Anand Updated',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: '27AAPFU0939F1ZV'
    })
    bed.productService.update(actor, {
      productId: rice.productId,
      name: 'Ponni Aged Rice',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: '10069099',
      tracksInventory: true
    })

    expect(
      db.get(
        'SELECT supplier_name, supplier_tax_number FROM goods_receipts WHERE goods_receipt_id = ?',
        [draft.goodsReceiptId]
      )
    ).toEqual({
      supplier_name: 'Anand Wholesale',
      supplier_tax_number: '33AAPFU0939F1Z2'
    })
    expect(
      db.get(
        `SELECT item_name, hsn_code FROM goods_receipt_items
         WHERE goods_receipt_id = ? AND line_number = 1`,
        [draft.goodsReceiptId]
      )
    ).toEqual({ item_name: 'Ponni Rice 5 kg', hsn_code: '1006' })

    assertSound(db)
  })
})
