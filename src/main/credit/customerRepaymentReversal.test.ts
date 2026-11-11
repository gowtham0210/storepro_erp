import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customerReceiptReversalSchema } from '@shared/schemas/credit'
import { OWNER } from '../auth/test/testbed'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore, STAFF_PASSWORD, taxClassId, variant } from '../test/store'

describe('CreditService: reversing a customer repayment (M17-11)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let meena: number
  let saleId: number
  let cash: number
  let keys = 0

  const repay = (amountMinor = 400_00, allocate = true) =>
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: `rcp-${++keys}`,
      customerId: meena,
      amountMinor,
      paymentMethodId: cash,
      receivedOn: '2026-10-18',
      reference: null,
      note: null,
      ...(allocate ? { allocations: [{ saleId, amountMinor }] } : {})
    }).receipt

  const reverse = (customerReceiptId: number, reason = 'Entered twice') =>
    bed.creditService.reverseRepayment(bed.actor(), { customerReceiptId, reason })

  const invoiceStatus = () =>
    bed.creditService
      .listInvoices(bed.actor(), { customerId: meena, status: 'all' })
      .map((i) => [i.paidMinor, i.paymentStatus])

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    meena = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId: meena,
      allowCredit: true,
      creditLimitMinor: 5_000_00
    })
    const variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100, mrpMinor: 100 })]
    }).variants[0]!.variantId
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    // A ₹1,000.00 sale, all on account.
    saleId = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'sale-1',
      customerId: meena,
      lines: [{ variantId, quantityMilli: 1_000_000, unitPriceMinor: 100 }],
      payments: [
        {
          paymentMethodId: methods.find((m) => m.kind === 'credit')!.paymentMethodId,
          amountMinor: 1_000_00
        }
      ]
    }).saleId
  })

  it('restores the balance, frees the invoice and keeps the repayment on record, marked reversed', () => {
    const receipt = repay()
    expect(customerBalance(getDb(), meena)).toBe(600_00)
    expect(invoiceStatus()).toEqual([[400_00, 'part_paid']])

    const result = reverse(receipt.customerReceiptId)
    expect(result.balanceMinor).toBe(1_000_00)
    expect(result.receipt).toMatchObject({
      receiptNumber: 'RCP000001',
      reversed: true,
      reversal: {
        reversedAt: bed.clock.now(),
        reason: 'Entered twice',
        reversedByName: bed.actor().displayName,
        approvedByName: null
      }
    })
    expect(result.receipt.allocations).toHaveLength(1)
    expect(invoiceStatus()).toEqual([[0, 'unpaid']])
    expect(
      getDb().all(
        `SELECT entry_type, component, document_number, amount_minor FROM v_customer_ledger
         WHERE customer_id = ? AND component = 'repayment'
         ORDER BY occurred_at, entry_type IN ('reversal', 'void'), source_table, source_id`,
        [meena]
      )
    ).toEqual([
      {
        entry_type: 'repayment',
        component: 'repayment',
        document_number: 'RCP000001',
        amount_minor: -400_00
      },
      {
        entry_type: 'reversal',
        component: 'repayment',
        document_number: 'RCP000001',
        amount_minor: 400_00
      }
    ])
    expect(
      JSON.parse(
        bed.audit().findLast((e) => e.action === 'credit.repayment_reversed')?.details ?? '{}'
      )
    ).toEqual({
      receiptNumber: 'RCP000001',
      customer: 'Meena Stores',
      amount: '₹400.00',
      method: 'Cash',
      receivedOn: '2026-10-18',
      reason: 'Entered twice',
      invoices: [{ invoice: 'INV000001', amount: '₹400.00' }],
      balanceAfter: '₹1,000.00'
    })
  })

  it('reverses a repayment once only, and lets the invoice be paid again', async () => {
    const receipt = repay()
    reverse(receipt.customerReceiptId)
    const again = await rejection(() => reverse(receipt.customerReceiptId))
    expect(again.code).toBe('CONFLICT')
    expect(again.message).toContain('already been reversed')
    repay(1_000_00)
    expect(invoiceStatus()).toEqual([[1_000_00, 'paid']])
    expect((await rejection(() => reverse(9_999))).code).toBe('NOT_FOUND')
  })

  it('needs a reason', () => {
    const result = customerReceiptReversalSchema.safeParse({ customerReceiptId: 1, reason: ' ' })
    expect(result.success ? [] : result.error.issues.map((i) => i.message)).toEqual([
      'Enter a reason'
    ])
  })

  it('saves nothing when the audit entry cannot be written', () => {
    const receipt = repay()
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => reverse(receipt.customerReceiptId)).toThrow('disk full')
    expect(customerBalance(getDb(), meena)).toBe(600_00)
    expect(bed.creditService.getRepayment(bed.actor(), receipt).reversed).toBe(false)
  })

  it('lets a cashier reverse a repayment only with a manager’s approval', async () => {
    const receipt = repay()
    const ipc = createRealIpc(bed)
    await bed.signInAs('cashier')
    const request = { customerReceiptId: receipt.customerReceiptId, reason: 'Wrong customer' }
    expect(await ipc.send('customers:reverse-repayment', request)).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN', details: { permission: 'credit.override', overridable: true } }
    })
    // A cashier can't approve it for themselves.
    expect(
      await ipc.send('auth:approve-override', {
        permission: 'credit.override',
        username: 'cashier',
        password: STAFF_PASSWORD
      })
    ).toMatchObject({ ok: false })

    const approval = await ipc.invoke('auth:approve-override', {
      permission: 'credit.override',
      username: OWNER.username,
      password: OWNER.password
    })
    const result = await ipc.invoke('customers:reverse-repayment', {
      ...request,
      overrideId: approval.overrideId
    })
    expect(result.receipt.reversal).toMatchObject({
      reason: 'Wrong customer',
      reversedByName: 'cashier',
      approvedByName: OWNER.displayName
    })
    expect(
      bed.audit().findLast((e) => e.action === 'credit.repayment_reversed')?.approved_by_user_id
    ).toBe(1)
  })
})
