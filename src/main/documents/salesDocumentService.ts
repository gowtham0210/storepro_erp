import type {
  SalesDocumentDetail,
  SalesDocumentFilter,
  SalesDocumentInput,
  SalesDocumentKind,
  SalesDocumentPage,
  SalesDocumentUpdate,
  DocumentA4Preview,
  InvoicePrintJobResult,
  OpenDocumentsReport,
  SaleDocumentLink,
  OrderAdvanceInput
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney } from '@shared/money'
import { formatQuantity } from '@shared/quantity'
import { businessDateOf, startOfBusinessDay } from '@shared/storeTime'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import { buildDocumentA4 } from '@shared/documentA4'
import { renderInvoiceA4Html, type InvoiceCustomer } from '@shared/invoiceA4'
import type { CreditService } from '../credit/creditService'
import type { CustomerRepository } from '../customers/customerRepository'
import type { PrintingService } from '../printing/printingService'
import type { InventoryService } from '../inventory/inventoryService'
import type { SaleDocumentHooks, SalesService } from '../sales/salesService'
import type { StoreRepository } from '../store/storeRepository'
import type { DocumentRecord, SalesDocumentRepository } from './salesDocumentRepository'

export interface SalesDocumentServiceDeps {
  db: Database
  documents: SalesDocumentRepository
  sales: SalesService
  /** For a challan, which takes stock out: is there enough? */
  inventory: InventoryService
  /** True for an item that tracks serial numbers (Electronics). A challan cannot carry one yet. */
  tracksSerials?: (variantId: number) => boolean
  /** For printing the A4 page. */
  printing?: PrintingService
  /** The customer's details, as they are now, for the page. */
  customers?: CustomerRepository
  store: StoreRepository
  audit: AuditLog
  clock: Clock
  /** Settles own stock on linked packs after a pre-link challan is changed or cancelled. */
  packs?: { settle(actor: Actor, variantIds: readonly number[]): void }
}

const PERMISSION = {
  estimate: 'quote.manage',
  sale_order: 'order.manage',
  delivery_challan: 'challan.manage'
} as const

const LABEL_TITLE: Record<SalesDocumentKind, string> = {
  estimate: 'Quotation',
  sale_order: 'Sale order',
  delivery_challan: 'Delivery challan'
}

const LABEL: Record<SalesDocumentKind, string> = {
  estimate: 'quotation',
  sale_order: 'sale order',
  delivery_challan: 'delivery challan'
}

/**
 * Quotations, sale orders and delivery challans (Phase C, M31). While one is open it can be changed;
 * a cancelled or finished one cannot. A quotation has no effect on stock or money. The lines are
 * priced the way a bill is, so the tax (CGST and SGST, or IGST) is the one the invoice will carry.
 */
export class SalesDocumentService implements SaleDocumentHooks {
  private credit: Pick<CreditService, 'recordRepayment'> | null = null

  constructor(private readonly deps: SalesDocumentServiceDeps) {}

  create(actor: Actor, input: SalesDocumentInput): SalesDocumentDetail {
    assertCan(actor, PERMISSION[input.kind])
    const { db, documents, audit } = this.deps
    const id = db.transaction(() => {
      const record = this.record(actor, input.kind, input)
      this.assertStock(input.kind, record, new Map())
      const created = documents.create(record)
      const saved = this.require(created)
      audit.change({
        action: `${input.kind}.created` as const,
        actor,
        entity: { type: 'sales_document', id: created },
        details: this.details(saved)
      })
      return created
    })
    return this.require(id)
  }

