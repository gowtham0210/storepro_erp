import { beforeEach, describe, expect, it, vi } from 'vitest'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore } from '../test/store'

/** The repayment receipt on A4 paper. */
describe('The A4 repayment receipt', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let customerId: number
  let receiptId: number
  let sent: string[]

  const audits = () => bed.audit().filter((e) => e.action === 'credit.repayment_receipt_printed')

  beforeEach(async () => {
    sent = []
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    customerId = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores & Co',
      phone: '+91 98765 43210',
      email: null,
      address: '7 Temple Street\nChennai 600001',
      taxRegistrationNumber: '33AAPFU0939F1Z2'
    }).customerId
    bed.creditService.setOpeningBalance(bed.actor(), {
      customerId,
      amountMinor: 1_000_00,
      asOfDate: '2026-10-01'
    })
    const cash = bed.paymentService.listMethods().find((m) => m.kind === 'cash')!.paymentMethodId
    receiptId = bed.creditService.recordRepayment(bed.actor(), {
      requestKey: 'rcp-1',
      customerId,
      amountMinor: 400_00,
      paymentMethodId: cash,
      receivedOn: '2026-10-19',
      reference: 'Cheque 4411',
      note: 'Part payment'
    }).receipt.customerReceiptId
    await createRealIpc(bed).invoke('printers:set-invoice-config', {
      enabled: true,
      printerName: 'System Default Printer',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    vi.spyOn(bed.printingService, 'printA4Html').mockImplementation(async (html) => {
      sent.push(html)
      return { printed: true, printerName: 'HP LaserJet', paperSize: 'A4' }
    })
  })

  it('prints the receipt with the customer, the amount in words and the balance now', async () => {
    const result = await bed.creditService.printRepaymentReceiptA4(bed.actor(), {
      customerReceiptId: receiptId
    })
    expect(result).toMatchObject({ printed: true, paperSize: 'A4' })
    const html = sent[0]!
    expect(html).toContain('PAYMENT RECEIVED')
    expect(html).toContain('Not a tax invoice')
    expect(html).toContain('RCP000001')
    expect(html).toContain('Meena Stores &amp; Co')
    expect(html).toContain('7 Temple Street')
    expect(html).toContain('33AAPFU0939F1Z2')
    expect(html).toContain('Cash Cheque 4411')
    expect(html).toContain('Four Hundred')
    expect(html).toContain('On account')
    expect(html).toContain('Balance owed now')
    expect(html).toContain('₹600.00')
    expect(html).not.toContain('REVERSED')
  })

  it('audits each copy with the format a4, and says so when the repayment was reversed', async () => {
    await bed.creditService.printRepaymentReceiptA4(bed.actor(), { customerReceiptId: receiptId })
    expect(audits().map((e) => JSON.parse(e.details ?? '{}'))).toEqual([
      { receiptNumber: 'RCP000001', customer: 'Meena Stores & Co', amount: '₹400.00', format: 'a4' }
    ])
    bed.creditService.reverseRepayment(bed.actor(), {
      customerReceiptId: receiptId,
      reason: 'Cheque bounced'
    })
    await bed.creditService.printRepaymentReceiptA4(bed.actor(), { customerReceiptId: receiptId })
    expect(sent[1]).toContain('REVERSED - NOT RECEIVED')
    expect(sent[1]).toContain('Cheque bounced')
    expect(JSON.parse(audits()[1]?.details ?? '{}')).toMatchObject({ reversed: true, format: 'a4' })
  })

  it('can save the receipt as a PDF, and records nothing when the save window is closed (A4-14)', async () => {
    const spy = vi.spyOn(bed.printingService, 'printA4Html')
    await bed.creditService.printRepaymentReceiptA4(bed.actor(), {
      customerReceiptId: receiptId,
      pdf: true
    })
    expect(spy.mock.calls[0]![1]).toEqual({ pdf: true, name: 'Receipt RCP000001' })
    expect(JSON.parse(audits()[0]!.details!)).toMatchObject({ format: 'a4', output: 'pdf' })

    spy.mockResolvedValue({
      printed: false,
      printerName: 'Save as PDF',
      paperSize: 'A4',
      savedTo: null
    })
    await bed.creditService.printRepaymentReceiptA4(bed.actor(), {
      customerReceiptId: receiptId,
      pdf: true
    })
    expect(audits()).toHaveLength(1)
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
    const error = await rejection(() =>
      bed.creditService.printRepaymentReceiptA4(bed.actor(), { customerReceiptId: receiptId })
    )
    expect(error.code).toBe('SETUP_REQUIRED')
    expect(audits()).toHaveLength(0)
    expect(customerBalance(getDb(), customerId)).toBe(600_00)
  })

  it('refuses a receipt that does not exist', async () => {
    const error = await rejection(() =>
      bed.creditService.printRepaymentReceiptA4(bed.actor(), { customerReceiptId: 9999 })
    )
    expect(error.code).toBe('NOT_FOUND')
  })

  it('prints for anyone who can see customers, and no one else', async () => {
    const ipc = createRealIpc(bed)
    await bed.signInAs('cashier')
    expect(
      await ipc.invoke('customers:print-repayment-receipt-a4', { customerReceiptId: receiptId })
    ).toMatchObject({ printed: true, paperSize: 'A4' })
    await bed.signInAs('inventory_operator')
    expect(
      await ipc.send('customers:print-repayment-receipt-a4', { customerReceiptId: receiptId })
    ).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })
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
      ipc.invoke('customers:print-repayment-receipt-a4', { customerReceiptId: receiptId })
    ).rejects.toThrow(/A4 invoices are switched off/i)
    expect(
      await ipc.invoke('customers:print-repayment-receipt', { customerReceiptId: receiptId })
    ).toMatchObject({ printed: true })
    await ipc.invoke('printers:set-invoice-config', {
      enabled: true,
      printerName: 'System Default Printer',
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    expect(
      await ipc.invoke('customers:print-repayment-receipt-a4', { customerReceiptId: receiptId })
    ).toMatchObject({ printed: true })
  })
})
