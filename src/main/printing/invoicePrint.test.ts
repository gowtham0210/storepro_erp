import type { InvoicePrinterConfig, PrinterDeviceInfo } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { ReturnPolicyRepository } from '../returns/returnPolicyRepository'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'
import { PrintingService, pdfFileName, type PrinterAdapter } from './printingService'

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

interface SavedPdf {
  html: string
  suggestedName: string
}

interface Sent {
  html: string
  printerName: string | null
  pageSize: 'A4' | 'A5' | undefined
}

/** A printer adapter that remembers what it was sent, and can be told to fail. */
function recordingAdapter(): PrinterAdapter & {
  sent: Sent[]
  saved: SavedPdf[]
  offline: boolean
  /** What the "Save as PDF" window returns; null is a person who closed it. */
  pdfPath: string | null
} {
  const adapter = {
    sent: [] as Sent[],
    saved: [] as SavedPdf[],
    offline: false,
    pdfPath: '/Users/test/Documents/invoice.pdf' as string | null,
    async savePdf(html: string, options: { suggestedName: string }): Promise<string | null> {
      adapter.saved.push({ html, suggestedName: options.suggestedName })
      return adapter.pdfPath
    },
    async listPrinters() {
      return DEVICES
    },
    async printHtml(
      html: string,
      options: { printerName: string | null; pageSize?: 'A4' }
    ): Promise<void> {
      if (adapter.offline) throw new AppError('INTERNAL', 'Printer failed: paper jam')
      adapter.sent.push({ html, printerName: options.printerName, pageSize: options.pageSize })
    },
    async printEscPos(): Promise<void> {
      throw new Error('ESC/POS is never used for A4')
    }
  }
  return adapter
}

