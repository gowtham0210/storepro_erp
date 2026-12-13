import type { InvoicePrinterConfig, PrinterDeviceInfo } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { TEST_STORE } from '@shared/test/stores'
import { describe, expect, it } from 'vitest'
import { createTestbed, OWNER, type Testbed } from '../auth/test/testbed'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { PrintingService, type PrinterAdapter } from './printingService'

const OFF: InvoicePrinterConfig = {
  enabled: false,
  printerName: null,
  paperSize: 'A4',
  onlyPrinter: false,
  autoPrintAfterCheckout: 'none'
}
const LASER: InvoicePrinterConfig = { ...OFF, enabled: true, printerName: 'HP LaserJet' }

const DEVICES: PrinterDeviceInfo[] = [
  { name: 'HP LaserJet', displayName: 'HP LaserJet', isDefault: false },
  { name: 'EPSON-TM-T82', displayName: 'Epson TM-T82', isDefault: true }
]

interface Sent {
  html: string
  printerName: string | null
  pageSize: 'A4' | 'A5' | undefined
}

/** A printer adapter that remembers what it was sent, and can be told to fail. */
function recordingAdapter(): PrinterAdapter & { sent: Sent[]; offline: boolean } {
  const adapter = {
    sent: [] as Sent[],
    offline: false,
    async listPrinters() {
      return DEVICES
    },
    async printHtml(
      html: string,
      options: { printerName: string | null; pageSize?: 'A4' }
    ): Promise<void> {
      if (adapter.offline) throw new AppError('INTERNAL', 'Printer failed: paper jam')
      adapter.sent.push({
        html,
        printerName: options.printerName,
        pageSize: options.pageSize
      })
    },
    async printEscPos(): Promise<void> {
      throw new Error('ESC/POS is never used for A4')
    }
  }
  return adapter
}

