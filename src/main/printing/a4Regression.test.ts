import { describe, expect, it } from 'vitest'
import type { IpcChannel } from '@shared/ipc/contract'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { setUpStore } from '../test/store'

/** Every channel that prints an A4 page, with an input that points at nothing that exists. */
const A4_CHANNELS: [IpcChannel, unknown][] = [
  ['invoices:preview', { saleId: 999 }],
  ['invoices:print', { saleId: 999 }],
  ['returns:preview-credit-note', { saleReturnId: 999 }],
  ['returns:print-credit-note', { saleReturnId: 999 }],
  ['customers:print-statement-a4', { customerId: 999 }],
  ['customers:print-repayment-receipt-a4', { customerReceiptId: 999 }],
  ['suppliers:print-payment-voucher-a4', { supplierPaymentId: 999 }],
  ['suppliers:print-statement-a4', { supplierId: 999 }],
  ['printers:test-invoice-print', undefined],
  ['invoices:get-logo', undefined],
  ['invoices:set-logo', { dataUrl: null }]
]

describe('A4 printing: failures and regressions (A4-11)', () => {
  const getDb = useMigratedDb()

  it('closes every A4 channel while Electronics is off', async () => {
    const bed = await setUpStore(getDb())
    const ipc = createRealIpc(bed)
    for (const [channel, input] of A4_CHANNELS) {
      const reply = await ipc.send(channel, input as never)
      expect(reply, channel).toMatchObject({ ok: false })
      expect(JSON.stringify(reply), channel).toMatch(/Electronics/i)
    }
  })

  it('a store that never turns A4 on has no invoice printer setting at all', async () => {
    const bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const ipc = createRealIpc(bed)
    expect(await ipc.invoke('printers:get-invoice-config')).toMatchObject({
      enabled: false,
      printerName: null,
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    expect(
      getDb().all("SELECT * FROM app_settings WHERE setting_key = 'invoiceprinterconfig'")
    ).toEqual([])
  })

  it('a store that turns A4 on keeps the receipt printer setting exactly as it was', async () => {
    const bed = await setUpStore(getDb())
    const before = getDb().all("SELECT * FROM app_settings WHERE setting_key = 'printerconfig'")
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const ipc = createRealIpc(bed)
    await ipc.invoke('printers:set-invoice-config', {
      enabled: true,
      printerName: 'System Default Printer',
      paperSize: 'A4',
      onlyPrinter: true,
      autoPrintAfterCheckout: 'invoice'
    })
    expect(getDb().all("SELECT * FROM app_settings WHERE setting_key = 'printerconfig'")).toEqual(
      before
    )
  })
})
