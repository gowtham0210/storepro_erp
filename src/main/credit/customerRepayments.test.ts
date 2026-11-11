import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerReceiptInput } from '@shared/ipc/contract'
import { customerReceiptSchema } from '@shared/schemas/credit'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore } from '../test/store'

describe('CreditService: customer repayments (M17-09)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let meena: number
  let cash: number
  let upi: number
  let onAccount: number
  let keys = 0

  const addCustomer = (name: string): number =>
    bed.customerService.create(bed.actor(), {
      name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId

  const repay = (overrides: Partial<CustomerReceiptInput> = {}) =>
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: `key-${++keys}`,
      customerId: meena,
      amountMinor: 500_00,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: null,
      note: null,
      ...overrides
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    meena = addCustomer('Meena Stores')
    // ₹1,200.00 already owed.
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId: meena,
      amountMinor: 1_200_00,
      asOfDate: '2026-10-01'
    })
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    const id = (kind: string) => methods.find((m) => m.kind === kind)!.paymentMethodId
    cash = id('cash')
    upi = id('upi')
    onAccount = id('credit')
  })

  it('records a repayment with its own number, lowers the balance and audits it', () => {
    const result = repay({ paymentMethodId: upi, reference: 'UPI-4471', note: 'October' })
    expect(result.balanceMinor).toBe(700_00)
    expect(result.receipt).toMatchObject({
      receiptNumber: 'RCP000001',
      customerId: meena,
      customerName: 'Meena Stores',
      receivedOn: '2026-10-19',
      receivedAt: bed.clock.now(),
      methodName: 'UPI',
      methodKind: 'upi',
      amountMinor: 500_00,
      reference: 'UPI-4471',
      note: 'October',
      recordedByName: bed.actor().displayName,
      allocatedMinor: 0,
      reversed: false
    })
    expect(customerBalance(getDb(), meena)).toBe(700_00)
    expect(repay().receipt.receiptNumber).toBe('RCP000002')

    const entry = bed.audit().findLast((e) => e.action === 'credit.repayment_recorded')
    expect(
      getDb().get(
        "SELECT entity_type FROM audit_logs WHERE action = 'credit.repayment_recorded' ORDER BY audit_log_id DESC"
      )
    ).toEqual({ entity_type: 'customer_receipt' })
    expect(JSON.parse(entry?.details ?? '{}')).toEqual({
      receiptNumber: 'RCP000002',
      customer: 'Meena Stores',
      amount: '₹500.00',
      method: 'Cash',
      receivedOn: '2026-10-19',
      balanceAfter: '₹200.00'
    })
  })

  it('is not a sale: no invoice, and the sales figures do not change', () => {
    repay()
    expect(getDb().get('SELECT count(*) AS n FROM sales')).toEqual({ n: 0 })
    const { summary } = bed.reportService.sales(bed.actor(), {
      from: '2026-10-19',
      to: '2026-10-19'
    })
    expect([summary.billedMinor, summary.collectedMinor]).toEqual([0, 0])
  })

  it('dates an earlier repayment at the end of its day', () => {
    const { receipt } = repay({ receivedOn: '2026-10-15' })
    expect(receipt.receivedOn).toBe('2026-10-15')
    // 2026-10-16 00:00 in Asia/Kolkata is 2026-10-15 18:30 UTC; one millisecond before it.
    expect(receipt.receivedAt).toBe(Date.UTC(2026, 9, 15, 18, 30) - 1)
  })

  it('allows paying more than is owed, leaving credit in the customer’s favour', () => {
    expect(repay({ amountMinor: 1_500_00 }).balanceMinor).toBe(-300_00)
  })

  it('records a repeated request once, and refuses a key reused for another repayment', async () => {
    const first = repay({ requestKey: 'form-1' })
    const again = repay({ requestKey: 'form-1' })
    expect(again.receipt.customerReceiptId).toBe(first.receipt.customerReceiptId)
    expect(customerBalance(getDb(), meena)).toBe(700_00)
    const misuse = await rejection(() => repay({ requestKey: 'form-1', amountMinor: 1_00 }))
    expect(misuse.code).toBe('CONFLICT')
  })

  it('takes real money only: never "On account", nor an archived method', async () => {
    expect((await rejection(() => repay({ paymentMethodId: onAccount }))).details).toEqual([
      { path: 'paymentMethodId', message: 'Choose how it was paid' }
    ])
    bed.paymentService.setMethodActive(bed.actor(), { paymentMethodId: upi, active: false })
    expect((await rejection(() => repay({ paymentMethodId: upi }))).details).toEqual([
      { path: 'paymentMethodId', message: '“UPI” is archived. Choose another way.' }
    ])
  })

  it('rejects a future date, an archived customer and one that does not exist', async () => {
    expect((await rejection(() => repay({ receivedOn: '2026-10-20' }))).details).toEqual([
      { path: 'receivedOn', message: "The date can't be in the future" }
    ])
    expect((await rejection(() => repay({ customerId: 9_999 }))).code).toBe('NOT_FOUND')
    const old = addCustomer('Old Customer')
    bed.customerService.setActive(bed.actor(), { customerId: old, active: false })
    expect((await rejection(() => repay({ customerId: old }))).message).toContain('archived')
    expect(getDb().get('SELECT count(*) AS n FROM customer_receipts')).toEqual({ n: 0 })
  })

  it('checks the input', () => {
    const problems = (input: object): string[] => {
      const result = customerReceiptSchema.safeParse({
        requestKey: 'k',
        customerId: 1,
        amountMinor: 100,
        paymentMethodId: 1,
        receivedOn: '2026-10-19',
        reference: ' ',
        note: '',
        ...input
      })
      return result.success ? [] : result.error.issues.map((i) => i.message)
    }
    expect(problems({})).toEqual([])
    expect(problems({ amountMinor: 0 })).toEqual(['Enter an amount above zero'])
    expect(problems({ receivedOn: '2026-02-30' })).toEqual(['Enter a real date'])
  })

  it('lists a customer’s repayments, newest first', () => {
    repay({ receivedOn: '2026-10-10', amountMinor: 100_00 })
    repay({ receivedOn: '2026-10-19', amountMinor: 200_00 })
    repay({ receivedOn: '2026-10-15', amountMinor: 300_00 })
    const page = bed.creditService.listRepayments(bed.actor(), { customerId: meena, limit: 2 })
    expect(page.total).toBe(3)
    expect(page.items.map((r) => [r.receivedOn, r.amountMinor])).toEqual([
      ['2026-10-19', 200_00],
      ['2026-10-15', 300_00]
    ])
  })

  it('saves nothing when the audit entry cannot be written, and records once on retry', () => {
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() => repay({ requestKey: 'form-9' })).toThrow('disk full')
    expect(getDb().get('SELECT count(*) AS n FROM customer_receipts')).toEqual({ n: 0 })
    expect(repay({ requestKey: 'form-9' }).receipt.receiptNumber).toBe('RCP000001')
    expect(customerBalance(getDb(), meena)).toBe(700_00)
  })

  it('lets a cashier take a repayment, and nobody without credit.collect', async () => {
    await bed.signInAs('cashier')
    repay()
    expect(bed.creditService.listRepayments(bed.actor(), { customerId: meena }).total).toBe(1)
    await bed.signInAs('inventory_operator')
    expect((await rejection(() => repay())).code).toBe('FORBIDDEN')
  })
})