describe('Invoice printer setting and test page (A4-02)', () => {
  const getDb = useMigratedDb()

  async function setUpStore(electronics = true) {
    const bed = createTestbed(getDb())
    const ipc = createRealIpc(bed)
    await ipc.invoke('setup:complete', { store: TEST_STORE, administrator: OWNER })
    if (electronics) {
      bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    }
    return { bed, ipc }
  }

  /** The same service as the app's, but with a printer adapter we can watch. */
  function serviceWith(bed: Testbed, adapter: PrinterAdapter): PrintingService {
    return new PrintingService({
      db: getDb(),
      printers: bed.printers,
      sales: bed.sales,
      products: bed.products,
      store: bed.stores,
      modules: bed.moduleService,
      audit: bed.auditLog,
      adapter
    })
  }

  it('starts switched off, so a store that upgrades sees nothing new', async () => {
    const { ipc } = await setUpStore()
    expect(await ipc.invoke('printers:get-invoice-config')).toEqual(OFF)
  })

  it('saves the setting and records the change once in the audit log', async () => {
    const { bed, ipc } = await setUpStore()

    const saved = await ipc.invoke('printers:set-invoice-config', LASER)
    expect(saved).toEqual(LASER)
    expect(await ipc.invoke('printers:get-invoice-config')).toEqual(LASER)

    const entries = bed.audit().filter((e) => e.action === 'printer.updated')
    expect(entries).toHaveLength(1)
    expect(JSON.parse(entries[0]!.details!)).toEqual({
      changes: {
        a4Enabled: { from: 'no', to: 'yes' },
        a4Printer: { from: 'Not chosen', to: 'HP LaserJet' }
      }
    })

    // Saving the same thing again changes nothing, so nothing is recorded.
    await ipc.invoke('printers:set-invoice-config', LASER)
    expect(bed.audit().filter((e) => e.action === 'printer.updated')).toHaveLength(1)
  })

  it('accepts A5 and one to three copies, and refuses anything else (A4-17)', async () => {
    const { ipc } = await setUpStore()
    const saved = await ipc.invoke('printers:set-invoice-config', {
      ...LASER,
      paperSize: 'A5',
      copies: 2
    })
    expect(saved).toMatchObject({ paperSize: 'A5', copies: 2 })
    expect(await ipc.invoke('printers:get-invoice-config')).toMatchObject({
      paperSize: 'A5',
      copies: 2
    })
    for (const bad of [{ paperSize: 'A3' }, { copies: 0 }, { copies: 4 }, { copies: 1.5 }]) {
      await expect(
        ipc.invoke('printers:set-invoice-config', { ...LASER, ...bad } as never)
      ).rejects.toThrow()
    }
    expect(await ipc.invoke('printers:get-invoice-config')).toMatchObject({
      paperSize: 'A5',
      copies: 2
    })
  })

  it('leaves the receipt printer setting alone', async () => {
    const { ipc } = await setUpStore()
    const before = await ipc.invoke('printers:get-config')
    await ipc.invoke('printers:set-invoice-config', { ...LASER, onlyPrinter: true })
    expect(await ipc.invoke('printers:get-config')).toEqual(before)
  })

  it('refuses to switch on without a printer, and saves nothing', async () => {
    const { bed, ipc } = await setUpStore()
    await expect(
      ipc.invoke('printers:set-invoice-config', { ...OFF, enabled: true })
    ).rejects.toThrow()
    expect(await ipc.invoke('printers:get-invoice-config')).toEqual(OFF)
    expect(bed.audit().filter((e) => e.action === 'printer.updated')).toHaveLength(0)
  })

  it('prints the invoice at checkout whenever it is the only printer', async () => {
    const { ipc } = await setUpStore()
    const saved = await ipc.invoke('printers:set-invoice-config', { ...LASER, onlyPrinter: true })
    expect(saved).toMatchObject({ onlyPrinter: true, autoPrintAfterCheckout: 'invoice' })
  })

  it('is there in every store: read, change and test page, with or without Electronics (A4-18)', async () => {
    const { bed, ipc } = await setUpStore(false)
    // Nothing is saved until the store switches it on, and the default is "off".
    expect(await ipc.invoke('printers:get-invoice-config')).toEqual(OFF)
    const saved: InvoicePrinterConfig = { ...LASER, printerName: 'System Default Printer' }
    await ipc.invoke('printers:set-invoice-config', saved)
    expect(await ipc.invoke('printers:get-invoice-config')).toEqual(saved)
    expect(await ipc.invoke('printers:test-invoice-print')).toMatchObject({ printed: true })

    // Turning Electronics on and off later does not touch the setting.
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    expect(await ipc.invoke('printers:get-invoice-config')).toEqual(saved)
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    expect(await ipc.invoke('printers:get-invoice-config')).toEqual(saved)
  })

  it('lets the service act in a store without Electronics (A4-18)', async () => {
    const { bed } = await setUpStore(false)
    const adapter = recordingAdapter()
    const service = serviceWith(bed, adapter)
    expect(service.getInvoicePrinterConfig(bed.actor())).toEqual(OFF)
    expect(service.setInvoicePrinterConfig(bed.actor(), LASER)).toEqual(LASER)
    await expect(service.testInvoicePrint(bed.actor())).resolves.toMatchObject({ printed: true })
    expect(adapter.sent).toHaveLength(1)
  })

  it('falls back to switched off when the saved value is damaged', async () => {
    const { bed } = await setUpStore()
    getDb().run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)`,
      ['invoiceprinterconfig', '{"enabled":true,"printerName":null', 0]
    )
    expect(bed.printers.getInvoicePrinterConfig()).toEqual(OFF)
    getDb().run(`UPDATE app_settings SET setting_value = ? WHERE setting_key = ?`, [
      JSON.stringify({ ...LASER, printerName: null }),
      'invoiceprinterconfig'
    ])
    expect(bed.printers.getInvoicePrinterConfig()).toEqual(OFF)
  })

  it('prints the test page on the chosen printer as A4', async () => {
    const { bed } = await setUpStore()
    const adapter = recordingAdapter()
    const service = serviceWith(bed, adapter)
    service.setInvoicePrinterConfig(bed.actor(), LASER)

    const result = await service.testInvoicePrint(bed.actor())

    expect(result).toEqual({ printed: true, printerName: 'HP LaserJet', paperSize: 'A4' })
    expect(adapter.sent).toHaveLength(1)
    expect(adapter.sent[0]).toMatchObject({ printerName: 'HP LaserJet', pageSize: 'A4' })
    expect(adapter.sent[0]!.html).toContain('INVOICE PRINTER TEST')
    expect(adapter.sent[0]!.html).toContain(TEST_STORE.name)
  })

  it('can test the printer before A4 invoices are switched on', async () => {
    const { bed } = await setUpStore()
    const adapter = recordingAdapter()
    const service = serviceWith(bed, adapter)
    // A printer is chosen but the switch is still off: the schema allows this.
    bed.printers.setInvoicePrinterConfig({ ...OFF, printerName: 'HP LaserJet' })

    await service.testInvoicePrint(bed.actor())
    expect(adapter.sent).toHaveLength(1)
  })

  it('refuses a test print with no printer chosen, and prints nothing', async () => {
    const { bed } = await setUpStore()
    const adapter = recordingAdapter()
    const service = serviceWith(bed, adapter)

    await expect(service.testInvoicePrint(bed.actor())).rejects.toMatchObject({
      code: 'SETUP_REQUIRED',
      message: 'Choose the invoice printer first'
    })
    expect(adapter.sent).toHaveLength(0)
  })

  it('reports a printer that fails, and a printer that is not on this computer', async () => {
    const { bed } = await setUpStore()
    const adapter = recordingAdapter()
    const service = serviceWith(bed, adapter)
    service.setInvoicePrinterConfig(bed.actor(), LASER)

    adapter.offline = true
    await expect(service.testInvoicePrint(bed.actor())).rejects.toThrow('paper jam')

    // The real app's printer list is checked by the adapter; the built-in one does the same.
    const noPrinter = new PrintingService({
      db: getDb(),
      printers: bed.printers,
      sales: bed.sales,
      products: bed.products,
      store: bed.stores,
      modules: bed.moduleService,
      audit: bed.auditLog
    })
    await expect(noPrinter.testInvoicePrint(bed.actor())).rejects.toThrow(/not available/)
  })

  it('lets only an administrator change it', async () => {
    const { bed, ipc } = await setUpStore()
    await ipc.invoke('users:create', {
      username: 'manager',
      displayName: 'Manager',
      roleCode: 'manager',
      password: 'till-drawer-77'
    })
    await ipc.invoke('auth:sign-out')
    await ipc.invoke('auth:sign-in', { username: 'manager', password: 'till-drawer-77' })

    await expect(ipc.invoke('printers:set-invoice-config', LASER)).rejects.toThrow()
    await expect(ipc.invoke('printers:test-invoice-print')).rejects.toThrow()
    // Anyone signed in can read it, so the buttons know whether to show.
    expect(await ipc.invoke('printers:get-invoice-config')).toEqual(OFF)
    expect(bed.audit().filter((e) => e.action === 'printer.updated')).toHaveLength(0)
  })
})