/** The A4 invoice of an electronics store: a bought phone, a named customer, a printer on hand. */
describe('Printing the A4 invoice (A4-05)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let adapter: ReturnType<typeof recordingAdapter>
  let service: PrintingService
  let saleId: number
  let walkInSaleId: number
  let meena: number
  let phone: number
  let cash: number
  let key = 0

  const reprints = () => bed.audit().filter((e) => e.action === 'sale.reprinted')

  function serviceFor(a: PrinterAdapter): PrintingService {
    return new PrintingService({
      db: getDb(),
      printers: bed.printers,
      sales: bed.sales,
      customers: bed.customerRepository,
      returnPolicy: new ReturnPolicyRepository(getDb(), bed.clock),
      serials: bed.serialService,
      products: bed.products,
      store: bed.stores,
      modules: bed.moduleService,
      audit: bed.auditLog,
      adapter: a
    })
  }

  const sellPhone = (serial: string, customerId: number | null, secondary?: string) => {
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: 1000 }],
      serials: {
        lines: [
          {
            variantId: phone,
            add: [{ serialPrimary: serial, ...(secondary ? { serialSecondary: secondary } : {}) }]
          }
        ]
      }
    })
    const unit = bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
    return bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      ...(customerId === null ? {} : { customerId }),
      lines: [
        {
          variantId: phone,
          quantityMilli: 1000,
          unitPriceMinor: 4_250_000,
          serialUnitIds: [unit]
        }
      ],
      payments: [{ paymentMethodId: cash, amountMinor: 4_250_000, tenderedMinor: 4_250_000 }]
    })
  }

  beforeEach(async () => {
    key = 0
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const created = bed.productService.create(bed.actor(), {
      name: 'Phone X',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: '8517',
      tracksInventory: true,
      variants: [
        variant({
          sku: 'PHONE-X',
          unitCode: 'pcs',
          sellingPriceMinor: 4_250_000,
          mrpMinor: 4_250_000
        })
      ]
    })
    bed.serialService.setTracking(bed.actor(), {
      productId: created.productId,
      tracksSerials: true,
      warrantyMonths: 12
    })
    phone = created.variants[0]!.variantId
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
    meena = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: '+91 98765 43210',
      email: null,
      address: '7 Temple Street\nChennai 600001',
      taxRegistrationNumber: '33AAPFU0939F1Z2'
    }).customerId
    saleId = sellPhone('490154203237518', meena, '490154203237526').saleId
    walkInSaleId = sellPhone('WALKIN-001', null).saleId
    adapter = recordingAdapter()
    service = serviceFor(adapter)
    service.setInvoicePrinterConfig(bed.actor(), LASER)
  })

  it('previews the invoice with the buyer, the device, the warranty and the return window', () => {
    const preview = service.previewInvoiceA4(bed.actor(), { saleId })

    expect(preview).toMatchObject({ saleId, isReprint: false, isVoided: false })
    expect(preview.invoiceNumber).toMatch(/^INV/)
    expect(preview.html).toContain('TAX INVOICE')
    expect(preview.html).toContain('Meena Stores')
    expect(preview.html).toContain('7 Temple Street')
    expect(preview.html).toContain('GSTIN: 33AAPFU0939F1Z2')
    expect(preview.html).toContain('IMEI: 490154203237518 / 490154203237526')
    expect(preview.html).toMatch(/Warranty: 12 months, till/)
    expect(preview.html).toContain('within 7 days')
    expect(preview.html).toContain('Rupees Forty-Two Thousand Five Hundred Only')
    // A preview only shows the page. It prints nothing.
    expect(adapter.sent).toHaveLength(0)
  })

  it('prints a sale with no customer as a walk-in sale', () => {
    const { html } = service.previewInvoiceA4(bed.actor(), { saleId: walkInSaleId })
    expect(html).toContain('Walk-in customer')
    expect(html).not.toContain('Meena Stores')
  })

  const changeMeena = () =>
    bed.customerService.update(bed.actor(), {
      customerId: meena,
      name: 'Meena Stores Pvt Ltd',
      phone: '+91 98765 43210',
      email: null,
      address: '99 New Road\nMadurai 625001',
      taxRegistrationNumber: '33AAPFU0939F9ZU'
    })

  it("keeps the customer's details from the time of sale, so a reprint matches (A4-15)", () => {
    const first = service.previewInvoiceA4(bed.actor(), { saleId }).html
    changeMeena()
    const { html } = service.previewInvoiceA4(bed.actor(), { saleId, isReprint: true })
    expect(html).toContain('7 Temple Street')
    expect(html).toContain('Meena Stores')
    expect(html).toContain('33AAPFU0939F1Z2')
    expect(html).not.toContain('99 New Road')
    expect(html).not.toContain('Pvt Ltd')
    // The sale is the same bill either way.
    expect(html).toContain(first.match(/INV\d+/)![0])
    expect(
      getDb().get('SELECT customer_name, address FROM sale_customer_details WHERE sale_id = ?', [
        saleId
      ])
    ).toEqual({ customer_name: 'Meena Stores', address: '7 Temple Street\nChennai 600001' })
  })

  it('keeps nothing for a sale without a customer', () => {
    expect(
      getDb().get('SELECT count(*) AS n FROM sale_customer_details WHERE sale_id = ?', [
        walkInSaleId
      ])
    ).toEqual({ n: 0 })
  })

  it('cannot change or remove the kept details', () => {
    expect(() =>
      getDb().run("UPDATE sale_customer_details SET address = 'x' WHERE sale_id = ?", [saleId])
    ).toThrow(/immutable/)
    expect(() =>
      getDb().run('DELETE FROM sale_customer_details WHERE sale_id = ?', [saleId])
    ).toThrow(/immutable/)
  })

  it("shows the customer's current details for a sale made before the details were kept", () => {
    getDb().exec('DROP TRIGGER sale_customer_details_immutable_delete')
    getDb().run('DELETE FROM sale_customer_details WHERE sale_id = ?', [saleId])
    changeMeena()
    const { html } = service.previewInvoiceA4(bed.actor(), { saleId, isReprint: true })
    expect(html).toContain('99 New Road')
    expect(html).toContain('Meena Stores Pvt Ltd')
    expect(html).not.toContain('7 Temple Street')
  })

  it('prints the invoice on the invoice printer as A4, with no audit entry for an original', async () => {
    const result = await service.printInvoiceA4(bed.actor(), { saleId })

    expect(result).toEqual({ printed: true, printerName: 'HP LaserJet', paperSize: 'A4' })
    expect(adapter.sent).toHaveLength(1)
    expect(adapter.sent[0]).toMatchObject({ printerName: 'HP LaserJet', pageSize: 'A4' })
    expect(adapter.sent[0]!.html).toContain('Meena Stores')
    expect(adapter.sent[0]!.html).not.toContain('DUPLICATE')
    expect(reprints()).toHaveLength(0)
  })

  it('marks a reprint DUPLICATE and records it once, with the A4 format', async () => {
    const sale = bed.sales.get(saleId)!
    await service.printInvoiceA4(bed.actor(), { saleId, isReprint: true })

    expect(adapter.sent[0]!.html).not.toContain('DUPLICATE / REPRINT')
    expect(reprints()).toHaveLength(1)
    expect(JSON.parse(reprints()[0]!.details!)).toEqual({
      invoiceNumber: sale.invoiceNumber,
      format: 'a4'
    })
    expect(reprints()[0]!.entity_id).toBe(saleId)
  })

  describe('Paper size and copies (A4-17)', () => {
    it('prints on A5 sideways with the half-sheet page rule and the A5 paper size', async () => {
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, paperSize: 'A5' })

      const result = await service.printInvoiceA4(bed.actor(), { saleId })

      expect(result.paperSize).toBe('A5')
      expect(adapter.sent[0]!.pageSize).toBe('A5')
      expect(adapter.sent[0]!.html).toContain('size: A5 landscape;')
      expect(adapter.sent[0]!.html).not.toContain('size: A4;')
    })

    it('saves an A5 PDF with the A5 page rule', async () => {
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, paperSize: 'A5' })

      await service.printInvoiceA4(bed.actor(), { saleId, pdf: true })

      expect(adapter.saved[0]!.html).toContain('size: A5 landscape;')
    })

    it('prints the A5 test page on the A5 size', async () => {
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, paperSize: 'A5' })

      const result = await service.testInvoicePrint(bed.actor())

      expect(result.paperSize).toBe('A5')
      expect(adapter.sent[0]).toMatchObject({ pageSize: 'A5' })
      expect(adapter.sent[0]!.html).toContain('A5 sideways')
    })

    it('prints one page with no copy label by default', async () => {
      await service.printInvoiceA4(bed.actor(), { saleId })

      expect(adapter.sent).toHaveLength(1)
      expect(adapter.sent[0]!.html).not.toContain('copy-label">')
      expect(adapter.sent[0]!.html).not.toContain('ORIGINAL FOR RECIPIENT')
    })

    it('prints two copies, each marked for who keeps it', async () => {
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, copies: 2 })

      await service.printInvoiceA4(bed.actor(), { saleId })

      expect(adapter.sent).toHaveLength(2)
      expect(adapter.sent[0]!.html).toContain('ORIGINAL FOR RECIPIENT')
      expect(adapter.sent[1]!.html).toContain('DUPLICATE FOR SUPPLIER')
      expect(adapter.sent[1]!.html).not.toContain('ORIGINAL FOR RECIPIENT')
    })

    it('prints three copies: original, duplicate and triplicate', async () => {
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, copies: 3 })

      await service.printInvoiceA4(bed.actor(), { saleId })

      expect(
        adapter.sent.map((page) => /(ORIGINAL|DUPLICATE|TRIPLICATE) FOR \w+/.exec(page.html)?.[0])
      ).toEqual(['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER'])
    })

    it('prints a reprint as one DUPLICATE page whatever the copies setting', async () => {
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, copies: 3 })

      await service.printInvoiceA4(bed.actor(), { saleId, isReprint: true })

      expect(adapter.sent).toHaveLength(1)
      expect(adapter.sent[0]!.html).not.toContain('DUPLICATE / REPRINT')
      expect(adapter.sent[0]!.html).not.toContain('ORIGINAL FOR RECIPIENT')
      expect(reprints()).toHaveLength(1)
    })

    it('saves a PDF as one page whatever the copies setting', async () => {
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, copies: 3 })

      await service.printInvoiceA4(bed.actor(), { saleId, pdf: true })

      expect(adapter.sent).toHaveLength(0)
      expect(adapter.saved).toHaveLength(1)
    })

    it('records the new paper size and copies in the audit trail', () => {
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, paperSize: 'A5', copies: 2 })

      const entries = bed.audit().filter((e) => e.action === 'printer.updated')
      expect(JSON.parse(entries.at(-1)!.details!).changes).toMatchObject({
        a4Paper: { from: 'A4', to: 'A5' },
        a4Copies: { from: '1', to: '2' }
      })
    })
  })

  describe('Terms and signature (A4-20)', () => {
    const PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    const EXTRAS = {
      titles: { invoice: 'Bill of Supply', estimate: '', sale_order: '', delivery_challan: '' },
      terms: {
        invoice: 'Goods once sold are not taken back.\nSubject to Chennai courts.',
        estimate: 'Valid for 15 days.',
        sale_order: '',
        delivery_challan: ''
      },
      signatoryTitle: 'Manager',
      signatureImage: PNG,
      upiId: 'shop@okbank'
    }

    it('prints no terms until the shop writes some', async () => {
      await service.printInvoiceA4(bed.actor(), { saleId })

      const html = adapter.sent[0]!.html
      expect(html).not.toContain('Terms and conditions')
      expect(html).toContain('Authorised signatory')
      expect(html).not.toContain('sig-image"')
    })

    it('prints the invoice terms, the title and the signature picture', async () => {
      service.setA4Extras(bed.actor(), EXTRAS)
      expect(service.getA4Extras(bed.actor())).toEqual(EXTRAS)

      await service.printInvoiceA4(bed.actor(), { saleId })

      const html = adapter.sent[0]!.html
      expect(html).toContain('Terms and conditions')
      expect(html).toContain('BILL OF SUPPLY')
      expect(html).not.toContain('TAX INVOICE')
      expect(html).toContain('Goods once sold are not taken back.')
      expect(html).toContain('Subject to Chennai courts.')
      expect(html).not.toContain('Valid for 15 days.')
      expect(html).toContain('Manager')
      expect(html).toContain(`<img class="sig-image" src="${PNG}"`)
    })

    it('records a change in the audit log without the picture', () => {
      service.setA4Extras(bed.actor(), EXTRAS)

      const entry = bed.audit().find((e) => e.action === 'printer.a4_extras_changed')
      expect(entry).toBeTruthy()
      expect(entry!.details ?? '').not.toContain('base64')
    })

    it('refuses a signature that is not a PNG or JPEG picture', () => {
      expect(() =>
        service.setA4Extras(bed.actor(), {
          ...EXTRAS,
          signatureImage: 'data:text/html;base64,AAAA'
        })
      ).toThrow()
    })
  })

  describe('Store logo (A4-16)', () => {
    const PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
    const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBD'

    it('has no logo until one is saved, and prints no picture', async () => {
      expect(service.getStoreLogo(bed.actor())).toEqual({ dataUrl: null })

      await service.printInvoiceA4(bed.actor(), { saleId })

      expect(adapter.sent[0]!.html).not.toContain('store-logo"')
    })

    it('saves a PNG and prints it above the store name on the invoice', async () => {
      expect(service.setStoreLogo(bed.actor(), { dataUrl: PNG })).toEqual({ dataUrl: PNG })
      expect(service.getStoreLogo(bed.actor())).toEqual({ dataUrl: PNG })

      await service.printInvoiceA4(bed.actor(), { saleId })

      const html = adapter.sent[0]!.html
      expect(html).toContain(
        `<img class="store-logo" src="${PNG}" alt="" /><div class="store-name">`
      )
      expect(html.indexOf('<img class="store-logo"')).toBeLessThan(
        html.indexOf('<div class="store-name">')
      )
    })

    it('puts the logo on a saved PDF and on a reprint too', async () => {
      service.setStoreLogo(bed.actor(), { dataUrl: JPEG })

      await service.printInvoiceA4(bed.actor(), { saleId, pdf: true })
      await service.printInvoiceA4(bed.actor(), { saleId, isReprint: true })

      expect(adapter.saved[0]!.html).toContain(JPEG)
      expect(adapter.sent[0]!.html).toContain(JPEG)
    })

    it('keeps the logo when the paper is A5', async () => {
      service.setStoreLogo(bed.actor(), { dataUrl: PNG })
      service.setInvoicePrinterConfig(bed.actor(), { ...LASER, paperSize: 'A5' })

      await service.printInvoiceA4(bed.actor(), { saleId })

      expect(adapter.sent[0]!.html).toContain(PNG)
      expect(adapter.sent[0]!.html).toContain('size: A5 landscape;')
    })

    it('removes the logo', async () => {
      service.setStoreLogo(bed.actor(), { dataUrl: PNG })
      expect(service.setStoreLogo(bed.actor(), { dataUrl: null })).toEqual({ dataUrl: null })

      await service.printInvoiceA4(bed.actor(), { saleId })

      expect(adapter.sent[0]!.html).not.toContain('store-logo"')
    })

    it('records a change without writing the picture in the audit log', () => {
      service.setStoreLogo(bed.actor(), { dataUrl: PNG })
      service.setStoreLogo(bed.actor(), { dataUrl: PNG })
      service.setStoreLogo(bed.actor(), { dataUrl: JPEG })
      service.setStoreLogo(bed.actor(), { dataUrl: null })

      const entries = bed.audit().filter((e) => e.action === 'printer.updated')
      const changes = entries
        .map((e) => JSON.parse(e.details!).changes.a4Logo)
        .filter((change) => change !== undefined)
      expect(changes).toEqual([
        { from: 'none', to: 'set' },
        { from: 'set', to: 'replaced' },
        { from: 'set', to: 'removed' }
      ])
      expect(entries.map((e) => e.details).join('')).not.toContain('base64')
    })

    it('refuses a value that is not a PNG or JPEG picture', () => {
      const repo = bed.printers
      for (const bad of [
        'data:image/svg+xml;base64,PHN2Zz4=',
        'data:text/html;base64,PGgxPg==',
        'data:image/png;base64,AAAA',
        `${PNG}"><script>`,
        'https://example.com/logo.png',
        ''
      ]) {
        expect(() => repo.setStoreLogo(bad), bad).toThrow()
      }
      expect(service.getStoreLogo(bed.actor())).toEqual({ dataUrl: null })
    })

    it('refuses a picture over 150 KB', () => {
      const big = `data:image/png;base64,iVBORw0KGgo${'A'.repeat(210_000)}`
      expect(() => bed.printers.setStoreLogo(big)).toThrow()
    })
  })

  describe('Save as PDF (A4-14)', () => {
    it('saves the same page as a PDF named after the invoice, and prints nothing', async () => {
      const sale = bed.sales.get(saleId)!
      const result = await service.printInvoiceA4(bed.actor(), { saleId, pdf: true })

      expect(result).toEqual({
        printed: true,
        printerName: 'Save as PDF',
        paperSize: 'A4',
        savedTo: '/Users/test/Documents/invoice.pdf'
      })
      expect(adapter.sent).toHaveLength(0)
      expect(adapter.saved).toHaveLength(1)
      expect(adapter.saved[0]!.suggestedName).toBe(`Invoice ${sale.invoiceNumber}.pdf`)
      expect(adapter.saved[0]!.html).toContain('TAX INVOICE')
      expect(reprints()).toHaveLength(0)
    })

    it('records a saved reprint as a copy, with the output pdf', async () => {
      const sale = bed.sales.get(saleId)!
      await service.printInvoiceA4(bed.actor(), { saleId, isReprint: true, pdf: true })

      expect(adapter.saved[0]!.html).not.toContain('DUPLICATE / REPRINT')
      expect(JSON.parse(reprints()[0]!.details!)).toEqual({
        invoiceNumber: sale.invoiceNumber,
        format: 'a4',
        output: 'pdf'
      })
    })

    it('does nothing, and records nothing, when the person closes the save window', async () => {
      adapter.pdfPath = null
      const result = await service.printInvoiceA4(bed.actor(), {
        saleId,
        isReprint: true,
        pdf: true
      })
      expect(result).toMatchObject({ printed: false, savedTo: null })
      expect(reprints()).toHaveLength(0)
    })

    it('says so when the computer cannot save PDFs', async () => {
      service.setInvoicePrinterConfig(bed.actor(), LASER)
      const { savePdf: _unused, ...plain } = adapter
      const noPdf = serviceFor(plain)
      expect(
        await rejection(noPdf.printInvoiceA4(bed.actor(), { saleId, pdf: true }))
      ).toMatchObject({ code: 'INTERNAL' })
    })

    it('cleans a file name for every kind of computer', () => {
      expect(pdfFileName('Statement Meena/Stores: "North"?')).toBe(
        'Statement Meena Stores North.pdf'
      )
      expect(pdfFileName('   ')).toBe('Document.pdf')
      expect(pdfFileName('a'.repeat(300)).length).toBe(104)
    })

    it('is a channel option, and an invalid flag is refused', async () => {
      const ipc = createRealIpc(bed)
      expect(await ipc.send('invoices:print', { saleId, pdf: 'yes' } as never)).toMatchObject({
        ok: false
      })
    })
  })

  it('refuses a reprint to someone without the reprint permission, and prints nothing', async () => {
    await bed.signInAs('cashier')
    const error = await rejection(service.printInvoiceA4(bed.actor(), { saleId, isReprint: true }))
    expect(error.code).toBe('FORBIDDEN')
    expect(adapter.sent).toHaveLength(0)
    expect(reprints()).toHaveLength(0)
  })

  it('lets a cashier print an original invoice', async () => {
    await bed.signInAs('cashier')
    await service.printInvoiceA4(bed.actor(), { saleId })
    expect(adapter.sent).toHaveLength(1)
  })

  it('refuses someone who may not see sales', async () => {
    const nobody = { ...bed.actor(), permissions: new Set<never>() }
    expect((await rejection(service.printInvoiceA4(nobody, { saleId }))).code).toBe('FORBIDDEN')
    expect((await rejection(() => service.previewInvoiceA4(nobody, { saleId }))).code).toBe(
      'FORBIDDEN'
    )
    expect(adapter.sent).toHaveLength(0)
  })

  it('refuses to print while A4 invoices are off, but still previews', async () => {
    service.setInvoicePrinterConfig(bed.actor(), OFF)

    const error = await rejection(service.printInvoiceA4(bed.actor(), { saleId }))
    expect(error).toMatchObject({
      code: 'SETUP_REQUIRED',
      message: 'Switch on A4 invoices in Settings first'
    })
    expect(adapter.sent).toHaveLength(0)
    expect(service.previewInvoiceA4(bed.actor(), { saleId }).html).toContain('TAX INVOICE')
  })

  it('refuses to print when a printer is chosen but the switch is off', async () => {
    bed.printers.setInvoicePrinterConfig({ ...OFF, printerName: 'HP LaserJet' })
    const error = await rejection(service.printInvoiceA4(bed.actor(), { saleId }))
    expect(error.code).toBe('SETUP_REQUIRED')
    expect(adapter.sent).toHaveLength(0)
  })

  it('keeps the sale, and records no reprint, when the printer fails', async () => {
    const before = bed.sales.get(saleId)
    adapter.offline = true

    await expect(service.printInvoiceA4(bed.actor(), { saleId, isReprint: true })).rejects.toThrow(
      'paper jam'
    )

    expect(reprints()).toHaveLength(0)
    expect(bed.sales.get(saleId)).toEqual(before)
    // Trying again once the printer is back works.
    adapter.offline = false
    await service.printInvoiceA4(bed.actor(), { saleId, isReprint: true })
    expect(reprints()).toHaveLength(1)
  })

  it('shows VOIDED on a voided sale', () => {
    bed.salesService.voidSale(bed.actor(), { saleId: walkInSaleId, reason: 'Wrong bill' })
    const preview = service.previewInvoiceA4(bed.actor(), { saleId: walkInSaleId })
    expect(preview.isVoided).toBe(true)
    expect(preview.html).toContain('VOIDED INVOICE')
  })

  it('says so when the sale does not exist', async () => {
    const error = await rejection(service.printInvoiceA4(bed.actor(), { saleId: 9999 }))
    expect(error).toMatchObject({ code: 'NOT_FOUND' })
    expect(() => service.previewInvoiceA4(bed.actor(), { saleId: 9999 })).toThrow(
      /could not be found/
    )
  })

  it('leaves the return line out when the store has no return window', () => {
    new ReturnPolicyRepository(getDb(), bed.clock).set({
      windowDays: null,
      managerCanOverride: true,
      noInvoiceLimitMinor: null
    })
    expect(service.previewInvoiceA4(bed.actor(), { saleId }).html).not.toContain('can be returned')
  })

  it('does nothing while A4 is switched off in a store without Electronics (A4-18)', async () => {
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    service.setInvoicePrinterConfig(bed.actor(), OFF)
    expect(() => service.previewInvoiceA4(bed.actor(), { saleId })).toThrow(
      /A4 invoices are switched off/i
    )
    await expect(service.printInvoiceA4(bed.actor(), { saleId })).rejects.toThrow(
      /A4 invoices are switched off/i
    )
    await expect(service.printA4Html('<html></html>')).rejects.toThrow(
      /A4 invoices are switched off/i
    )
    expect(adapter.sent).toHaveLength(0)
  })

  it('still saves an invoice as a PDF while A4 printing is switched off', async () => {
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    service.setInvoicePrinterConfig(bed.actor(), OFF)

    const result = await service.printInvoiceA4(bed.actor(), { saleId, pdf: true })

    expect(result.printed).toBe(true)
    expect(adapter.saved).toHaveLength(1)
    expect(adapter.sent).toHaveLength(0)
  })

  it('works in a store without Electronics once A4 is switched on, with no device lines (A4-18)', async () => {
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    service.setInvoicePrinterConfig(bed.actor(), LASER)
    const preview = service.previewInvoiceA4(bed.actor(), { saleId })
    expect(preview.invoiceNumber).toBeTruthy()
    // A grocery-style bill: items and tax only, no device or serial lines.
    expect(preview.document.lines.every((line) => line.detailLines.length === 0)).toBe(true)
    expect(preview.html).not.toMatch(/IMEI|Serial/i)
    await expect(service.printInvoiceA4(bed.actor(), { saleId })).resolves.toMatchObject({
      printed: true
    })
    expect(adapter.sent).toHaveLength(1)
  })

  it('prints any other A4 page on the invoice printer, and refuses it when A4 is off', async () => {
    const result = await service.printA4Html('<html>credit note</html>')
    expect(result).toEqual({ printed: true, printerName: 'HP LaserJet', paperSize: 'A4' })
    expect(adapter.sent[0]).toMatchObject({ html: '<html>credit note</html>', pageSize: 'A4' })

    service.setInvoicePrinterConfig(bed.actor(), OFF)
    await expect(service.printA4Html('<html>x</html>')).rejects.toMatchObject({
      code: 'SETUP_REQUIRED'
    })
  })
})

