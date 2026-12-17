import { beforeEach, describe, expect, it, vi } from 'vitest'
import { supplierCreditNoteSchema, supplierReturnSchema } from '@shared/schemas/purchasing'
import {
  insertAdjustment,
  insertGoodsReceipt,
  insertProduct,
  insertTaxClass,
  stockOnHand,
  supplierBalance
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/**
 * M15-13 and M15-14: goods sent back to a supplier, and supplier credit notes.
 * One bill: 200 soap at ₹25.00 = ₹5,000.00, and 20 ghee tins at ₹100.00 = ₹2,000.00.
 */
describe('Supplier returns and credit notes (M15-13, M15-14)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let billId: number
  let soapLine: number
  let gheeLine: number
  let soapId: number
  let keys = 0

  const items = (...rows: [number, number][]) =>
    rows.map(([goodsReceiptItemId, quantityMilli]) => ({ goodsReceiptItemId, quantityMilli }))

  const sendBack = (
    rows: [number, number][] = [[soapLine, 10_000]],
    extra: { settleAgainstBills?: boolean; returnedOn?: string; supplierReference?: string } = {}
  ) =>
    bed.supplierReturnService.recordReturn(bed.actor(), {
      requestKey: `key-${++keys}`,
      supplierId,
      returnedOn: extra.returnedOn ?? '2026-10-18',
      reason: 'Damaged in transit',
      note: null,
      supplierReference: extra.supplierReference ?? null,
      items: items(...rows),
      ...(extra.settleAgainstBills === undefined
        ? {}
        : { settleAgainstBills: extra.settleAgainstBills })
    })

  const credit = (amountMinor = 500_00, requestKey = `key-${++keys}`) =>
    bed.supplierReturnService.recordCreditNote(bed.actor(), {
      requestKey,
      supplierId,
      issuedOn: '2026-10-18',
      supplierReference: 'CN-77',
      reason: 'Rate difference',
      lines: [{ description: 'Rate difference on soap', amountMinor }]
    })

  const bill = () =>
    bed.supplierAccountService
      .listBills(bed.actor(), { supplierId, status: 'all' })
      .map((b) => [b.paidMinor, b.paymentStatus])

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    supplierId = bed.supplierService.create(bed.actor(), {
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    const db = getDb()
    const taxClassId = insertTaxClass(db, 'Test 5%', 500)
    soapId = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId,
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    const gheeId = insertProduct(db, {
      name: 'Ghee Tin',
      taxClassId,
      variants: [{ sku: 'GHEE-1', priceMinor: 12_000 }]
    }).variantIds[0]!
    billId = insertGoodsReceipt(db, {
      receiptNumber: 'GRN-T1',
      supplierId,
      userId: bed.actor().userId,
      postedAt: bed.clock.now() - 5 * 24 * 60 * 60 * 1000,
      lines: [
        { variantId: soapId, quantityMilli: 200_000, unitCostMinor: 25_00 },
        { variantId: gheeId, quantityMilli: 20_000, unitCostMinor: 100_00 }
      ]
    })
    const lines = bed.supplierReturnService.listReturnable(bed.actor(), { supplierId })
    soapLine = lines.find((l) => l.sku === 'SOAP-100')!.goodsReceiptItemId
    gheeLine = lines.find((l) => l.sku === 'GHEE-1')!.goodsReceiptItemId
  })

  describe('a purchase return (M15-13)', () => {
    it('takes the goods out of stock, lowers the balance by their cost and sets it against the bill', () => {
      expect(supplierBalance(getDb(), supplierId)).toBe(7_000_00)
      const result = sendBack()

      // 10 × ₹25.00
      expect(result.balanceMinor).toBe(6_750_00)
      expect(supplierBalance(getDb(), supplierId)).toBe(6_750_00)
      expect(stockOnHand(getDb(), soapId)).toBe(190_000)
      expect(result.creditNote).toMatchObject({
        creditNoteNumber: 'PRT000001',
        kind: 'return',
        totalMinor: 250_00,
        allocatedMinor: 250_00,
        availableMinor: 0,
        reversed: false,
        reason: 'Damaged in transit',
        lines: [
          {
            description: 'Neem Soap',
            quantityMilli: 10_000,
            unitCostMinor: 25_00,
            receiptNumber: 'GRN-T1',
            amountMinor: 250_00
          }
        ]
      })
      expect(result.creditNote.allocations).toMatchObject([
        { receiptNumber: 'GRN-T1', amountMinor: 250_00 }
      ])
      // The bill now shows ₹250.00 settled and is part-paid; the goods are not a payment.
      expect(bill()).toEqual([[250_00, 'part_paid']])
    })

    it('can keep the value as credit instead of setting it against the bill', () => {
      const result = sendBack([[soapLine, 10_000]], { settleAgainstBills: false })
      expect(result.creditNote).toMatchObject({ allocatedMinor: 0, availableMinor: 250_00 })
      expect(bill()).toEqual([[0, 'unpaid']])
    })

    it('records several items, the supplier’s own number and an earlier date, and audits it', () => {
      const result = sendBack(
        [
          [soapLine, 4_000],
          [gheeLine, 2_000]
        ],
        { supplierReference: 'CN-901', returnedOn: '2026-10-15' }
      )
      expect(result.creditNote).toMatchObject({
        totalMinor: 100_00 + 200_00,
        supplierReference: 'CN-901',
        issuedOn: '2026-10-15'
      })
      expect(stockOnHand(getDb(), soapId)).toBe(196_000)
      const entry = bed.audit().findLast((e) => e.action === 'supplier.return_recorded')
      expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
        number: 'PRT000001',
        supplier: 'Anand Wholesale',
        reason: 'Damaged in transit'
      })
    })

    it('shows in the statement as a credit and in stock history as goods returned to the supplier', () => {
      sendBack()
      const statement = bed.supplierAccountService.getStatement(bed.actor(), { supplierId })
      expect(statement.entries.at(-1)).toMatchObject({
        of: 'credit_note',
        documentNumber: 'PRT000001',
        amountMinor: -250_00
      })
      expect(statement.totals.creditedMinor).toBe(250_00)
      const history = bed.inventoryService.movements(bed.actor(), { variantId: soapId })
      expect(history.items[0]).toMatchObject({
        movementType: 'purchase_return',
        quantityDeltaMilli: -10_000,
        documentNumber: 'PRT000001',
        notes: 'Damaged in transit'
      })
    })

    it('refuses more than was received, more than is left after earlier returns, and more than is in stock', async () => {
      expect((await rejection(() => sendBack([[gheeLine, 21_000]]))).message).toMatch(
        /Only 20 of .* is left on this bill/
      )

      sendBack([[gheeLine, 15_000]])
      expect((await rejection(() => sendBack([[gheeLine, 6_000]]))).message).toMatch(
        /Only 5 of .* is left on this bill/
      )

      // Some of the soap has already been sold, so only 30 are on the shelf.
      insertAdjustment(getDb(), {
        adjustmentNumber: 'ADJ-T1',
        reasonCode: 'damage',
        userId: bed.actor().userId,
        lines: [{ variantId: soapId, quantityDeltaMilli: -170_000 }]
      })
      expect((await rejection(() => sendBack([[soapLine, 31_000]]))).message).toMatch(
        /Only 30 of Neem Soap is in stock/
      )
      expect(stockOnHand(getDb(), soapId)).toBe(30_000)
      sendBack([[soapLine, 30_000]])
      expect(stockOnHand(getDb(), soapId)).toBe(0)
    })

    it('refuses goods from another supplier’s bill, a future date and an archived supplier', async () => {
      const other = bed.supplierService.create(bed.actor(), {
        name: 'Other Traders',
        contactPerson: null,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).supplierId
      expect(
        (
          await rejection(() =>
            bed.supplierReturnService.recordReturn(bed.actor(), {
              requestKey: 'other-1',
              supplierId: other,
              returnedOn: '2026-10-18',
              reason: 'Wrong item',
              note: null,
              supplierReference: null,
              items: items([soapLine, 1_000])
            })
          )
        ).message
      ).toMatch(/Choose goods from a received bill from Other Traders/)

      expect(
        (await rejection(() => sendBack([[soapLine, 1_000]], { returnedOn: '2030-01-01' }))).message
      ).toMatch(/can't be in the future/)

      bed.supplierService.setActive(bed.actor(), { supplierId, active: false })
      expect((await rejection(() => sendBack())).message).toMatch(/is archived/)
      expect(supplierBalance(getDb(), supplierId)).toBe(7_000_00)
    })

    it('records the same form once, however many times it is sent', () => {
      const send = () =>
        bed.supplierReturnService.recordReturn(bed.actor(), {
          requestKey: 'same-form',
          supplierId,
          returnedOn: '2026-10-18',
          reason: 'Damaged in transit',
          note: null,
          supplierReference: null,
          items: items([soapLine, 10_000])
        })
      const first = send()
      const second = send()
      expect(second.creditNote.supplierCreditNoteId).toBe(first.creditNote.supplierCreditNoteId)
      expect(stockOnHand(getDb(), soapId)).toBe(190_000)
      expect(supplierBalance(getDb(), supplierId)).toBe(6_750_00)
    })

    it('saves nothing when the audit entry cannot be written', () => {
      vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
        throw new Error('disk full')
      })
      expect(() => sendBack()).toThrow('disk full')
      expect(stockOnHand(getDb(), soapId)).toBe(200_000)
      expect(supplierBalance(getDb(), supplierId)).toBe(7_000_00)
      expect(bed.supplierReturnService.listNotes(bed.actor(), { supplierId }).total).toBe(0)
      // The number was not used up.
      expect(sendBack().creditNote.creditNoteNumber).toBe('PRT000001')
    })
  })

  describe('a supplier credit note (M15-14)', () => {
    it('lowers the balance, leaves stock alone and is kept as credit', () => {
      const result = credit()
      expect(result.balanceMinor).toBe(6_500_00)
      expect(stockOnHand(getDb(), soapId)).toBe(200_000)
      expect(result.creditNote).toMatchObject({
        creditNoteNumber: 'SCN000001',
        kind: 'credit_note',
        supplierReference: 'CN-77',
        totalMinor: 500_00,
        allocatedMinor: 0,
        availableMinor: 500_00,
        lines: [{ description: 'Rate difference on soap', amountMinor: 500_00 }]
      })
      const entry = bed.audit().findLast((e) => e.action === 'supplier.credit_note_recorded')
      expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
        number: 'SCN000001',
        reason: 'Rate difference'
      })
    })

    it('can be set against a bill later, never more than the note or the bill allows', async () => {
      const note = credit(1_000_00).creditNote
      const settle = (allocations: { goodsReceiptId: number; amountMinor: number }[]) =>
        bed.supplierReturnService.setAllocations(bed.actor(), {
          supplierCreditNoteId: note.supplierCreditNoteId,
          allocations
        })

      expect(
        (await rejection(() => settle([{ goodsReceiptId: billId, amountMinor: 1_000_01 }]))).message
      ).toMatch(/add up to more than the note/)
      const part = settle([{ goodsReceiptId: billId, amountMinor: 600_00 }])
      expect(part).toMatchObject({ allocatedMinor: 600_00, availableMinor: 400_00 })
      expect(bill()).toEqual([[600_00, 'part_paid']])
      // Balance is unchanged by setting it against a bill.
      expect(supplierBalance(getDb(), supplierId)).toBe(6_000_00)

      // Setting it again replaces the earlier set, and [] puts it all back as credit.
      expect(settle([{ goodsReceiptId: billId, amountMinor: 1_000_00 }]).availableMinor).toBe(0)
      expect(settle([]).availableMinor).toBe(1_000_00)
      expect(bill()).toEqual([[0, 'unpaid']])

      // Once payments have settled the whole bill, a note cannot be set against it.
      bed.supplierAccountService.recordPayment(bed.actor(), {
        requestKey: 'pay-1',
        supplierId,
        amountMinor: 7_000_00,
        method: 'bank_transfer',
        paidOn: '2026-10-18',
        reference: 'UTR1',
        note: null,
        allocations: [{ goodsReceiptId: billId, amountMinor: 7_000_00 }]
      })
      expect(
        (await rejection(() => settle([{ goodsReceiptId: billId, amountMinor: 1 }]))).message
      ).toMatch(/already paid/)
    })

    it('refuses a bill of another supplier', async () => {
      const other = bed.supplierService.create(bed.actor(), {
        name: 'Other Traders',
        contactPerson: null,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: null
      }).supplierId
      const note = bed.supplierReturnService.recordCreditNote(bed.actor(), {
        requestKey: 'k-other',
        supplierId: other,
        issuedOn: '2026-10-18',
        supplierReference: null,
        reason: 'Discount',
        lines: [{ description: 'Discount', amountMinor: 100_00 }]
      }).creditNote
      expect(
        (
          await rejection(() =>
            bed.supplierReturnService.setAllocations(bed.actor(), {
              supplierCreditNoteId: note.supplierCreditNoteId,
              allocations: [{ goodsReceiptId: billId, amountMinor: 100_00 }]
            })
          )
        ).message
      ).toMatch(/Choose a received bill from Other Traders/)
    })
  })

  describe('reversing a note', () => {
    it('puts a return’s goods back in stock, restores the balance and frees the bill', () => {
      const note = sendBack().creditNote
      const result = bed.supplierReturnService.reverse(bed.actor(), {
        supplierCreditNoteId: note.supplierCreditNoteId,
        reason: 'Supplier refused the goods'
      })
      expect(result.balanceMinor).toBe(7_000_00)
      expect(stockOnHand(getDb(), soapId)).toBe(200_000)
      expect(bill()).toEqual([[0, 'unpaid']])
      expect(result.creditNote).toMatchObject({
        reversed: true,
        availableMinor: 0,
        allocatedMinor: 0,
        reversal: {
          reason: 'Supplier refused the goods',
          reversedByName: bed.actor().displayName,
          approvedByName: null
        }
      })
      // The note stays on record, and the goods can be sent back again.
      expect(bed.supplierReturnService.listNotes(bed.actor(), { supplierId }).items).toHaveLength(1)
      sendBack()
      expect(stockOnHand(getDb(), soapId)).toBe(190_000)
      const history = bed.inventoryService.movements(bed.actor(), { variantId: soapId })
      // Newest first. The second return is dated 18 October, before the reversal was made.
      expect(history.items.map((m) => m.movementType)).toEqual([
        'purchase_return_void',
        'purchase_return',
        'purchase_return',
        'goods_receipt'
      ])
      const entry = bed.audit().findLast((e) => e.action === 'supplier.credit_note_reversed')
      expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
        number: 'PRT000001',
        kind: 'return'
      })
    })

    it('frees what a reversed return already used, so it can go back again in full', async () => {
      const note = sendBack([[gheeLine, 20_000]]).creditNote
      expect((await rejection(() => sendBack([[gheeLine, 1_000]]))).message).toMatch(
        /already gone back/
      )
      bed.supplierReturnService.reverse(bed.actor(), {
        supplierCreditNoteId: note.supplierCreditNoteId,
        reason: 'Wrong bill'
      })
      sendBack([[gheeLine, 20_000]])
      expect(stockOnHand(getDb(), soapId)).toBe(200_000)
    })

    it('reverses a credit note without touching stock, once only', async () => {
      const note = credit().creditNote
      const reverse = () =>
        bed.supplierReturnService.reverse(bed.actor(), {
          supplierCreditNoteId: note.supplierCreditNoteId,
          reason: 'Entered twice'
        })
      expect(reverse().balanceMinor).toBe(7_000_00)
      expect(stockOnHand(getDb(), soapId)).toBe(200_000)
      expect((await rejection(reverse)).message).toMatch(/already been reversed/)
      expect(
        (
          await rejection(() =>
            bed.supplierReturnService.setAllocations(bed.actor(), {
              supplierCreditNoteId: note.supplierCreditNoteId,
              allocations: [{ goodsReceiptId: billId, amountMinor: 1_00 }]
            })
          )
        ).message
      ).toMatch(/has been reversed/)
    })
  })

  describe('who can do what', () => {
    it('lets a manager record and reverse, an inventory operator only look, and a cashier nothing', async () => {
      await bed.signInAs('manager')
      const note = credit().creditNote

      await bed.signInAs('inventory_operator')
      expect(bed.supplierReturnService.listNotes(bed.actor(), { supplierId }).total).toBe(1)
      expect(bed.supplierReturnService.getNote(bed.actor(), note).lines).toHaveLength(1)
      expect((await rejection(() => credit())).code).toBe('FORBIDDEN')
      expect((await rejection(() => sendBack())).code).toBe('FORBIDDEN')
      expect(
        (
          await rejection(() =>
            bed.supplierReturnService.reverse(bed.actor(), {
              supplierCreditNoteId: note.supplierCreditNoteId,
              reason: 'x'
            })
          )
        ).code
      ).toBe('FORBIDDEN')

      await bed.signInAs('cashier')
      expect(
        (await rejection(() => bed.supplierReturnService.listNotes(bed.actor(), { supplierId })))
          .code
      ).toBe('FORBIDDEN')
    })
  })

  describe('validation', () => {
    const base = {
      requestKey: 'k',
      supplierId: 1,
      returnedOn: '2026-10-18',
      reason: 'Damaged',
      note: null,
      supplierReference: null,
      items: [{ goodsReceiptItemId: 1, quantityMilli: 1_000 }]
    }
    it('needs a reason, at least one item, no repeated item and a real quantity', () => {
      expect(supplierReturnSchema.safeParse(base).success).toBe(true)
      expect(supplierReturnSchema.safeParse({ ...base, reason: '  ' }).success).toBe(false)
      expect(supplierReturnSchema.safeParse({ ...base, items: [] }).success).toBe(false)
      expect(
        supplierReturnSchema.safeParse({ ...base, items: [base.items[0], base.items[0]] }).success
      ).toBe(false)
      expect(
        supplierReturnSchema.safeParse({
          ...base,
          items: [{ goodsReceiptItemId: 1, quantityMilli: 0 }]
        }).success
      ).toBe(false)
      expect(supplierReturnSchema.safeParse({ ...base, returnedOn: '2026-02-31' }).success).toBe(
        false
      )
    })
    it('needs an amount above zero and a description on every credit note line', () => {
      const note = {
        requestKey: 'k',
        supplierId: 1,
        issuedOn: '2026-10-18',
        supplierReference: null,
        reason: 'Discount',
        lines: [{ description: 'Discount', amountMinor: 100 }]
      }
      expect(supplierCreditNoteSchema.safeParse(note).success).toBe(true)
      expect(
        supplierCreditNoteSchema.safeParse({
          ...note,
          lines: [{ description: 'Discount', amountMinor: 0 }]
        }).success
      ).toBe(false)
      expect(
        supplierCreditNoteSchema.safeParse({
          ...note,
          lines: [{ description: ' ', amountMinor: 100 }]
        }).success
      ).toBe(false)
      expect(supplierCreditNoteSchema.safeParse({ ...note, lines: [] }).success).toBe(false)
    })
  })

  describe('GST on purchase returns (Part B, B3)', () => {
    let gstSupplierId: number
    let itemA: number
    let itemB: number

    const receive = (
      lines: {
        variantId: number
        quantityMilli: number
        unitCostMinor: number
        gstRateBp?: number | null | undefined
      }[],
      roundOffMinor = 0
    ) =>
      bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId: gstSupplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines,
        roundOffMinor,
        post: true
      })

    const lineIds = (goodsReceiptId: number): number[] =>
      bed.supplierReturnService
        .listReturnable(bed.actor(), { supplierId: gstSupplierId, goodsReceiptId })
        .map((l) => l.goodsReceiptItemId)

    const returnItems = (
      rows: {
        goodsReceiptItemId: number
        quantityMilli: number
        serialUnitIds?: number[] | undefined
      }[]
    ) =>
      bed.supplierReturnService.recordReturn(bed.actor(), {
        requestKey: `gst-key-${++keys}`,
        supplierId: gstSupplierId,
        returnedOn: '2026-10-18',
        reason: 'Damaged in transit',
        note: null,
        supplierReference: null,
        items: rows
      })

    const billStatus = (goodsReceiptId: number) =>
      bed.supplierAccountService
        .listBills(bed.actor(), { supplierId: gstSupplierId, status: 'all' })
        .find((b) => b.goodsReceiptId === goodsReceiptId)!

    beforeEach(() => {
      gstSupplierId = bed.supplierService.create(bed.actor(), {
        name: 'Kaveri GST Distributors',
        contactPerson: null,
        phone: null,
        email: null,
        address: null,
        taxRegistrationNumber: '27AAPFU0939F1ZV'
      }).supplierId
      itemA = bed.productService.create(bed.actor(), {
        name: 'Mixer Grinder',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku: 'MIX-1', mrpMinor: null, sellingPriceMinor: 200_00 })]
      }).variants[0]!.variantId
      itemB = bed.productService.create(bed.actor(), {
        name: 'Kettle',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 5%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku: 'KET-1', mrpMinor: null, sellingPriceMinor: 100_00 })]
      }).variants[0]!.variantId
    })

    it('full return of 118.00 leaves 0 owed and 0 credit, and records gst in the audit log', () => {
      const receipt = receive([
        { variantId: itemA, quantityMilli: 1_000, unitCostMinor: 100_00, gstRateBp: 1800 }
      ])
      expect(supplierBalance(getDb(), gstSupplierId)).toBe(118_00)
      const [lineId] = lineIds(receipt.goodsReceiptId)

      const result = returnItems([{ goodsReceiptItemId: lineId!, quantityMilli: 1_000 }])
      expect(result.balanceMinor).toBe(0)
      expect(supplierBalance(getDb(), gstSupplierId)).toBe(0)
      expect(result.creditNote).toMatchObject({
        totalMinor: 118_00,
        allocatedMinor: 118_00,
        availableMinor: 0,
        lines: [{ amountMinor: 118_00, gstMinor: 18_00 }]
      })
      expect(billStatus(receipt.goodsReceiptId)).toMatchObject({
        outstandingMinor: 0,
        paymentStatus: 'paid'
      })
      const entry = bed.audit().findLast((e) => e.action === 'supplier.return_recorded')
      expect(JSON.parse(entry?.details ?? '{}')).toMatchObject({
        amount: '₹118.00',
        gst: '₹18.00'
      })
    })

    it('settles round-off +0.40 and -0.40 on a full return', () => {
      const plus = receive(
        [{ variantId: itemA, quantityMilli: 1_000, unitCostMinor: 100_00, gstRateBp: 1800 }],
        40
      )
      expect(plus.totalMinor).toBe(118_40)
      const [plusLine] = lineIds(plus.goodsReceiptId)
      const resPlus = returnItems([{ goodsReceiptItemId: plusLine!, quantityMilli: 1_000 }])
      expect(resPlus.creditNote).toMatchObject({
        totalMinor: 118_40,
        availableMinor: 0,
        lines: [{ amountMinor: 118_40, gstMinor: 18_00 }]
      })
      expect(resPlus.balanceMinor).toBe(0)
      expect(billStatus(plus.goodsReceiptId).paymentStatus).toBe('paid')

      const minus = receive(
        [{ variantId: itemA, quantityMilli: 1_000, unitCostMinor: 100_00, gstRateBp: 1800 }],
        -40
      )
      expect(minus.totalMinor).toBe(117_60)
      const [minusLine] = lineIds(minus.goodsReceiptId)
      const resMinus = returnItems([{ goodsReceiptItemId: minusLine!, quantityMilli: 1_000 }])
      expect(resMinus.creditNote).toMatchObject({
        totalMinor: 117_60,
        availableMinor: 0,
        lines: [{ amountMinor: 117_60, gstMinor: 18_00 }]
      })
      expect(resMinus.balanceMinor).toBe(0)
      expect(billStatus(minus.goodsReceiptId).paymentStatus).toBe('paid')
    })

    it('sums three part returns of an awkward price (3 x 33.33 at 18% and at 5%) exactly', () => {
      const r18 = receive([
        { variantId: itemA, quantityMilli: 3_000, unitCostMinor: 33_33, gstRateBp: 1800 }
      ])
      expect(r18.totalMinor).toBe(117_99)
      const [l18] = lineIds(r18.goodsReceiptId)
      const parts18 = [1, 2, 3].map(
        () => returnItems([{ goodsReceiptItemId: l18!, quantityMilli: 1_000 }]).creditNote
      )
      expect(parts18.map((c) => c.totalMinor)).toEqual([39_33, 39_33, 39_33])
      expect(parts18.reduce((sum, c) => sum + c.totalMinor, 0)).toBe(117_99)
      expect(supplierBalance(getDb(), gstSupplierId)).toBe(0)

      const r5 = receive([
        { variantId: itemB, quantityMilli: 3_000, unitCostMinor: 33_33, gstRateBp: 500 }
      ])
      expect(r5.totalMinor).toBe(104_99)
      const [l5] = lineIds(r5.goodsReceiptId)
      const parts5 = [1, 2, 3].map(
        () => returnItems([{ goodsReceiptItemId: l5!, quantityMilli: 1_000 }]).creditNote
      )
      expect(parts5.map((c) => c.lines[0]!.gstMinor)).toEqual([1_67, 1_67, 1_66])
      expect(parts5.map((c) => c.totalMinor)).toEqual([35_00, 35_00, 34_99])
      expect(parts5.reduce((sum, c) => sum + c.totalMinor, 0)).toBe(104_99)
      expect(supplierBalance(getDb(), gstSupplierId)).toBe(0)
    })

    it('leaves the right unused credit after a part payment and a part return', () => {
      const receipt = receive([
        { variantId: itemA, quantityMilli: 2_000, unitCostMinor: 100_00, gstRateBp: 1800 }
      ])
      expect(receipt.totalMinor).toBe(236_00)
      bed.supplierAccountService.recordPayment(bed.actor(), {
        requestKey: 'gst-pay-1',
        supplierId: gstSupplierId,
        amountMinor: 200_00,
        method: 'bank_transfer',
        paidOn: '2026-10-18',
        reference: 'UTR-1',
        note: null,
        allocations: [{ goodsReceiptId: receipt.goodsReceiptId, amountMinor: 200_00 }]
      })
      const [lineId] = lineIds(receipt.goodsReceiptId)
      const result = returnItems([{ goodsReceiptItemId: lineId!, quantityMilli: 1_000 }])
      expect(result.creditNote).toMatchObject({
        totalMinor: 118_00,
        allocatedMinor: 36_00,
        availableMinor: 82_00
      })
      expect(result.balanceMinor).toBe(-82_00)
      expect(billStatus(receipt.goodsReceiptId)).toMatchObject({
        outstandingMinor: 0,
        paymentStatus: 'paid'
      })
    })

    it('reverses a part return and lets it be returned again to exact bill total', () => {
      const receipt = receive(
        [{ variantId: itemA, quantityMilli: 2_000, unitCostMinor: 100_00, gstRateBp: 1800 }],
        40
      )
      const [lineId] = lineIds(receipt.goodsReceiptId)
      const first = returnItems([{ goodsReceiptItemId: lineId!, quantityMilli: 1_000 }]).creditNote
      expect(first.totalMinor).toBe(118_00)
      const second = returnItems([{ goodsReceiptItemId: lineId!, quantityMilli: 1_000 }]).creditNote
      expect(second.totalMinor).toBe(118_40)
      expect(supplierBalance(getDb(), gstSupplierId)).toBe(0)

      // Reverse the first part; second (which took the +0.40 round-off) stays on record.
      bed.supplierReturnService.reverse(bed.actor(), {
        supplierCreditNoteId: first.supplierCreditNoteId,
        reason: 'Wrong batch'
      })
      expect(supplierBalance(getDb(), gstSupplierId)).toBe(118_00)
      const [listed] = bed.supplierReturnService.listReturnable(bed.actor(), {
        supplierId: gstSupplierId,
        goodsReceiptId: receipt.goodsReceiptId
      })
      expect(listed).toMatchObject({
        returnedMilli: 1_000,
        creditedGoodsMinor: 100_40,
        creditedGstMinor: 18_00,
        billCreditedMinor: 118_40,
        billTotalMinor: 236_40,
        billIncludesGst: true
      })

      const third = returnItems([{ goodsReceiptItemId: lineId!, quantityMilli: 1_000 }]).creditNote
      expect(third.totalMinor).toBe(118_00)
      expect(third.lines[0]!.gstMinor).toBe(18_00)
      expect(supplierBalance(getDb(), gstSupplierId)).toBe(0)
    })

    it('lets two lines of one bill in one return share the bill round-off', () => {
      const receipt = receive(
        [
          { variantId: itemA, quantityMilli: 2_000, unitCostMinor: 100_00, gstRateBp: 1800 },
          { variantId: itemB, quantityMilli: 1_000, unitCostMinor: 50_00, gstRateBp: 1200 }
        ],
        40
      )
      expect(receipt.totalMinor).toBe(292_40)
      const [lineA, lineB] = lineIds(receipt.goodsReceiptId)
      const result = returnItems([
        { goodsReceiptItemId: lineA!, quantityMilli: 2_000 },
        { goodsReceiptItemId: lineB!, quantityMilli: 1_000 }
      ])
      expect(result.creditNote.totalMinor).toBe(292_40)
      expect(result.creditNote.lines.map((l) => [l.amountMinor, l.gstMinor])).toEqual([
        [236_00, 36_00],
        [56_40, 6_00]
      ])
      expect(result.balanceMinor).toBe(0)
      expect(billStatus(receipt.goodsReceiptId).paymentStatus).toBe('paid')
      const entry = bed.audit().findLast((e) => e.action === 'supplier.return_recorded')
      expect(JSON.parse(entry?.details ?? '{}').gst).toBe('₹42.00')
    })

    it('handles two bills in one return independently', () => {
      const r1 = receive(
        [{ variantId: itemA, quantityMilli: 1_000, unitCostMinor: 100_00, gstRateBp: 1800 }],
        40
      )
      const r2 = receive(
        [{ variantId: itemB, quantityMilli: 1_000, unitCostMinor: 50_00, gstRateBp: 1200 }],
        -20
      )
      const [l1] = lineIds(r1.goodsReceiptId)
      const [l2] = lineIds(r2.goodsReceiptId)
      const result = returnItems([
        { goodsReceiptItemId: l1!, quantityMilli: 1_000 },
        { goodsReceiptItemId: l2!, quantityMilli: 1_000 }
      ])
      expect(result.creditNote.totalMinor).toBe(118_40 + 55_80)
      expect(result.creditNote.lines.map((l) => [l.amountMinor, l.gstMinor])).toEqual([
        [118_40, 18_00],
        [55_80, 6_00]
      ])
      expect(result.balanceMinor).toBe(0)
      expect(billStatus(r1.goodsReceiptId).paymentStatus).toBe('paid')
      expect(billStatus(r2.goodsReceiptId).paymentStatus).toBe('paid')
    })

    it('treats an older bill (total_includes_gst = 0) and a line with no rate without GST', () => {
      const draft = bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId: gstSupplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines: [{ variantId: itemA, quantityMilli: 1_000, unitCostMinor: 100_00, gstRateBp: 1800 }],
        post: false
      })
      getDb().run(
        `UPDATE goods_receipts SET posted_at = ?, posted_by_user_id = ?, total_includes_gst = 0
         WHERE goods_receipt_id = ?`,
        [bed.clock.now(), bed.actor().userId, draft.goodsReceiptId]
      )
      const [oldListed] = bed.supplierReturnService.listReturnable(bed.actor(), {
        supplierId: gstSupplierId,
        goodsReceiptId: draft.goodsReceiptId
      })
      expect(oldListed).toMatchObject({
        billIncludesGst: false,
        gstRateBp: 1800,
        billTotalMinor: 100_00
      })
      const oldRes = returnItems([
        { goodsReceiptItemId: oldListed!.goodsReceiptItemId, quantityMilli: 1_000 }
      ])
      expect(oldRes.creditNote).toMatchObject({
        totalMinor: 100_00,
        lines: [{ amountMinor: 100_00, gstMinor: 0 }]
      })
      expect(
        JSON.parse(
          bed.audit().findLast((e) => e.action === 'supplier.return_recorded')?.details ?? '{}'
        ).gst
      ).toBeUndefined()

      // A new bill line with no GST rate (gstRateBp: null) also credits 0 GST.
      const noRate = receive([
        { variantId: itemA, quantityMilli: 1_000, unitCostMinor: 100_00, gstRateBp: null }
      ])
      const [noRateLine] = lineIds(noRate.goodsReceiptId)
      const noRateRes = returnItems([{ goodsReceiptItemId: noRateLine!, quantityMilli: 1_000 }])
      expect(noRateRes.creditNote).toMatchObject({
        totalMinor: 100_00,
        lines: [{ amountMinor: 100_00, gstMinor: 0 }]
      })
      expect(noRateRes.balanceMinor).toBe(0)
    })

    it('keeps serial-tracked devices working with GST and round-off, and puts the whole credit back on reversal', () => {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
      const phone = bed.productService.create(bed.actor(), {
        name: 'Phone Pro',
        categoryId: null,
        taxClassId: taxClassId(bed, 'GST 18%'),
        hsnCode: null,
        tracksInventory: true,
        variants: [variant({ sku: 'PH-PRO', sellingPriceMinor: 10_000_00, mrpMinor: 10_000_00 })]
      })
      const phoneVariantId = phone.variants[0]!.variantId
      bed.serialService.setTracking(bed.actor(), {
        productId: phone.productId,
        tracksSerials: true,
        warrantyMonths: 12
      })
      const receipt = bed.purchaseService.saveReceipt(bed.actor(), {
        supplierId: gstSupplierId,
        purchaseOrderId: null,
        supplierInvoiceNumber: null,
        supplierInvoiceDate: null,
        lines: [
          {
            variantId: phoneVariantId,
            quantityMilli: 2_000,
            unitCostMinor: 8_000_00,
            gstRateBp: 1800
          }
        ],
        roundOffMinor: 40,
        post: true,
        serials: {
          lines: [
            { lineNumber: 1, entries: [{ serialPrimary: 'IMEI-1' }, { serialPrimary: 'IMEI-2' }] }
          ]
        }
      })
      expect(receipt.totalMinor).toBe(18_880_40)

      const returnable = bed.supplierReturnService.listReturnable(bed.actor(), {
        supplierId: gstSupplierId,
        goodsReceiptId: receipt.goodsReceiptId
      })[0]!
      expect(returnable.devices).toHaveLength(2)

      const first = returnItems([
        {
          goodsReceiptItemId: returnable.goodsReceiptItemId,
          quantityMilli: 1_000,
          serialUnitIds: [returnable.devices![0]!.serialUnitId]
        }
      ])
      expect(first.creditNote).toMatchObject({
        totalMinor: 9_440_00,
        lines: [{ amountMinor: 9_440_00, gstMinor: 1_440_00 }]
      })

      const second = returnItems([
        {
          goodsReceiptItemId: returnable.goodsReceiptItemId,
          quantityMilli: 1_000,
          serialUnitIds: [returnable.devices![1]!.serialUnitId]
        }
      ])
      expect(second.creditNote).toMatchObject({
        totalMinor: 9_440_40,
        lines: [{ amountMinor: 9_440_40, gstMinor: 1_440_00 }]
      })
      expect(second.balanceMinor).toBe(0)
      expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])

      // Reversing puts the whole credit (goods + GST + round-off) back.
      const reversed = bed.supplierReturnService.reverse(bed.actor(), {
        supplierCreditNoteId: second.creditNote.supplierCreditNoteId,
        reason: 'Kept by shop'
      })
      expect(reversed.balanceMinor).toBe(9_440_40)
      expect(billStatus(receipt.goodsReceiptId)).toMatchObject({
        outstandingMinor: 9_440_40,
        paymentStatus: 'part_paid'
      })
      expect(getDb().all('SELECT * FROM v_serial_stock_parity')).toEqual([])
    })
  })
})
