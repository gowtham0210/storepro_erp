import { businessDateOf } from '@shared/storeTime'
import { TEST_STORE } from '@shared/test/stores'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Testbed } from '../auth/test/testbed'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

describe('Pack stock screens data (Task 3.8)', () => {
  const getDb = useMigratedDb()
  let bed: Testbed
  let gst5: number
  let seq = 0

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    gst5 = taxClassId(bed, 'GST 5%')
    seq = 0
  })

  function nextKey(prefix: string): string {
    seq += 1
    return `${prefix}-${seq}`
  }

  function cashMethodId(): number {
    const method = bed.payments.listMethods({ activeOnly: true }).find((m) => m.kind === 'cash')
    if (!method) throw new Error('missing cash payment method')
    return method.paymentMethodId
  }

  function addStock(items: { variantId: number; quantityDeltaMilli: number }[]) {
    return bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: 'Test stock',
      items
    })
  }

  function createSupplier(name = 'ABC Distributors') {
    return bed.supplierService.create(bed.actor(), {
      name,
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    })
  }

  function createCustomer(name = 'Asha') {
    return bed.customerService.create(bed.actor(), {
      name,
      phone: '9876543210',
      email: null,
      address: null,
      taxRegistrationNumber: null
    })
  }

  it('lists active packs sorted by factor, excludes archived and linked boxes, searches through boxes, and keeps low-stock counts', () => {
    const biscuits = bed.productService.create(bed.actor(), {
      name: 'Biscuits',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          variantName: 'Piece',
          sku: 'BISC-PCS',
          unitCode: 'pcs',
          sellingPriceMinor: 1000,
          mrpMinor: 1000,
          costPriceMinor: 800,
          reorderLevelMilli: 10_000,
          barcodes: ['8901001']
        }),
        variant({
          variantName: 'Box',
          sku: 'BISC-BOX',
          unitCode: 'box',
          sellingPriceMinor: 11_000,
          mrpMinor: 12_000,
          costPriceMinor: 9600,
          reorderLevelMilli: 2000,
          barcodes: ['8901002-B', '8901002-A']
        }),
        variant({
          variantName: 'Dozen',
          sku: 'BISC-DOZ',
          unitCode: 'pack',
          sellingPriceMinor: 130_000,
          mrpMinor: 144_000,
          costPriceMinor: 115_200,
          barcodes: ['8901003']
        }),
        variant({
          variantName: 'Archived Pack',
          sku: 'BISC-ARC',
          unitCode: 'pack',
          sellingPriceMinor: 5500,
          mrpMinor: 6000,
          costPriceMinor: 4800,
          barcodes: ['8901004']
        })
      ]
    })
    const [piece, box, dozen, archivedPack] = biscuits.variants
    if (!piece || !box || !dozen || !archivedPack) throw new Error('missing variants')

    // Standalone item with no linked packs (also out of stock so lowCount starts at 2 before linking).
    const soap = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          variantName: null,
          sku: 'SOAP-PCS',
          unitCode: 'pcs',
          sellingPriceMinor: 3000,
          mrpMinor: 3500,
          costPriceMinor: 2500,
          reorderLevelMilli: 5000
        })
      ]
    })
    const soapPiece = soap.variants[0]
    if (!soapPiece) throw new Error('missing soap variant')

    // Before linking: Piece, Box, Dozen, Archived Pack, Soap = 5 items at 0 stock.
    const beforeLink = bed.inventoryService.list(bed.actor())
    expect(beforeLink.total).toBe(5)
    expect(beforeLink.lowStockCount).toBe(5)
    expect(beforeLink.outOfStockCount).toBe(5)

    // Link Box (12), Dozen (144), and Archived Pack (6) to Piece, then archive Archived Pack.
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: dozen.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 144_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: archivedPack.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 6000
    })
    bed.productService.setVariantActive(bed.actor(), {
      variantId: archivedPack.variantId,
      active: false
    })

    // Give Soap plenty of stock; keep Biscuits Piece at 5 pcs (low stock: <= 10).
    addStock([
      { variantId: piece.variantId, quantityDeltaMilli: 5000 },
      { variantId: soapPiece.variantId, quantityDeltaMilli: 20_000 }
    ])

    const list = bed.inventoryService.list(bed.actor())
    // Linked boxes are excluded from the list; only Piece and Soap appear.
    expect(list.items.map((i) => i.variantId)).toEqual([piece.variantId, soapPiece.variantId])
    expect(list.total).toBe(2)
    // Low-stock and out-of-stock counts are unaffected by the linked packs (only Piece is low; 0 out).
    expect(list.lowStockCount).toBe(1)
    expect(list.outOfStockCount).toBe(0)

    const pieceRow = list.items.find((i) => i.variantId === piece.variantId)
    const soapRow = list.items.find((i) => i.variantId === soapPiece.variantId)
    expect(pieceRow?.packs).toEqual([
      {
        variantId: dozen.variantId,
        name: 'Dozen',
        sku: 'BISC-DOZ',
        barcodes: ['8901003'],
        unitCode: 'pack',
        factorMilli: 144_000
      },
      {
        variantId: box.variantId,
        name: 'Box',
        sku: 'BISC-BOX',
        barcodes: ['8901002-A', '8901002-B'],
        unitCode: 'box',
        factorMilli: 12_000
      }
    ])
    // Item with no linked packs has no `packs` property.
    expect(soapRow?.packs).toBeUndefined()
    expect(soapRow && 'packs' in soapRow).toBe(false)

    // Search in stock list by box barcode, box SKU and box name finds Piece once.
    for (const query of ['8901002-B', 'BISC-BOX', 'Box', 'Biscuits']) {
      const found = bed.inventoryService.list(bed.actor(), { search: query })
      expect(found.total).toBe(1)
      expect(found.items.map((i) => i.variantId)).toEqual([piece.variantId])
    }

    // Stock report summary search also finds Piece once through the linked box.
    for (const query of ['8901002-B', 'BISC-BOX', 'Box', 'Biscuits']) {
      const report = bed.reportService.stock(bed.actor(), { search: query })
      expect(report.totals.itemCount).toBe(1)
      expect(report.items.map((i) => i.variantId)).toEqual([piece.variantId])
    }

    // In the stock detail a linked box has a row only when it moved itself; the search leads to Piece.
    const today = businessDateOf(bed.clock.now(), TEST_STORE.timeZone)
    const detailByBoxBarcode = bed.reportService.stockDetail(bed.actor(), {
      from: today,
      to: today,
      search: '8901002-B'
    })
    expect(detailByBoxBarcode.items.map((i) => i.variantId)).toEqual([piece.variantId])

    expect(checkIntegrity(getDb(), 'full')).toMatchObject({ ok: true, consistencyViolations: [] })
  })

  it('includes pack info on piece movements across all document types, omits it for plain piece sales, and preserves old rates', () => {
    const product = bed.productService.create(bed.actor(), {
      name: 'Wafers',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          variantName: 'Piece',
          sku: 'WAF-P',
          unitCode: 'pcs',
          sellingPriceMinor: 1000,
          mrpMinor: 1000,
          costPriceMinor: 800
        }),
        variant({
          variantName: 'Box',
          sku: 'WAF-B',
          unitCode: 'box',
          sellingPriceMinor: 11_000,
          mrpMinor: 12_000,
          costPriceMinor: 9600
        })
      ]
    })
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')

    const supplier = createSupplier()
    const customer = createCustomer()
    const cashId = cashMethodId()

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    // 1. Opening adjustment on piece (+10 pcs -> 10)
    bed.clock.time += 1000
    addStock([{ variantId: piece.variantId, quantityDeltaMilli: 10_000 }])

    // 2. Goods receipt of 5 box (+60 pcs -> 70)
    bed.clock.time += 1000
    const receipt = bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'SUP-1',
      supplierInvoiceDate: null,
      post: true,
      lines: [{ variantId: box.variantId, quantityMilli: 5000, unitCostMinor: 9600 }]
    })

    // 3. Sale of 1 box (-12 pcs -> 58), then void (+12 pcs -> 70)
    bed.clock.time += 1000
    const saleToVoid = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale-void'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    bed.clock.time += 1000
    bed.salesService.voidSale(bed.actor(), { saleId: saleToVoid.saleId, reason: 'Mistake' })

    // 4. Sale of 2 box (-24 pcs -> 46), then return 1 box (+12 pcs -> 58)
    bed.clock.time += 1000
    const saleForReturn = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale-ret'),
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 22_000 }]
    })
    bed.clock.time += 1000
    bed.returnService.create(bed.actor(), {
      saleId: saleForReturn.saleId,
      reason: 'Customer return',
      lines: [
        {
          saleItemId: saleForReturn.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock'
        }
      ],
      refunds: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })

    // 5. No-invoice return of 1 box (+12 pcs -> 70)
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: 30,
      managerCanOverride: true,
      noInvoiceLimitMinor: 100_000
    })
    bed.clock.time += 1000
    bed.returnService.createNoInvoice(bed.actor(), {
      customerId: null,
      reason: 'Lost bill',
      lines: [
        {
          variantId: box.variantId,
          quantityMilli: 1000,
          disposition: 'restock',
          creditMinor: 11_000
        }
      ],
      refunds: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })

    // 6. Delivery challan of 2 box (-24 pcs -> 46), then cancel (+24 pcs -> 70)
    bed.clock.time += 1000
    const challan = bed.documentService.create(bed.actor(), {
      kind: 'delivery_challan',
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }]
    })
    bed.clock.time += 1000
    bed.documentService.cancel(bed.actor(), {
      salesDocumentId: challan.salesDocumentId,
      reason: 'Cancelled'
    })

    // 7. Purchase return of 1 box (-12 pcs -> 58), then cancel/reverse (+12 pcs -> 70)
    const returnable = bed.supplierReturnService.listReturnable(bed.actor(), {
      supplierId: supplier.supplierId,
      goodsReceiptId: receipt.goodsReceiptId
    })
    bed.clock.time += 1000
    const pr = bed.supplierReturnService.recordReturn(bed.actor(), {
      requestKey: nextKey('pr'),
      supplierId: supplier.supplierId,
      returnedOn: businessDateOf(bed.clock.now(), TEST_STORE.timeZone),
      reason: 'Damaged',
      note: null,
      supplierReference: null,
      items: [{ goodsReceiptItemId: returnable[0]!.goodsReceiptItemId, quantityMilli: 1000 }]
    })
    bed.clock.time += 1000
    bed.supplierReturnService.reverse(bed.actor(), {
      supplierCreditNoteId: pr.creditNote.supplierCreditNoteId,
      reason: 'Reversed'
    })

    // 8. Plain piece sale of 3 pcs (-3 pcs -> 67)
    bed.clock.time += 1000
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale-pcs'),
      lines: [{ variantId: piece.variantId, quantityMilli: 3000, unitPriceMinor: 1000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 3000 }]
    })

    // 9. Change link rate to 10 pcs/box, then sell 1 box (-10 pcs -> 57)
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 10_000
    })
    bed.clock.time += 1000
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale-new-rate'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })

    const page = bed.inventoryService.movements(bed.actor(), {
      variantId: piece.variantId,
      limit: 50
    })
    expect(page.total).toBe(13)
    expect(page.onHandMilli).toBe(57_000)

    const summary = page.items.map((m) => ({
      movementType: m.movementType,
      sourceTable: m.sourceTable,
      quantityDeltaMilli: m.quantityDeltaMilli,
      balanceAfterMilli: m.balanceAfterMilli,
      pack: m.pack
    }))

    // Newest first:
    expect(summary).toEqual([
      {
        movementType: 'sale',
        sourceTable: 'sale_item',
        quantityDeltaMilli: -10_000,
        balanceAfterMilli: 57_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: -1000 }
      },
      {
        movementType: 'sale',
        sourceTable: 'sale_item',
        quantityDeltaMilli: -3000,
        balanceAfterMilli: 67_000,
        pack: undefined
      },
      {
        movementType: 'purchase_return_void',
        sourceTable: 'supplier_credit_note_item',
        quantityDeltaMilli: 12_000,
        balanceAfterMilli: 70_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: 1000 }
      },
      {
        movementType: 'purchase_return',
        sourceTable: 'supplier_credit_note_item',
        quantityDeltaMilli: -12_000,
        balanceAfterMilli: 58_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: -1000 }
      },
      {
        movementType: 'challan_cancel',
        sourceTable: 'sales_document_item',
        quantityDeltaMilli: 24_000,
        balanceAfterMilli: 70_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: 2000 }
      },
      {
        movementType: 'challan',
        sourceTable: 'sales_document_item',
        quantityDeltaMilli: -24_000,
        balanceAfterMilli: 46_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: -2000 }
      },
      {
        movementType: 'sale_return',
        sourceTable: 'no_invoice_return_item',
        quantityDeltaMilli: 12_000,
        balanceAfterMilli: 70_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: 1000 }
      },
      {
        movementType: 'sale_return',
        sourceTable: 'sale_return_item',
        quantityDeltaMilli: 12_000,
        balanceAfterMilli: 58_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: 1000 }
      },
      {
        movementType: 'sale',
        sourceTable: 'sale_item',
        quantityDeltaMilli: -24_000,
        balanceAfterMilli: 46_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: -2000 }
      },
      {
        movementType: 'sale_void',
        sourceTable: 'sale_item',
        quantityDeltaMilli: 12_000,
        balanceAfterMilli: 70_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: 1000 }
      },
      {
        // Old 1-box sale kept its original 12-pcs factor even after rate changed to 10.
        movementType: 'sale',
        sourceTable: 'sale_item',
        quantityDeltaMilli: -12_000,
        balanceAfterMilli: 58_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: -1000 }
      },
      {
        movementType: 'goods_receipt',
        sourceTable: 'goods_receipt_item',
        quantityDeltaMilli: 60_000,
        balanceAfterMilli: 70_000,
        pack: { name: 'Box', unitCode: 'box', quantityMilli: 5000 }
      },
      {
        movementType: 'adjustment',
        sourceTable: 'stock_adjustment_item',
        quantityDeltaMilli: 10_000,
        balanceAfterMilli: 10_000,
        pack: undefined
      }
    ])

    const plainPieceSale = page.items[1]
    expect(plainPieceSale && 'pack' in plainPieceSale).toBe(false)

    expect(checkIntegrity(getDb(), 'full')).toMatchObject({ ok: true, consistencyViolations: [] })
  })
})
