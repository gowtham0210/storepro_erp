import { businessDateOf } from '@shared/storeTime'
import { TEST_STORE } from '@shared/test/stores'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Actor } from '../auth/access'
import type { Testbed } from '../auth/test/testbed'
import { checkIntegrity } from '../db/integrity'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

describe('Pack stock (Task 3.3)', () => {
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

  function createPackProduct(
    overrides: {
      name?: string
      tracksInventory?: boolean
      pieceBarcode?: string
      boxBarcode?: string
    } = {}
  ) {
    return bed.productService.create(bed.actor(), {
      name: overrides.name ?? 'Biscuits',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: overrides.tracksInventory ?? true,
      variants: [
        variant({
          variantName: 'Piece',
          unitCode: 'pcs',
          sellingPriceMinor: 1000,
          mrpMinor: 1000,
          costPriceMinor: 800,
          barcodes: overrides.pieceBarcode ? [overrides.pieceBarcode] : []
        }),
        variant({
          variantName: 'Box',
          unitCode: 'box',
          sellingPriceMinor: 11_000,
          mrpMinor: 12_000,
          costPriceMinor: 9600,
          barcodes: overrides.boxBarcode ? [overrides.boxBarcode] : []
        })
      ]
    })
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

  function assertLinkedClean(boxId: number): void {
    if (bed.packLinks.find(boxId) !== null) {
      expect(bed.packLinks.ownStockMilli(boxId)).toBe(0)
      const viewRow = getDb().get<{ on_hand_milli: number }>(
        'SELECT on_hand_milli FROM v_stock_on_hand WHERE variant_id = ?',
        [boxId]
      )
      expect(viewRow).toBeUndefined()
    }
    expect(checkIntegrity(getDb(), 'full')).toMatchObject({ ok: true, consistencyViolations: [] })
  }

  // Group A: lines saved after linking
  it('moves stock on the smaller pack across receipts, sales, returns, exchanges, challans and purchase returns', () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')
    const supplier = createSupplier()
    const customer = createCustomer()
    const cashId = cashMethodId()

    addStock([{ variantId: piece.variantId, quantityDeltaMilli: 60_000 }])
    const draft = bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: false,
      lines: [{ variantId: box.variantId, quantityMilli: 5000, unitCostMinor: 9600 }]
    })

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(60_000)

    // Draft saved before linking snapshots the link when posted after linking.
    const posted = bed.purchaseService.postReceipt(bed.actor(), {
      goodsReceiptId: draft.goodsReceiptId
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(120_000)

    // Sell 1 box + 3 pcs on one bill (-15), then void it (back to 120).
    const sale1 = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale'),
      lines: [
        { variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 },
        { variantId: piece.variantId, quantityMilli: 3000, unitPriceMinor: 1000 }
      ],
      payments: [{ paymentMethodId: cashId, amountMinor: 14_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(105_000)

    bed.salesService.voidSale(bed.actor(), { saleId: sale1.saleId, reason: 'Mistake' })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(120_000)

    // Return 1 box against a bill (+12).
    const sale2 = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(108_000)

    bed.returnService.create(bed.actor(), {
      saleId: sale2.saleId,
      reason: 'Returned',
      lines: [
        {
          saleItemId: sale2.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock'
        }
      ],
      refunds: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(120_000)

    // Exchange 1 box for 2 pcs (+12 - 2 = +10).
    const sale3 = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(108_000)

    bed.exchangeService.create(bed.actor(), {
      checkoutKey: nextKey('exchange'),
      saleId: sale3.saleId,
      reason: 'Swap',
      returnLines: [
        {
          saleItemId: sale3.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock'
        }
      ],
      replacementLines: [{ variantId: piece.variantId, quantityMilli: 2000, unitPriceMinor: 1000 }],
      settlement: [{ paymentMethodId: cashId, amountMinor: 9000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(118_000)

    // Return without a bill of 1 box (+12).
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: 30,
      managerCanOverride: true,
      noInvoiceLimitMinor: 100_000
    })
    bed.returnService.createNoInvoice(bed.actor(), {
      customerId: null,
      reason: 'Lost receipt',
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
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(130_000)

    // Delivery challan of 2 boxes (-24); invoicing it takes nothing more; cancelling another adds 24.
    const challan1 = bed.documentService.create(bed.actor(), {
      kind: 'delivery_challan',
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(106_000)

    bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('challan-sale'),
      customerId: customer.customerId,
      lines: [
        {
          variantId: box.variantId,
          quantityMilli: 2000,
          unitPriceMinor: 11_000,
          documentItems: [
            { documentItemId: challan1.lines[0]!.documentItemId, quantityMilli: 2000 }
          ]
        }
      ],
      payments: [{ paymentMethodId: cashId, amountMinor: 22_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(106_000)

    const challan2 = bed.documentService.create(bed.actor(), {
      kind: 'delivery_challan',
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(82_000)

    bed.documentService.cancel(bed.actor(), {
      salesDocumentId: challan2.salesDocumentId,
      reason: 'Cancelled'
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(106_000)

    // Purchase return of 1 box (-12) and its cancel (+12).
    const returnable = bed.supplierReturnService.listReturnable(bed.actor(), {
      supplierId: supplier.supplierId,
      goodsReceiptId: posted.goodsReceiptId
    })
    const pr = bed.supplierReturnService.recordReturn(bed.actor(), {
      requestKey: nextKey('pr'),
      supplierId: supplier.supplierId,
      returnedOn: businessDateOf(bed.clock.now(), TEST_STORE.timeZone),
      reason: 'Damaged',
      note: null,
      supplierReference: null,
      items: [{ goodsReceiptItemId: returnable[0]!.goodsReceiptItemId, quantityMilli: 1000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(94_000)

    bed.supplierReturnService.reverse(bed.actor(), {
      supplierCreditNoteId: pr.creditNote.supplierCreditNoteId,
      reason: 'Reversed'
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(106_000)

    assertLinkedClean(box.variantId)
  })

  it('uses the rate saved on the line when voiding after a rate change', () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')
    const cashId = cashMethodId()

    addStock([{ variantId: piece.variantId, quantityDeltaMilli: 60_000 }])
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    const oldSale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(48_000)

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 10_000
    })

    bed.salesService.voidSale(bed.actor(), { saleId: oldSale.saleId, reason: 'Void old rate' })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(60_000)

    bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(50_000)

    assertLinkedClean(box.variantId)
  })

  it('gives back the saved pieces when voiding after the link was removed', () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')
    const cashId = cashMethodId()

    addStock([{ variantId: piece.variantId, quantityDeltaMilli: 60_000 }])
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('sale'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(48_000)

    bed.packLinkService.unlink(bed.actor(), { variantId: box.variantId })
    bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Void after unlink' })

    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(60_000)
    expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
    assertLinkedClean(box.variantId)
  })

  // Group B: lines saved BEFORE linking, acted on AFTER
  it('settles pre-link lines onto the smaller pack without requiring stock.adjust', () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')
    const supplier = createSupplier()
    const customer = createCustomer()
    const cashId = cashMethodId()

    // Old posted receipt of 12 boxes, then pre-link sales and challans.
    const oldReceipt = bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: true,
      lines: [{ variantId: box.variantId, quantityMilli: 12_000, unitCostMinor: 9600 }]
    })
    const saleForVoid = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('pre-void'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    const saleForReturn = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('pre-ret'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    const saleForExchange = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('pre-ex'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    const challanForCancel = bed.documentService.create(bed.actor(), {
      kind: 'delivery_challan',
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }]
    })
    const challanForUpdate = bed.documentService.create(bed.actor(), {
      kind: 'delivery_challan',
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }]
    })
    const challanUnchanged = bed.documentService.create(bed.actor(), {
      kind: 'delivery_challan',
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }]
    })

    // Link box -> piece (4 remaining boxes on box move to 48 pcs).
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(48_000)

    const cashierActor: Actor = {
      ...bed.actor(),
      permissions: new Set([
        'sale.view',
        'sale.create',
        'sale.void',
        'return.create',
        'challan.manage',
        'purchase.return',
        'supplier.view'
      ])
    }

    const expectSettled = (
      beforePieces: number,
      beforeAdjustments: number,
      expectedDeltaPieces: number
    ) => {
      expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
      expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(beforePieces + expectedDeltaPieces)
      const list = bed.inventoryService.listAdjustments(bed.actor())
      expect(list.total).toBe(beforeAdjustments + 1)
      expect(list.items[0]?.notes).toMatch(/^Moved to the smaller pack:/)
    }

    // 1a. Unchanged save of a pre-link challan moves nothing in total on pieces.
    let piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    let adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.documentService.update(cashierActor, {
      salesDocumentId: challanUnchanged.salesDocumentId,
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }]
    })
    expectSettled(piecesBefore, adjBefore, 0)

    // 1b. Change an open pre-link challan from 2 boxes to 1: pieces +12, box 0.
    piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.documentService.update(cashierActor, {
      salesDocumentId: challanForUpdate.salesDocumentId,
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }]
    })
    expectSettled(piecesBefore, adjBefore, 12_000)

    // 1c. Unchanged save after the line carries the link moves nothing and adds no adjustment.
    piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.documentService.update(cashierActor, {
      salesDocumentId: challanForUpdate.salesDocumentId,
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(piecesBefore)
    expect(bed.packLinks.ownStockMilli(box.variantId)).toBe(0)
    expect(bed.inventoryService.listAdjustments(bed.actor()).total).toBe(adjBefore)

    // 2. Void a pre-link bill with 1 box (+12 pcs).
    piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.salesService.voidSale(cashierActor, {
      saleId: saleForVoid.saleId,
      reason: 'Void pre-link bill'
    })
    expectSettled(piecesBefore, adjBefore, 12_000)

    // 3. Return 1 box from a pre-link bill (+12 pcs).
    piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.returnService.create(cashierActor, {
      saleId: saleForReturn.saleId,
      reason: 'Return pre-link box',
      lines: [
        {
          saleItemId: saleForReturn.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock'
        }
      ],
      refunds: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    expectSettled(piecesBefore, adjBefore, 12_000)

    // 4. Exchange 1 box from a pre-link bill for 2 pcs (+12 - 2 = +10 pcs; adjustment adds 12).
    piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.exchangeService.create(cashierActor, {
      checkoutKey: nextKey('ex-pre'),
      saleId: saleForExchange.saleId,
      reason: 'Exchange pre-link box',
      returnLines: [
        {
          saleItemId: saleForExchange.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock'
        }
      ],
      replacementLines: [{ variantId: piece.variantId, quantityMilli: 2000, unitPriceMinor: 1000 }],
      settlement: [{ paymentMethodId: cashId, amountMinor: 9000 }]
    })
    expectSettled(piecesBefore, adjBefore, 10_000)
    expect(bed.inventoryService.listAdjustments(bed.actor()).items[0]?.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ variantId: piece.variantId, quantityDeltaMilli: 12_000 })
      ])
    )

    // 5. Cancel a pre-link challan of 1 box (+12 pcs).
    piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.documentService.cancel(cashierActor, {
      salesDocumentId: challanForCancel.salesDocumentId,
      reason: 'Cancel pre-link challan'
    })
    expectSettled(piecesBefore, adjBefore, 12_000)

    // 6. Purchase return of 1 box from an old receipt (-12 pcs), then cancelling it (+12 pcs).
    const returnable = bed.supplierReturnService.listReturnable(cashierActor, {
      supplierId: supplier.supplierId,
      goodsReceiptId: oldReceipt.goodsReceiptId
    })
    piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    const pr = bed.supplierReturnService.recordReturn(cashierActor, {
      requestKey: nextKey('pr-pre'),
      supplierId: supplier.supplierId,
      returnedOn: businessDateOf(bed.clock.now(), TEST_STORE.timeZone),
      reason: 'Return from old receipt',
      note: null,
      supplierReference: null,
      items: [{ goodsReceiptItemId: returnable[0]!.goodsReceiptItemId, quantityMilli: 1000 }]
    })
    expectSettled(piecesBefore, adjBefore, -12_000)

    piecesBefore = bed.packLinks.ownStockMilli(piece.variantId)
    adjBefore = bed.inventoryService.listAdjustments(bed.actor()).total
    bed.supplierReturnService.reverse(cashierActor, {
      supplierCreditNoteId: pr.creditNote.supplierCreditNoteId,
      reason: 'Undo return'
    })
    expectSettled(piecesBefore, adjBefore, 12_000)

    assertLinkedClean(box.variantId)
  })

  it('settles returned pre-link boxes before checking replacement stock on an exchange', () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')
    const cashId = cashMethodId()

    addStock([
      { variantId: box.variantId, quantityDeltaMilli: 1000 },
      { variantId: piece.variantId, quantityDeltaMilli: 5000 }
    ])
    const preLinkSale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('pre-ex-sale'),
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    // Only 5 pcs on hand; returning 1 box adds 12 pcs so 15 replacement pcs succeed.
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(5000)

    bed.exchangeService.create(bed.actor(), {
      checkoutKey: nextKey('ex-stock'),
      saleId: preLinkSale.saleId,
      reason: 'Needs returned stock',
      returnLines: [
        {
          saleItemId: preLinkSale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock'
        }
      ],
      replacementLines: [
        { variantId: piece.variantId, quantityMilli: 15_000, unitPriceMinor: 1000 }
      ],
      settlement: [{ paymentMethodId: cashId, amountMinor: 4000 }]
    })

    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(2000)
    assertLinkedClean(box.variantId)
  })

  // Group C: stock check with negative stock off / on, and adjust/reconcile refusal
  it('enforces combined pack stock on outflow, skips challan-covered bills, and blocks adjust/count on linked packs', async () => {
    const product = createPackProduct()
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')
    const customer = createCustomer()
    const cashId = cashMethodId()

    addStock([{ variantId: piece.variantId, quantityDeltaMilli: 17_000 }])
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    const tooManyMixed = await rejection(() =>
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: nextKey('c1'),
        lines: [
          { variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 },
          { variantId: piece.variantId, quantityMilli: 6000, unitPriceMinor: 1000 }
        ],
        payments: [{ paymentMethodId: cashId, amountMinor: 17_000 }]
      })
    )
    expect(tooManyMixed).toMatchObject({
      code: 'CONFLICT',
      message:
        'Not enough Biscuits Piece in stock (17 pcs on hand, 18 pcs needed). 1 Biscuits Box needs 12 pcs.',
      details: {
        field: 'quantityDeltaMilli',
        variantId: box.variantId,
        onHandMilli: 17_000,
        requestedMilli: 18_000
      }
    })

    const tooManyBoxes = await rejection(() =>
      bed.salesService.checkout(bed.actor(), {
        checkoutKey: nextKey('c2'),
        lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }],
        payments: [{ paymentMethodId: cashId, amountMinor: 22_000 }]
      })
    )
    expect(tooManyBoxes).toMatchObject({ code: 'CONFLICT' })
    expect(tooManyBoxes.message).toContain('12 pcs')

    // Exact 17 pcs (1 box + 5 pcs) is allowed.
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('c3'),
      lines: [
        { variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 },
        { variantId: piece.variantId, quantityMilli: 5000, unitPriceMinor: 1000 }
      ],
      payments: [{ paymentMethodId: cashId, amountMinor: 16_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(0)

    // Bill from a challan that already took the goods is allowed at 0 stock.
    addStock([{ variantId: piece.variantId, quantityDeltaMilli: 12_000 }])
    const challan = bed.documentService.create(bed.actor(), {
      kind: 'delivery_challan',
      customerId: customer.customerId,
      lines: [{ variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(0)

    bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('c4'),
      customerId: customer.customerId,
      lines: [
        {
          variantId: box.variantId,
          quantityMilli: 1000,
          unitPriceMinor: 11_000,
          documentItems: [{ documentItemId: challan.lines[0]!.documentItemId, quantityMilli: 1000 }]
        }
      ],
      payments: [{ paymentMethodId: cashId, amountMinor: 11_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(0)

    // With negative stock enabled, both previously refused bills succeed.
    bed.storeService.update(bed.actor(), { ...TEST_STORE, allowNegativeStock: true })
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('c5'),
      lines: [
        { variantId: box.variantId, quantityMilli: 1000, unitPriceMinor: 11_000 },
        { variantId: piece.variantId, quantityMilli: 6000, unitPriceMinor: 1000 }
      ],
      payments: [{ paymentMethodId: cashId, amountMinor: 17_000 }]
    })
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: nextKey('c6'),
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitPriceMinor: 11_000 }],
      payments: [{ paymentMethodId: cashId, amountMinor: 22_000 }]
    })
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(-42_000)

    // Adjust and reconcile refuse the linked box.
    const adjustErr = await rejection(() =>
      bed.inventoryService.adjust(bed.actor(), {
        reasonCode: 'count_correction',
        notes: null,
        items: [{ variantId: box.variantId, quantityDeltaMilli: 1000 }]
      })
    )
    expect(adjustErr).toMatchObject({
      code: 'CONFLICT',
      message:
        'Biscuits Box shares its stock with Biscuits Piece. Change the stock of Biscuits Piece instead.'
    })

    const countErr = await rejection(() =>
      bed.inventoryService.reconcile(bed.actor(), {
        notes: null,
        items: [{ variantId: box.variantId, countedMilli: 1000 }]
      })
    )
    expect(countErr).toMatchObject({
      code: 'CONFLICT',
      message:
        'Biscuits Box shares its stock with Biscuits Piece. Change the stock of Biscuits Piece instead.'
    })

    assertLinkedClean(box.variantId)
  })

  // Group D: reading linked pack stock across product reads and supplier returnables
  it('reads whole-pack stock in detail, list, lookup, search and supplier returnables, keeping untracked null', () => {
    const tracked = createPackProduct({
      name: 'Biscuits',
      pieceBarcode: 'PIECE-D',
      boxBarcode: 'BOX-D'
    })
    const [piece, box] = tracked.variants
    if (!piece || !box) throw new Error('missing tracked variants')

    const untracked = createPackProduct({
      name: 'Carry Bag',
      tracksInventory: false,
      pieceBarcode: 'BAG-P',
      boxBarcode: 'BAG-B'
    })
    const [uPiece, uBox] = untracked.variants
    if (!uPiece || !uBox) throw new Error('missing untracked variants')

    const supplier = createSupplier()
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })

    const receipt = bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: true,
      lines: [{ variantId: box.variantId, quantityMilli: 6000, unitCostMinor: 9600 }]
    })
    addStock([{ variantId: piece.variantId, quantityDeltaMilli: -5000 }])
    expect(bed.packLinks.ownStockMilli(piece.variantId)).toBe(67_000)

    const readBoxStock = () => {
      const detail = bed.productService.get(bed.actor(), { productId: tracked.productId })
      const listed = bed.productService.list(bed.actor(), { search: 'Biscuits' })
      const scanned = bed.productService.findByBarcode(bed.actor(), { barcode: 'BOX-D' })
      const searched = bed.productService.search(bed.actor(), { query: 'BOX-D' })
      return {
        detail: detail.variants.find((v) => v.variantId === box.variantId)?.onHandMilli,
        list: listed.items.find((i) => i.variantId === box.variantId)?.onHandMilli,
        barcode: scanned?.onHandMilli,
        search: searched.find((i) => i.variantId === box.variantId)?.onHandMilli
      }
    }

    // 67 pcs -> 5 boxes
    expect(readBoxStock()).toEqual({ detail: 5000, list: 5000, barcode: 5000, search: 5000 })
    const returnableAt67 = bed.supplierReturnService.listReturnable(bed.actor(), {
      supplierId: supplier.supplierId,
      goodsReceiptId: receipt.goodsReceiptId
    })
    expect(returnableAt67[0]).toMatchObject({
      variantId: box.variantId,
      receivedMilli: 6000,
      onHandMilli: 5000,
      returnableMilli: 5000
    })

    // 11 pcs -> 0 boxes
    addStock([{ variantId: piece.variantId, quantityDeltaMilli: -56_000 }])
    expect(readBoxStock()).toEqual({ detail: 0, list: 0, barcode: 0, search: 0 })
    const returnableAt11 = bed.supplierReturnService.listReturnable(bed.actor(), {
      supplierId: supplier.supplierId,
      goodsReceiptId: receipt.goodsReceiptId
    })
    expect(returnableAt11[0]).toMatchObject({
      variantId: box.variantId,
      onHandMilli: 0,
      returnableMilli: 0
    })

    // -1 pcs -> -1 box
    bed.storeService.update(bed.actor(), { ...TEST_STORE, allowNegativeStock: true })
    addStock([{ variantId: piece.variantId, quantityDeltaMilli: -12_000 }])
    expect(readBoxStock()).toEqual({ detail: -1000, list: -1000, barcode: -1000, search: -1000 })

    // Untracked product stays null everywhere.
    const uDetail = bed.productService.get(bed.actor(), { productId: untracked.productId })
    const uList = bed.productService.list(bed.actor(), { search: 'Carry Bag' })
    const uBarcode = bed.productService.findByBarcode(bed.actor(), { barcode: 'BAG-B' })
    const uSearch = bed.productService.search(bed.actor(), { query: 'BAG-B' })
    expect(uDetail.variants.find((v) => v.variantId === uBox.variantId)?.onHandMilli).toBeNull()
    expect(uList.items.find((i) => i.variantId === uBox.variantId)?.onHandMilli).toBeNull()
    expect(uBarcode?.onHandMilli).toBeNull()
    expect(uSearch.find((i) => i.variantId === uBox.variantId)?.onHandMilli).toBeNull()

    assertLinkedClean(box.variantId)
  })

  it('fills packStock on barcode, SKU, search and held bill, and leaves it off normal and untracked items', () => {
    const tracked = bed.productService.create(bed.actor(), {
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
          costPriceMinor: 800,
          reorderLevelMilli: 10_000,
          barcodes: ['WAF-P-BC']
        }),
        variant({
          variantName: 'Box',
          sku: 'WAF-B',
          unitCode: 'box',
          sellingPriceMinor: 11_000,
          mrpMinor: 12_000,
          costPriceMinor: 9600,
          barcodes: ['WAF-B-BC']
        })
      ]
    })
    const [piece, box] = tracked.variants
    if (!piece || !box) throw new Error('missing tracked variants')

    const fallback = bed.productService.create(bed.actor(), {
      name: 'Loose Sugar',
      categoryId: null,
      taxClassId: gst5,
      hsnCode: null,
      tracksInventory: true,
      variants: [
        variant({
          variantName: null,
          sku: 'SUG-KG',
          unitCode: 'kg',
          sellingPriceMinor: 5000,
          mrpMinor: 5000,
          costPriceMinor: 4000
        }),
        variant({
          variantName: 'Bag',
          sku: 'SUG-BAG',
          unitCode: 'box',
          sellingPriceMinor: 25_000,
          mrpMinor: 25_000,
          costPriceMinor: 20_000,
          barcodes: ['SUG-BAG-BC']
        })
      ]
    })
    const [sugarKg, sugarBag] = fallback.variants
    if (!sugarKg || !sugarBag) throw new Error('missing sugar variants')

    const untracked = createPackProduct({
      name: 'Carry Bag',
      tracksInventory: false,
      pieceBarcode: 'UBAG-P',
      boxBarcode: 'UBAG-B'
    })
    const [uPiece, uBox] = untracked.variants
    if (!uPiece || !uBox) throw new Error('missing untracked variants')

    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    bed.packLinkService.link(bed.actor(), {
      variantId: sugarBag.variantId,
      stockVariantId: sugarKg.variantId,
      factorMilli: 5000
    })
    addStock([
      { variantId: piece.variantId, quantityDeltaMilli: 45_000 },
      { variantId: sugarKg.variantId, quantityDeltaMilli: 12_000 }
    ])

    const expectedPackStock = {
      stockVariantId: piece.variantId,
      stockName: 'Piece',
      stockUnitCode: 'pcs',
      factorMilli: 12_000,
      stockOnHandMilli: 45_000,
      stockReorderLevelMilli: 10_000
    }

    // Barcode, SKU and search for linked pack
    const byBarcode = bed.productService.findByBarcode(bed.actor(), { barcode: 'WAF-B-BC' })
    expect(byBarcode?.onHandMilli).toBe(3000)
    expect(byBarcode?.packStock).toEqual(expectedPackStock)

    const bySku = bed.productService.findByBarcode(bed.actor(), { barcode: 'WAF-B' })
    expect(bySku?.onHandMilli).toBe(3000)
    expect(bySku?.packStock).toEqual(expectedPackStock)

    const bySearch = bed.productService.search(bed.actor(), { query: 'WAF-B' })
    expect(bySearch.find((i) => i.variantId === box.variantId)?.packStock).toEqual(
      expectedPackStock
    )

    // Falls back to product name when smaller pack has no variantName
    const sugarLookup = bed.productService.findByBarcode(bed.actor(), { barcode: 'SUG-BAG-BC' })
    expect(sugarLookup?.packStock).toEqual({
      stockVariantId: sugarKg.variantId,
      stockName: 'Loose Sugar',
      stockUnitCode: 'kg',
      factorMilli: 5000,
      stockOnHandMilli: 12_000,
      stockReorderLevelMilli: null
    })

    // Normal unlinked item (including the smaller pack itself) has no packStock
    const pieceByBarcode = bed.productService.findByBarcode(bed.actor(), { barcode: 'WAF-P-BC' })
    expect(pieceByBarcode?.onHandMilli).toBe(45_000)
    expect(pieceByBarcode?.packStock).toBeUndefined()
    const pieceBySearch = bed.productService.search(bed.actor(), { query: 'WAF-P' })
    expect(pieceBySearch.find((i) => i.variantId === piece.variantId)?.packStock).toBeUndefined()

    // Untracked product has no packStock
    expect(
      bed.productService.findByBarcode(bed.actor(), { barcode: 'UBAG-B' })?.packStock
    ).toBeUndefined()
    expect(
      bed.productService.search(bed.actor(), { query: 'UBAG-B' })[0]?.packStock
    ).toBeUndefined()

    // Held bill items get packStock on linked pack, not on normal or untracked items
    const held = bed.salesService.holdBill(bed.actor(), {
      label: 'Pack hold',
      items: [
        { variantId: box.variantId, quantityMilli: 1000 },
        { variantId: piece.variantId, quantityMilli: 2000 },
        { variantId: uBox.variantId, quantityMilli: 1000 }
      ]
    })
    const resumed = bed.salesService.resumeHeldBill(bed.actor(), held.heldBillId)
    expect(resumed.items[0]?.item.onHandMilli).toBe(3000)
    expect(resumed.items[0]?.item.packStock).toEqual(expectedPackStock)
    expect(resumed.items[1]?.item.onHandMilli).toBe(45_000)
    expect(resumed.items[1]?.item.packStock).toBeUndefined()
    expect(resumed.items[2]?.item.onHandMilli).toBeNull()
    expect(resumed.items[2]?.item.packStock).toBeUndefined()
  })

  it('reads pack conversion on draft receipts, posted receipts, purchase orders and returnables (Task 3.7)', () => {
    const product = createPackProduct({ name: 'Cookies' })
    const [piece, box] = product.variants
    if (!piece || !box) throw new Error('missing variants')
    const supplier = createSupplier()

    // Pre-link posted receipt and draft receipt before linking: neither has pack yet.
    const preLinkPosted = bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: true,
      lines: [{ variantId: box.variantId, quantityMilli: 2000, unitCostMinor: 9600 }]
    })
    expect(preLinkPosted.lines[0]?.pack).toBeUndefined()

    const draft = bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: false,
      lines: [
        { variantId: box.variantId, quantityMilli: 5000, unitCostMinor: 9600 },
        { variantId: piece.variantId, quantityMilli: 4000, unitCostMinor: 800 }
      ]
    })
    expect(draft.lines[0]?.pack).toBeUndefined()
    expect(draft.lines[1]?.pack).toBeUndefined()

    // Link box -> piece at 12: draft follows present link; pre-link posted stays unlinked.
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 12_000
    })
    expect(
      bed.purchaseService.getReceipt(bed.actor(), { goodsReceiptId: draft.goodsReceiptId }).lines
    ).toMatchObject([
      { variantId: box.variantId, pack: { factorMilli: 12_000, stockUnitCode: 'pcs' } },
      { variantId: piece.variantId }
    ])
    expect(
      bed.purchaseService.getReceipt(bed.actor(), { goodsReceiptId: draft.goodsReceiptId }).lines[1]
        ?.pack
    ).toBeUndefined()
    expect(
      bed.purchaseService.getReceipt(bed.actor(), { goodsReceiptId: preLinkPosted.goodsReceiptId })
        .lines[0]?.pack
    ).toBeUndefined()

    // Order lines follow the present link.
    const order = bed.purchaseService.saveOrder(bed.actor(), {
      supplierId: supplier.supplierId,
      notes: null,
      lines: [
        { variantId: box.variantId, quantityMilli: 3000, unitCostMinor: 9600 },
        { variantId: piece.variantId, quantityMilli: 5000, unitCostMinor: 800 }
      ]
    })
    expect(order.lines[0]?.pack).toEqual({ factorMilli: 12_000, stockUnitCode: 'pcs' })
    expect(order.lines[1]?.pack).toBeUndefined()

    // Post a receipt while rate is 12.
    const posted = bed.purchaseService.saveReceipt(bed.actor(), {
      supplierId: supplier.supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: null,
      supplierInvoiceDate: null,
      post: true,
      lines: [
        { variantId: box.variantId, quantityMilli: 5000, unitCostMinor: 9600 },
        { variantId: piece.variantId, quantityMilli: 4000, unitCostMinor: 800 }
      ]
    })
    expect(posted.lines[0]?.pack).toEqual({ factorMilli: 12_000, stockUnitCode: 'pcs' })
    expect(posted.lines[1]?.pack).toBeUndefined()

    // Change rate from 12 to 10: draft and order follow 10, posted receipt and returnable keep 12.
    bed.packLinkService.link(bed.actor(), {
      variantId: box.variantId,
      stockVariantId: piece.variantId,
      factorMilli: 10_000
    })
    expect(
      bed.purchaseService.getReceipt(bed.actor(), { goodsReceiptId: draft.goodsReceiptId }).lines[0]
        ?.pack
    ).toEqual({ factorMilli: 10_000, stockUnitCode: 'pcs' })
    expect(
      bed.purchaseService.getOrder(bed.actor(), { purchaseOrderId: order.purchaseOrderId }).lines[0]
        ?.pack
    ).toEqual({ factorMilli: 10_000, stockUnitCode: 'pcs' })
    expect(
      bed.purchaseService.getReceipt(bed.actor(), { goodsReceiptId: posted.goodsReceiptId })
        .lines[0]?.pack
    ).toEqual({ factorMilli: 12_000, stockUnitCode: 'pcs' })

    // Remove the link: draft and order lose pack, posted receipt and returnable keep 12.
    bed.packLinkService.unlink(bed.actor(), { variantId: box.variantId })
    expect(
      bed.purchaseService.getReceipt(bed.actor(), { goodsReceiptId: draft.goodsReceiptId }).lines[0]
        ?.pack
    ).toBeUndefined()
    expect(
      bed.purchaseService.getOrder(bed.actor(), { purchaseOrderId: order.purchaseOrderId }).lines[0]
        ?.pack
    ).toBeUndefined()
    expect(
      bed.purchaseService.getReceipt(bed.actor(), { goodsReceiptId: posted.goodsReceiptId })
        .lines[0]?.pack
    ).toEqual({ factorMilli: 12_000, stockUnitCode: 'pcs' })

    const postedReturnables = bed.supplierReturnService.listReturnable(bed.actor(), {
      supplierId: supplier.supplierId,
      goodsReceiptId: posted.goodsReceiptId
    })
    expect(postedReturnables.find((l) => l.variantId === box.variantId)?.pack).toEqual({
      factorMilli: 12_000,
      stockUnitCode: 'pcs'
    })
    expect(postedReturnables.find((l) => l.variantId === piece.variantId)?.pack).toBeUndefined()

    const preLinkReturnables = bed.supplierReturnService.listReturnable(bed.actor(), {
      supplierId: supplier.supplierId,
      goodsReceiptId: preLinkPosted.goodsReceiptId
    })
    expect(preLinkReturnables[0]?.pack).toBeUndefined()
  })
})