  update(actor: Actor, input: SalesDocumentUpdate): SalesDocumentDetail {
    const { db, documents, audit } = this.deps
    const head = this.head(input.salesDocumentId)
    assertCan(actor, PERMISSION[head.kind])
    db.transaction(() => {
      this.assertEditable(head, 'changed')
      const record = this.record(actor, head.kind, input)
      const activeAdvances = documents.advancesOf(input.salesDocumentId).filter((a) => !a.reversed)
      if (
        activeAdvances.length > 0 &&
        record.customerId !== this.require(input.salesDocumentId).customerId
      ) {
        const numbers = activeAdvances.map((a) => a.receiptNumber).join(', ')
        throw new AppError(
          'CONFLICT',
          `This sale order has an advance (${numbers}), so its customer can't be changed. Reverse the advance on the customer's account first.`
        )
      }
      const nextVariants = new Set(record.lines.map((l) => l.variantId))
      for (const linked of documents.linkedLines(input.salesDocumentId)) {
        if (!nextVariants.has(linked.variantId)) {
          const label = LABEL[head.kind]
          const numbers = linked.invoiceNumbers.join(', ')
          throw new AppError(
            'CONFLICT',
            `${linked.description} was on invoice ${numbers}, which was cancelled, so it can't be taken off this ${label}. Change its quantity, or cancel this ${label} and make a new one.`
          )
        }
      }
      const before = documents.quantitiesByVariant(input.salesDocumentId)
      this.assertStock(head.kind, record, before)
      documents.replace(input.salesDocumentId, record)
      // The old lines are gone: a box that left before it was linked is back on its own stock.
      if (head.kind === 'delivery_challan') this.deps.packs?.settle(actor, [...before.keys()])
      audit.change({
        action: `${head.kind}.updated` as const,
        actor,
        entity: { type: 'sales_document', id: input.salesDocumentId },
        details: this.details(this.require(input.salesDocumentId))
      })
    })
    return this.require(input.salesDocumentId)
  }

  cancel(actor: Actor, input: { salesDocumentId: number; reason: string }): SalesDocumentDetail {
    const { db, documents, audit } = this.deps
    const head = this.head(input.salesDocumentId)
    assertCan(actor, PERMISSION[head.kind])
    db.transaction(() => {
      if (head.status === 'cancelled') {
        throw new AppError('CONFLICT', `This ${LABEL[head.kind]} is already cancelled.`)
      }
      if (head.status === 'closed' || head.invoicedMilli > 0) {
        throw new AppError(
          'CONFLICT',
          `This ${LABEL[head.kind]} has been put on an invoice, so it cannot be cancelled.`
        )
      }
      documents.cancel(input.salesDocumentId, input.reason.trim())
      const saved = this.require(input.salesDocumentId)
      if (head.kind === 'delivery_challan') {
        this.deps.packs?.settle(
          actor,
          saved.lines.map((line) => line.variantId)
        )
      }
      audit.change({
        action: `${head.kind}.cancelled` as const,
        actor,
        entity: { type: 'sales_document', id: input.salesDocumentId },
        details: {
          ...this.details(saved),
          reason: input.reason.trim()
        }
      })
    })
    return this.require(input.salesDocumentId)
  }

  get(actor: Actor, salesDocumentId: number): SalesDocumentDetail {
    const found = this.require(salesDocumentId)
    assertCan(actor, PERMISSION[found.kind])
    return found
  }

  list(actor: Actor, filter: SalesDocumentFilter): SalesDocumentPage {
    assertCan(actor, PERMISSION[filter.kind])
    const timeZone = this.deps.store.get()?.timeZone ?? 'Asia/Kolkata'
    return this.deps.documents.list(
      filter,
      (date) => startOfBusinessDay(date, timeZone),
      businessDateOf(this.deps.clock.now(), timeZone)
    )
  }

  /**
   * The documents an invoice was made from, for the invoice screen. A person sees only the kinds they
   * may manage, so a cashier sees a quotation but not an order.
   */
  linksOfSale(actor: Actor, saleId: number): SaleDocumentLink[] {
    return this.deps.documents
      .linksOfSale(saleId)
      .filter((link) => actor.permissions.has(PERMISSION[link.kind]))
  }