describe('Which format bills print in (A4-05)', () => {
  const getDb = useMigratedDb()

  it('is A4 only when A4 is on and it is the only printer, in any store (A4-18)', async () => {
    const bed = await setUpStore(getDb())
    const service = bed.printingService
    const only: InvoicePrinterConfig = {
      ...LASER,
      onlyPrinter: true,
      autoPrintAfterCheckout: 'invoice'
    }

    // A store that never switched A4 on prints receipts, with or without Electronics.
    expect(service.resolveBillFormat()).toBe('receipt')
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    expect(service.resolveBillFormat()).toBe('receipt')
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })

    // A4 as the only printer prints A4 bills, in a store without Electronics too.
    bed.printers.setInvoicePrinterConfig(only)
    expect(service.resolveBillFormat()).toBe('a4')

    // A4 beside the receipt printer: the receipt stays the normal format.
    bed.printers.setInvoicePrinterConfig(LASER)
    expect(service.resolveBillFormat()).toBe('receipt')
    bed.printers.setInvoicePrinterConfig(OFF)
    expect(service.resolveBillFormat()).toBe('receipt')

    // Switching Electronics on or off changes nothing: only the A4 setting decides.
    bed.printers.setInvoicePrinterConfig(only)
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    expect(service.resolveBillFormat()).toBe('a4')
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    expect(service.resolveBillFormat()).toBe('a4')
  })
})

