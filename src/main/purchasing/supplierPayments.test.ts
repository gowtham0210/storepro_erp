import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupplierPaymentInput } from '@shared/ipc/contract'
import { supplierPaymentSchema } from '@shared/schemas/purchasing'
import type { Testbed } from '../auth/test/testbed'
import {
  insertGoodsReceipt,
  insertProduct,
  insertTaxClass,
  stockOnHand,
  supplierBalance
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'

describe('SupplierAccountService: payments (M15-10)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let variantId: number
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

  const pay = (overrides: Partial<SupplierPaymentInput> = {}) =>
    bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: `key-${++keys}`,
      supplierId,
      amountMinor: 5_000_00,
      method: 'cash',
      paidOn: '2026-10-19',
      reference: null,
      note: null,
      ...overrides
    })

  const lastAudit = (action: string) => bed.audit().findLast((entry) => entry.action === action)

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    supplierId = addSupplier(bed, 'Anand Wholesale')
    const db = getDb()
    variantId = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(db, 'Test 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    // A ₹12,500.00 bill: 500 soaps at ₹25.00.
    insertGoodsReceipt(db, {
      receiptNumber: 'GRN-T1',
      supplierId,
      userId: bed.actor().userId,
      lines: [{ variantId, quantityMilli: 500_000, unitCostMinor: 25_00 }]
    })
  })

  it('records a payment with its own number, lowers the balance and audits it', () => {
    const result = pay({ method: 'upi', reference: 'UPI-77812', note: 'October bill' })
    expect(result.balanceMinor).toBe(7_500_00)
    expect(result.payment).toMatchObject({
      paymentNumber: 'PV000001',
      supplierId,
      supplierName: 'Anand Wholesale',
      paidOn: '2026-10-19',
      method: 'upi',
      amountMinor: 5_000_00,
      reference: 'UPI-77812',
      note: 'October bill',
      recordedByName: bed.actor().displayName,
      allocatedMinor: 0,
      reversed: false
    })
    // Today's payment is dated now (the test clock).
    expect(result.payment.paidAt).toBe(bed.clock.now())
    expect(supplierBalance(getDb(), supplierId)).toBe(7_500_00)
    expect(pay().payment.paymentNumber).toBe('PV000002')

    const entry = lastAudit('supplier.payment_recorded')
    expect(
      getDb().get(
        "SELECT entity_type, entity_id FROM audit_logs WHERE action = 'supplier.payment_recorded' ORDER BY audit_log_id DESC"
      )
    ).toEqual({ entity_type: 'supplier_payment', entity_id: entry?.entity_id })
    expect(JSON.parse(entry?.details ?? '{}')).toEqual({
      paymentNumber: 'PV000002',
      supplier: 'Anand Wholesale',
      amount: '₹5,000.00',
      method: 'Cash',
      paidOn: '2026-10-19',
      balanceAfter: '₹2,500.00'
    })
  })

  it('never changes stock or the sales figures', () => {
    const before = stockOnHand(getDb(), variantId)
    pay()
    expect(stockOnHand(getDb(), variantId)).toBe(before)
    expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
  })

  it('dates an earlier payment at the end of its day, after that day’s bills', () => {
    const { payment } = pay({ paidOn: '2026-10-15' })
    expect(payment.paidOn).toBe('2026-10-15')
    // 2026-10-16 00:00 in Asia/Kolkata is 2026-10-15 18:30 UTC; one millisecond before it.
    expect(payment.paidAt).toBe(Date.UTC(2026, 9, 15, 18, 30) - 1)
  })

  it('allows paying more than is owed, leaving an advance', () => {
    expect(pay({ amountMinor: 13_000_00 }).balanceMinor).toBe(-500_00)
  })

  it('records a repeated request once, and refuses a key reused for another payment', async () => {
    const first = pay({ requestKey: 'form-1' })
    const again = pay({ requestKey: 'form-1' })
    expect(again.payment.supplierPaymentId).toBe(first.payment.supplierPaymentId)
    expect(again.balanceMinor).toBe(7_500_00)
    expect(bed.audit().filter((e) => e.action === 'supplier.payment_recorded')).toHaveLength(1)

    const misuse = await rejection(() => pay({ requestKey: 'form-1', amountMinor: 1_00 }))
    expect(misuse.code).toBe('CONFLICT')
    expect(supplierBalance(getDb(), supplierId)).toBe(7_500_00)
  })

  it('rejects a future date, an archived supplier and one that does not exist', async () => {
    const future = await rejection(() => pay({ paidOn: '2026-10-20' }))
    expect(future.details).toEqual([{ path: 'paidOn', message: "The date can't be in the future" }])

    const archived = addSupplier(bed, 'Old Supplier')
    bed.supplierService.setActive(bed.actor(), { supplierId: archived, active: false })
    expect((await rejection(() => pay({ supplierId: archived }))).message).toContain('archived')
    expect((await rejection(() => pay({ supplierId: 9_999 }))).code).toBe('NOT_FOUND')
    expect(getDb().get('SELECT count(*) AS n FROM supplier_payments')).toEqual({ n: 0 })
  })

  it('checks the input: an amount above zero, a known method, a cheque number for a cheque', () => {
    const valid = {
      requestKey: 'k',
      supplierId: 1,
      amountMinor: 100,
      method: 'cheque',
      paidOn: '2026-10-19',
      reference: '004512',
      note: ''
    }
    expect(supplierPaymentSchema.parse(valid)).toMatchObject({ reference: '004512', note: null })
    const problems = (input: object): string[] => {
      const result = supplierPaymentSchema.safeParse({ ...valid, ...input })
      return result.success
        ? []
        : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
    }
    expect(problems({ reference: '  ' })).toEqual(['reference: Enter the cheque number'])
    expect(problems({ method: 'cash', reference: null })).toEqual([])
    expect(problems({ amountMinor: 0 })).toEqual(['amountMinor: Enter an amount above zero'])
    expect(problems({ method: 'card' })).toEqual(['method: Choose how it was paid'])
    expect(problems({ paidOn: '2026-02-30' })).toEqual(['paidOn: Enter a real date'])
  })

  it('lists a supplier’s payments, newest first', () => {
    pay({ paidOn: '2026-10-10', amountMinor: 1_000_00 })
    pay({ paidOn: '2026-10-19', amountMinor: 2_000_00 })
    pay({ paidOn: '2026-10-15', amountMinor: 3_000_00 })
    const other = addSupplier(bed, 'Sri Balaji Traders')
    pay({ supplierId: other })

    const page = bed.supplierAccountService.listPayments(bed.actor(), { supplierId, limit: 2 })
    expect(page.total).toBe(3)
    expect(page.items.map((p) => [p.paidOn, p.amountMinor])).toEqual([
      ['2026-10-19', 2_000_00],
      ['2026-10-15', 3_000_00]
    ])
    expect(
      bed.supplierAccountService.listPayments(bed.actor(), { supplierId, offset: 2 }).items
    ).toHaveLength(1)
  })

  it('saves nothing when the audit entry cannot be written, and records once on retry', () => {
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => pay({ requestKey: 'form-9' })).toThrow('disk full')
    expect(getDb().get('SELECT count(*) AS n FROM supplier_payments')).toEqual({ n: 0 })
    expect(supplierBalance(getDb(), supplierId)).toBe(12_500_00)

    // The failed attempt used no number, and the retry with the same key records it once.
    expect(pay({ requestKey: 'form-9' }).payment.paymentNumber).toBe('PV000001')
    expect(supplierBalance(getDb(), supplierId)).toBe(7_500_00)
  })

  it('lets a manager pay, an inventory operator only see payments, and a cashier neither', async () => {
    await bed.signInAs('manager')
    pay()

    await bed.signInAs('inventory_operator')
    expect(bed.supplierAccountService.listPayments(bed.actor(), { supplierId }).total).toBe(1)
    expect((await rejection(() => pay())).code).toBe('FORBIDDEN')

    await bed.signInAs('cashier')
    expect(
      (await rejection(() => bed.supplierAccountService.listPayments(bed.actor(), { supplierId })))
        .code
    ).toBe('FORBIDDEN')
  })
})
