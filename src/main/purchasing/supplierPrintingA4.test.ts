import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  insertGoodsReceipt,
  insertProduct,
  insertTaxClass,
  supplierBalance
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore } from '../test/store'

/** The supplier payment voucher and statement on A4 (A4-10). */
describe('SupplierAccountService: A4 vouchers and statements (A4-10)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let paymentId: number
  let sent: string[]

  const vouchers = () => bed.audit().filter((e) => e.action === 'supplier.voucher_printed')

  const turnOnA4 = async () => {
    await createRealIpc(bed).invoke('printers:set-invoice-config', {
      enabled: true,
      printerName: 'System Default Printer',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
  }

  beforeEach(async () => {
    sent = []
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    supplierId = bed.supplierService.create(bed.actor(), {
      name: 'Anand Wholesale & Sons',
      contactPerson: null,
      phone: '+91 44 2222 3333',
      email: null,
      address: '12 Mint Street\nChennai 600079',
      taxRegistrationNumber: '33AAAAA0000A1Z9'
    }).supplierId
    const db = getDb()
    const variantId = insertProduct(db, {
      name: 'Neem Soap',
      taxClassId: insertTaxClass(db, 'Test 5%', 500),
      variants: [{ sku: 'SOAP-100', priceMinor: 4500 }]
    }).variantIds[0]!
    const billId = insertGoodsReceipt(db, {
      receiptNumber: 'GRN-T1',
      supplierId,
      userId: bed.actor().userId,
      supplierInvoiceNumber: 'AW/2201',
      lines: [{ variantId, quantityMilli: 200_000, unitCostMinor: 25_00 }]
    })
    paymentId = bed.supplierAccountService.recordPayment(bed.actor(), {
      requestKey: 'pay-1',
      supplierId,
      amountMinor: 2_000_00,
      method: 'cheque',
      paidOn: '2026-10-19',
      reference: '004512',
      note: 'Part payment',
      allocations: [{ goodsReceiptId: billId, amountMinor: 1_500_00 }]
    }).payment.supplierPaymentId
    await turnOnA4()
    vi.spyOn(bed.printingService, 'printA4Html').mockImplementation(async (html) => {
      sent.push(html)
      return { printed: true, printerName: 'HP LaserJet', paperSize: 'A4' }
    })
  })

  it('prints the voucher on A4 with the supplier, the bills, the amount in words and a signature line', async () => {
    const result = await bed.supplierAccountService.printPaymentVoucherA4(bed.actor(), {
      supplierPaymentId: paymentId
    })
    expect(result).toMatchObject({ printed: true, paperSize: 'A4' })
    const html = sent[0]!
    expect(html).toContain('PAYMENT VOUCHER')
    expect(html).toContain('PV000001')
    expect(html).toContain('Anand Wholesale &amp; Sons')
    expect(html).toContain('12 Mint Street')
    expect(html).toContain('33AAAAA0000A1Z9')
    expect(html).toContain('GRN-T1')
    expect(html).toContain('AW/2201')
    expect(html).toContain('On account')
    expect(html).toContain('Cheque 004512')
    expect(html).toContain('Two Thousand')
    expect(html).toContain('Supplier signature')
    expect(html).not.toContain('REVERSED')
  })

  it('audits each copy with the format a4, and says so when the payment was reversed', async () => {
    await bed.supplierAccountService.printPaymentVoucherA4(bed.actor(), {
      supplierPaymentId: paymentId
    })
    expect(vouchers().map((e) => JSON.parse(e.details ?? '{}'))).toEqual([
      {
        paymentNumber: 'PV000001',
        supplier: 'Anand Wholesale & Sons',
        amount: '₹2,000.00',
        format: 'a4'
      }
    ])
    bed.supplierAccountService.reversePayment(bed.actor(), {
      supplierPaymentId: paymentId,
      reason: 'Cheque bounced'
    })
    await bed.supplierAccountService.printPaymentVoucherA4(bed.actor(), {
      supplierPaymentId: paymentId
    })
    expect(sent[1]).toContain('REVERSED - NOT PAID')
    expect(sent[1]).toContain('Cheque bounced')
    expect(JSON.parse(vouchers()[1]?.details ?? '{}')).toMatchObject({
      reversed: true,
      format: 'a4'
    })
  })

  it('prints the statement for the chosen dates, with the supplier details', async () => {
    await bed.supplierAccountService.printStatementA4(bed.actor(), {
      supplierId,
      from: '2026-10-01',
      to: '2026-10-19'
    })
    const html = sent[0]!
    expect(html).toContain('SUPPLIER STATEMENT')
    expect(html).toContain('Anand Wholesale &amp; Sons')
    expect(html).toContain('33AAAAA0000A1Z9')
    expect(html).toContain('Bill GRN-T1')
    expect(html).toContain('Payment PV000001')
    expect(html).toContain('We owe')
    expect(html).toContain('3,000.00')
    expect(supplierBalance(getDb(), supplierId)).toBe(3_000_00)
    // Printing leaves no audit entry, like the receipt statement.
    expect(vouchers()).toHaveLength(0)

    const backwards = await rejection(() =>
      bed.supplierAccountService.printStatementA4(bed.actor(), {
        supplierId,
        from: '2026-10-19',
        to: '2026-10-01'
      })
    )
    expect(backwards.code).toBe('VALIDATION_FAILED')
  })

  it('can save the voucher and the statement as PDFs (A4-14)', async () => {
    const spy = vi.spyOn(bed.printingService, 'printA4Html')
    await bed.supplierAccountService.printPaymentVoucherA4(bed.actor(), {
      supplierPaymentId: paymentId,
      pdf: true
    })
    await bed.supplierAccountService.printStatementA4(bed.actor(), { supplierId, pdf: true })
    expect(spy.mock.calls[0]![1]).toEqual({ pdf: true, name: 'Voucher PV000001' })
    expect(spy.mock.calls[1]![1]).toEqual({ pdf: true, name: 'Statement Anand Wholesale & Sons' })
    expect(JSON.parse(vouchers()[0]!.details!)).toMatchObject({ format: 'a4', output: 'pdf' })
  })

  it('refuses while A4 is off, audits nothing and leaves the account as it was', async () => {
    vi.restoreAllMocks()
    await createRealIpc(bed).invoke('printers:set-invoice-config', {
      enabled: false,
      printerName: null,
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    const voucher = await rejection(() =>
      bed.supplierAccountService.printPaymentVoucherA4(bed.actor(), {
        supplierPaymentId: paymentId
      })
    )
    expect(voucher.code).toBe('SETUP_REQUIRED')
    const statement = await rejection(() =>
      bed.supplierAccountService.printStatementA4(bed.actor(), { supplierId })
    )
    expect(statement.code).toBe('SETUP_REQUIRED')
    expect(vouchers()).toHaveLength(0)
    expect(supplierBalance(getDb(), supplierId)).toBe(3_000_00)
  })

  it('refuses a payment or supplier that does not exist', async () => {
    expect(
      (
        await rejection(() =>
          bed.supplierAccountService.printPaymentVoucherA4(bed.actor(), {
            supplierPaymentId: 9_999
          })
        )
      ).code
    ).toBe('NOT_FOUND')
    expect(
      (
        await rejection(() =>
          bed.supplierAccountService.printStatementA4(bed.actor(), { supplierId: 9_999 })
        )
      ).code
    ).toBe('NOT_FOUND')
  })

  it('lets anyone who can see suppliers print, and no one else', async () => {
    const ipc = createRealIpc(bed)
    await bed.signInAs('inventory_operator')
    expect(
      await ipc.invoke('suppliers:print-payment-voucher-a4', { supplierPaymentId: paymentId })
    ).toMatchObject({ printed: true, paperSize: 'A4' })
    expect(await ipc.invoke('suppliers:print-statement-a4', { supplierId })).toMatchObject({
      printed: true
    })
    await bed.signInAs('cashier')
    for (const reply of [
      await ipc.send('suppliers:print-payment-voucher-a4', { supplierPaymentId: paymentId }),
      await ipc.send('suppliers:print-statement-a4', { supplierId })
    ]) {
      expect(reply).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    }
  })

  it('is closed while A4 is switched off in a store without Electronics, and works once it is on (A4-18)', async () => {
    const ipc = createRealIpc(bed)
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    await ipc.invoke('printers:set-invoice-config', {
      enabled: false,
      printerName: null,
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    await expect(
      ipc.invoke('suppliers:print-payment-voucher-a4', { supplierPaymentId: paymentId })
    ).rejects.toThrow(/A4 invoices are switched off/i)
    await expect(ipc.invoke('suppliers:print-statement-a4', { supplierId })).rejects.toThrow(
      /A4 invoices are switched off/i
    )
    expect(await ipc.invoke('suppliers:print-statement', { supplierId })).toMatchObject({
      printed: true
    })
    await ipc.invoke('printers:set-invoice-config', {
      enabled: true,
      printerName: 'System Default Printer',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    expect(await ipc.invoke('suppliers:print-statement-a4', { supplierId })).toMatchObject({
      printed: true
    })
    expect(
      await ipc.invoke('suppliers:print-payment-voucher-a4', { supplierPaymentId: paymentId })
    ).toMatchObject({ printed: true })
  })
})