  // ---- reports (M19-22) --------------------------------------------------------

  /**
   * The open and part-invoiced sale orders and delivery challans, how many are late, and what is
   * still to invoice item by item against what is in stock. Needs `report.view`.
   */
  openReport(actor: Actor): OpenDocumentsReport {
    assertCan(actor, 'report.view')
    const timeZone = this.deps.store.get()?.timeZone ?? 'Asia/Kolkata'
    const today = businessDateOf(this.deps.clock.now(), timeZone)
    const dayNumber = (date: string): number =>
      Math.floor(Date.parse(`${date}T00:00:00Z`) / 86_400_000)
    const items = this.deps.documents.openDocuments().map((r) => {
      const daysOverdue =
        r.dueOn !== null && r.dueOn < today ? dayNumber(today) - dayNumber(r.dueOn) : 0
      return {
        salesDocumentId: r.id,
        kind: r.kind,
        documentNumber: r.number,
        customerName: r.customer,
        issuedOn: businessDateOf(r.issuedAt, timeZone),
        dueOn: r.dueOn,
        daysOverdue,
        status: r.status,
        totalMinor: r.total,
        pendingLines: r.pendingLines,
        advanceMinor: r.advance
      }
    })
    const pending = this.deps.documents.pendingItems().map((r) => ({
      ...r,
      shortMilli:
        r.onHandMilli === null ? 0 : Math.max(0, r.orderedPendingMilli - Math.max(0, r.onHandMilli))
    }))
    return {
      asOf: today,
      items,
      pending,
      counts: {
        open: items.filter((r) => r.status === 'open').length,
        partial: items.filter((r) => r.status === 'partial').length,
        overdue: items.filter((r) => r.daysOverdue > 0).length
      }
    }
  }

  // ---- advance on a sale order (M31-03) --------------------------------------

  /** Late, because the credit service is built after this one. */
  bindCredit(credit: Pick<CreditService, 'recordRepayment'>): void {
    this.credit = credit
  }

  /**
   * Takes money from the customer for a sale order, before the goods go. It is recorded as a repayment
   * with nothing set against an invoice, so the customer's account holds the credit; paying an invoice
   * "On account" spends it. Needs `order.manage` and `credit.collect`.
   */
  recordAdvance(actor: Actor, input: OrderAdvanceInput): SalesDocumentDetail {
    const { db, documents, audit } = this.deps
    const head = this.head(input.salesDocumentId)
    assertCan(actor, PERMISSION[head.kind])
    assertCan(actor, 'credit.collect')
    if (head.kind !== 'sale_order') {
      throw new AppError('CONFLICT', 'An advance can be taken on a sale order only.')
    }
    if (!this.credit) throw new AppError('INTERNAL', 'Customer accounts are not available')
    const credit = this.credit
    db.transaction(() => {
      const found = this.require(input.salesDocumentId)
      if (found.status === 'cancelled' || found.status === 'closed') {
        throw new AppError(
          'CONFLICT',
          `This sale order is ${found.status === 'closed' ? 'fully invoiced' : 'cancelled'}, so an advance cannot be taken on it.`
        )
      }
      if (found.customerId === null) throw invalid('customerId', 'The order has no customer')
      // Taking the same form twice records it once.
      const today = businessDateOf(
        this.deps.clock.now(),
        this.deps.store.get()?.timeZone ?? 'Asia/Kolkata'
      )
      const result = credit.recordRepayment(actor, {
        requestKey: input.requestKey,
        customerId: found.customerId,
        amountMinor: input.amountMinor,
        paymentMethodId: input.paymentMethodId,
        receivedOn: today,
        reference: input.reference,
        note: input.note ?? `Advance for ${found.documentNumber}`,
        allocations: []
      })
      const receiptId = result.receipt.customerReceiptId
      const currency = this.deps.store.get()?.currency
      if (
        !documents.advancesOf(input.salesDocumentId).some((a) => a.customerReceiptId === receiptId)
      ) {
        documents.addAdvance(receiptId, input.salesDocumentId)
        audit.change({
          action: 'sale_order.advance_recorded',
          actor,
          entity: { type: 'sales_document', id: input.salesDocumentId },
          details: {
            number: found.documentNumber,
            customer: found.customerName ?? '',
            receipt: result.receipt.receiptNumber,
            ...(currency ? { amount: formatMoney(input.amountMinor, currency) } : {})
          }
        })
      }
    })
    return this.require(input.salesDocumentId)
  }

