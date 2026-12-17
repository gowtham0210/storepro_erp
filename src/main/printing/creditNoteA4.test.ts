import type { InvoicePrinterConfig } from '@shared/ipc/contract'
import { luhnValid } from '@shared/serials'
import { beforeEach, describe, expect, it } from 'vitest'
import { insertUser } from '../db/dev/builders'
import { useMigratedDb } from '../db/test/testDb'
import { createRealIpc } from '../ipc/test/realHandlers'
import { ExchangeRepository } from '../returns/exchangeRepository'
import { NoInvoiceReturnRepository } from '../returns/noInvoiceReturnRepository'
import { ReturnPolicyRepository } from '../returns/returnPolicyRepository'
import { ReturnReasonRepository } from '../returns/returnReasonRepository'
import { ORIGINAL_RECEIPT_WINDOW_MS, ReturnService } from '../returns/returnService'
import { rejection, setUpStore, taxClassId, variant } from '../test/store'
import { PrintingService, type PrinterAdapter, type PrintPageSize } from './printingService'

const LASER: InvoicePrinterConfig = {
  enabled: true,
  printerName: 'HP LaserJet',
  paperSize: 'A4',
  onlyPrinter: false,
  autoPrintAfterCheckout: 'none'
}

/** A 15-digit IMEI with a correct check digit, made from a counter. */
function imei(n: number): string {
  const body = `35${String(100_000_000_000 + n).slice(-12)}`
  for (let check = 0; check < 10; check += 1) {
    if (luhnValid(`${body}${check}`)) return `${body}${check}`
  }
  throw new Error('no check digit')
}

