import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomerReceiptAllocationInput } from '@shared/ipc/contract'
import { customerReceiptSchema } from '@shared/schemas/credit'
import { customerBalance, insertCustomerCreditEntry } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000

describe('CreditService: setting repayments against invoices (M17-10)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let meena: number
  let ravi: number
  let cash: number
  let onAccount: number
  let keys = 0

  const addCustomer = (name: string): number => {
    const customerId = bed.customerService.create(bed.actor(), {
      name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).customerId
    bed.creditService.setCustomerCredit(bed.actor(), {
      customerId,
      allowCredit: true,
      creditLimitMinor: 10_000_00
    })
    return customerId
  }

  /** A sale of `amountMinor` (soaps at ₹1.00), with `onAccountMinor` of it on account. */
  const sell = (amountMinor: number, onAccountMinor = amountMinor, customerId = meena) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${++keys}`,
      customerId,
      lines: [{ variantId, quantityMilli: (amountMinor / 100) * 1_000, unitPriceMinor: 100 }],
      payments: [
        ...(amountMinor > onAccountMinor
          ? [{ paymentMethodId: cash, amountMinor: amountMinor - onAccountMinor }]
          : []),
        ...(onAccountMinor > 0 ? [{ paymentMethodId: onAccount, amountMinor: onAccountMinor }] : [])
      ]
    }).saleId

  const repay = (amountMinor: number, allocations?: CustomerReceiptAllocationInput[]) =>
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: `rcp-${++keys}`,
      customerId: meena,
      amountMinor,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: null,
      note: null,
      ...(allocations ? { allocations } : {})
    }).receipt

  const invoices = (status: 'outstanding' | 'all' = 'all') =>
    bed.creditService
      .listInvoices(bed.actor(), { customerId: meena, status })
      .map((i) => [
        i.invoiceNumber,
        i.chargedMinor,
        i.paidMinor,
        i.outstandingMinor,
        i.paymentStatus
      ])

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100, mrpMinor: 100 })]
    }).variants[0]!.variantId
    meena = addCustomer('Meena Stores')
    ravi = addCustomer('Ravi Kumar')
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
  })

  it('lists credit invoices oldest first, only those still owed by default', () => {
    const first = sell(1_000_00)
    sell(600_00, 0) // all cash: not a credit invoice
    sell(500_00, 200_00)
    repay(1_000_00, [{ saleId: first, amountMinor: 1_000_00 }])
    expect(invoices()).toEqual([
      ['INV000001', 1_000_00, 1_000_00, 0, 'paid'],
      ['INV000003', 200_00, 0, 200_00, 'unpaid']
    ])
    expect(invoices('outstanding').map(([number]) => number)).toEqual(['INV000003'])
  })

  it('sets a repayment against invoices when it is recorded, leaving the rest on account', () => {
    const first = sell(1_000_00)
    const second = sell(400_00)
    const receipt = repay(1_200_00, [
      { saleId: first, amountMinor: 1_000_00 },
      { saleId: second, amountMinor: 100_00 }
    ])
    expect(receipt.allocatedMinor).toBe(1_100_00)
    expect(receipt.allocations.map((a) => [a.invoiceNumber, a.amountMinor])).toEqual([
      ['INV000001', 1_000_00],
      ['INV000002', 100_00]
    ])
    expect(invoices()).toEqual([
      ['INV000001', 1_000_00, 1_000_00, 0, 'paid'],
      ['INV000002', 400_00, 100_00, 300_00, 'part_paid']
    ])
    // Allocations never change the balance: owed 1,400, repaid 1,200.
    expect(customerBalance(getDb(), meena)).toBe(200_00)
    expect(
      JSON.parse(
        bed.audit().findLast((e) => e.action === 'credit.repayment_recorded')?.details ?? '{}'
      ).invoices
    ).toEqual([
      { invoice: 'INV000001', amount: '₹1,000.00' },
      { invoice: 'INV000002', amount: '₹100.00' }
    ])
  })

  it('replaces the invoices of a repayment made on account, and audits the change', () => {
    const first = sell(1_000_00)
    const second = sell(400_00)
    const receipt = repay(500_00)
    expect(receipt.allocations).toEqual([])

    bed.creditService.setRepaymentAllocations(bed.actor(), {
      customerReceiptId: receipt.customerReceiptId,
      allocations: [{ saleId: first, amountMinor: 500_00 }]
    })
    const moved = bed.creditService.setRepaymentAllocations(bed.actor(), {
      customerReceiptId: receipt.customerReceiptId,
      allocations: [{ saleId: second, amountMinor: 400_00 }]
    })
    expect(moved.allocatedMinor).toBe(400_00)
    expect(invoices().map((i) => i[4])).toEqual(['unpaid', 'paid'])
    expect(
      JSON.parse(
        bed.audit().findLast((e) => e.action === 'credit.repayment_allocated')?.details ?? '{}'
      )
    ).toEqual({
      receiptNumber: 'RCP000001',
      customer: 'Meena Stores',
      amount: '₹500.00',
      before: [{ invoice: 'INV000001', amount: '₹500.00' }],
      invoices: [{ invoice: 'INV000002', amount: '₹400.00' }],
      onAccount: '₹100.00'
    })

    // The same set again changes nothing and records nothing.
    bed.creditService.setRepaymentAllocations(bed.actor(), {
      customerReceiptId: receipt.customerReceiptId,
      allocations: [{ saleId: second, amountMinor: 400_00 }]
    })
    expect(bed.audit().filter((e) => e.action === 'credit.repayment_allocated')).toHaveLength(2)
  })

  it('blocks paying an invoice more than is owed, and allocating more than the repayment', async () => {
    const first = sell(1_000_00)
    const second = sell(400_00)
    const tooMuch = await rejection(() =>
      repay(2_000_00, [{ saleId: second, amountMinor: 500_00 }])
    )
    expect(tooMuch.details).toEqual([
      { path: 'allocations.0.amountMinor', message: 'Only ₹400.00 is still owed on INV000002' }
    ])
    const receipt = repay(500_00)
    const overRepayment = await rejection(() =>
      bed.creditService.setRepaymentAllocations(bed.actor(), {
        customerReceiptId: receipt.customerReceiptId,
        allocations: [
          { saleId: first, amountMinor: 300_00 },
          { saleId: second, amountMinor: 300_00 }
        ]
      })
    )
    expect(overRepayment.details).toEqual([
      {
        path: 'allocations.1.amountMinor',
        message: 'The invoices add up to more than the repayment of ₹500.00'
      }
    ])
    repay(1_000_00, [{ saleId: first, amountMinor: 1_000_00 }])
    expect(
      (await rejection(() => repay(1_00, [{ saleId: first, amountMinor: 1_00 }]))).details
    ).toEqual([{ path: 'allocations.0.amountMinor', message: 'INV000001 is already paid' }])
  })

  it('a refused change keeps the invoices the repayment had', async () => {
    const first = sell(1_000_00)
    const receipt = repay(500_00, [{ saleId: first, amountMinor: 500_00 }])
    await rejection(() =>
      bed.creditService.setRepaymentAllocations(bed.actor(), {
        customerReceiptId: receipt.customerReceiptId,
        allocations: [{ saleId: first, amountMinor: 900_00 }]
      })
    )
    expect(
      bed.creditService.getRepayment(bed.actor(), receipt).allocations.map((a) => a.amountMinor)
    ).toEqual([500_00])
  })

  it('accepts only credit invoices of the repayment’s own customer, not voided ones', async () => {
    const cashOnly = sell(600_00, 0)
    const ravis = sell(300_00, 300_00, ravi)
    const voided = sell(200_00)
    bed.salesService.voidSale(bed.actor(), { saleId: voided, reason: 'Wrong customer' })
    for (const saleId of [cashOnly, ravis, voided]) {
      const refused = await rejection(() => repay(100_00, [{ saleId, amountMinor: 100_00 }]))
      expect(refused.details).toEqual([
        {
          path: 'allocations.0.saleId',
          message: 'Choose an invoice of Meena Stores sold on credit'
        }
      ])
    }
    expect(getDb().get('SELECT count(*) AS n FROM customer_receipts')).toEqual({ n: 0 })
  })

  it('refuses to change a reversed repayment, keeping its invoices on record', async () => {
    const first = sell(1_000_00)
    const receipt = repay(500_00, [{ saleId: first, amountMinor: 500_00 }])
    insertCustomerCreditEntry(getDb(), {
      customerId: meena,
      userId: bed.actor().userId,
      kind: 'reversal',
      reverses: { receiptId: receipt.customerReceiptId }
    })
    const refused = await rejection(() =>
      bed.creditService.setRepaymentAllocations(bed.actor(), {
        customerReceiptId: receipt.customerReceiptId,
        allocations: []
      })
    )
    expect(refused.code).toBe('CONFLICT')
    expect(bed.creditService.getRepayment(bed.actor(), receipt).allocations).toHaveLength(1)
    // Its allocations no longer count.
    expect(invoices().map((i) => i[4])).toEqual(['unpaid'])
  })

  it('uses the customer’s payment terms for the due date and for overdue, kept on each bill (M11-17)', () => {
    const net15 = addCustomer('Net Fifteen')
    const current = bed.customerService.list(bed.actor()).items.find((c) => c.customerId === net15)!
    bed.customerService.update(bed.actor(), {
      customerId: net15,
      name: current.name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      paymentTermsDays: 15
    })
    const saleId = sell(1_000_00, 1_000_00, net15)
    sell(500_00, 500_00, meena)
    const mine = () => bed.creditService.listInvoices(bed.actor(), { customerId: net15 })[0]!
    const theirs = () => bed.creditService.listInvoices(bed.actor(), { customerId: meena })[0]!

    expect(mine().paymentTermsDays).toBe(15)
    expect(mine().dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(theirs().dueOn ?? null).toBeNull()

    // Day 15: due today, not yet overdue. Day 16: overdue. A customer with no terms waits 30 days.
    bed.clock.time += 15 * DAY_MS
    expect(mine().overdue).toBe(false)
    bed.clock.time += DAY_MS
    expect(mine().overdue).toBe(true)
    expect(theirs().overdue).toBe(false)
    expect(
      bed.customerService.list(bed.actor()).items.find((c) => c.customerId === net15)!.overdueMinor
    ).toBe(1_000_00)
    expect(
      bed.customerService.list(bed.actor()).items.find((c) => c.customerId === meena)!.overdueMinor
    ).toBe(0)

    // Changing the customer's terms later does not move the bill already made.
    bed.customerService.update(bed.actor(), {
      customerId: net15,
      name: current.name,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null,
      paymentTermsDays: 60
    })
    expect(mine().overdue).toBe(true)
    expect(bed.salesService.get(bed.actor(), saleId).paymentTermsDays).toBe(15)

    // A bill paid in cash keeps no terms.
    const cashSale = sell(100_00, 0, net15)
    expect(bed.salesService.get(bed.actor(), cashSale).paymentTermsDays ?? null).toBeNull()
  })

  it('marks an invoice overdue once it is older than the store’s overdue days', () => {
    sell(1_000_00)
    const overdue = () =>
      bed.creditService.listInvoices(bed.actor(), { customerId: meena })[0]?.overdue
    expect(overdue()).toBe(false)
    bed.clock.time += 30 * DAY_MS
    expect(overdue()).toBe(false)
    bed.clock.time += DAY_MS
    expect(overdue()).toBe(true)
    bed.creditService.setSettings(bed.actor(), { defaultLimitMinor: null, overdueDays: 60 })
    expect(overdue()).toBe(false)
  })

  it('checks the input before it reaches the service', () => {
    const problems = (allocations: object[], amountMinor = 500): string[] => {
      const result = customerReceiptSchema.safeParse({
        requestKey: 'k',
        customerId: 1,
        amountMinor,
        paymentMethodId: 1,
        receivedOn: '2026-10-19',
        reference: null,
        note: null,
        allocations
      })
      return result.success ? [] : result.error.issues.map((i) => i.message)
    }
    expect(
      problems([
        { saleId: 1, amountMinor: 100 },
        { saleId: 1, amountMinor: 100 }
      ])
    ).toEqual(['This invoice is listed twice'])
    expect(problems([{ saleId: 1, amountMinor: 600 }])).toEqual([
      'The invoices add up to more than the repayment'
    ])
  })

  it('saves nothing when the audit entry cannot be written', () => {
    const first = sell(1_000_00)
    const receipt = repay(500_00)
    vi.spyOn(bed.auditLog, 'change').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    expect(() =>
      bed.creditService.setRepaymentAllocations(bed.actor(), {
        customerReceiptId: receipt.customerReceiptId,
        allocations: [{ saleId: first, amountMinor: 500_00 }]
      })
    ).toThrow('disk full')
    expect(getDb().get('SELECT count(*) AS n FROM customer_receipt_allocations')).toEqual({ n: 0 })
  })

  it('lets a cashier set a repayment against invoices', async () => {
    const first = sell(1_000_00)
    await bed.signInAs('cashier')
    expect(repay(300_00, [{ saleId: first, amountMinor: 300_00 }]).allocatedMinor).toBe(300_00)
    await bed.signInAs('inventory_operator')
    expect(
      (await rejection(() => bed.creditService.listInvoices(bed.actor(), { customerId: meena })))
        .code
    ).toBe('FORBIDDEN')
  })
})
