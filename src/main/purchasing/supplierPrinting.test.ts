import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReceiptDocument } from '@shared/receipt'
import {
  insertGoodsReceipt,
  insertProduct,
  insertTaxClass,
  supplierBalance
} from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore } from '../test/store'

describe('SupplierAccountService: printing vouchers and statements (M15-18)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let supplierId: number
  let paymentId: number
  let printed: ReceiptDocument[]

  const vouchers = () => bed.audit().filter((e) => e.action === 'supplier.voucher_printed')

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
      note: null,
      allocations: [{ goodsReceiptId: billId, amountMinor: 2_000_00 }]
    }).payment.supplierPaymentId

    printed = []
    const real = bed.printingService.printDocument.bind(bed.printingService)
    vi.spyOn(bed.printingService, 'printDocument').mockImplementation(async (doc, options) => {
      printed.push(doc)
      return real(doc, options)
    })
  })

  it('prints a payment voucher on the receipt printer and audits each copy', async () => {
    const result = await bed.supplierAccountService.printPaymentVoucher(bed.actor(), {
      supplierPaymentId: paymentId
    })
    expect(result).toMatchObject({ printed: true, paperWidthMm: 80 })
    const text = printed[0]!.lines.join('\n')
    expect(text).toContain('Voucher: PV000001')
    expect(text).toMatch(/GRN-T1 \(AW\/2201\) +₹2,000\.00/)
    expect(text).toContain(`Recorded by: ${bed.actor().displayName}`)
    expect(vouchers().map((e) => JSON.parse(e.details ?? '{}'))).toEqual([
      { paymentNumber: 'PV000001', supplier: 'Anand Wholesale', amount: '₹2,000.00' }
    ])

    // After a reversal the copy says so, and so does the audit entry.
    bed.supplierAccountService.reversePayment(bed.actor(), {
      supplierPaymentId: paymentId,
      reason: 'Cheque bounced'
    })
    await bed.supplierAccountService.printPaymentVoucher(bed.actor(), {
      supplierPaymentId: paymentId
    })
    expect(printed[1]!.lines.join('\n')).toContain('*** REVERSED - NOT PAID ***')
    expect(JSON.parse(vouchers()[1]?.details ?? '{}')).toMatchObject({ reversed: true })
  })

  it('prints the statement for the chosen dates on the configured paper width', async () => {
    bed.printingService.setPrinterConfig(bed.actor(), {
      ...bed.printingService.getPrinterConfig(bed.actor()),
      paperWidthMm: 58
    })
    await bed.supplierAccountService.printStatement(bed.actor(), {
      supplierId,
      from: '2026-10-01',
      to: '2026-10-19'
    })
    const doc = printed[0]!
    expect(doc.columns).toBe(32)
    const text = doc.lines.join('\n')
    expect(text).toContain('Supplier: Anand Wholesale')
    expect(text).toContain('Bill GRN-T1')
    expect(text).toContain('Payment PV000001')
    expect(text).toMatch(/WE OWE +₹3,000\.00/)
    expect(supplierBalance(getDb(), supplierId)).toBe(3_000_00)

    const backwards = await rejection(() =>
      bed.supplierAccountService.printStatement(bed.actor(), {
        supplierId,
        from: '2026-10-19',
        to: '2026-10-01'
      })
    )
    expect(backwards.code).toBe('VALIDATION_FAILED')
  })

  it('leaves the account as it was when the printer fails, and audits nothing', async () => {
    bed.printingService.setPrinterConfig(bed.actor(), {
      ...bed.printingService.getPrinterConfig(bed.actor()),
      printerName: 'Back office laser'
    })
    const failure = await rejection(() =>
      bed.supplierAccountService.printPaymentVoucher(bed.actor(), { supplierPaymentId: paymentId })
    )
    expect(failure.code).toBe('NOT_FOUND')
    expect(failure.message).toContain('Back office laser')
    expect(vouchers()).toHaveLength(0)
    expect(supplierBalance(getDb(), supplierId)).toBe(3_000_00)
    expect(
      (
        await rejection(() =>
          bed.supplierAccountService.printPaymentVoucher(bed.actor(), { supplierPaymentId: 9_999 })
        )
      ).code
    ).toBe('NOT_FOUND')
  })

  it('lets anyone who can see suppliers print, and no one else', async () => {
    const ipc = createRealIpc(bed)
    await bed.signInAs('inventory_operator')
    expect(
      await ipc.invoke('suppliers:print-payment-voucher', { supplierPaymentId: paymentId })
    ).toMatchObject({ printed: true })
    expect(await ipc.invoke('suppliers:print-statement', { supplierId })).toMatchObject({
      printed: true
    })

    await bed.signInAs('cashier')
    for (const reply of [
      await ipc.send('suppliers:print-payment-voucher', { supplierPaymentId: paymentId }),
      await ipc.send('suppliers:print-statement', { supplierId })
    ]) {
      expect(reply).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
    }
  })
})
