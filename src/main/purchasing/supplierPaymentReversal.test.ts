import { beforeEach, describe, expect, it, vi } from 'vitest'
import { supplierPaymentReversalSchema } from '@shared/schemas/purchasing'
import { OWNER } from '../auth/test/testbed'
import {
  insertGoodsReceipt,
  insertProduct,
  insertTaxClass,
  supplierBalance
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, STAFF_PASSWORD } from '../test/store'

describe('SupplierAccountService: reversing a payment (M15-12)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let billId: number
  let keys = 0

  const pay = (amountMinor = 2_000_00, allocate = true) =>
    bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: `key-${++keys}`,
      supplierId,
      amountMinor,
      method: 'cheque',
      paidOn: '2026-10-18',
      reference: '004512',
      note: null,
      ...(allocate ? { allocations: [{ goodsReceiptId: billId, amountMinor }] } : {})
    }).payment

  const reverse = (supplierPaymentId: number, reason = 'Cheque bounced') =>
    bed.supplierAccountService.reversePayment(bed.actor(), { supplierPaymentId, reason })

  const billStatus = () =>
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
    const variantId = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(db, 'Test 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    // A ₹5,000.00 bill.
    billId = insertGoodsReceipt(db, {
      receiptNumber: 'GRN-T1',
      supplierId,
      userId: bed.actor().userId,
      postedAt: bed.clock.now() - 5 * 24 * 60 * 60 * 1000,
      lines: [{ variantId, quantityMilli: 200_000, unitCostMinor: 25_00 }]
    })
  })

  it('restores the balance, frees the bill and keeps the payment on record, marked reversed', () => {
    const payment = pay()
    expect(supplierBalance(getDb(), supplierId)).toBe(3_000_00)
    expect(billStatus()).toEqual([[2_000_00, 'part_paid']])

    const result = reverse(payment.supplierPaymentId)
    expect(result.balanceMinor).toBe(5_000_00)
    expect(result.payment).toMatchObject({
      paymentNumber: 'PV000001',
      amountMinor: 2_000_00,
      reversed: true,
      reversal: {
        reversedAt: bed.clock.now(),
        reason: 'Cheque bounced',
        reversedByName: bed.actor().displayName,
        approvedByName: null
      }
    })
    // The allocations stay as a record but no longer count.
    expect(result.payment.allocations).toHaveLength(1)
    expect(billStatus()).toEqual([[0, 'unpaid']])

    const listed = bed.supplierAccountService.listPayments(bed.actor(), { supplierId }).items
    expect(listed.map((p) => [p.paymentNumber, p.reversed])).toEqual([['PV000001', true]])
    expect(
      getDb().all(
        `SELECT entry_type, component, document_number, amount_minor FROM v_supplier_ledger
         WHERE supplier_id = ? AND component = 'payment' ORDER BY occurred_at`,
        [supplierId]
      )
    ).toEqual([
      {
        entry_type: 'payment',
        component: 'payment',
        document_number: 'PV000001',
        amount_minor: -2_000_00
      },
      {
        entry_type: 'reversal',
        component: 'payment',
        document_number: 'PV000001',
        amount_minor: 2_000_00
      }
    ])

    const entry = bed.audit().findLast((e) => e.action === 'supplier.payment_reversed')
    expect(JSON.parse(entry?.details ?? '{}')).toEqual({
      paymentNumber: 'PV000001',
      supplier: 'Anand Wholesale',
      amount: '₹2,000.00',
      method: 'Cheque',
      paidOn: '2026-10-18',
      reason: 'Cheque bounced',
      bills: [{ receipt: 'GRN-T1', amount: '₹2,000.00' }],
      balanceAfter: '₹5,000.00'
    })
  })

  it('reverses a payment once only, and lets the bill be paid again', async () => {
    const payment = pay()
    reverse(payment.supplierPaymentId)
    const again = await rejection(() => reverse(payment.supplierPaymentId))
    expect(again.code).toBe('CONFLICT')
    expect(again.message).toContain('already been reversed')
    expect(supplierBalance(getDb(), supplierId)).toBe(5_000_00)

    // Its bills stay on record: they can't be changed, not even cleared.
    const cleared = await rejection(() =>
      bed.supplierAccountService.setPaymentAllocations(bed.actor(), {
        supplierPaymentId: payment.supplierPaymentId,
        allocations: []
      })
    )
    expect(cleared.code).toBe('CONFLICT')
    expect(
      bed.supplierAccountService
        .getPayment(bed.actor(), payment)
        .allocations.map((a) => [a.receiptNumber, a.amountMinor])
    ).toEqual([['GRN-T1', 2_000_00]])

    pay(5_000_00)
    expect(billStatus()).toEqual([[5_000_00, 'paid']])
    expect((await rejection(() => reverse(9_999))).code).toBe('NOT_FOUND')
  })

  it('needs a reason', () => {
    const result = supplierPaymentReversalSchema.safeParse({ supplierPaymentId: 1, reason: '  ' })
    expect(result.success ? [] : result.error.issues.map((i) => i.message)).toEqual([
      'Enter a reason'
    ])
  })

  it('saves nothing when the audit entry cannot be written', () => {
    const payment = pay()
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => reverse(payment.supplierPaymentId)).toThrow('disk full')
    expect(supplierBalance(getDb(), supplierId)).toBe(3_000_00)
    expect(bed.supplierAccountService.getPayment(bed.actor(), payment).reversed).toBe(false)
  })

  it('lets an inventory operator reverse a payment only with a manager’s approval', async () => {
    const payment = pay()
    const ipc = createRealIpc(bed)
    await bed.signInAs('inventory_operator')
    const request = { supplierPaymentId: payment.supplierPaymentId, reason: 'Entered twice' }

    expect(await ipc.send('suppliers:reverse-payment', request)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN', details: { permission: 'supplier.pay', overridable: true } }
    })

    const approval = await ipc.invoke('auth:approve-override', {
      permission: 'supplier.pay',
      username: OWNER.username,
      password: OWNER.password
    })
    const result = await ipc.invoke('suppliers:reverse-payment', {
      ...request,
      overrideId: approval.overrideId
    })
    expect(result.payment.reversal).toMatchObject({
      reason: 'Entered twice',
      reversedByName: 'inventory_operator',
      approvedByName: OWNER.displayName
    })
    expect(result.balanceMinor).toBe(5_000_00)
    const entry = bed.audit().findLast((e) => e.action === 'supplier.payment_reversed')
    expect(entry?.approved_by_user_id).toBe(1)

    // Only someone who holds supplier.pay can approve: a cashier can't approve it for themselves.
    await bed.signInAs('cashier')
    expect(
      await ipc.send('auth:approve-override', {
        permission: 'supplier.pay',
        username: 'cashier',
        password: STAFF_PASSWORD
      })
    ).toMatchObject({ ok: false })
  })
})
