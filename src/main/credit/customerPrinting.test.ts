import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReceiptDocument } from '@shared/receipt'
import { customerBalance } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { rejection, setUpStore } from '../test/store'

describe('CreditService: printing repayment receipts and statements (M17-15)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let customerId: number
  let receiptId: number
  let printed: ReceiptDocument[]

  const receipts = () => bed.audit().filter((e) => e.action === 'credit.repayment_receipt_printed')

  beforeEach(async () => {
    bed = await setUpStore(getDb())
    customerId = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: null,
      email: null,
      address: null,
      taxRegistrationNumber: null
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
      reference: null,
      note: null
    }).receipt.customerReceiptId
    printed = []
    const real = bed.printingService.printDocument.bind(bed.printingService)
    vi.spyOn(bed.printingService, 'printDocument').mockImplementation(async (doc, options) => {
      printed.push(doc)
      return real(doc, options)
    })
  })

  it('prints a repayment receipt with the balance now, and audits each copy', async () => {
    const result = await bed.creditService.printRepaymentReceipt(bed.actor(), {
      customerReceiptId: receiptId
    })
    expect(result).toMatchObject({ printed: true, paperWidthMm: 80 })
    const text = printed[0]!.lines.join('\n')
    expect(text).toContain('*** PAYMENT RECEIVED ***')
    expect(text).toContain('Not a tax invoice')
    expect(text).toMatch(/AMOUNT RECEIVED +₹400\.00/)
    expect(text).toMatch(/Balance owed now +₹600\.00/)
    expect(receipts().map((e) => JSON.parse(e.details ?? '{}'))).toEqual([
      { receiptNumber: 'RCP000001', customer: 'Meena Stores', amount: '₹400.00' }
    ])
  })

  it('prints the statement for the chosen dates', async () => {
    await bed.creditService.printStatement(bed.actor(), { customerId, from: '2026-10-01' })
    const text = printed[0]!.lines.join('\n')
    expect(text).toContain('*** ACCOUNT STATEMENT ***')
    expect(text).toContain('Repayment RCP000001')
    expect(text).toMatch(/YOU OWE +₹600\.00/)
  })

  it('leaves the account as it was when the printer fails, and audits nothing', async () => {
    bed.printingService.setPrinterConfig(bed.actor(), {
      ...bed.printingService.getPrinterConfig(bed.actor()),
      printerName: 'Back office laser'
    })
    const failure = await rejection(() =>
      bed.creditService.printRepaymentReceipt(bed.actor(), { customerReceiptId: receiptId })
    )
    expect(failure.code).toBe('NOT_FOUND')
    expect(receipts()).toHaveLength(0)
    expect(customerBalance(getDb(), customerId)).toBe(600_00)
  })

  it('lets anyone who can see customers print, and no one else', async () => {
    const ipc = createRealIpc(bed)
    await bed.signInAs('cashier')
    expect(
      await ipc.invoke('customers:print-repayment-receipt', { customerReceiptId: receiptId })
    ).toMatchObject({ printed: true })
    expect(await ipc.invoke('customers:print-statement', { customerId })).toMatchObject({
      printed: true
    })
    await bed.signInAs('inventory_operator')
    expect(await ipc.send('customers:print-statement', { customerId })).toMatchObject({
      ok: false,
      error: { code: 'FORBIDDEN' }
    })
  })
})