/** The A4 credit note: what comes back, the devices, the tax credited and how it was refunded. */
describe('The A4 credit note (A4-08)', () => {
  const getDb = useMigratedDb()
  let bed: Awaited<ReturnType<typeof setUpStore>>
  let printing: PrintingService
  let returns: ReturnService
  let sent: { html: string; pageSize: PrintPageSize | undefined }[]
  let saved: { html: string; suggestedName: string }[]
  let pdfPath: string | null
  let offline: boolean
  let phone: number
  let cash: number
  let meena: number
  let key = 0
  const PRICE = 1_500_000

  const unitId = (serial: string): number =>
    bed.serialService.find(bed.actor(), serial)[0]!.serialUnitId
  const audits = (action: string) => bed.audit().filter((e) => e.action === action)

  const receive = (devices: Array<[string, string?]>): void => {
    bed.inventoryService.adjust(bed.actor(), {
      reasonCode: 'opening_stock',
      notes: null,
      items: [{ variantId: phone, quantityDeltaMilli: devices.length * 1000 }],
      serials: {
        lines: [
          {
            variantId: phone,
            add: devices.map(([serialPrimary, serialSecondary]) => ({
              serialPrimary,
              ...(serialSecondary ? { serialSecondary } : {})
            }))
          }
        ]
      }
    })
  }

  const sell = (serials: string[], customerId: number | null = meena) =>
    bed.salesService.checkout(bed.actor(), {
      checkoutKey: `chk-${++key}`,
      ...(customerId === null ? {} : { customerId }),
      lines: [
        {
          variantId: phone,
          quantityMilli: serials.length * 1000,
          unitPriceMinor: PRICE,
          serialUnitIds: serials.map(unitId)
        }
      ],
      payments: [
        {
          paymentMethodId: cash,
          amountMinor: serials.length * PRICE,
          tenderedMinor: serials.length * PRICE
        }
      ]
    })

  /** Takes devices back, one return line for each condition, refunded in cash. */
  const takeBack = (
    sale: ReturnType<typeof sell>,
    back: Array<{ serial: string; condition: 'sealed' | 'opened' | 'faulty' }>,
    actor = bed.actor()
  ) =>
    bed.returnService.create(actor, {
      saleId: sale.saleId,
      reason: 'Customer changed their mind',
      lines: back.map((b) => ({
        saleItemId: sale.lines[0]!.saleItemId,
        quantityMilli: 1000,
        disposition: b.condition === 'faulty' ? ('quarantine' as const) : ('restock' as const),
        serials: [{ serialUnitId: unitId(b.serial), condition: b.condition }]
      })),
      refunds: [{ paymentMethodId: cash, amountMinor: back.length * PRICE }]
    })

  const note = (saleReturnId: number, isReprint = false) =>
    returns.previewCreditNoteA4(bed.actor(), { saleReturnId, isReprint })

  beforeEach(async () => {
    key = 0
    sent = []
    saved = []
    pdfPath = '/Users/test/credit-note.pdf'
    offline = false
    bed = await setUpStore(getDb())
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: true })
    const made = bed.productService.create(bed.actor(), {
      name: 'Phone X',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: '8517',
      tracksInventory: true,
      variants: [
        variant({ sku: 'PHONE-X', unitCode: 'pcs', sellingPriceMinor: PRICE, mrpMinor: PRICE * 2 })
      ]
    })
    bed.serialService.setTracking(bed.actor(), {
      productId: made.productId,
      tracksSerials: true,
      warrantyMonths: 12
    })
    phone = made.variants[0]!.variantId
    cash = bed.paymentService.listMethods().find((m) => m.methodCode === 'cash')!.paymentMethodId
    meena = bed.customerService.create(bed.actor(), {
      name: 'Meena Stores',
      phone: '+91 98765 43210',
      email: null,
      address: '7 Temple Street\nChennai 600001',
      taxRegistrationNumber: '33AAPFU0939F1Z2'
    }).customerId
    receive([[imei(1), imei(2)], ['SN-2'], ['SN-3'], ['SN-4']])

    const adapter: PrinterAdapter = {
      async listPrinters() {
        return [{ name: 'HP LaserJet', displayName: 'HP LaserJet', isDefault: false }]
      },
      async printHtml(html, options) {
        if (offline) throw new Error('Printer failed: paper jam')
        sent.push({ html, pageSize: options.pageSize })
      },
      async printEscPos() {
        throw new Error('never')
      },
      async savePdf(html, options) {
        saved.push({ html, suggestedName: options.suggestedName })
        return pdfPath
      }
    }
    printing = new PrintingService({
      db: getDb(),
      printers: bed.printers,
      sales: bed.sales,
      customers: bed.customerRepository,
      returnPolicy: new ReturnPolicyRepository(getDb(), bed.clock),
      exchanges: new ExchangeRepository(getDb(), bed.clock),
      returns: bed.returnRepository,
      noInvoiceReturns: new NoInvoiceReturnRepository(getDb(), bed.clock),
      serials: bed.serialService,
      products: bed.products,
      store: bed.stores,
      modules: bed.moduleService,
      audit: bed.auditLog,
      adapter
    })
    printing.setInvoicePrinterConfig(bed.actor(), LASER)
    returns = new ReturnService({
      db: getDb(),
      reasons: new ReturnReasonRepository(getDb(), bed.clock),
      returns: bed.returnRepository,
      policy: new ReturnPolicyRepository(getDb(), bed.clock),
      noInvoice: new NoInvoiceReturnRepository(getDb(), bed.clock),
      payments: bed.payments,
      store: bed.stores,
      audit: bed.auditLog,
      printing,
      clock: bed.clock,
      serials: bed.serialService
    })
  })

  it('shows the credit note, the invoice it is against and the customer', () => {
    const sale = sell([imei(1)])
    const back = takeBack(sale, [{ serial: imei(1), condition: 'sealed' }])
    const doc = note(back.saleReturnId).document

    expect(doc.title).toBe('CREDIT NOTE')
    expect(doc.creditNoteNumber).toBe(back.returnNumber)
    expect(doc.againstText).toMatch(new RegExp(`^${sale.invoiceNumber}, \\d{1,2} \\w{3} 2026$`))
    expect(doc.creditTo).toMatchObject({
      name: 'Meena Stores',
      addressLines: ['7 Temple Street', 'Chennai 600001'],
      taxId: '33AAPFU0939F1Z2'
    })
    expect(doc.placeOfSupply).toBe('Tamil Nadu (33)')
    expect(doc.handledBy).toBeTruthy()
    expect(doc.approvedBy).toBeNull()
    expect(doc.notes).toContain('Reason: Customer changed their mind')
  })

  it('credits the customer as on the invoice, even if their details changed since (A4-15)', () => {
    const sale = sell([imei(1)])
    const back = takeBack(sale, [{ serial: imei(1), condition: 'sealed' }])
    bed.customerService.update(bed.actor(), {
      customerId: meena,
      name: 'Meena Stores Pvt Ltd',
      phone: '+91 98765 43210',
      email: null,
      address: '99 New Road\nMadurai 625001',
      taxRegistrationNumber: '33AAPFU0939F9ZU'
    })
    expect(note(back.saleReturnId).document.creditTo).toMatchObject({
      name: 'Meena Stores',
      addressLines: ['7 Temple Street', 'Chennai 600001'],
      taxId: '33AAPFU0939F1Z2'
    })
  })

  it('names the device that came back, its condition and what happens to the goods', () => {
    const sale = sell([imei(1)])
    const back = takeBack(sale, [{ serial: imei(1), condition: 'sealed' }])
    const [line] = note(back.saleReturnId).document.lines

    expect(line!.description).toBe('Phone X')
    expect(line!.detailLines).toEqual([
      `IMEI: ${imei(1)} / ${imei(2)} · Sealed`,
      'Goods: Back into stock'
    ])
  })

  it('says a faulty device is set aside, and lists each device under its own line', () => {
    const sale = sell([imei(1), 'SN-2', 'SN-3'])
    const back = takeBack(sale, [
      { serial: 'SN-2', condition: 'faulty' },
      { serial: 'SN-3', condition: 'opened' }
    ])
    const lines = note(back.saleReturnId).document.lines

    expect(lines).toHaveLength(2)
    expect(lines[0]!.detailLines).toEqual(['S/N: SN-2 · Faulty', 'Goods: Set aside (quarantine)'])
    expect(lines[1]!.detailLines).toEqual(['S/N: SN-3 · Opened', 'Goods: Back into stock'])
  })

  it('shows the tax credited, the total in words and how the refund was paid', () => {
    const sale = sell([imei(1)])
    const back = takeBack(sale, [{ serial: imei(1), condition: 'sealed' }])
    const doc = note(back.saleReturnId).document

    expect(doc.showTax).toBe(true)
    expect(doc.totals.map((t) => [t.label, t.value])).toEqual([
      ['Goods value (incl. tax)', '₹15,000.00'],
      // The buyer's GSTIN is in Tamil Nadu and the store in Maharashtra: the sale, and so
      // the credit, carries IGST (GST phase C).
      ['IGST 18% (incl.)', '₹2,288.13'],
      ['Total credit', '₹15,000.00']
    ])
    expect(doc.amountInWords).toBe('Rupees Fifteen Thousand Only')
    expect(doc.refunds).toEqual([{ label: 'Refunded: Cash', value: '₹15,000.00', note: null }])
  })

  it('names the manager who approved the return, and nobody when none had to', async () => {
    const manager = insertUser(getDb(), 'arjun', 'manager')
    const approved = {
      ...bed.actor(),
      override: {
        permission: 'return.create' as const,
        approvedBy: { userId: manager, displayName: 'arjun' }
      }
    }
    const first = takeBack(sell([imei(1)]), [{ serial: imei(1), condition: 'sealed' }], approved)
    const second = takeBack(sell(['SN-2']), [{ serial: 'SN-2', condition: 'sealed' }])

    expect(note(first.saleReturnId).document.approvedBy).toBe('arjun')
    expect(note(second.saleReturnId).document.approvedBy).toBeNull()
    expect(note(first.saleReturnId).html).toContain('Approved by')
    expect(note(second.saleReturnId).html).not.toContain('Approved by')
  })

  it('prints a sale with no customer to a walk-in customer', () => {
    const back = takeBack(sell(['SN-2'], null), [{ serial: 'SN-2', condition: 'sealed' }])
    const doc = note(back.saleReturnId).document
    expect(doc.creditTo).toMatchObject({ name: 'Walk-in customer', isWalkIn: true })
  })

  it('previews and prints a return without an invoice, with no tax and no devices', async () => {
    const rice = bed.productService.create(bed.actor(), {
      name: 'Charger',
      categoryId: null,
      taxClassId: taxClassId(bed, 'GST 18%'),
      hsnCode: '8504',
      tracksInventory: false,
      variants: [
        variant({ sku: 'CHG-1', unitCode: 'pcs', sellingPriceMinor: 59_900, mrpMinor: 59_900 })
      ]
    }).variants[0]!.variantId
    bed.returnService.setPolicy(bed.actor(), {
      windowDays: 7,
      managerCanOverride: true,
      noInvoiceLimitMinor: 100_000
    })
    const taken = bed.returnService.createNoInvoice(bed.actor(), {
      customerId: meena,
      reason: 'Lost the bill',
      lines: [
        { variantId: rice, quantityMilli: 1000, disposition: 'restock', creditMinor: 59_900 }
      ],
      refunds: [{ paymentMethodId: cash, amountMinor: 59_900 }]
    })

    const preview = returns.previewCreditNoteA4(bed.actor(), {
      noInvoiceReturnId: taken.noInvoiceReturnId
    })
    expect(preview.document.againstText).toBe('No invoice')
    expect(preview.document.showTax).toBe(false)
    expect(preview.document.lines[0]!.taxText).toBe('')
    expect(preview.document.creditTo.name).toBe('Meena Stores')
    expect(preview.html).not.toContain('<th>Tax</th>')

    await returns.printCreditNoteA4(bed.actor(), { noInvoiceReturnId: taken.noInvoiceReturnId })
    expect(sent).toHaveLength(1)
    expect(audits('return.printed')).toHaveLength(1)
    expect(JSON.parse(audits('return.printed')[0]!.details!)).toEqual({
      returnNumber: taken.returnNumber,
      format: 'a4'
    })
  })

  it('refuses a request that names no return, or two', async () => {
    expect((await rejection(() => returns.previewCreditNoteA4(bed.actor(), {}))).code).toBe(
      'VALIDATION_FAILED'
    )
    expect(
      (
        await rejection(() =>
          returns.previewCreditNoteA4(bed.actor(), { saleReturnId: 1, noInvoiceReturnId: 1 })
        )
      ).code
    ).toBe('VALIDATION_FAILED')
  })

  it('says so when the return does not exist', async () => {
    expect((await rejection(() => note(999))).code).toBe('NOT_FOUND')
  })

  describe('printing it', () => {
    let returnId: number
    let returnNumber: string
    let invoiceNumber: string

    beforeEach(() => {
      const sale = sell([imei(1)])
      invoiceNumber = sale.invoiceNumber
      const back = takeBack(sale, [{ serial: imei(1), condition: 'sealed' }])
      returnId = back.saleReturnId
      returnNumber = back.returnNumber
    })

    it('saves the credit note as a PDF named after it, and records the copy (A4-14)', async () => {
      const result = await returns.printCreditNoteA4(bed.actor(), {
        saleReturnId: returnId,
        pdf: true
      })

      expect(result).toMatchObject({ printed: true, printerName: 'Save as PDF', savedTo: pdfPath })
      expect(sent).toHaveLength(0)
      expect(saved[0]!.suggestedName).toBe(`Credit note ${returnNumber}.pdf`)
      expect(saved[0]!.html).toContain('CREDIT NOTE')
      expect(JSON.parse(audits('return.printed')[0]!.details!)).toMatchObject({
        format: 'a4',
        output: 'pdf'
      })
    })

    it('records nothing when the person closes the save window (A4-14)', async () => {
      pdfPath = null
      const result = await returns.printCreditNoteA4(bed.actor(), {
        saleReturnId: returnId,
        pdf: true
      })
      expect(result).toMatchObject({ printed: false, savedTo: null })
      expect(audits('return.printed')).toHaveLength(0)
    })

    it('prints the original on the invoice printer as A4, and records the print', async () => {
      const result = await returns.printCreditNoteA4(bed.actor(), { saleReturnId: returnId })

      expect(result).toEqual({ printed: true, printerName: 'HP LaserJet', paperSize: 'A4' })
      expect(sent).toHaveLength(1)
      expect(sent[0]!.pageSize).toBe('A4')
      expect(sent[0]!.html).toContain('CREDIT NOTE')
      expect(sent[0]!.html).toContain(`IMEI: ${imei(1)} / ${imei(2)} · Sealed`)
      expect(sent[0]!.html).not.toContain('DUPLICATE')
      expect(audits('return.printed')).toHaveLength(1)
      expect(JSON.parse(audits('return.printed')[0]!.details!)).toEqual({
        returnNumber,
        invoiceNumber,
        format: 'a4'
      })
    })

    it('marks a duplicate when one is asked for, and needs the reprint permission', async () => {
      await returns.printCreditNoteA4(bed.actor(), { saleReturnId: returnId, isReprint: true })
      expect(sent[0]!.html).toContain('DUPLICATE / REPRINT')
      expect(audits('return.reprinted')).toHaveLength(1)
      expect(JSON.parse(audits('return.reprinted')[0]!.details!).format).toBe('a4')

      await bed.signInAs('cashier')
      const error = await rejection(
        returns.printCreditNoteA4(bed.actor(), { saleReturnId: returnId, isReprint: true })
      )
      expect(error.code).toBe('FORBIDDEN')
      expect(sent).toHaveLength(1)
    })

    it('makes any print after the first few minutes a duplicate', async () => {
      bed.clock.time += ORIGINAL_RECEIPT_WINDOW_MS + 1
      await returns.printCreditNoteA4(bed.actor(), { saleReturnId: returnId })
      expect(sent[0]!.html).toContain('DUPLICATE / REPRINT')
      expect(audits('return.reprinted')).toHaveLength(1)
    })

    it('lets a cashier print the original', async () => {
      await bed.signInAs('cashier')
      await returns.printCreditNoteA4(bed.actor(), { saleReturnId: returnId })
      expect(sent).toHaveLength(1)
    })

    it('refuses someone who may not see sales', async () => {
      const nobody = { ...bed.actor(), permissions: new Set<never>() }
      expect(
        (await rejection(returns.printCreditNoteA4(nobody, { saleReturnId: returnId }))).code
      ).toBe('FORBIDDEN')
      expect(
        (await rejection(() => returns.previewCreditNoteA4(nobody, { saleReturnId: returnId })))
          .code
      ).toBe('FORBIDDEN')
      expect(sent).toHaveLength(0)
    })

    it('refuses to print while A4 is off, but still previews', async () => {
      printing.setInvoicePrinterConfig(bed.actor(), { ...LASER, enabled: false, printerName: null })
      const error = await rejection(
        returns.printCreditNoteA4(bed.actor(), { saleReturnId: returnId })
      )
      expect(error).toMatchObject({ code: 'SETUP_REQUIRED' })
      expect(sent).toHaveLength(0)
      expect(audits('return.printed')).toHaveLength(0)
      expect(note(returnId).html).toContain('CREDIT NOTE')
    })

    it('keeps the return, and records no print, when the printer fails', async () => {
      offline = true
      await expect(
        returns.printCreditNoteA4(bed.actor(), { saleReturnId: returnId, isReprint: true })
      ).rejects.toThrow()
      expect(audits('return.reprinted')).toHaveLength(0)
      expect(bed.returnRepository.get(returnId)).not.toBeNull()
    })
  })

  it('works through the app channels, with or without Electronics, and is closed while A4 is switched off (A4-18)', async () => {
    const ipc = createRealIpc(bed)
    await ipc.invoke('printers:set-invoice-config', {
      ...LASER,
      printerName: 'System Default Printer'
    })
    const back = takeBack(sell([imei(1)]), [{ serial: imei(1), condition: 'sealed' }])

    const preview = await ipc.invoke('returns:preview-credit-note', {
      saleReturnId: back.saleReturnId
    })
    expect(preview.document.title).toBe('CREDIT NOTE')
    expect(
      await ipc.invoke('returns:print-credit-note', { saleReturnId: back.saleReturnId })
    ).toMatchObject({ printed: true, paperSize: 'A4' })

    await expect(ipc.invoke('returns:preview-credit-note', {})).rejects.toThrow()

    // A store that switches Electronics off but keeps A4 on still prints its credit notes on A4.
    bed.moduleService.setEnabled(bed.actor(), { code: 'electronics', enabled: false })
    expect(
      await ipc.invoke('returns:print-credit-note', { saleReturnId: back.saleReturnId })
    ).toMatchObject({ printed: true })

    // With A4 switched off as well, both channels refuse.
    await ipc.invoke('printers:set-invoice-config', {
      enabled: false,
      printerName: null,
      paperSize: 'A4',
      onlyPrinter: false,
      autoPrintAfterCheckout: 'none'
    })
    await expect(
      ipc.invoke('returns:preview-credit-note', { saleReturnId: back.saleReturnId })
    ).rejects.toThrow(/A4 invoices are switched off/i)
    await expect(
      ipc.invoke('returns:print-credit-note', { saleReturnId: back.saleReturnId })
    ).rejects.toThrow(/A4 invoices are switched off/i)
  })
})
