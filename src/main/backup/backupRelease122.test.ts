import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it } from 'vitest'
import { OWNER } from '../auth/test/testbed'
import { checkIntegrity } from '../db/integrity'
import { useTempDir } from '../test/helpers'
import { type FileBackedStore, openFileBackedStore } from './test/fileBackedStore'

/**
 * M30-21 and M30-22 (Release 1.2.2): a backup that holds warranty claims and devices sent back
 * to a supplier restores with every row and figure the same, and keeps working. A backup made by
 * Release 1.2.1 (schema 24) restores into 1.2.2: every device keeps its status, stock equals the
 * devices in stock, and the new tables start empty.
 */

const PRICE = 10_000_00
const COST = 8_000_00

type Env = FileBackedStore

/** A store with two phones' worth of devices, sold, returned faulty and sent back. */
async function build(env: Env, withNewFeatures: boolean) {
  await env.bed.storeService.completeSetup({ store: TEST_STORE, administrator: OWNER })
  const bed = env.bed
  const actor = bed.actor()
  bed.moduleService.setEnabled(actor, { code: 'electronics', enabled: true })
  const cash = bed.paymentService
    .listMethods()
    .find((m) => m.methodCode === 'cash')!.paymentMethodId
  const created = bed.productService.create(actor, {
    name: 'Phone X',
    categoryId: null,
    taxClassId: bed.taxClasses.list()[0]!.taxClassId,
    hsnCode: null,
    tracksInventory: true,
    variants: [
      {
        variantName: null,
        sku: 'PHONE-X',
        unitCode: 'pcs',
        sellingPriceMinor: PRICE,
        mrpMinor: PRICE,
        costPriceMinor: COST,
        reorderLevelMilli: 0,
        barcodes: []
      }
    ]
  })
  bed.serialService.setTracking(actor, {
    productId: created.productId,
    tracksSerials: true,
    warrantyMonths: 12
  })
  const phone = created.variants[0]!.variantId
  const supplierId = bed.supplierService.create(actor, {
    name: 'Sri Balaji Traders',
    contactPerson: null,
    phone: null,
    email: null,
    address: null,
    taxRegistrationNumber: null
  }).supplierId
  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const serials = ['S-1', 'S-2', 'S-3', 'S-4', 'S-5', 'S-6']
  let lineId = 0
  if (withNewFeatures) {
    // 1.2.2 and later: the devices come in on a supplier bill.
    bed.purchaseService.saveReceipt(actor, {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      lines: [{ variantId: phone, quantityMilli: 6000, unitCostMinor: COST }],
      post: true,
      serials: {
        lines: [{ lineNumber: 1, entries: serials.map((serialPrimary) => ({ serialPrimary })) }]
      }
    })
    lineId = env.db.get<{ id: number }>(
      'SELECT max(goods_receipt_item_id) AS id FROM goods_receipt_items'
    )!.id
  } else {
    // The 1.2.1 file is made with its own schema, which has no GST column on bills, so the
    // devices come in as opening stock.
    bed.inventoryService.adjust(actor, {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: 6000 }],
      serials: {
        lines: [{ variantId: phone, add: serials.map((serialPrimary) => ({ serialPrimary })) }]
      }
    })
  }
  let key = 0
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
  sell('S-1')
  const faultySale = sell('S-2')
  bed.returnService.create(bed.actor(), {
    saleId: faultySale.saleId,
    reason: null,
    lines: [
      {
        saleItemId: faultySale.lines[0]!.saleItemId,
        quantityMilli: 1000,
        disposition: 'quarantine',
        serials: [{ serialUnitId: unitId('S-2'), condition: 'faulty' }]
      }
    ],
    refunds: [{ paymentMethodId: cash, amountMinor: PRICE }]
  })

  sell('S-5')
  if (withNewFeatures) {
    // A claim that went to the service centre and came back replaced, and one still open.
    const claim = bed.warrantyClaimService.open(bed.actor(), {
      serialUnitId: unitId('S-1'),
      problem: 'Does not charge',
      requestKey: 'claim-1'
    })
    bed.warrantyClaimService.send(bed.actor(), {
      claimId: claim.claimId,
      serviceCentre: 'Mobile Care'
    })
    bed.warrantyClaimService.replace(bed.actor(), {
      claimId: claim.claimId,
      serialPrimary: 'S-1-NEW'
    })
    bed.warrantyClaimService.open(bed.actor(), {
      serialUnitId: unitId('S-1-NEW'),
      problem: 'Screen flicker',
      requestKey: 'claim-2'
    })
    // One in-stock device and the faulty one go back; one earlier return is reversed.
    bed.supplierReturnService.recordReturn(bed.actor(), {
      requestKey: 'sr-1',
      supplierId,
      returnedOn: '2026-10-18',
      reason: 'Faulty',
      note: null,
      supplierReference: null,
      items: [
        {
          goodsReceiptItemId: lineId,
          quantityMilli: 2000,
          serialUnitIds: [unitId('S-2'), unitId('S-3')]
        }
      ]
    })
    const second = bed.supplierReturnService.recordReturn(bed.actor(), {
      requestKey: 'sr-2',
      supplierId,
      returnedOn: '2026-10-19',
      reason: 'Faulty',
      note: null,
      supplierReference: null,
      items: [{ goodsReceiptItemId: lineId, quantityMilli: 1000, serialUnitIds: [unitId('S-4')] }]
    })
    bed.supplierReturnService.reverse(bed.actor(), {
      supplierCreditNoteId: second.creditNote.supplierCreditNoteId,
      reason: 'Entered by mistake'
    })
  }
  return { phone, supplierId, lineId, cash, unitId }
}

