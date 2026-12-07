import { beforeEach, describe, expect, it } from 'vitest'
import { insertGoodsReceipt, insertProduct, insertTaxClass } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { setUpStore, taxClassId, variant } from '../test/store'

const DAY_MS = 24 * 60 * 60 * 1000

/** M19-13: what was collected, with customers' repayments kept apart from sales. */
describe('collections and credit on the dashboard (M19-13)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let cash: number
  let upi: number
  let onAccount: number
  let keys = 0
  let meena: number

  const range = { from: '2026-10-19', to: '2026-10-19' }
  const collections = (r = range) => bed.reportService.collections(bed.actor(), r)

  const sell = (
    customerId: number | undefined,
    payments: { paymentMethodId: number; amountMinor: number }[]
  ) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${++keys}`,
      ...(customerId ? { customerId } : {}),
      lines: [
        {
          variantId,
          quantityMilli: payments.reduce((sum, p) => sum + p.amountMinor, 0) * 10,
          unitPriceMinor: 100
        }
      ],
      payments
    })

  const repay = (amountMinor: number, paymentMethodId: number, receivedOn = '2026-10-19') =>
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: `rcp-${++keys}`,
      customerId: meena,
      amountMinor,
      paymentMethodId,
      receivedOn,
      reference: null,
      note: null
    }).receipt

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
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    upi = methods.find((m) => m.kind === 'upi')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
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
      creditLimitMinor: 50_000_00
    })

    sell(undefined, [{ paymentMethodId: cash, amountMinor: 600_00 }])
    sell(undefined, [{ paymentMethodId: upi, amountMinor: 400_00 }])
    // A bill part on account: ₹300 cash now, ₹700 on Meena's account.
    sell(meena, [
      { paymentMethodId: cash, amountMinor: 300_00 },
      { paymentMethodId: onAccount, amountMinor: 700_00 }
    ])
    repay(250_00, cash)
    repay(150_00, upi)
  })

  it('keeps repayments apart from payments on bills, by payment method', () => {
    const report = collections()
    expect(
      report.byMethod.map((r) => [r.methodName, r.onSalesMinor, r.repaymentsMinor, r.totalMinor])
    ).toEqual([
      ['Cash', 900_00, 250_00, 1_150_00],
      ['UPI', 400_00, 150_00, 550_00]
    ])
    expect(report.onSalesMinor).toBe(1_300_00)
    expect(report.repaymentsMinor).toBe(400_00)
    expect(report.collectedMinor).toBe(1_700_00)
  })

  it('never counts what was put on account as collected, nor repayments as sales', () => {
    const sales = bed.reportService.sales(bed.actor(), range).summary
    const report = collections()
    // What came in on bills is what the sales report says was collected; no credit in it.
    expect(report.onSalesMinor).toBe(sales.collectedMinor)
    expect(sales.soldOnCreditMinor).toBe(700_00)
    expect(report.byMethod.some((r) => r.kind === 'credit')).toBe(false)
    // Repayments leave the sales figures alone.
    expect(sales.billedMinor).toBe(2_000_00)
    expect(sales.billCount).toBe(3)
  })

  it('shows what is owed to the store and by the store today', () => {
    const supplier = bed.supplierService.create(bed.actor(), {
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    const goods = insertProduct(getDb(), {
      name: 'Rice',
      taxClassId: insertTaxClass(getDb(), 'Test 5%', 500),
      variants: [{ sku: 'RICE-1', priceMinor: 4500 }]
    }).variantIds[0]!
    insertGoodsReceipt(getDb(), {
      receiptNumber: 'GRN-T1',
      supplierId: supplier,
      userId: bed.actor().userId,
      lines: [{ variantId: goods, quantityMilli: 1_000, unitCostMinor: 2_500_00 }]
    })
    const report = collections()
    // Meena owes 700 less the 400 she repaid.
    expect(report.owedToStoreMinor).toBe(300_00)
    expect(report.owedByStoreMinor).toBe(2_500_00)
    const receivables = bed.reportService.receivables(bed.actor())
    expect(report.owedToStoreMinor).toBe(receivables.totalOwedMinor)
    expect(report.owedByStoreMinor).toBe(bed.reportService.payables(bed.actor()).totalOwedMinor)
  })

  it('leaves out a repayment that was reversed', () => {
    const receipt = repay(100_00, cash)
    bed.creditService.reverseRepayment(bed.actor(), {
      customerReceiptId: receipt.customerReceiptId,
      reason: 'Entered twice'
    })
    expect(collections().repaymentsMinor).toBe(400_00)
  })

  it('counts each repayment on the day it was received', () => {
    bed.clock.time += DAY_MS
    repay(50_00, cash, '2026-10-20')
    expect(collections().repaymentsMinor).toBe(400_00)
    expect(collections({ from: '2026-10-20', to: '2026-10-20' }).repaymentsMinor).toBe(50_00)
    expect(collections({ from: '2026-10-19', to: '2026-10-20' }).repaymentsMinor).toBe(450_00)
  })

  it('shows zeros for a quiet day', () => {
    const quiet = collections({ from: '2026-10-10', to: '2026-10-10' })
    expect(quiet.byMethod).toEqual([])
    expect(quiet.collectedMinor).toBe(0)
  })
})