  // ---- printing (M31) ---------------------------------------------------------

  /** The A4 page of a document, to show before it is printed. Nothing is printed. */
  previewA4(actor: Actor, salesDocumentId: number): DocumentA4Preview {
    const found = this.get(actor, salesDocumentId)
    const { doc, html } = this.page(found)
    return { salesDocumentId, documentNumber: found.documentNumber, document: doc, html }
  }

  /**
   * Prints the A4 page on the invoice printer, or saves it as a PDF. Needs the same permission as
   * the document. A quotation's page is not a tax invoice, so it says so.
   */
  async printA4(
    actor: Actor,
    input: { salesDocumentId: number; pdf?: boolean | undefined }
  ): Promise<InvoicePrintJobResult> {
    const found = this.get(actor, input.salesDocumentId)
    const { printing } = this.deps
    if (!printing) throw new AppError('INTERNAL', 'Printing is not available')
    printing.assertA4Available()
    const { html } = this.page(found)
    return printing.printA4Html(html, {
      pdf: input.pdf,
      name: `${LABEL_TITLE[found.kind]} ${found.documentNumber}`
    })
  }

  private page(found: SalesDocumentDetail) {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before printing')
    const customer =
      found.customerId === null ? null : (this.deps.customers?.find(found.customerId) ?? null)
    const buyer: InvoiceCustomer | null = customer
      ? {
          name: customer.name,
          phone: customer.phone,
          address: customer.address,
          taxRegistrationNumber: customer.taxRegistrationNumber,
          shippingAddress: found.shippingAddress
        }
      : found.shippingAddress
        ? {
            name: found.customerName ?? '',
            phone: null,
            address: null,
            taxRegistrationNumber: null,
            shippingAddress: found.shippingAddress
          }
        : null
    const built = buildDocumentA4(store, found, buyer)
    const doc = this.deps.printing ? this.deps.printing.withA4Extras(built, found.kind) : built
    return { doc, html: renderInvoiceA4Html(doc) }
  }

  // ---- putting a document on an invoice (M31-05) ----------------------------