/** Every row and figure the new features keep, plus the device state they build on. */
function snapshot(env: Env) {
  const { db, bed } = env
  const actor = bed.actor()
  return {
    rows: Object.fromEntries(
      [
        'serial_units',
        'serial_events',
        'sale_item_warranties',
        'warranty_claims',
        'warranty_claim_events',
        'supplier_credit_notes',
        'supplier_credit_note_items',
        'supplier_credit_note_allocations',
        'goods_receipts',
        'goods_receipt_items',
        'sales',
        'sale_items',
        'sale_returns',
        'document_sequences'
      ].map((table) => [table, db.all(`SELECT * FROM ${table} ORDER BY 1, 2`)])
    ),
    views: Object.fromEntries(
      [
        'v_serial_current',
        'v_serial_status',
        'v_serial_warranty',
        'v_serial_stock_parity',
        'v_stock_on_hand',
        'v_inventory_movements',
        'v_supplier_balances'
      ].map((view) => [view, db.all(`SELECT * FROM ${view} ORDER BY 1, 2`)])
    ),
    devices: bed.deviceReportService.inStock(actor, { status: 'all', limit: 500 })
  }
}

function sound(env: Env): void {
  expect(checkIntegrity(env.db, 'full').ok).toBe(true)
  expect(env.db.all('PRAGMA foreign_key_check')).toEqual([])
  expect(env.db.all('SELECT * FROM v_serial_stock_parity')).toEqual([])
}

describe('Backup and restore for Release 1.2.2 (M30-21, M30-22)', () => {
  const getTempDir = useTempDir()

  it('restores claims and devices sent back to a supplier, and keeps working', async () => {
    const sourceDir = getTempDir()
    const freshDir = getTempDir()
    const source = openFileBackedStore(sourceDir, 'source.db', '1.2.2')
    const fresh = openFileBackedStore(freshDir, 'fresh.db', '1.2.2')
    try {
      await build(source, true)
      const before = snapshot(source)
      // The figures are not empty, so equal snapshots mean something.
      expect(before.rows.warranty_claims).toHaveLength(2)
      expect(before.rows.warranty_claim_events!.length).toBeGreaterThan(0)
      expect(before.rows.supplier_credit_notes).toHaveLength(2)
      expect(
        before.rows.serial_events!.filter((e) =>
          ['FAULTY_TO_SUPPLIER', 'RETURNED_TO_SUPPLIER'].includes(
            (e as { event_type: string }).event_type
          )
        ).length
      ).toBeGreaterThan(1)
      sound(source)

      const backup = source.backups.createBackup(source.bed.actor(), {
        destinationDir: join(sourceDir, 'exported')
      })
      expect(backup.status).toBe('succeeded')

      await fresh.bed.storeService.completeSetup({
        store: { ...TEST_STORE, name: 'Temporary Blank Store' },
        administrator: OWNER
      })
      const freshActor = fresh.bed.actor()
      expect(
        fresh.backups.validateBackup(freshActor, { filePath: backup.filePath! })
      ).toMatchObject({ valid: true, checksumVerified: true, needsMigration: false })
      const restored = fresh.backups.restoreBackup(freshActor, {
        filePath: backup.filePath!,
        relaunchAfterRestore: false
      })
      expect(existsSync(restored.safetyCopyPath)).toBe(true)
      await fresh.bed.auth.signIn({ username: OWNER.username, password: OWNER.password })

      expect(snapshot(fresh)).toEqual(before)
      sound(fresh)
      // The history still cannot be changed.
      expect(() => fresh.db.run('DELETE FROM serial_events')).toThrow()

      // The restored store keeps working: reverse the first return, and open a new claim.
      const bed = fresh.bed
      const actor = bed.actor()
      const note = fresh.db.get<{ id: number }>(
        `SELECT min(supplier_credit_note_id) AS id FROM supplier_credit_notes`
      )!.id
      bed.supplierReturnService.reverse(actor, {
        supplierCreditNoteId: note,
        reason: 'Supplier sent them back'
      })
      expect(bed.serialService.find(actor, 'S-2')[0]!.status).toBe('FAULTY')
      expect(bed.serialService.find(actor, 'S-3')[0]!.status).toBe('IN_STOCK')
      bed.warrantyClaimService.open(actor, {
        serialUnitId: bed.serialService.find(actor, 'S-5')[0]!.serialUnitId,
        problem: 'Speaker crackles',
        requestKey: 'claim-after-restore'
      })
      sound(fresh)
    } finally {
      source.close()
      fresh.close()
    }
  })
})
