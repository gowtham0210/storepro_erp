import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupplierPaymentAllocationInput, SupplierPaymentInput } from '@shared/ipc/contract'
import { supplierPaymentAllocationSchema, supplierPaymentSchema } from '@shared/schemas/purchasing'
import type { Testbed } from '../auth/test/testbed'
import {
  insertGoodsReceipt,
  insertProduct,
  insertSupplierLedgerEntry,
  insertTaxClass,
  supplierBalance
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'

const DAY = 24 * 60 * 60 * 1000

describe('SupplierAccountService: setting payments against bills (M15-11)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let otherSupplierId: number
  let variantId: number
  let older: number
  let newer: number
  let keys = 0

  const addSupplier = (bed_: Testbed, name: string): number =>
    bed_.supplierService.create(bed_.actor(), {
      name,
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId

  /** A posted bill for `rupees` (soaps at ₹1.00 each). */
  const bill = (
    receiptNumber: string,
    rupees: number,
    options: { supplier?: number; post?: boolean; daysAgo?: number } = {}
  ) =>
    insertGoodsReceipt(getDb(), {
      receiptNumber,
      supplierId: options.supplier ?? supplierId,
      userId: bed.actor().userId,
      post: options.post ?? true,
      postedAt: bed.clock.now() - (options.daysAgo ?? 0) * DAY,
      lines: [{ variantId, quantityMilli: rupees * 1000, unitCostMinor: 1_00 }]
    })

  const pay = (
    amountMinor: number,
    allocations?: SupplierPaymentAllocationInput[],
    overrides: Partial<SupplierPaymentInput> = {}
  ) =>
    bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: `key-${++keys}`,
      supplierId,
      amountMinor,
      method: 'bank_transfer',
      paidOn: '2026-10-19',
      reference: null,
      note: null,
      ...(allocations ? { allocations } : {}),
      ...overrides
    })

  const allocate = (supplierPaymentId: number, allocations: SupplierPaymentAllocationInput[]) =>
    bed.supplierAccountService.setPaymentAllocations(bed.actor(), {
      supplierPaymentId,
      allocations
    })

  const bills = (status: 'outstanding' | 'all' = 'outstanding') =>
    bed.supplierAccountService
      .listBills(bed.actor(), { supplierId, status })
      .map((b) => [b.receiptNumber, b.paidMinor, b.outstandingMinor, b.paymentStatus])

  const audits = (action: string) =>
    bed
      .audit()
      .filter((e) => e.action === action)
      .map((e) => JSON.parse(e.details ?? '{}'))

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    supplierId = addSupplier(bed, 'Anand Wholesale')
    otherSupplierId = addSupplier(bed, 'Sri Balaji Traders')
    const db = getDb()
    variantId = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(db, 'Test 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    older = bill('GRN-OLD', 3_000, { daysAgo: 10 })
    newer = bill('GRN-NEW', 2_000, { daysAgo: 2 })
  })

  it('lists bills oldest first, and only those with something left to pay by default', () => {
    bill('GRN-DRAFT', 500, { post: false })
    bill('GRN-OTHER', 900, { supplier: otherSupplierId })
    expect(bills()).toEqual([
      ['GRN-OLD', 0, 3_000_00, 'unpaid'],
      ['GRN-NEW', 0, 2_000_00, 'unpaid']
    ])
  })

  it('sets a payment against bills when it is recorded, leaving the rest on account', () => {
    const { payment, balanceMinor } = pay(4_000_00, [
      { goodsReceiptId: older, amountMinor: 3_000_00 },
      { goodsReceiptId: newer, amountMinor: 500_00 }
    ])
    expect(payment.allocatedMinor).toBe(3_500_00)
    expect(payment.allocations).toEqual([
      {
        goodsReceiptId: older,
        receiptNumber: 'GRN-OLD',
        supplierInvoiceNumber: null,
        amountMinor: 3_000_00
      },
      {
        goodsReceiptId: newer,
        receiptNumber: 'GRN-NEW',
        supplierInvoiceNumber: null,
        amountMinor: 500_00
      }
    ])
    // Allocations never change the balance: ₹5,000 billed − ₹4,000 paid.
    expect(balanceMinor).toBe(1_000_00)
    expect(bills('all')).toEqual([
      ['GRN-OLD', 3_000_00, 0, 'paid'],
      ['GRN-NEW', 500_00, 1_500_00, 'part_paid']
    ])
    expect(bills()).toEqual([['GRN-NEW', 500_00, 1_500_00, 'part_paid']])
    expect(audits('supplier.payment_recorded').at(-1)).toMatchObject({
      bills: [
        { receipt: 'GRN-OLD', amount: '₹3,000.00' },
        { receipt: 'GRN-NEW', amount: '₹500.00' }
      ]
    })
  })

  it('shows the paid status on the goods received list', () => {
    pay(3_000_00, [{ goodsReceiptId: older, amountMinor: 3_000_00 }])
    bill('GRN-DRAFT', 500, { post: false })
    const statuses = Object.fromEntries(
      bed.purchaseService
        .listReceipts(bed.actor(), {})
        .items.map((r) => [r.receiptNumber, r.paymentStatus])
    )
    expect(statuses).toEqual({ 'GRN-OLD': 'paid', 'GRN-NEW': 'unpaid', 'GRN-DRAFT': null })
  })

  it('replaces the allocations of a payment made on account, and audits the change', () => {
    const { payment } = pay(2_500_00)
    expect(payment.allocations).toEqual([])

    allocate(payment.supplierPaymentId, [{ goodsReceiptId: newer, amountMinor: 2_000_00 }])
    expect(bills('all')).toEqual([
      ['GRN-OLD', 0, 3_000_00, 'unpaid'],
      ['GRN-NEW', 2_000_00, 0, 'paid']
    ])

    // Move it to the older bill instead; the newer one is unpaid again.
    const moved = allocate(payment.supplierPaymentId, [
      { goodsReceiptId: older, amountMinor: 2_500_00 }
    ])
    expect(moved.allocations.map((a) => [a.receiptNumber, a.amountMinor])).toEqual([
      ['GRN-OLD', 2_500_00]
    ])
    expect(bills('all')).toEqual([
      ['GRN-OLD', 2_500_00, 500_00, 'part_paid'],
      ['GRN-NEW', 0, 2_000_00, 'unpaid']
    ])
    expect(audits('supplier.payment_allocated').at(-1)).toEqual({
      paymentNumber: 'PV000001',
      supplier: 'Anand Wholesale',
      amount: '₹2,500.00',
      before: [{ receipt: 'GRN-NEW', amount: '₹2,000.00' }],
      bills: [{ receipt: 'GRN-OLD', amount: '₹2,500.00' }],
      onAccount: '₹0.00'
    })

    // Saving the same set again changes nothing and writes no audit entry.
    allocate(payment.supplierPaymentId, [{ goodsReceiptId: older, amountMinor: 2_500_00 }])
    expect(audits('supplier.payment_allocated')).toHaveLength(2)

    // An empty list puts it all back on account.
    expect(allocate(payment.supplierPaymentId, []).allocatedMinor).toBe(0)
    expect(supplierBalance(getDb(), supplierId)).toBe(2_500_00)
  })

  it('blocks paying a bill more than is owed, and allocating more than the payment', async () => {
    pay(1_000_00, [{ goodsReceiptId: newer, amountMinor: 1_000_00 }])
    const tooMuchForBill = await rejection(() =>
      pay(5_000_00, [{ goodsReceiptId: newer, amountMinor: 1_000_01 }])
    )
    expect(tooMuchForBill.code).toBe('VALIDATION_FAILED')
    expect(tooMuchForBill.details).toEqual([
      { path: 'allocations.0.amountMinor', message: 'Only ₹1,000.00 is still owed on GRN-NEW' }
    ])
    // Nothing of the refused payment was saved.
    expect(bed.supplierAccountService.listPayments(bed.actor(), { supplierId }).total).toBe(1)

    const { payment } = pay(2_000_00)
    const tooMuchForPayment = await rejection(() =>
      allocate(payment.supplierPaymentId, [
        { goodsReceiptId: older, amountMinor: 1_500_00 },
        { goodsReceiptId: newer, amountMinor: 600_00 }
      ])
    )
    expect(tooMuchForPayment.details).toEqual([
      {
        path: 'allocations.1.amountMinor',
        message: 'The bills add up to more than the payment of ₹2,000.00'
      }
    ])

    pay(1_000_00, [{ goodsReceiptId: newer, amountMinor: 1_000_00 }])
    const paidAlready = await rejection(() =>
      allocate(payment.supplierPaymentId, [{ goodsReceiptId: newer, amountMinor: 1 }])
    )
    expect(paidAlready.details).toEqual([
      { path: 'allocations.0.amountMinor', message: 'GRN-NEW is already paid' }
    ])
  })

  it('a refused change keeps the allocations the payment had', async () => {
    const { payment } = pay(2_000_00, [{ goodsReceiptId: newer, amountMinor: 2_000_00 }])
    await rejection(() =>
      allocate(payment.supplierPaymentId, [{ goodsReceiptId: older, amountMinor: 9_000_00 }])
    )
    expect(bed.supplierAccountService.getPayment(bed.actor(), payment).allocations).toHaveLength(1)
    expect(bills('all')[1]).toEqual(['GRN-NEW', 2_000_00, 0, 'paid'])
  })

  it('accepts only posted bills of the payment’s own supplier', async () => {
    const draft = bill('GRN-DRAFT', 500, { post: false })
    const foreign = bill('GRN-OTHER', 900, { supplier: otherSupplierId })
    const { payment } = pay(1_000_00)
    for (const goodsReceiptId of [draft, foreign, 9_999]) {
      const error = await rejection(() =>
        allocate(payment.supplierPaymentId, [{ goodsReceiptId, amountMinor: 100_00 }])
      )
      expect(error.details).toEqual([
        {
          path: 'allocations.0.goodsReceiptId',
          message: 'Choose a received bill from Anand Wholesale'
        }
      ])
    }
    const twice = await rejection(() =>
      allocate(payment.supplierPaymentId, [
        { goodsReceiptId: older, amountMinor: 100_00 },
        { goodsReceiptId: older, amountMinor: 100_00 }
      ])
    )
    expect(twice.details).toEqual([
      { path: 'allocations.1.goodsReceiptId', message: 'This bill is listed twice' }
    ])
    expect((await rejection(() => allocate(9_999, []))).code).toBe('NOT_FOUND')
  })

  it('refuses to set a reversed payment against bills, and stops counting its allocations', async () => {
    const { payment } = pay(2_000_00, [{ goodsReceiptId: newer, amountMinor: 2_000_00 }])
    insertSupplierLedgerEntry(getDb(), {
      supplierId,
      userId: bed.actor().userId,
      kind: 'reversal',
      reverses: { paymentId: payment.supplierPaymentId }
    })
    expect(bills('all')[1]).toEqual(['GRN-NEW', 0, 2_000_00, 'unpaid'])
    const error = await rejection(() =>
      allocate(payment.supplierPaymentId, [{ goodsReceiptId: older, amountMinor: 100_00 }])
    )
    expect(error.code).toBe('CONFLICT')
    expect(error.message).toContain('has been reversed')
  })

  it('includes goods, GST, round-off and gstNotIncluded on supplier bills and pays by bill total', () => {
    const actor = bed.actor()
    const gstBill = bed.purchaseService.saveReceipt(actor, {
      supplierId,
      purchaseOrderId: null,
      supplierInvoiceNumber: 'GST-1',
      supplierInvoiceDate: null,
      lines: [{ variantId, quantityMilli: 1_000, unitCostMinor: 10_000, gstRateBp: 1800 }],
      roundOffMinor: -40,
      post: true
    })
    expect(
      bed.supplierAccountService
        .listBills(actor, { supplierId, status: 'all' })
        .find((b) => b.goodsReceiptId === gstBill.goodsReceiptId)
    ).toMatchObject({
      goodsMinor: 10_000,
      gstMinor: 1_800,
      roundOffMinor: -40,
      totalMinor: 11_760,
      gstNotIncluded: false,
      outstandingMinor: 11_760
    })

    pay(11_760, [{ goodsReceiptId: gstBill.goodsReceiptId, amountMinor: 11_760 }])
    expect(
      bed.supplierAccountService
        .listBills(actor, { supplierId, status: 'all' })
        .find((b) => b.goodsReceiptId === gstBill.goodsReceiptId)
    ).toMatchObject({ paidMinor: 11_760, outstandingMinor: 0, paymentStatus: 'paid' })
  })

  it('checks the input before it reaches the service', () => {
    const base = {
      requestKey: 'k',
      supplierId: 1,
      amountMinor: 1_000_00,
      method: 'cash',
      paidOn: '2026-10-19',
      reference: null,
      note: null
    }
    const issues = (result: {
      success: boolean
      error?: { issues: { path: PropertyKey[]; message: string }[] }
    }) =>
      result.success ? [] : result.error!.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
    expect(
      issues(
        supplierPaymentSchema.safeParse({
          ...base,
          allocations: [{ goodsReceiptId: 1, amountMinor: 1_000_01 }]
        })
      )
    ).toEqual(['allocations: The bills add up to more than the payment'])
    expect(
      issues(
        supplierPaymentAllocationSchema.safeParse({
          supplierPaymentId: 1,
          allocations: [
            { goodsReceiptId: 1, amountMinor: 0 },
            { goodsReceiptId: 1, amountMinor: 5 }
          ]
        })
      )
    ).toEqual([
      'allocations.0.amountMinor: Enter an amount above zero',
      'allocations.1.goodsReceiptId: This bill is listed twice'
    ])
  })

  it('saves nothing when the audit entry cannot be written', () => {
    const { payment } = pay(2_000_00)
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() =>
      allocate(payment.supplierPaymentId, [{ goodsReceiptId: newer, amountMinor: 2_000_00 }])
    ).toThrow('disk full')
    expect(bills('all')[1]).toEqual(['GRN-NEW', 0, 2_000_00, 'unpaid'])
  })

  it('lets an inventory operator see bills and payments but not change allocations', async () => {
    const { payment } = pay(1_000_00)
    await bed.signInAs('inventory_operator')
    expect(bills()).toHaveLength(2)
    expect(bed.supplierAccountService.getPayment(bed.actor(), payment).paymentNumber).toBe(
      'PV000001'
    )
    expect((await rejection(() => allocate(payment.supplierPaymentId, []))).code).toBe('FORBIDDEN')

    await bed.signInAs('cashier')
    expect((await rejection(() => bills())).code).toBe('FORBIDDEN')
  })
})