  checkInvoice(
    actor: Actor,
    lines: readonly {
      variantId: number
      quantityMilli: number
      documentItems?: { documentItemId: number; quantityMilli: number }[] | undefined
    }[],
    customerId: number | null
  ) {
    const { documents } = this.deps
    const used = new Set<number>()
    const links: {
      documentItemId: number
      lineIndex: number
      quantityMilli: number
      kind: SalesDocumentKind
      priceMinor: number
    }[] = []
    lines.forEach((line, index) => {
      const parts = line.documentItems ?? []
      const path = `lines.${index}.documentItems`
      const total = parts.reduce((sum, part) => sum + part.quantityMilli, 0)
      if (total > line.quantityMilli) {
        throw invalid(path, 'More is put on invoices from the documents than is on this bill line')
      }
      for (const part of parts) {
        const item = documents.itemForInvoice(part.documentItemId)
        if (!item) throw invalid(path, 'That quotation, order or challan line no longer exists')
        assertCan(actor, PERMISSION[item.kind])
        const label = `${LABEL[item.kind]} ${item.documentNumber}`
        if (item.status === 'cancelled') throw invalid(path, `${label} is cancelled`)
        if (item.customerId !== null && item.customerId !== customerId) {
          throw invalid(path, `${label} is for another customer. Choose that customer on the bill.`)
        }
        if (item.variantId !== line.variantId) throw invalid(path, `This line is not on ${label}`)
        if (used.has(part.documentItemId)) {
          throw invalid(path, `${label} is on this bill twice. Put each line on the bill once.`)
        }
        const left = item.quantityMilli - item.invoicedMilli
        if (part.quantityMilli > left) {
          throw invalid(
            path,
            left <= 0
              ? `All of this line of ${label} is already on an invoice`
              : `Only ${formatQuantity(left)} of this line of ${label} is left to invoice`
          )
        }
        used.add(part.documentItemId)
        links.push({
          documentItemId: part.documentItemId,
          lineIndex: index,
          quantityMilli: part.quantityMilli,
          kind: item.kind,
          priceMinor: item.unitPriceMinor
        })
      }
    })
    if (links.length === 0) return null
    return {
      // The goods of a challan are already out of stock.
      alreadyOutMilli: (lineIndex: number): number =>
        links
          .filter((l) => l.lineIndex === lineIndex && l.kind === 'delivery_challan')
          .reduce((sum, l) => sum + l.quantityMilli, 0),
      isAgreedPrice: (lineIndex: number, unitPriceMinor: number): boolean =>
        links.some((l) => l.lineIndex === lineIndex && l.priceMinor === unitPriceMinor),
      record: (recorder: Actor, saleId: number, saleItemIds: readonly number[]): void => {
        void saleId
        const touched = new Set<number>()
        for (const link of links) {
          const saleItemId = saleItemIds[link.lineIndex]
          if (saleItemId === undefined) throw new Error(`No sale line at ${link.lineIndex}`)
          documents.addLink(link.documentItemId, saleItemId, link.quantityMilli)
          const item = documents.itemForInvoice(link.documentItemId)
          if (item) touched.add(item.salesDocumentId)
        }
        for (const id of touched) {
          const status = documents.refreshStatus(id)
          const doc = this.require(id)
          this.deps.audit.change({
            action: `${doc.kind}.invoiced` as const,
            actor: recorder,
            entity: { type: 'sales_document', id },
            details: { ...this.details(doc), status }
          })
        }
      }
    }
  }

  afterVoid(actor: Actor, saleId: number): void {
    const { documents, audit } = this.deps
    for (const id of documents.documentsOfSale(saleId)) {
      const before = this.require(id)
      const status = documents.refreshStatus(id)
      if (status === before.status) continue
      const doc = this.require(id)
      audit.change({
        action: `${doc.kind}.reopened` as const,
        actor,
        entity: { type: 'sales_document', id },
        details: { ...this.details(doc), status }
      })
    }
  }

  // ---- internals -----------------------------------------------------------

  /**
   * A challan takes its goods out of stock when it is made, so there must be enough, and an item with
   * serial numbers cannot go on one yet. When a challan is changed, only what it adds is checked.
   */
  private assertStock(
    kind: SalesDocumentKind,
    record: DocumentRecord,
    alreadyOut: ReadonlyMap<number, number>
  ): void {
    if (kind !== 'delivery_challan') return
    const tracks = this.deps.tracksSerials
    record.lines.forEach((line, index) => {
      if (tracks?.(line.variantId)) {
        throw invalid(
          `lines.${index}.variantId`,
          `${line.description} has serial numbers. Make a bill for it instead; a delivery challan cannot carry devices yet.`
        )
      }
    })
    const needed = new Map<number, number>()
    for (const line of record.lines) {
      needed.set(line.variantId, (needed.get(line.variantId) ?? 0) + line.quantityMilli)
    }
    this.deps.inventory.assertOutflowAllowed(
      [...needed].map(([variantId, quantityMilli]) => ({
        variantId,
        quantityMilli: quantityMilli - (alreadyOut.get(variantId) ?? 0)
      }))
    )
  }