describe('The invoice channels (A4-05)', () => {
  const getDb = useMigratedDb()

  it('previews and prints through the app channels: closed until A4 is switched on, with or without Electronics (A4-18)', async () => {
    const bed = await setUpStore(getDb())
    const ipc = createRealIpc(bed)
    const cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!
    const created = bed.productService.create(bed.actor(), {
      name: 'Charger',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: '8504',
      tracksInventory: false,
      variants: [
        variant({ sku: 'CHG-1', unitCode: 'pcs', sellingPriceMinor: 59_900, mrpMinor: 59_900 })
      ]
    })
    const sale = bed.salesService.checkout(bed.actor(), {
      checkoutKey: 'chk-channel',
      lines: [
        { variantId: created.variants[0]!.variantId, quantityMilli: 1000, unitPriceMinor: 59_900 }
      ],
      payments: [
        { paymentMethodId: cash.paymentMethodId, amountMinor: 59_900, tenderedMinor: 59_900 }
      ]
    })

    // A4 is not switched on (and Electronics is off): both channels refuse and say how to fix it.
    await expect(ipc.invoke('invoices:preview', { saleId: sale.saleId })).rejects.toThrow(
      /A4 invoices are switched off/i
    )
    await expect(ipc.invoke('invoices:print', { saleId: sale.saleId })).rejects.toThrow(
      /A4 invoices are switched off/i
    )

    // Switching A4 on is enough: no Electronics needed.
    await ipc.invoke('printers:set-invoice-config', {
      ...LASER,
      printerName: 'System Default Printer'
    })

    const preview = await ipc.invoke('invoices:preview', { saleId: sale.saleId })
    expect(preview.html).toContain('Charger')
    expect(await ipc.invoke('invoices:print', { saleId: sale.saleId })).toEqual({
      printed: true,
      printerName: 'System Default Printer',
      paperSize: 'A4'
    })

    await ipc.invoke('invoices:print', { saleId: sale.saleId, isReprint: true })
    expect(bed.audit().filter((e) => e.action === 'sale.reprinted')).toHaveLength(1)
  })
})
