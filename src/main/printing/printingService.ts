import { encodeEscPosReceipt } from '@shared/escpos'
import type {
  A4ExtrasSettings,
  CustomerSummary,
  InvoicePreview,
  NoInvoiceReturnDetail,
  ReturnDetail,
  InvoicePaperSize,
  InvoicePrinterConfig,
  InvoicePrintJobResult,
  LabelPreview,
  LabelPrinterConfig,
  PreviewInvoiceInput,
  PrintInvoiceInput,
  ReturnPolicy,
  PreviewReceiptInput,
  PrinterConfig,
  PrinterDeviceInfo,
  PrintJobResult,
  PrintLabelsInput,
  PrintReceiptInput,
  ReceiptPreview,
  SaleDetail,
  StoreLogo,
  WeighBarcodeSettings
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import {
  applyA4Extras,
  isUpiId,
  upiPayLink,
  TERMS_LABELS,
  TERMS_TYPES,
  withSignatureImage,
  type TermsType
} from '@shared/a4Extras'
import { forPaperSize, renderA4TestPageHtml, withStoreLogo } from '@shared/a4Page'
import {
  buildCreditNoteA4,
  renderCreditNoteA4Html,
  type CreditNoteA4Document,
  type CreditNoteSource
} from '@shared/creditNoteA4'
import {
  buildInvoiceA4,
  invoiceCopyLabels,
  renderInvoiceA4Html,
  type InvoiceA4Document,
  type InvoiceCustomer
} from '@shared/invoiceA4'
import { RETURN_DISPOSITION_LABELS } from '@shared/returns'
import { buildLabels, LABEL_SIZES, type LabelFields, type LabelItem } from '@shared/labelSheet'
import { DEFAULT_CURRENCY } from '@shared/money'
import { withSaleSerials, type SoldDevice } from '@shared/serials'
import {
  buildReceiptDocument,
  centerText,
  leftRight,
  RECEIPT_WIDTH_COLS,
  renderReceiptHtml,
  type ReceiptDocument
} from '@shared/receipt'
import { formatStoreTime } from '@shared/storeTime'
import { changesBetween, type AuditLog } from '../audit/auditLog'
import { assertCan, forbidden, type Actor } from '../auth/access'
import type { ProductRepository } from '../catalog/productRepository'
import type { Database } from '../db/database'
import type { ModuleService } from '../modules/moduleService'
import type { SalesRepository } from '../sales/salesRepository'
import type { StoreRepository } from '../store/storeRepository'
import type { PrinterRepository } from './printerRepository'

export type PrintPageSize = InvoicePaperSize | { widthMm: number; heightMm: number }

export interface PrintHtmlOptions {
  printerName: string | null
  pageSize?: PrintPageSize | undefined
  margins?: 'none' | undefined
}

export interface PrinterAdapter {
  listPrinters(): Promise<PrinterDeviceInfo[]>
  printHtml(html: string, options: PrintHtmlOptions): Promise<void>
  printEscPos(
    bytes: Uint8Array,
    options: { printerName: string | null; fallbackHtml: string }
  ): Promise<void>
  /**
   * A4-14: asks where to save the page and writes it there as an A4 PDF. Returns the path, or
   * null when the person closed the window without saving. Left out by adapters that cannot.
   */
  savePdf?(
    html: string,
    options: { suggestedName: string; paperSize?: InvoicePaperSize }
  ): Promise<string | null>
}

/** A4-14: what to do with an A4 page: print it, or save it as a PDF with this file name. */
export interface A4Output {
  pdf?: boolean | undefined
  /** The file name to suggest, without ".pdf" (for example "Invoice INV000012"). */
  name: string
}

/** A file name that is safe on Windows, macOS and Linux. */
export function pdfFileName(name: string): string {
  // Characters a file name cannot hold on Windows or macOS, and control characters.
  const forbidden = new Set('\\/:*?"<>|')
  const cleaned = [...name]
    .map((char) => (forbidden.has(char) || char.charCodeAt(0) < 32 ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
  return `${cleaned === '' ? 'Document' : cleaned}.pdf`
}

/** Default in-memory/no-op adapter used when no OS window is attached (e.g. unit tests). */
export function createNoopPrinterAdapter(
  devices: PrinterDeviceInfo[] = [
    { name: 'System Default Printer', displayName: 'System Default Printer', isDefault: true }
  ]
): PrinterAdapter {
  return {
    async listPrinters() {
      return devices
    },
    async printHtml(_html, { printerName }) {
      if (printerName !== null && !devices.some((d) => d.name === printerName)) {
        throw new AppError(
          'NOT_FOUND',
          `Printer “${printerName}” is not available on this computer`
        )
      }
    },
    async printEscPos(_bytes, { printerName }) {
      if (printerName !== null && !devices.some((d) => d.name === printerName)) {
        throw new AppError(
          'NOT_FOUND',
          `Printer “${printerName}” is not available on this computer`
        )
      }
    }
  }
}

/** A device that came back on a return (A4-08). */
interface ReturnedDeviceRow {
  saleReturnItemId: number
  serialPrimary: string
  serialSecondary: string | null
  condition: 'sealed' | 'opened' | 'faulty'
}

export interface PrintingServiceDeps {
  db: Database
  printers: PrinterRepository
  sales: SalesRepository
  /** A4-05: the buyer's address and GSTIN for the A4 invoice, read when it is printed. */
  customers?: { find(customerId: number): CustomerSummary | null }
  /** A4-05: the return window printed on the A4 invoice. */
  returnPolicy?: { get(): ReturnPolicy }
  /** A4-07: the replacement bill of an exchange shows the credit for the goods that came back. */
  exchanges?: { findBySale(saleId: number): { saleReturnId: number } | null }
  /** A4-07, A4-08: saved returns, and who approved them, for exchanges and the credit note. */
  returns?: {
    get(saleReturnId: number): ReturnDetail | null
    approverOf(entityType: 'sale_return' | 'no_invoice_return', entityId: number): string | null
  }
  /** A4-08: returns taken without an invoice. */
  noInvoiceReturns?: { get(noInvoiceReturnId: number): NoInvoiceReturnDetail | null }
  /** M25-08: the devices sold on a sale, so the receipt can show them. */
  serials?: {
    forSale(saleId: number): SoldDevice[]
    /** A4-08: the devices that came back on a return. */
    forReturn?(saleReturnId: number): ReturnedDeviceRow[]
  }
  products: ProductRepository
  store: StoreRepository
  modules: ModuleService
  audit: AuditLog
  adapter?: PrinterAdapter
}

function readablePrinterConfig(config: PrinterConfig): Record<string, string> {
  return {
    printer: config.printerName ?? 'System default',
    paperWidth: `${config.paperWidthMm} mm`,
    mode: config.printMode === 'escpos' ? 'ESC/POS raw' : 'Windows driver',
    autoPrint: config.autoPrintReceipt ? 'yes' : 'no',
    cashDrawer: config.openCashDrawer ? 'yes' : 'no'
  }
}

function readableInvoicePrinterConfig(config: InvoicePrinterConfig): Record<string, string> {
  return {
    a4Enabled: config.enabled ? 'yes' : 'no',
    a4Printer: config.printerName ?? 'Not chosen',
    a4Paper: config.paperSize,
    a4Copies: String(config.copies ?? 1),
    a4Only: config.onlyPrinter ? 'yes' : 'no',
    a4AutoPrint: config.autoPrintAfterCheckout === 'invoice' ? 'yes' : 'no'
  }
}

/**
 * An A4 print always goes to a chosen printer. There is no "system default" for A4, so a
 * missing choice is refused instead of printing nowhere.
 */
export function requireInvoicePrinter(config: InvoicePrinterConfig): string {
  if (config.printerName === null) {
    throw new AppError('SETUP_REQUIRED', 'Choose the invoice printer first')
  }
  return config.printerName
}

function readableWeighConfig(config: WeighBarcodeSettings): Record<string, string> {
  return {
    enabled: config.enabled ? 'yes' : 'no',
    weightPrefix: config.weightPrefix,
    pricePrefix: config.pricePrefix
  }
}

function readableLabelFields(fields: LabelFields): string {
  const enabled: string[] = []
  if (fields.shopName) enabled.push('shop name')
  if (fields.price) enabled.push('price')
  if (fields.mrp) enabled.push('MRP')
  if (fields.sku) enabled.push('SKU')
  if (fields.packedDate) enabled.push('packed date')
  if (fields.location) enabled.push('location')
  return enabled.length > 0 ? enabled.join(', ') : 'none'
}

function readableLabelPrinterConfig(config: LabelPrinterConfig): Record<string, string> {
  const size = LABEL_SIZES.find((entry) => entry.id === config.sizeId)
  return {
    labelPrinter: config.printerName ?? 'Same as receipt printer',
    labelSize: size?.name ?? config.sizeId,
    labelFields: readableLabelFields(config.fields)
  }
}

/**
 * Receipt printing, label printing, printer configuration, and grocery scale
 * barcode settings (M13-02 to M13-05, M21-02 to M21-04, M24-02, M24-03).
 */
export class PrintingService {
  private readonly adapter: PrinterAdapter

  constructor(private readonly deps: PrintingServiceDeps) {
    this.adapter = deps.adapter ?? createNoopPrinterAdapter()
  }

  async listPrinters(actor: Actor): Promise<PrinterDeviceInfo[]> {
    assertCan(actor, 'settings.view')
    return this.adapter.listPrinters()
  }

  getPrinterConfig(_actor: Actor): PrinterConfig {
    return this.deps.printers.getPrinterConfig()
  }

  setPrinterConfig(actor: Actor, input: PrinterConfig): PrinterConfig {
    assertCan(actor, 'settings.edit')
    const { db, printers, audit } = this.deps
    return db.transaction(() => {
      const before = printers.getPrinterConfig()
      const saved = printers.setPrinterConfig(input)
      const changes = changesBetween(readablePrinterConfig(before), readablePrinterConfig(saved))
      if (changes) {
        audit.change({
          action: 'printer.updated',
          actor,
          entity: { type: 'business', id: 1 },
          details: { changes }
        })
      }
      return saved
    })
  }

  async testPrint(actor: Actor): Promise<PrintJobResult> {
    assertCan(actor, 'settings.edit')
    const config = this.deps.printers.getPrinterConfig()
    const profile = this.deps.store.get()
    const storeName = profile?.name ?? 'StorePro'
    const timeZone = profile?.timeZone ?? 'Asia/Kolkata'
    const cols = RECEIPT_WIDTH_COLS[config.paperWidthMm]
    const rule = '-'.repeat(cols)

    const lines: string[] = [
      ...centerText(storeName.toUpperCase(), cols),
      ...centerText('*** PRINTER TEST RECEIPT ***', cols),
      rule,
      ...leftRight('Paper width', `${config.paperWidthMm} mm (${cols} cols)`, cols),
      ...leftRight(
        'Print mode',
        config.printMode === 'escpos' ? 'ESC/POS raw' : 'Windows driver',
        cols
      ),
      ...leftRight('Printer', config.printerName ?? 'System default', cols),
      ...leftRight('Printed at', formatStoreTime(Date.now(), timeZone), cols),
      rule,
      '1234567890'.repeat(Math.ceil(cols / 10)).slice(0, cols),
      rule,
      ...centerText('Printer is ready for billing.', cols)
    ]

    const doc: ReceiptDocument = {
      paperWidthMm: config.paperWidthMm,
      columns: cols,
      isReprint: false,
      isVoided: false,
      storeName,
      storeAddressLines: [],
      storePhone: profile?.phone ?? '',
      storeEmail: profile?.email ?? null,
      taxRegistrationNumber: profile?.taxRegistrationNumber ?? null,
      receiptHeader: null,
      receiptFooter: null,
      invoiceNumber: 'TEST',
      completedAtText: formatStoreTime(Date.now(), timeZone),
      cashierName: actor.displayName,
      customerName: null,
      lines
    }

    return this.dispatchReceiptPrint(doc, config, false)
  }

  /** A4-02: the invoice printer setting, for every store. `settings.edit` to change it. */
  getInvoicePrinterConfig(_actor: Actor): InvoicePrinterConfig {
    return this.deps.printers.getInvoicePrinterConfig()
  }

  setInvoicePrinterConfig(actor: Actor, input: InvoicePrinterConfig): InvoicePrinterConfig {
    assertCan(actor, 'settings.edit')
    const { db, printers, audit } = this.deps
    return db.transaction(() => {
      const before = printers.getInvoicePrinterConfig()
      const saved = printers.setInvoicePrinterConfig(input)
      const changes = changesBetween(
        readableInvoicePrinterConfig(before),
        readableInvoicePrinterConfig(saved)
      )
      if (changes) {
        audit.change({
          action: 'printer.updated',
          actor,
          entity: { type: 'business', id: 1 },
          details: { changes }
        })
      }
      return saved
    })
  }

  getLabelPrinterConfig(actor: Actor): LabelPrinterConfig {
    assertCan(actor, 'product.view')
    return this.deps.printers.getLabelPrinterConfig()
  }

  setLabelPrinterConfig(actor: Actor, input: LabelPrinterConfig): LabelPrinterConfig {
    assertCan(actor, 'settings.edit')
    const { db, printers, audit } = this.deps
    return db.transaction(() => {
      const before = printers.getLabelPrinterConfig()
      const saved = printers.setLabelPrinterConfig(input)
      const changes = changesBetween(
        readableLabelPrinterConfig(before),
        readableLabelPrinterConfig(saved)
      )
      if (changes) {
        audit.change({
          action: 'printer.updated',
          actor,
          entity: { type: 'business', id: 1 },
          details: { changes }
        })
      }
      return saved
    })
  }

  /** A4-20: the terms and signature printed on A4 documents. */
  getA4Extras(_actor: Actor): A4ExtrasSettings {
    return this.deps.printers.getA4Extras()
  }

  /** Saves the terms and the signature. The picture itself is not written to the audit log. */
  setA4Extras(actor: Actor, input: A4ExtrasSettings): A4ExtrasSettings {
    assertCan(actor, 'settings.edit')
    const { db, printers, audit } = this.deps
    return db.transaction(() => {
      const before = printers.getA4Extras()
      const saved = printers.setA4Extras(input)
      const changes: Record<string, unknown> = {}
      for (const type of TERMS_TYPES) {
        if (before.terms[type] !== saved.terms[type]) {
          changes[`${TERMS_LABELS[type]} terms`] = saved.terms[type] === '' ? 'removed' : 'changed'
        }
      }
      if (before.signatoryTitle !== saved.signatoryTitle) {
        changes.signatoryTitle = { from: before.signatoryTitle, to: saved.signatoryTitle }
      }
      if (before.signatureImage !== saved.signatureImage) {
        changes.signatureImage =
          saved.signatureImage === null
            ? 'removed'
            : before.signatureImage === null
              ? 'set'
              : 'replaced'
      }
      if (Object.keys(changes).length > 0) {
        audit.change({
          action: 'printer.a4_extras_changed',
          actor,
          entity: { type: 'business', id: 1 },
          details: { changes }
        })
      }
      return saved
    })
  }

  /** Puts the shop's terms and signatory title on the built page of a kind of document. */
  withA4Extras(doc: InvoiceA4Document, type: TermsType): InvoiceA4Document {
    return applyA4Extras(doc, type, this.deps.printers.getA4Extras())
  }

  /** The shop's logo, printed on the bill and on A4 documents. Every store can have one. */
  getStoreLogo(_actor: Actor): StoreLogo {
    return { dataUrl: this.deps.printers.getStoreLogo() }
  }

  /** Saves or removes the logo. The picture itself is not written to the audit log. */
  setStoreLogo(actor: Actor, input: StoreLogo): StoreLogo {
    assertCan(actor, 'settings.edit')
    const { db, printers, audit } = this.deps
    return db.transaction(() => {
      const before = printers.getStoreLogo()
      printers.setStoreLogo(input.dataUrl)
      const saved = printers.getStoreLogo()
      if (before !== saved) {
        // The picture itself is never written to the log: only whether there is one.
        audit.change({
          action: 'printer.updated',
          actor,
          entity: { type: 'business', id: 1 },
          details: {
            changes: {
              a4Logo: {
                from: before === null ? 'none' : 'set',
                to: saved === null ? 'removed' : before === null ? 'set' : 'replaced'
              }
            }
          }
        })
      }
      return { dataUrl: saved }
    })
  }

  /** Prints a test page on the saved invoice printer. It does not need A4 invoices to be switched on yet. */
  async testInvoicePrint(actor: Actor): Promise<InvoicePrintJobResult> {
    assertCan(actor, 'settings.edit')
    const config = this.deps.printers.getInvoicePrinterConfig()
    const printerName = requireInvoicePrinter(config)
    const profile = this.deps.store.get()
    const html = renderA4TestPageHtml({
      paper: config.paperSize,
      storeName: profile?.name ?? 'StorePro',
      printerName,
      printedAtText: formatStoreTime(Date.now(), profile?.timeZone ?? 'Asia/Kolkata')
    })
    await this.adapter.printHtml(html, { printerName, pageSize: config.paperSize })
    return { printed: true, printerName, paperSize: config.paperSize }
  }

  /**
   * A4-05 and A4-18: how bills print right now. A4 only when A4 invoices are switched on and the
   * shop says the invoice printer is its only printer, in any store (Electronics or not). Every
   * other case keeps the thermal receipt, exactly as before.
   */
  resolveBillFormat(): 'receipt' | 'a4' {
    const config = this.deps.printers.getInvoicePrinterConfig()
    return config.enabled && config.onlyPrinter && config.printerName !== null ? 'a4' : 'receipt'
  }

  /**
   * A4-18: A4 documents are available when A4 invoices are switched on (Settings, Invoice printer
   * (A4)), in any store. A store with Electronics keeps what it had: it may preview and print A4
   * documents whether or not that switch is on. Other services call this before they print one.
   */
  assertA4Available(): void {
    if (this.deps.modules.isEnabled('electronics')) return
    if (this.deps.printers.getInvoicePrinterConfig().enabled) return
    throw new AppError(
      'CONFLICT',
      'A4 invoices are switched off. Turn them on in Settings, under Invoice printer (A4).'
    )
  }

  /** The A4 invoice of a sale as a page, for the preview frame. Nothing is printed. */
  previewInvoiceA4(actor: Actor, input: PreviewInvoiceInput): InvoicePreview {
    this.assertA4Available()
    if (!actor.permissions.has('sale.view') && !actor.permissions.has('sale.create')) {
      assertCan(actor, 'sale.view')
    }
    const { sale, doc, html } = this.buildSaleInvoice(input.saleId, Boolean(input.isReprint))
    return {
      saleId: sale.saleId,
      invoiceNumber: sale.invoiceNumber,
      isReprint: doc.isReprint,
      isVoided: doc.isVoided,
      document: doc,
      html
    }
  }

  /**
   * Prints the A4 invoice of a sale on the invoice printer. The sale is already saved, so a
   * printer that fails changes nothing. A reprint needs `sale.reprint` and is audited, like a
   * receipt reprint.
   */
  async printInvoiceA4(actor: Actor, input: PrintInvoiceInput): Promise<InvoicePrintJobResult> {
    // Saving a PDF needs no printer, so it works even when A4 printing is off.
    if (!input.pdf) this.assertA4Available()
    const isReprint = Boolean(input.isReprint)
    if (isReprint) {
      if (!actor.permissions.has('sale.reprint')) {
        throw forbidden('sale.reprint', true)
      }
    } else if (!actor.permissions.has('sale.create') && !actor.permissions.has('sale.view')) {
      assertCan(actor, 'sale.create')
    }

    const { sale, doc, html } = this.buildSaleInvoice(input.saleId, isReprint)
    const output = { pdf: input.pdf, name: `Invoice ${sale.invoiceNumber}` }

    // A4-17: a new invoice prints once for each copy the shop wants, each marked for who keeps
    // it. A reprint and a PDF are always one page, with no copy label.
    const labels =
      isReprint || input.pdf
        ? []
        : invoiceCopyLabels(this.deps.printers.getInvoicePrinterConfig().copies ?? 1)
    let result: InvoicePrintJobResult
    if (labels.length > 0) {
      result = await this.printA4Html(renderInvoiceA4Html(doc, labels[0]), output)
      for (const label of labels.slice(1)) {
        result = await this.printA4Html(renderInvoiceA4Html(doc, label), output)
      }
    } else {
      result = await this.printA4Html(html, output)
    }

    // A PDF the person did not save is not a copy; nothing is recorded.
    if (isReprint && result.printed) {
      this.deps.db.transaction(() => {
        this.deps.audit.change({
          action: 'sale.reprinted',
          actor,
          entity: { type: 'sale', id: sale.saleId },
          details: {
            invoiceNumber: sale.invoiceNumber,
            format: 'a4',
            ...(input.pdf ? { output: 'pdf' } : {})
          }
        })
      })
    }
    return result
  }

  /**
   * Sends one A4 page to the invoice printer. It refuses, with a plain message, when A4 invoices
   * are off or no printer is chosen: an A4 print never goes nowhere without saying so. Other A4
   * documents (return credit note, statements) print through this too.
   */
  async printA4Html(html: string, output?: A4Output): Promise<InvoicePrintJobResult> {
    const config = this.deps.printers.getInvoicePrinterConfig()
    // A PDF needs no printer, so it can be saved while A4 printing is switched off.
    if (!output?.pdf) {
      this.assertA4Available()
      if (!config.enabled) {
        throw new AppError('SETUP_REQUIRED', 'Switch on A4 invoices in Settings first')
      }
    }
    if (output?.pdf) {
      // A4-14: the same page, saved as a file the shop can email.
      if (!this.adapter.savePdf) {
        throw new AppError('INTERNAL', 'Saving as PDF is not available on this computer')
      }
      const savedTo = await this.adapter.savePdf(
        withSignatureImage(
          withStoreLogo(
            forPaperSize(html, config.paperSize),
            this.deps.printers.getStoreLogo(),
            config.paperSize
          ),
          this.deps.printers.getA4Extras().signatureImage
        ),
        {
          suggestedName: pdfFileName(output.name),
          paperSize: config.paperSize
        }
      )
      return {
        printed: savedTo !== null,
        printerName: 'Save as PDF',
        paperSize: config.paperSize,
        savedTo
      }
    }
    const printerName = requireInvoicePrinter(config)
    await this.adapter.printHtml(
      withSignatureImage(
        withStoreLogo(
          forPaperSize(html, config.paperSize),
          this.deps.printers.getStoreLogo(),
          config.paperSize
        ),
        this.deps.printers.getA4Extras().signatureImage
      ),
      {
        printerName,
        pageSize: config.paperSize
      }
    )
    return { printed: true, printerName, paperSize: config.paperSize }
  }

  previewReceipt(actor: Actor, input: PreviewReceiptInput): ReceiptPreview {
    if (!actor.permissions.has('sale.view') && !actor.permissions.has('sale.create')) {
      assertCan(actor, 'sale.view')
    }
    const { sale, doc, html } = this.buildSaleReceipt(input.saleId, Boolean(input.isReprint))
    return {
      saleId: sale.saleId,
      invoiceNumber: sale.invoiceNumber,
      paperWidthMm: doc.paperWidthMm,
      columns: doc.columns,
      isReprint: doc.isReprint,
      isVoided: doc.isVoided,
      lines: doc.lines,
      html
    }
  }

  async printReceipt(actor: Actor, input: PrintReceiptInput): Promise<PrintJobResult> {
    const isReprint = Boolean(input.isReprint)
    if (isReprint) {
      if (!actor.permissions.has('sale.reprint')) {
        throw forbidden('sale.reprint', true)
      }
    } else if (!actor.permissions.has('sale.create') && !actor.permissions.has('sale.view')) {
      assertCan(actor, 'sale.create')
    }

    const { sale, config, doc } = this.buildSaleReceipt(input.saleId, isReprint)
    const hasCashPayment = sale.payments.some((p) => p.kind === 'cash')
    const result = await this.dispatchReceiptPrint(
      doc,
      config,
      !isReprint && config.openCashDrawer && hasCashPayment
    )

    if (isReprint) {
      this.deps.db.transaction(() => {
        this.deps.audit.change({
          action: 'sale.reprinted',
          actor,
          entity: { type: 'sale', id: sale.saleId },
          details: {
            invoiceNumber: sale.invoiceNumber
          }
        })
      })
    }

    return result
  }

  previewLabels(actor: Actor, input: PrintLabelsInput): LabelPreview {
    assertCan(actor, 'product.view')
    const { built, sizeId } = this.buildLabelBatch(input)
    return {
      sizeId,
      labelCount: built.labelCount,
      pageCount: built.pageCount,
      warnings: built.warnings,
      first: built.first
    }
  }

  async printLabels(
    actor: Actor,
    input: PrintLabelsInput
  ): Promise<PrintJobResult & { labelCount: number }> {
    assertCan(actor, 'product.view')
    const { built, sizeId, labelConfig } = this.buildLabelBatch(input)
    const receiptConfig = this.deps.printers.getPrinterConfig()
    const printerName = labelConfig.printerName ?? receiptConfig.printerName
    if (printerName === null) {
      throw new AppError(
        'CONFLICT',
        'Choose a printer for labels first, in Settings under Label printer.'
      )
    }
    const size = LABEL_SIZES.find((entry) => entry.id === sizeId)
    const pageSize: PrintPageSize =
      size && size.sheet === null ? { widthMm: size.widthMm, heightMm: size.heightMm } : 'A4'
    await this.adapter.printHtml(built.html, {
      printerName,
      pageSize,
      margins: 'none'
    })
    return {
      printed: true,
      printerName,
      printMode: 'driver',
      paperWidthMm: receiptConfig.paperWidthMm,
      escPosByteLength: null,
      labelCount: built.labelCount
    }
  }

  getWeighBarcodeSettings(actor: Actor): WeighBarcodeSettings {
    assertCan(actor, 'product.view')
    return this.deps.printers.getWeighBarcodeSettings()
  }

  setWeighBarcodeSettings(actor: Actor, input: WeighBarcodeSettings): WeighBarcodeSettings {
    assertCan(actor, 'settings.edit')
    this.deps.modules.assertEnabled('grocery')
    const { db, printers, audit } = this.deps
    return db.transaction(() => {
      const before = printers.getWeighBarcodeSettings()
      const saved = printers.setWeighBarcodeSettings(input)
      const changes = changesBetween(readableWeighConfig(before), readableWeighConfig(saved))
      if (changes) {
        audit.change({
          action: 'weigh_barcode.updated',
          actor,
          entity: { type: 'business', id: 1 },
          details: { changes }
        })
      }
      return saved
    })
  }

  /**
   * Prints any receipt document on the configured printer, and reports the same
   * result as a sale receipt (M16-05: return receipts).
   */
  async printDocument(
    doc: ReceiptDocument,
    options: { openCashDrawer?: boolean } = {}
  ): Promise<PrintJobResult> {
    const config = this.deps.printers.getPrinterConfig()
    return this.dispatchReceiptPrint(doc, config, options.openCashDrawer === true)
  }

  /** The UPI payment link for what a sale left unpaid (credit), or null when the shop set no UPI id or nothing is due. */
  private upiLinkFor(sale: SaleDetail, storeName: string): string | null {
    const upiId = this.deps.printers.getA4Extras().upiId.trim()
    const due = sale.payments
      .filter((p) => p.kind === 'credit')
      .reduce((n, p) => n + p.amountMinor, 0)
    if (!isUpiId(upiId) || due <= 0) return null
    return upiPayLink(upiId, storeName, due, `Invoice ${sale.invoiceNumber}`)
  }

  private buildSaleReceipt(saleId: number, isReprint: boolean) {
    const found = this.deps.sales.get(saleId)
    if (!found) {
      throw new AppError('NOT_FOUND', 'That sale invoice could not be found')
    }
    const store = this.deps.store.get()
    if (!store) {
      throw new AppError('SETUP_REQUIRED', 'Set up the store before printing receipts')
    }
    const sale = withSaleSerials(found, this.deps.serials?.forSale(saleId) ?? [], store.timeZone)
    const config = this.deps.printers.getPrinterConfig()
    const doc = buildReceiptDocument(store, sale, {
      paperWidthMm: config.paperWidthMm,
      isReprint,
      upiLink: this.upiLinkFor(sale, store.name)
    })
    const html = renderReceiptHtml(doc, this.deps.printers.getStoreLogo())
    return { sale, config, doc, html }
  }

  /**
   * The buyer as the invoice shows them (A4-15): the details kept when the sale was made, so a
   * reprint matches the first print. A sale from before they were kept reads the customer's record
   * as it is now.
   */
  private buyerOf(saleId: number | null, customerId: number | null): InvoiceCustomer | null {
    const kept = saleId === null ? null : this.deps.sales.customerDetailsOf(saleId)
    if (kept) return kept
    const record = customerId === null ? null : (this.deps.customers?.find(customerId) ?? null)
    return record
      ? {
          name: record.name,
          phone: record.phone,
          address: record.address,
          taxRegistrationNumber: record.taxRegistrationNumber,
          shippingAddress: record.shippingAddress ?? null
        }
      : null
  }

  private buildSaleInvoice(saleId: number, isReprint: boolean) {
    const found = this.deps.sales.get(saleId)
    if (!found) {
      throw new AppError('NOT_FOUND', 'That sale invoice could not be found')
    }
    const store = this.deps.store.get()
    if (!store) {
      throw new AppError('SETUP_REQUIRED', 'Set up the store before printing invoices')
    }
    const sale = withSaleSerials(found, this.deps.serials?.forSale(saleId) ?? [], store.timeZone)
    const customer = this.buyerOf(sale.saleId, sale.customerId)
    const doc = this.withA4Extras(
      buildInvoiceA4(store, sale, customer, {
        isReprint,
        returnWindowDays: this.deps.returnPolicy?.get().windowDays ?? null,
        exchangeCredit: this.exchangeCreditOf(saleId)
      }),
      'invoice'
    )
    return { sale, doc, html: renderInvoiceA4Html(doc) }
  }

  /**
   * A4-08: the A4 credit note of a return, with the customer's address read now and the devices
   * that came back. Builds the page only: the caller decides whether it is a duplicate, checks
   * the permission, prints it with `printA4Html` and writes the audit entry.
   */
  buildCreditNoteA4(
    ref: { saleReturnId: number } | { noInvoiceReturnId: number },
    isReprint: boolean
  ): { doc: CreditNoteA4Document; html: string } {
    const store = this.deps.store.get()
    if (!store)
      throw new AppError('SETUP_REQUIRED', 'Set up the store before printing credit notes')
    const missing = new AppError('NOT_FOUND', 'That return no longer exists.')
    let source: CreditNoteSource
    let customerId: number | null
    let invoiceSaleId: number | null = null
    if ('saleReturnId' in ref) {
      const ret = this.deps.returns?.get(ref.saleReturnId)
      if (!ret) throw missing
      const sale = this.deps.sales.get(ret.saleId)
      const devices = this.deps.serials?.forReturn?.(ret.saleReturnId) ?? []
      customerId = sale?.customerId ?? null
      invoiceSaleId = ret.saleId
      source = {
        returnNumber: ret.returnNumber,
        invoiceNumber: ret.invoiceNumber,
        invoiceDate: sale?.completedAt ?? null,
        returnedAt: ret.returnedAt,
        processedByName: ret.processedByName,
        approvedByName: this.deps.returns?.approverOf('sale_return', ret.saleReturnId) ?? null,
        customerName: ret.customerName,
        reason: ret.reason,
        pricesIncludeTax: ret.pricesIncludeTax,
        placeOfSupplyCode: sale?.placeOfSupplyCode ?? null,
        lines: ret.lines.map((line) => ({
          description: line.description,
          quantityMilli: line.quantityMilli,
          unitCode: line.unitCode,
          unitPriceMinor: line.unitPriceMinor,
          taxMinor: line.taxMinor,
          creditMinor: line.creditMinor,
          goods: RETURN_DISPOSITION_LABELS[line.disposition],
          why: line.returnReasonName,
          devices: devices.filter((d) => d.saleReturnItemId === line.saleReturnItemId)
        })),
        creditMinor: ret.creditMinor,
        taxSummary: ret.taxSummary,
        refundDueMinor: ret.refundDueMinor,
        refunds: ret.refunds
      }
    } else {
      const found = this.deps.noInvoiceReturns?.get(ref.noInvoiceReturnId)
      if (!found) throw missing
      customerId = found.customerId
      source = {
        returnNumber: found.returnNumber,
        invoiceNumber: null,
        invoiceDate: null,
        returnedAt: found.returnedAt,
        processedByName: found.processedByName,
        approvedByName:
          this.deps.returns?.approverOf('no_invoice_return', found.noInvoiceReturnId) ?? null,
        customerName: found.customerName,
        reason: found.reason,
        pricesIncludeTax: false,
        lines: found.lines.map((line) => ({
          description: line.description,
          quantityMilli: line.quantityMilli,
          unitCode: line.unitCode,
          unitPriceMinor: line.catalogueUnitPriceMinor,
          taxMinor: null,
          creditMinor: line.creditMinor,
          goods: RETURN_DISPOSITION_LABELS[line.disposition],
          why: line.returnReasonName,
          devices: []
        })),
        creditMinor: found.refundDueMinor,
        taxSummary: [],
        refundDueMinor: found.refundDueMinor,
        refunds: found.refunds
      }
    }
    const customer = this.buyerOf(invoiceSaleId, customerId)
    const doc = buildCreditNoteA4(store, source, customer, { isReprint })
    return { doc, html: renderCreditNoteA4Html(doc) }
  }

  /** The credit note of the goods handed back, when this sale is the replacement bill of an exchange. */
  private exchangeCreditOf(saleId: number): { returnNumber: string; goodsMinor: number } | null {
    const link = this.deps.exchanges?.findBySale(saleId)
    const returned = link ? this.deps.returns?.get(link.saleReturnId) : null
    return returned
      ? { returnNumber: returned.returnNumber, goodsMinor: returned.refundDueMinor }
      : null
  }

  private buildLabelBatch(input: PrintLabelsInput) {
    const labelItems: LabelItem[] = input.items.map((entry) => {
      const variant = this.deps.products.findVariantForLabel(entry.variantId)
      if (!variant) {
        throw new AppError('NOT_FOUND', 'That product pack size could not be found')
      }
      return {
        productName: variant.productName,
        variantName: variant.variantName,
        sku: variant.sku,
        barcode: variant.barcode,
        unitCode: variant.unitCode,
        sellingPriceMinor: variant.sellingPriceMinor,
        mrpMinor: variant.mrpMinor,
        location: variant.location,
        copies: entry.copies
      }
    })

    const labelConfig = this.deps.printers.getLabelPrinterConfig()
    const sizeId = input.sizeId ?? labelConfig.sizeId
    const fields = input.fields ?? labelConfig.fields
    const store = this.deps.store.get()

    try {
      const built = buildLabels({
        items: labelItems,
        sizeId,
        fields,
        storeName: store?.name ?? 'StorePro',
        currency: store?.currency ?? DEFAULT_CURRENCY,
        packedDate: input.packedDate ?? null,
        startAt: input.startAt
      })
      return { built, sizeId, labelConfig }
    } catch (error) {
      if (error instanceof RangeError) {
        throw new AppError('VALIDATION_FAILED', error.message, [
          { path: 'items', message: error.message }
        ])
      }
      throw error
    }
  }

  private async dispatchReceiptPrint(
    doc: ReceiptDocument,
    config: PrinterConfig,
    openCashDrawer: boolean
  ): Promise<PrintJobResult> {
    const html = renderReceiptHtml(doc, this.deps.printers.getStoreLogo())
    if (config.printMode === 'escpos') {
      const bytes = encodeEscPosReceipt(doc, { openCashDrawer, cutPaper: true })
      await this.adapter.printEscPos(bytes, {
        printerName: config.printerName,
        fallbackHtml: html
      })
      return {
        printed: true,
        printerName: config.printerName,
        printMode: 'escpos',
        paperWidthMm: config.paperWidthMm,
        escPosByteLength: bytes.byteLength
      }
    }

    await this.adapter.printHtml(html, { printerName: config.printerName })
    return {
      printed: true,
      printerName: config.printerName,
      printMode: 'driver',
      paperWidthMm: config.paperWidthMm,
      escPosByteLength: null
    }
  }
}