  private head(id: number) {
    const head = this.deps.documents.head(id)
    if (!head) throw new AppError('NOT_FOUND', 'That document no longer exists.')
    return head
  }

  private require(id: number): SalesDocumentDetail {
    const found = this.deps.documents.get(id)
    if (!found) throw new AppError('NOT_FOUND', 'That document no longer exists.')
    return found
  }

  private assertEditable(
    head: { kind: SalesDocumentKind; status: string; invoicedMilli: number },
    verb: string
  ): void {
    const label = LABEL[head.kind]
    if (head.status === 'cancelled') {
      throw new AppError('CONFLICT', `This ${label} is cancelled, so it cannot be ${verb}.`)
    }
    if (head.status !== 'open' || head.invoicedMilli > 0) {
      throw new AppError(
        'CONFLICT',
        `This ${label} has been put on an invoice, so it cannot be ${verb}.`
      )
    }
  }

  /** Checks the request and works out the lines, tax and place of supply. Saves nothing. */
  private record(
    actor: Actor,
    kind: SalesDocumentKind,
    input: Omit<SalesDocumentInput, 'kind'>
  ): DocumentRecord {
    const customerId = input.customerId ?? null
    if (kind !== 'estimate' && customerId === null) {
      throw invalid('customerId', `Choose the customer for this ${LABEL[kind]}`)
    }
    const seen = new Set<number>()
    input.lines.forEach((line, index) => {
      if (seen.has(line.variantId)) {
        throw invalid(
          `lines.${index}.variantId`,
          'Each item can be on a document once. Add to its quantity instead.'
        )
      }
      seen.add(line.variantId)
    })
    const dueOn = input.dueOn ?? null
    const today = businessDateOf(
      this.deps.clock.now(),
      this.deps.store.get()?.timeZone ?? 'Asia/Kolkata'
    )
    if (dueOn !== null && dueOn < today) {
      throw invalid(
        'dueOn',
        kind === 'estimate'
          ? "The valid-until date can't be in the past"
          : "The due date can't be in the past"
      )
    }
    const priced = this.deps.sales.priceForDocument({
      lines: input.lines,
      billDiscount: input.billDiscount ?? null,
      customerId,
      supply: input.supply ?? null
    })
    const { resolvedLines, rules, calculated, supply, customer } = priced
    return {
      kind,
      customerId,
      issuedAt: this.deps.clock.now(),
      dueOn,
      pricesIncludeTax: rules.pricesIncludeTax,
      placeOfSupplyCode: supply?.supply === 'inter' ? supply.placeOfSupplyCode : null,
      shippingAddress:
        (input.shippingAddress === undefined
          ? (customer?.shippingAddress ?? null)
          : input.shippingAddress
        )?.trim() || null,
      notes: input.notes?.trim() || null,
      roundOffMinor: calculated.roundOffMinor,
      createdByUserId: actor.userId,
      lines: calculated.lines.map((calc, index) => {
        const pair = resolvedLines[index]
        if (!pair) throw new Error(`Missing resolved line at index ${index}`)
        return {
          variantId: pair.snapshot.variantId,
          description: pair.snapshot.name,
          hsnCode: pair.snapshot.hsnCode,
          unitCode: pair.snapshot.unitCode,
          quantityMilli: pair.reqLine.quantityMilli,
          unitPriceMinor: pair.reqLine.unitPriceMinor,
          discountMinor: calc.discountMinor,
          taxableMinor: calc.taxableMinor,
          totalMinor: calc.totalMinor,
          taxes: calc.taxes
        }
      })
    }
  }

  private details(doc: SalesDocumentDetail): Record<string, unknown> {
    const currency = this.deps.store.get()?.currency
    return {
      number: doc.documentNumber,
      items: doc.lines.length,
      ...(currency ? { total: formatMoney(doc.grandTotalMinor, currency) } : {}),
      ...(doc.customerName ? { customer: doc.customerName } : {})
    }
  }
}
