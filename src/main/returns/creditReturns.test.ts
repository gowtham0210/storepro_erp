import { beforeEach, describe, expect, it } from 'vitest'
import type { CheckoutPaymentInput, ReturnRefundInput } from '@shared/ipc/contract'
import { buildReturnReceiptDocument } from '@shared/returnReceipt'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'

/** M17-12: voids and returns on a sale that put something on the customer's account. */
describe('voids and returns on credit sales (M17-12)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let variantId: number
  let meena: number
  let cash: number
  let onAccount: number
  let keys = 0

  /** ₹1,000.00 of soaps at ₹1.00 each, paid as told. */
  const sell = (payments: CheckoutPaymentInput[]) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `sale-${++keys}`,
      customerId: meena,
      lines: [{ variantId, quantityMilli: 1_000_000, unitPriceMinor: 100 }],
      payments
    })

  /** Brings back `units` soaps (₹1.00 each), refunded as told. */
  const giveBack = (sale: ReturnType<typeof sell>, units: number, refunds: ReturnRefundInput[]) =>
    bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: null,
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: units * 1_000,
          disposition: 'restock'
        }
      ],
      refunds
    })

  const repay = (amountMinor: number, saleId?: number) =>
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: `rcp-${++keys}`,
      customerId: meena,
      amountMinor,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: null,
      note: null,
      ...(saleId ? { allocations: [{ saleId, amountMinor }] } : {})
    }).receipt

  const owedOn = (saleId: number) =>
    bed.returnService.findSale(bed.actor(), {
      invoiceNumber: bed.salesService.get(bed.actor(), saleId).invoiceNumber
    })?.onAccountOwedMinor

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
      creditLimitMinor: 10_000_00
    })
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
  })

  describe('a return', () => {
    it('goes back on the account first, then pays out only the rest', () => {
      // ₹600 cash, ₹400 on account; ₹500 of goods come back.
      const sale = sell([
        { paymentMethodId: cash, amountMinor: 600_00 },
        { paymentMethodId: onAccount, amountMinor: 400_00 }
      ])
      expect(owedOn(sale.saleId)).toBe(400_00)
      const made = giveBack(sale, 500, [
        { paymentMethodId: onAccount, amountMinor: 400_00 },
        { paymentMethodId: cash, amountMinor: 100_00 }
      ])
      expect(made.refunds.map((r) => [r.kind, r.amountMinor])).toEqual([
        ['credit', 400_00],
        ['cash', 100_00]
      ])
      expect(customerBalance(getDb(), meena)).toBe(0)
      expect(owedOn(sale.saleId)).toBe(0)
      expect(
        getDb().get(
          'SELECT returned_minor, payment_status FROM v_customer_invoices WHERE sale_id = ?',
          [sale.saleId]
        )
      ).toEqual({ returned_minor: 400_00, payment_status: 'paid' })

      // The receipt says what was credited, not "refunded".
      const text = buildReturnReceiptDocument(bed.storeService.getProfile()!, made, {
        paperWidthMm: 80
      }).lines.join('\n')
      expect(text).toMatch(/Credited to account +₹400\.00/)
      expect(text).toMatch(/Refunded: Cash +₹100\.00/)
    })

    it('counts what was already repaid on the invoice', () => {
      const sale = sell([{ paymentMethodId: onAccount, amountMinor: 1_000_00 }])
      repay(800_00, sale.saleId)
      expect(owedOn(sale.saleId)).toBe(200_00)
      giveBack(sale, 500, [
        { paymentMethodId: onAccount, amountMinor: 200_00 },
        { paymentMethodId: cash, amountMinor: 300_00 }
      ])
      expect(customerBalance(getDb(), meena)).toBe(0)
    })

    it('refuses money back while the account still owes on the invoice', async () => {
      const sale = sell([{ paymentMethodId: onAccount, amountMinor: 1_000_00 }])
      const cashOnly = await rejection(() =>
        giveBack(sale, 300, [{ paymentMethodId: cash, amountMinor: 300_00 }])
      )
      expect(cashOnly.details).toEqual([
        {
          path: 'refunds',
          message:
            '₹300.00 of this refund must first go back on Meena Stores’s account, which still owes it on this invoice.'
        }
      ])
      // Less than the invoice still owes goes on the account is not enough either.
      const short = await rejection(() =>
        giveBack(sale, 300, [
          { paymentMethodId: onAccount, amountMinor: 100_00 },
          { paymentMethodId: cash, amountMinor: 200_00 }
        ])
      )
      expect(short.details).toEqual([
        {
          path: 'refunds',
          message:
            '₹300.00 of this refund must first go back on Meena Stores’s account, which still owes it on this invoice.'
        }
      ])
      expect(getDb().get('SELECT count(*) AS n FROM sale_returns')).toEqual({ n: 0 })
    })

    it('puts a refund on the account as store credit, on a cash sale (M16-10)', () => {
      const sale = sell([{ paymentMethodId: cash, amountMinor: 1_000_00 }])
      expect(owedOn(sale.saleId)).toBe(0)
      const made = giveBack(sale, 100, [{ paymentMethodId: onAccount, amountMinor: 100_00 }])
      expect(made.refunds).toEqual([
        expect.objectContaining({ kind: 'credit', amountMinor: 100_00 })
      ])
      // The customer is now owed ₹100.00 by the store: a negative balance, no till money.
      expect(customerBalance(getDb(), meena)).toBe(-100_00)
      expect(
        bed.reportService.sales(bed.actor(), { from: '2026-10-19', to: '2026-10-19' }).summary
      ).toMatchObject({ refundsMinor: 100_00, paidBackMinor: 0 })

      // Part store credit, part cash.
      giveBack(sale, 100, [
        { paymentMethodId: onAccount, amountMinor: 40_00 },
        { paymentMethodId: cash, amountMinor: 60_00 }
      ])
      expect(customerBalance(getDb(), meena)).toBe(-140_00)
    })

    it('puts the rest on the account as store credit once the invoice is cleared', () => {
      const sale = sell([
        { paymentMethodId: onAccount, amountMinor: 400_00 },
        { paymentMethodId: cash, amountMinor: 600_00 }
      ])
      // 500 comes back: 400 must clear the debt, and the other 100 is store credit.
      giveBack(sale, 500, [{ paymentMethodId: onAccount, amountMinor: 500_00 }])
      expect(customerBalance(getDb(), meena)).toBe(-100_00)
      expect(owedOn(sale.saleId)).toBe(0)

      // The next sale on account uses the credit up before adding to what they owe.
      sell([{ paymentMethodId: onAccount, amountMinor: 1_000_00 }])
      expect(customerBalance(getDb(), meena)).toBe(900_00)
    })

    it('needs a customer on the invoice for store credit', async () => {
      const walkIn = bed.salesService.checkout(bed.actor(), {
        checkoutKey: 'walk-in',
        lines: [{ variantId, quantityMilli: 1_000_000, unitPriceMinor: 100 }],
        payments: [{ paymentMethodId: cash, amountMinor: 1_000_00 }]
      })
      const refused = await rejection(() =>
        giveBack(walkIn, 100, [{ paymentMethodId: onAccount, amountMinor: 100_00 }])
      )
      expect(refused.details).toEqual([
        {
          path: 'refunds.0.paymentMethodId',
          message: 'Store credit needs a customer on the invoice. Pay this refund back in money.'
        }
      ])
      expect(getDb().get('SELECT count(*) AS n FROM sale_returns')).toEqual({ n: 0 })
    })

    it('is not counted as money paid back in the sales report', () => {
      const sale = sell([{ paymentMethodId: onAccount, amountMinor: 1_000_00 }])
      giveBack(sale, 200, [{ paymentMethodId: onAccount, amountMinor: 200_00 }])
      const { summary } = bed.reportService.sales(bed.actor(), {
        from: '2026-10-19',
        to: '2026-10-19'
      })
      expect(summary.refundsMinor).toBe(200_00)
      expect(summary.paidBackMinor).toBe(0)
      expect(summary.payments).toEqual([])
    })
  })

  describe('a void', () => {
    it('takes the sale off the account and puts its repayments back on account', () => {
      const sale = sell([{ paymentMethodId: onAccount, amountMinor: 1_000_00 }])
      const receipt = repay(300_00, sale.saleId)
      bed.salesService.voidSale(bed.actor(), { saleId: sale.saleId, reason: 'Wrong customer' })

      // The ₹300 repaid is now credit held for Meena, on account.
      expect(customerBalance(getDb(), meena)).toBe(-300_00)
      expect(bed.creditService.getRepayment(bed.actor(), receipt)).toMatchObject({
        allocatedMinor: 0,
        allocations: []
      })
      expect(
        JSON.parse(bed.audit().findLast((e) => e.action === 'sale.voided')?.details ?? '{}')
      ).toMatchObject({
        offAccount: '₹1,000.00',
        customer: 'Meena Stores',
        repaymentsBackOnAccount: ['RCP000001']
      })
    })
  })
})
