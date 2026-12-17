import { beforeEach, describe, expect, it } from 'vitest'
import { parseCsvRows } from '@shared/csv'
import { reportExportSchema } from '@shared/schemas/reports'
import { businessDayRange } from '@shared/storeTime'
import { TEST_STORE } from '@shared/test/stores'
import { useMigratedDb } from '../db/test/testDb'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'
import { ReportRepository } from './reportRepository'

/** M19-21: every bill, refund, repayment, supplier payment and expense of the period, with money in and out. */
describe('day book (M19-21)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let cash: number
  let onAccount: number
  let variantId: number
  let meena: number
  let keys = 0
  const range = { from: '2026-10-19', to: '2026-10-19' }
  const book = () => bed.reportService.dayBook(bed.actor(), range)

  const sell = (amount: number, onAccountMinor = 0, customerId?: number) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `b-${++keys}`,
      ...(customerId ? { customerId } : {}),
      lines: [{ variantId, quantityMilli: 1_000, unitPriceMinor: amount }],
      payments: [
        ...(amount > onAccountMinor
          ? [{ paymentMethodId: cash, amountMinor: amount - onAccountMinor }]
          : []),
        ...(onAccountMinor > 0 ? [{ paymentMethodId: onAccount, amountMinor: onAccountMinor }] : [])
      ]
    })

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    const methods = bed.paymentService.listMethods({ includeCredit: true })
    cash = methods.find((m) => m.kind === 'cash')!.paymentMethodId
    onAccount = methods.find((m) => m.kind === 'credit')!.paymentMethodId
    variantId = bed.productService.create(bed.actor(), {
      name: 'Neem Soap',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 5%'),
      hsnCode: null,
      tracksInventory: false,
      variants: [variant({ sellingPriceMinor: 100_00, mrpMinor: null })]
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
  })

  it('lists each document with the money that came in and went out', () => {
    const paid = sell(100_00)
    const credit = sell(200_00, 200_00, meena)
    const half = sell(300_00, 100_00, meena)
    bed.creditService.recordRepayment(bed.actor(), {
      requestKey: 'rcp-1',
      customerId: meena,
      amountMinor: 50_00,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: null,
      note: null
    })
    const supplierId = bed.supplierService.create(bed.actor(), {
      name: 'Anand Wholesale',
      contactPerson: null,
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
    }).supplierId
    bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: 'sp-1',
      supplierId,
      amountMinor: 40_00,
      method: 'cash',
      paidOn: '2026-10-19',
      reference: null,
      note: null
    })
    const rent = bed.expenseService.listCategories(bed.actor()).find((c) => c.name === 'Rent')!
    bed.expenseService.record(bed.actor(), {
      expenseCategoryId: rent.expenseCategoryId,
      expenseDate: '2026-10-19',
      amountMinor: 25_00,
      paymentMethodId: cash,
      description: 'October rent'
    })

    const r = book()
    const row = (number: string) => r.rows.find((x) => x.number === number)!
    expect(row(paid.invoiceNumber)).toMatchObject({
      kind: 'sale',
      billMinor: 100_00,
      inMinor: 100_00,
      outMinor: 0,
      party: 'Walk-in'
    })
    // A bill wholly on account brought no money in; one half on account brought half.
    expect(row(credit.invoiceNumber)).toMatchObject({
      billMinor: 200_00,
      inMinor: 0,
      party: 'Meena Stores'
    })
    expect(row(half.invoiceNumber)).toMatchObject({ billMinor: 300_00, inMinor: 200_00 })
    expect(r.rows.find((x) => x.kind === 'repayment')).toMatchObject({
      inMinor: 50_00,
      party: 'Meena Stores'
    })
    expect(r.rows.find((x) => x.kind === 'supplier_payment')).toMatchObject({
      outMinor: 40_00,
      party: 'Anand Wholesale'
    })
    expect(r.rows.find((x) => x.kind === 'expense')).toMatchObject({
      outMinor: 25_00,
      party: 'Rent',
      note: 'October rent'
    })
    expect(r.inMinor).toBe(100_00 + 0 + 200_00 + 50_00)
    expect(r.outMinor).toBe(40_00 + 25_00)
    expect(r.rows.map((x) => x.at)).toEqual([...r.rows.map((x) => x.at)].sort((a, b) => a - b))
  })

  it('shows a refund on a return as money out', () => {
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: 500_00
    })
    const sale = sell(100_00)
    const back = bed.returnService.create(bed.actor(), {
      saleId: sale.saleId,
      reason: 'Did not fit',
      lines: [
        {
          saleItemId: sale.lines[0]!.saleItemId,
          quantityMilli: 1000,
          disposition: 'restock',
          returnReasonCode: null
        }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 100_00 }]
    })
    const r = book()
    expect(r.rows.find((x) => x.kind === 'return')).toMatchObject({
      number: back.returnNumber,
      outMinor: 100_00,
      inMinor: 0,
      note: 'Did not fit'
    })
    expect(r.inMinor - r.outMinor).toBe(0)
  })

  it('leaves out voided bills and reversed or voided entries, and other dates', () => {
    const gone = sell(100_00)
    bed.salesService.voidSale(bed.actor(), { saleId: gone.saleId, reason: 'Wrong bill' })
    const rent = bed.expenseService.listCategories(bed.actor()).find((c) => c.name === 'Rent')!
    const expense = bed.expenseService.record(bed.actor(), {
      expenseCategoryId: rent.expenseCategoryId,
      expenseDate: '2026-10-19',
      amountMinor: 25_00,
      paymentMethodId: cash,
      description: null
    })
    bed.expenseService.setVoided(bed.actor(), { expenseId: expense.expenseId, voided: true })
    bed.expenseService.record(bed.actor(), {
      expenseCategoryId: rent.expenseCategoryId,
      expenseDate: '2026-10-20',
      amountMinor: 99_00,
      paymentMethodId: cash,
      description: null
    })
    expect(book().rows).toEqual([])
  })

  it('saves as CSV with a total row, and is closed to people who cannot view reports', async () => {
    sell(100_00)
    expect(reportExportSchema.safeParse({ report: 'day-book', ...range }).success).toBe(true)
    const result = await bed.reportService.exportReport(bed.actor(), {
      report: 'day-book',
      ...range
    })
    expect(result).toMatchObject({ status: 'saved', rows: 1 })
    const file = bed.savedFiles.at(-1)!
    expect(file.suggestedName).toBe('day-book_2026-10-19.csv')
    const rows = parseCsvRows(file.content)
    expect(rows[0]).toContain('Money in')
    expect(rows.at(-1)).toEqual(['Total', '', '', '', '', '', '100.00', '0.00', ''])
    await bed.signInAs('cashier')
    expect(await rejection(() => bed.reportService.dayBook(bed.actor(), range))).toMatchObject({
      code: 'FORBIDDEN'
    })
  })

  describe('returns without an invoice', () => {
    const returnWithoutInvoice = (
      customerId: number | null,
      refunds: { paymentMethodId: number; amountMinor: number }[],
      reason = 'Damaged seal'
    ) => {
      const creditMinor = refunds.reduce((sum, r) => sum + r.amountMinor, 0)
      return bed.returnService.createNoInvoice(bed.actor(), {
        customerId,
        reason,
        lines: [
          {
            variantId,
            quantityMilli: 1000,
            disposition: 'restock',
            creditMinor
          }
        ],
        refunds
      })
    }

    beforeEach(() => {
      bed.returnService.setPolicy(bed.actor(), {
        windowDays: null,
        managerCanOverride: true,
        noInvoiceLimitMinor: 500_00
      })
    })

    it('counts a 50.00 cash refund as one row and adds 50.00 to outMinor once', () => {
      const back = returnWithoutInvoice(
        null,
        [{ paymentMethodId: cash, amountMinor: 50_00 }],
        'Damaged seal'
      )
      const r = book()
      const returns = r.rows.filter((x) => x.kind === 'return')
      expect(returns).toHaveLength(1)
      expect(returns[0]).toMatchObject({
        number: back.returnNumber,
        party: 'Walk-in',
        billMinor: null,
        inMinor: 0,
        outMinor: 50_00,
        note: 'Damaged seal'
      })
      expect(r.outMinor).toBe(50_00)
    })

    it('counts only cash when a refund is split 30.00 cash and 20.00 to the account', () => {
      const back = returnWithoutInvoice(
        meena,
        [
          { paymentMethodId: cash, amountMinor: 30_00 },
          { paymentMethodId: onAccount, amountMinor: 20_00 }
        ],
        'Part store credit'
      )
      const r = book()
      const returns = r.rows.filter((x) => x.kind === 'return')
      expect(returns).toHaveLength(1)
      expect(returns[0]).toMatchObject({
        number: back.returnNumber,
        party: 'Meena Stores',
        billMinor: null,
        inMinor: 0,
        outMinor: 30_00,
        note: 'Part store credit'
      })
      expect(r.outMinor).toBe(30_00)
    })

    it('shows a refund wholly to the account as a row with 0 out', () => {
      const back = returnWithoutInvoice(
        meena,
        [{ paymentMethodId: onAccount, amountMinor: 50_00 }],
        'Store credit'
      )
      const r = book()
      const returns = r.rows.filter((x) => x.kind === 'return')
      expect(returns).toHaveLength(1)
      expect(returns[0]).toMatchObject({
        number: back.returnNumber,
        party: 'Meena Stores',
        billMinor: null,
        inMinor: 0,
        outMinor: 0,
        note: 'Store credit'
      })
      expect(r.outMinor).toBe(0)
    })

    it('lists both returns on one day, matches refundPayouts and the CSV total', async () => {
      const sale = sell(100_00)
      const onInvoice = bed.returnService.create(bed.actor(), {
        saleId: sale.saleId,
        reason: 'Did not fit',
        lines: [
          {
            saleItemId: sale.lines[0]!.saleItemId,
            quantityMilli: 1000,
            disposition: 'restock',
            returnReasonCode: null
          }
        ],
        refunds: [{ paymentMethodId: cash, amountMinor: 100_00 }]
      })
      bed.clock.time += 60_000
      const withoutInvoice = returnWithoutInvoice(
        meena,
        [
          { paymentMethodId: cash, amountMinor: 30_00 },
          { paymentMethodId: onAccount, amountMinor: 20_00 }
        ],
        'Wrong pack'
      )

      const r = book()
      const returnRows = r.rows.filter((x) => x.kind === 'return')
      expect(returnRows).toHaveLength(2)
      expect(returnRows.map((x) => x.number)).toEqual([
        onInvoice.returnNumber,
        withoutInvoice.returnNumber
      ])

      const { from, to } = businessDayRange(range.from, range.to, TEST_STORE.timeZone)
      const nonCreditPayouts = new ReportRepository(getDb(), bed.clock)
        .refundPayouts(from, to)
        .filter((p) => p.kind !== 'credit')
        .reduce((sum, p) => sum + p.amountMinor, 0)
      expect(returnRows.reduce((sum, x) => sum + x.outMinor, 0)).toBe(nonCreditPayouts)
      expect(nonCreditPayouts).toBe(130_00)

      const result = await bed.reportService.exportReport(bed.actor(), {
        report: 'day-book',
        ...range
      })
      expect(result).toMatchObject({ status: 'saved', rows: 3 })
      const csvRows = parseCsvRows(bed.savedFiles.at(-1)!.content)
      expect(csvRows.at(-1)).toEqual(['Total', '', '', '', '', '', '100.00', '130.00', ''])
    })
  })
})
