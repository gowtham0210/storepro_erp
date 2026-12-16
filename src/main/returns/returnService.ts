import type {
  NoInvoiceReturnDetail,
  NoInvoiceReturnInput,
  NoInvoiceReturnListPage,
  ReturnPolicy,
  ReturnableSale,
  ReturnableSerial,
  ReturnDetail,
  ReturnInput,
  ReturnListFilter,
  ReturnListPage,
  CreditNoteInput,
  CreditNotePreview,
  CreditNotePrintInput,
  InvoicePrintJobResult,
  ReturnReceiptInput,
  ReturnReceiptPreview,
  ReturnReceiptPrintInput,
  PrintJobResult
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { DEFAULT_CURRENCY, formatMoney } from '@shared/money'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'
import { renderReceiptHtml } from '@shared/receipt'
import {
  catalogueReturnCredit,
  quoteReturn,
  RETURN_DISPOSITION_LABELS,
  returnWindowStatus,
  ReturnError,
  type ReturnDisposition,
  type ReturnLineRequest
} from '@shared/returns'
import { buildReturnReceiptDocument, type ReturnReceiptSource } from '@shared/returnReceipt'
import { changesBetween, summariseLines, type AuditLog } from '../audit/auditLog'
import { assertCan, forbidden, type Actor } from '../auth/access'
import { conflict, invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import type { PaymentRepository } from '../payments/paymentRepository'
import type { PrintingService } from '../printing/printingService'
import type { StoreRepository } from '../store/storeRepository'
import type { NoInvoiceReturnRepository } from './noInvoiceReturnRepository'
import type { ReturnPolicyRepository } from './returnPolicyRepository'
import type { ReturnReasonRepository } from './returnReasonRepository'
import type { TrackedGoodsGuard } from '../inventory/trackedGoodsGuard'
import type { ReturnRepository } from './returnRepository'

/**
 * An original return receipt can only be printed for this long after the return
 * is recorded (it is printed right then, at the counter). After that, printing
 * makes a marked duplicate, which needs `sale.reprint` or a manager's approval.
 */
export const ORIGINAL_RECEIPT_WINDOW_MS = 15 * 60_000

export interface ReturnServiceDeps {
  db: Database
  returns: ReturnRepository
  /** M16-08: the return window and who may override it. */
  policy: ReturnPolicyRepository
  /** M16-12: returns without an invoice. */
  noInvoice: NoInvoiceReturnRepository
  reasons: ReturnReasonRepository
  payments: PaymentRepository
  store: StoreRepository
  audit: AuditLog
  printing: PrintingService
  clock: Clock
  /** M25-13: devices with serial numbers come back by name. */
  serials?: ReturnSerialHooks
  /** Settles own stock on linked packs after a return against a pre-link sale. */
  packs?: { settle(actor: Actor, variantIds: readonly number[]): void }
}

/** What the Electronics module does for returns. */
export interface ReturnSerialHooks extends TrackedGoodsGuard {
  returnableDevices(saleId: number): Map<number, ReturnableSerial[]>
  planReturn(
    actor: Actor,
    saleId: number,
    lines: ReturnInput['lines']
  ): {
    record: (
      saleReturnId: number
    ) => { serial: string; condition: string; disposition: ReturnDisposition }[]
  } | null
}

/**
 * Customer returns and refunds (M16).
 *
 * A return is made against one invoice, for some or all of its lines, and is
 * one atomic record: the return, its lines (each with what happens to the
 * goods), the tax credited, and the refund payments. The same quantity can't
 * come back twice (checked here and by a database trigger), a voided invoice
 * can't be returned, and the original sale is never changed.
 *
 * Stock follows the disposition: goods marked `restock` go back into stock
 * through the ledger; `quarantine` and `write_off` do not. Taking a return
 * needs `return.create`, which cashiers don't hold: they ask a manager to
 * approve it at the counter.
 */
export class ReturnService {
  constructor(private readonly deps: ReturnServiceDeps) {}

  /** M16-08: the store's return policy. Anyone signed in who can see sales may read it. */
  getPolicy(actor: Actor): ReturnPolicy {
    assertCan(actor, 'sale.view')
    return this.deps.policy.get()
  }

  /** M16-08: change the return window or who may override it. Audited with what it was before. */
  setPolicy(actor: Actor, input: ReturnPolicy): ReturnPolicy {
    assertCan(actor, 'settings.edit')
    const { db, policy, audit } = this.deps
    return db.transaction(() => {
      const before = policy.get()
      const saved = policy.set(input)
      const changes = changesBetween(this.readablePolicy(before), this.readablePolicy(saved))
      if (changes) {
        audit.change({
          action: 'returns.policy_updated',
          actor,
          entity: { type: 'business', id: 1 },
          details: { changes }
        })
      }
      return saved
    })
  }

  /**
   * M16-13: what a return would refund, before anything is saved. The exchange uses it to work
   * out the difference against the replacement bill. Applies every rule `create` does.
   */
  quoteRefund(
    actor: Actor,
    input: Omit<ReturnInput, 'refunds'>
  ): { refundDueMinor: number; customerName: string | null } {
    assertCan(actor, 'return.create')
    const { quote, sale } = this.prepare(input)
    return { refundDueMinor: quote.refundDueMinor, customerName: sale.customerName }
  }

  /** The checks and the money part of a return: the window, returnable products and the quote. */
  private prepare(input: Omit<ReturnInput, 'refunds'>) {
    const sale = this.deps.returns.getReturnableSale(input.saleId)
    if (!sale) throw new AppError('NOT_FOUND', 'That invoice no longer exists.')
    if (sale.isVoided) {
      throw conflict(
        'saleId',
        `Invoice ${sale.invoiceNumber} was voided, so nothing can be returned against it.`
      )
    }

    // M16-09: the return window. Past it, a manager must accept the return, if the store allows that.
    const window = this.windowOf(sale.completedAt)
    if (window.expired) {
      const ago = `${window.daysSinceSale} days ago`
      if (!window.canOverride) {
        throw conflict(
          'saleId',
          `Invoice ${sale.invoiceNumber} was sold ${ago}. This store takes returns for ${window.windowDays} days after a sale, and doesn't accept later ones.`
        )
      }
      if (!input.acceptLate) {
        throw conflict(
          'acceptLate',
          `Invoice ${sale.invoiceNumber} was sold ${ago}, past the ${window.windowDays} day return window. A manager must accept this return.`
        )
      }
    }

    // One line per item and disposition: the same choice made twice is added together.
    const merged = new Map<string, ReturnLineRequest>()
    const reasonByKey = new Map<string, string | null>()
    input.lines.forEach((line, index) => {
      const key = `${line.saleItemId}:${line.disposition}`
      const existing = merged.get(key)
      const reason = this.checkedReason(line.returnReasonCode, `lines.${index}.returnReasonCode`)
      if (existing && reasonByKey.get(key) !== reason) {
        throw invalid(
          `lines.${index}.returnReasonCode`,
          'Give one reason for the same item and goods, or put them on separate lines.'
        )
      }
      reasonByKey.set(key, reason)
      merged.set(key, {
        saleItemId: line.saleItemId,
        disposition: line.disposition,
        quantityMilli: (existing?.quantityMilli ?? 0) + line.quantityMilli
      })
    })
    const requested = [...merged.values()]

    const facts = this.deps.returns.loadFacts(input.saleId)
    requested.forEach((line, index) => {
      const item = facts.find((f) => f.saleItemId === line.saleItemId)
      // M16-08/09: a product marked as not returnable is never taken back, whatever the window.
      if (item && !item.line.returnable) {
        throw invalid(
          `lines.${index}.saleItemId`,
          `${item.line.description} is marked as not returnable.`
        )
      }
      if (item && !item.line.allowsFraction && line.quantityMilli % QUANTITY_SCALE !== 0) {
        throw invalid(
          `lines.${index}.quantityMilli`,
          `${item.line.description} is sold in whole numbers`
        )
      }
    })

    let quote
    try {
      quote = quoteReturn(facts, requested, sale.pricesIncludeTax)
    } catch (error) {
      if (error instanceof ReturnError) {
        throw invalid(
          error.line === null ? 'lines' : `lines.${error.line}.quantityMilli`,
          error.message
        )
      }
      throw error
    }

    return {
      sale,
      window,
      facts,
      quote: {
        ...quote,
        lines: quote.lines.map((line) => ({
          ...line,
          returnReasonCode: reasonByKey.get(`${line.saleItemId}:${line.disposition}`) ?? null
        }))
      }
    }
  }

  /** M16-14: a reason given on a line must be one of the store's active reasons. */
  private checkedReason(code: string | null | undefined, path: string): string | null {
    if (code === null || code === undefined) return null
    const reason = this.deps.reasons.find(code)
    if (!reason) throw invalid(path, 'That reason does not exist')
    if (!reason.active) throw invalid(path, `The reason “${reason.name}” has been archived`)
    return reason.returnReasonCode
  }

  /** M16-01: find an invoice to return against, with what can still come back. */
  findSale(actor: Actor, { invoiceNumber }: { invoiceNumber: string }): ReturnableSale | null {
    assertCan(actor, 'sale.view')
    const saleId = this.deps.returns.findSaleId(invoiceNumber)
    if (saleId === null) return null
    const sale = this.deps.returns.getReturnableSale(saleId)
    if (!sale) return null
    const devices = this.deps.serials?.returnableDevices(saleId)
    return {
      ...sale,
      lines: devices
        ? sale.lines.map((line) => {
            const own = devices.get(line.saleItemId)
            return own ? { ...line, serials: own } : line
          })
        : sale.lines,
      window: this.windowOf(sale.completedAt)
    }
  }

  list(actor: Actor, filter: ReturnListFilter = {}): ReturnListPage {
    assertCan(actor, 'sale.view')
    return this.deps.returns.list(filter)
  }

  get(actor: Actor, { saleReturnId }: { saleReturnId: number }): ReturnDetail {
    assertCan(actor, 'sale.view')
    return this.require(saleReturnId)
  }

  /** M16-02 to M16-04, M16-06: record the return, its refunds and its audit entry together. */
  create(actor: Actor, input: ReturnInput): ReturnDetail {
    assertCan(actor, 'return.create')
    const { db, returns, payments, audit } = this.deps
    const saleReturnId = db.transaction(() => {
      const { sale, window, facts, quote } = this.prepare(input)
      const devicePlan = this.deps.serials?.planReturn(actor, input.saleId, input.lines) ?? null

      // M17-12: on a credit sale, the refund goes back on the customer's account
      // first, up to what is still owed on this invoice. M16-10: any more of it
      // may also go on the account as store credit, held in the customer's favour.
      // Whatever goes to the account is one `credit` refund; the rest is money.
      const toAccountMinor = Math.min(quote.refundDueMinor, sale.onAccountOwedMinor)
      const money = (minor: number): string => formatMoney(minor, this.currency())
      const customer = sale.customerName ?? 'the customer'
      let accountMinor = 0
      const refunds = input.refunds.map((refund, index) => {
        const method = payments.findMethod(refund.paymentMethodId, { includeCredit: true })
        if (!method) {
          throw invalid(`refunds.${index}.paymentMethodId`, 'That payment method does not exist')
        }
        if (method.kind === 'credit') {
          if (sale.customerName === null) {
            throw invalid(
              `refunds.${index}.paymentMethodId`,
              'Store credit needs a customer on the invoice. Pay this refund back in money.'
            )
          }
          accountMinor += refund.amountMinor
        }
        if (!method.active) {
          throw invalid(
            `refunds.${index}.paymentMethodId`,
            `Payment method “${method.name}” is archived`
          )
        }
        return {
          paymentMethodId: refund.paymentMethodId,
          amountMinor: refund.amountMinor,
          reference: refund.reference ?? null,
          methodName: method.name,
          kind: method.kind
        }
      })
      // What the invoice still owes comes off first; anything above that is store credit.
      if (accountMinor < toAccountMinor) {
        throw invalid(
          'refunds',
          `${money(toAccountMinor)} of this refund must first go back on ${customer}’s account, which still owes it on this invoice.`
        )
      }
      const refundedMinor = refunds.reduce((sum, refund) => sum + refund.amountMinor, 0)
      if (refundedMinor !== quote.refundDueMinor) {
        throw invalid(
          'refunds',
          quote.refundDueMinor === 0
            ? 'Nothing is due back on this return, so no refund can be recorded.'
            : `The refunds add up to ${money(refundedMinor)}, but ${money(quote.refundDueMinor)} is due back to the customer.`
        )
      }

      const created = returns.create({
        saleId: input.saleId,
        userId: actor.userId,
        reason: input.reason,
        lines: quote.lines,
        refunds
      })
      const devices = devicePlan?.record(created) ?? []
      this.deps.packs?.settle(
        actor,
        quote.lines
          .filter((line) => line.disposition === 'restock')
          .map((line) => facts.find((f) => f.saleItemId === line.saleItemId)?.line.variantId)
          .filter((id): id is number => id !== undefined)
      )
      const saved = this.require(created)
      audit.change({
        action: 'return.created',
        actor,
        entity: { type: 'sale_return', id: created },
        details: {
          returnNumber: saved.returnNumber,
          invoiceNumber: saved.invoiceNumber,
          ...(saved.customerName ? { customer: saved.customerName } : {}),
          ...summariseLines(
            saved.lines.map((line) => ({
              item: line.description,
              quantity: `${formatQuantity(line.quantityMilli)} ${line.unitCode}`,
              goods: RETURN_DISPOSITION_LABELS[line.disposition],
              ...(line.returnReasonName ? { why: line.returnReasonName } : {}),
              credit: money(line.creditMinor)
            }))
          ),
          ...(devices.length > 0
            ? {
                devices: {
                  count: devices.length,
                  list: devices
                    .slice(0, 15)
                    .map(
                      (d) =>
                        `${d.serial} (${d.condition}, ${RETURN_DISPOSITION_LABELS[d.disposition]})`
                    )
                }
              }
            : {}),
          refundDue: money(saved.refundDueMinor),
          refunds: saved.refunds.map((refund) => ({
            method: refund.methodName,
            amount: money(refund.amountMinor),
            ...(refund.reference ? { reference: refund.reference } : {})
          })),
          ...(saved.reason ? { reason: saved.reason } : {}),
          ...(window.expired
            ? {
                lateReturn: {
                  daysSinceSale: window.daysSinceSale,
                  windowDays: window.windowDays,
                  acceptedBy: actor.override?.approvedBy.displayName ?? actor.displayName
                }
              }
            : {})
        }
      })
      return created
    })
    return this.require(saleReturnId)
  }

  // ---- Returns without an invoice (M16-12) ---------------------------------

  listNoInvoice(actor: Actor, filter: ReturnListFilter = {}): NoInvoiceReturnListPage {
    assertCan(actor, 'sale.view')
    return this.deps.noInvoice.list(filter)
  }

  getNoInvoice(actor: Actor, { noInvoiceReturnId }: { noInvoiceReturnId: number }) {
    assertCan(actor, 'sale.view')
    return this.requireNoInvoice(noInvoiceReturnId)
  }

  /**
   * Take goods back with no invoice. Off until the owner sets a limit; needs
   * `return.noinvoice` (managers and administrators; a cashier asks a manager
   * to approve). A reason is required, each product must be one that can be
   * returned, and the total refunded can't pass the limit. What is credited is
   * the catalogue price times the quantity, or an amount entered instead. No
   * tax is recorded. Saved with its refunds and audit entry in one transaction.
   */
  createNoInvoice(actor: Actor, input: NoInvoiceReturnInput): NoInvoiceReturnDetail {
    assertCan(actor, 'return.noinvoice')
    const { db, noInvoice, payments, audit } = this.deps
    const id = db.transaction(() => {
      this.deps.serials?.refuse(
        input.lines.map((line) => line.variantId),
        'no_invoice_return'
      )
      const limit = this.deps.policy.get().noInvoiceLimitMinor
      const money = (minor: number): string => formatMoney(minor, this.currency())
      if (limit === null) {
        throw conflict(
          'lines',
          'Returns without an invoice are switched off. The owner sets a limit in Settings → Returns to turn them on.'
        )
      }

      let customerName: string | null = null
      if (input.customerId !== null) {
        const customer = noInvoice.findCustomer(input.customerId)
        if (!customer) throw invalid('customerId', 'That customer no longer exists')
        if (!customer.active) throw invalid('customerId', `${customer.name} is archived`)
        customerName = customer.name
      }

      // One line per product and disposition: the same choice made twice is added together.
      const merged = new Map<string, NoInvoiceReturnInput['lines'][number]>()
      input.lines.forEach((line, index) => {
        const key = `${line.variantId}:${line.disposition}`
        const existing = merged.get(key)
        const reason = this.checkedReason(line.returnReasonCode, `lines.${index}.returnReasonCode`)
        if (existing && (existing.returnReasonCode ?? null) !== reason) {
          throw invalid(
            `lines.${index}.returnReasonCode`,
            'Give one reason for the same product and goods, or put them on separate lines.'
          )
        }
        merged.set(key, {
          ...line,
          returnReasonCode: reason,
          quantityMilli: (existing?.quantityMilli ?? 0) + line.quantityMilli,
          creditMinor: (existing?.creditMinor ?? 0) + line.creditMinor
        })
      })
      const lines = [...merged.values()].map((line, index) => {
        const variant = noInvoice.findVariant(line.variantId)
        if (!variant) throw invalid(`lines.${index}.variantId`, 'That product no longer exists')
        if (!variant.returnable) {
          throw invalid(
            `lines.${index}.variantId`,
            `${variant.description} is marked as not returnable.`
          )
        }
        if (!variant.allowsFraction && line.quantityMilli % QUANTITY_SCALE !== 0) {
          throw invalid(
            `lines.${index}.quantityMilli`,
            `${variant.description} is sold in whole numbers`
          )
        }
        return {
          variantId: variant.variantId,
          description: variant.description,
          unitCode: variant.unitCode,
          disposition: line.disposition,
          quantityMilli: line.quantityMilli,
          catalogueUnitPriceMinor: variant.sellingPriceMinor,
          creditMinor: line.creditMinor,
          returnReasonCode: line.returnReasonCode ?? null
        }
      })

      const dueMinor = lines.reduce((sum, line) => sum + line.creditMinor, 0)
      if (dueMinor > limit) {
        throw conflict(
          'lines',
          `This return is worth ${money(dueMinor)}, over the ${money(limit)} limit for returns without an invoice.`
        )
      }

      const refunds = input.refunds.map((refund, index) => {
        const method = payments.findMethod(refund.paymentMethodId, { includeCredit: true })
        if (!method) {
          throw invalid(`refunds.${index}.paymentMethodId`, 'That payment method does not exist')
        }
        if (!method.active) {
          throw invalid(
            `refunds.${index}.paymentMethodId`,
            `Payment method “${method.name}” is archived`
          )
        }
        if (method.kind === 'credit' && input.customerId === null) {
          throw invalid(
            `refunds.${index}.paymentMethodId`,
            'Store credit needs a customer. Choose the customer, or pay this refund back in money.'
          )
        }
        return {
          paymentMethodId: refund.paymentMethodId,
          amountMinor: refund.amountMinor,
          reference: refund.reference ?? null
        }
      })
      const refundedMinor = refunds.reduce((sum, refund) => sum + refund.amountMinor, 0)
      if (refundedMinor !== dueMinor) {
        throw invalid(
          'refunds',
          `The refunds add up to ${money(refundedMinor)}, but ${money(dueMinor)} is due back to the customer.`
        )
      }

      const created = noInvoice.create({
        customerId: input.customerId,
        userId: actor.userId,
        reason: input.reason,
        lines,
        refunds
      })
      const saved = this.requireNoInvoice(created)
      audit.change({
        action: 'return.created_no_invoice',
        actor,
        entity: { type: 'no_invoice_return', id: created },
        details: {
          returnNumber: saved.returnNumber,
          ...(customerName ? { customer: customerName } : {}),
          ...summariseLines(
            saved.lines.map((line) => ({
              item: line.description,
              quantity: `${formatQuantity(line.quantityMilli)} ${line.unitCode}`,
              goods: RETURN_DISPOSITION_LABELS[line.disposition],
              ...(line.returnReasonName ? { why: line.returnReasonName } : {}),
              credit: money(line.creditMinor),
              ...(line.priceEntered
                ? {
                    catalogueCredit: money(
                      catalogueReturnCredit(line.quantityMilli, line.catalogueUnitPriceMinor)
                    )
                  }
                : {})
            }))
          ),
          refundDue: money(saved.refundDueMinor),
          refunds: saved.refunds.map((refund) => ({
            method: refund.methodName,
            amount: money(refund.amountMinor),
            ...(refund.reference ? { reference: refund.reference } : {})
          })),
          limit: money(limit),
          reason: saved.reason
        }
      })
      return created
    })
    return this.requireNoInvoice(id)
  }

  /** Print the receipt of a return without an invoice; a duplicate follows the same rules as other returns. */
  async printNoInvoiceReceipt(
    actor: Actor,
    input: { noInvoiceReturnId: number; isReprint?: boolean | undefined }
  ) {
    const found = this.requireNoInvoice(input.noInvoiceReturnId)
    const isReprint =
      Boolean(input.isReprint) ||
      this.deps.clock.now() - found.returnedAt > ORIGINAL_RECEIPT_WINDOW_MS
    if (isReprint) {
      if (!actor.permissions.has('sale.reprint')) throw forbidden('sale.reprint', true)
    } else {
      assertCan(actor, 'sale.view')
    }
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before printing receipts')
    const config = this.deps.printing.getPrinterConfig(actor)
    const doc = buildReturnReceiptDocument(store, this.noInvoiceReceiptSource(found), {
      paperWidthMm: config.paperWidthMm,
      isReprint
    })
    const refundedInCash = found.refunds.some((refund) => refund.kind === 'cash')
    const result = await this.deps.printing.printDocument(doc, {
      openCashDrawer: !isReprint && config.openCashDrawer && refundedInCash
    })
    const entry = {
      actor,
      entity: { type: 'no_invoice_return', id: found.noInvoiceReturnId },
      details: { returnNumber: found.returnNumber }
    }
    if (isReprint) {
      this.deps.db.transaction(() =>
        this.deps.audit.change({ action: 'return.reprinted', ...entry })
      )
    } else {
      this.deps.audit.event({ action: 'return.printed', ...entry })
    }
    return result
  }

  private noInvoiceReceiptSource(found: NoInvoiceReturnDetail): ReturnReceiptSource {
    return {
      returnNumber: found.returnNumber,
      invoiceNumber: null,
      returnedAt: found.returnedAt,
      processedByName: found.processedByName,
      customerName: found.customerName,
      reason: found.reason,
      pricesIncludeTax: false,
      lines: found.lines.map((line) => ({
        description: line.description,
        quantityMilli: line.quantityMilli,
        unitCode: line.unitCode,
        unitPriceMinor: line.catalogueUnitPriceMinor,
        creditMinor: line.creditMinor
      })),
      creditMinor: found.refundDueMinor,
      taxSummary: [],
      refundDueMinor: found.refundDueMinor,
      refunds: found.refunds
    }
  }

  private requireNoInvoice(noInvoiceReturnId: number): NoInvoiceReturnDetail {
    const found = this.deps.noInvoice.get(noInvoiceReturnId)
    if (!found) throw new AppError('NOT_FOUND', 'That return no longer exists.')
    return found
  }

  // ---- Receipts (M16-05) ---------------------------------------------------

  previewReceipt(actor: Actor, input: ReturnReceiptInput): ReturnReceiptPreview {
    assertCan(actor, 'sale.view')
    const found = this.require(input.saleReturnId)
    const { ret, doc } = this.buildReceipt(
      actor,
      found,
      this.isDuplicate(found, Boolean(input.isReprint))
    )
    return {
      saleReturnId: ret.saleReturnId,
      returnNumber: ret.returnNumber,
      paperWidthMm: doc.paperWidthMm,
      columns: doc.columns,
      isReprint: doc.isReprint,
      lines: doc.lines,
      html: renderReceiptHtml(doc)
    }
  }

  /**
   * Print the return receipt. Printing never changes the return, and a failed
   * print leaves it saved. A duplicate (asked for, or any print after the first
   * few minutes) needs `sale.reprint`, which a manager can approve, and is
   * audited as a reprint. An original print is audited too, so repeats show.
   */
  async printReceipt(actor: Actor, input: ReturnReceiptPrintInput): Promise<PrintJobResult> {
    const found = this.require(input.saleReturnId)
    const isReprint = this.isDuplicate(found, Boolean(input.isReprint))
    if (isReprint) {
      if (!actor.permissions.has('sale.reprint')) throw forbidden('sale.reprint', true)
    } else {
      assertCan(actor, 'sale.view')
    }
    const { ret, doc, config } = this.buildReceipt(actor, found, isReprint)
    const refundedInCash = ret.refunds.some((refund) => refund.kind === 'cash')
    const result = await this.deps.printing.printDocument(doc, {
      openCashDrawer: !isReprint && config.openCashDrawer && refundedInCash
    })
    const entry = {
      actor,
      entity: { type: 'sale_return', id: ret.saleReturnId },
      details: { returnNumber: ret.returnNumber, invoiceNumber: ret.invoiceNumber }
    }
    if (isReprint) {
      this.deps.db.transaction(() =>
        this.deps.audit.change({ action: 'return.reprinted', ...entry })
      )
    } else {
      this.deps.audit.event({ action: 'return.printed', ...entry })
    }
    return result
  }

  // ---- A4 credit note (A4-08) ----------------------------------------------

  /** The A4 credit note as a page, for the preview. Nothing is printed. */
  previewCreditNoteA4(actor: Actor, input: CreditNoteInput): CreditNotePreview {
    this.deps.printing.assertA4Available()
    assertCan(actor, 'sale.view')
    const { ref, returnedAt } = this.creditNoteTarget(input)
    const { doc, html } = this.deps.printing.buildCreditNoteA4(
      ref,
      this.isDuplicate({ returnedAt }, Boolean(input.isReprint))
    )
    return { returnNumber: doc.creditNoteNumber, isReprint: doc.isReprint, document: doc, html }
  }

  /**
   * Print the A4 credit note on the invoice printer. The same rules as the receipt: printing
   * never changes the return, a duplicate (asked for, or after the first few minutes) needs
   * `sale.reprint`, and every print is audited, now with the format `a4`.
   */
  async printCreditNoteA4(
    actor: Actor,
    input: CreditNotePrintInput
  ): Promise<InvoicePrintJobResult> {
    this.deps.printing.assertA4Available()
    const { ref, returnedAt, returnNumber, entity, invoiceNumber } = this.creditNoteTarget(input)
    const isReprint = this.isDuplicate({ returnedAt }, Boolean(input.isReprint))
    if (isReprint) {
      if (!actor.permissions.has('sale.reprint')) throw forbidden('sale.reprint', true)
    } else {
      assertCan(actor, 'sale.view')
    }
    const { html } = this.deps.printing.buildCreditNoteA4(ref, isReprint)
    const result = await this.deps.printing.printA4Html(html, {
      pdf: input.pdf,
      name: `Credit note ${returnNumber}`
    })
    // A PDF the person did not save is not a copy; nothing is recorded.
    if (!result.printed) return result
    const entry = {
      actor,
      entity,
      details: {
        returnNumber,
        ...(invoiceNumber === null ? {} : { invoiceNumber }),
        format: 'a4',
        ...(input.pdf ? { output: 'pdf' } : {})
      }
    }
    if (isReprint) {
      this.deps.db.transaction(() =>
        this.deps.audit.change({ action: 'return.reprinted', ...entry })
      )
    } else {
      this.deps.audit.event({ action: 'return.printed', ...entry })
    }
    return result
  }

  /** The return a credit note is asked for: on an invoice, or without one. */
  private creditNoteTarget(input: CreditNoteInput) {
    if ((input.saleReturnId === undefined) === (input.noInvoiceReturnId === undefined)) {
      throw invalid('saleReturnId', 'Name one return: either on an invoice or without an invoice')
    }
    if (input.saleReturnId !== undefined) {
      const found = this.require(input.saleReturnId)
      return {
        ref: { saleReturnId: found.saleReturnId },
        returnedAt: found.returnedAt,
        returnNumber: found.returnNumber,
        invoiceNumber: found.invoiceNumber as string | null,
        entity: { type: 'sale_return', id: found.saleReturnId }
      }
    }
    const found = this.requireNoInvoice(input.noInvoiceReturnId as number)
    return {
      ref: { noInvoiceReturnId: found.noInvoiceReturnId },
      returnedAt: found.returnedAt,
      returnNumber: found.returnNumber,
      invoiceNumber: null as string | null,
      entity: { type: 'no_invoice_return', id: found.noInvoiceReturnId }
    }
  }

  // ---- Internals -----------------------------------------------------------

  /** A receipt is a duplicate when one is asked for, or once the original's window has passed. */
  private isDuplicate(ret: { returnedAt: number }, asked: boolean): boolean {
    return asked || this.deps.clock.now() - ret.returnedAt > ORIGINAL_RECEIPT_WINDOW_MS
  }

  private buildReceipt(actor: Actor, ret: ReturnDetail, isReprint: boolean) {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before printing receipts')
    const config = this.deps.printing.getPrinterConfig(actor)
    const doc = buildReturnReceiptDocument(store, ret, {
      paperWidthMm: config.paperWidthMm,
      isReprint
    })
    return { ret, doc, config }
  }

  private windowOf(soldAt: number) {
    const policy = this.deps.policy.get()
    return returnWindowStatus({
      soldAt,
      now: this.deps.clock.now(),
      timeZone: this.deps.store.get()?.timeZone ?? 'Asia/Kolkata',
      windowDays: policy.windowDays,
      managerCanOverride: policy.managerCanOverride
    })
  }

  private readablePolicy(policy: ReturnPolicy): Record<string, string> {
    return {
      returnWindow: policy.windowDays === null ? 'no limit' : `${policy.windowDays} days`,
      managerCanOverride: policy.managerCanOverride ? 'yes' : 'no',
      noInvoiceLimit:
        policy.noInvoiceLimitMinor === null ? 'off' : this.money(policy.noInvoiceLimitMinor)
    }
  }

  private money(minor: number): string {
    return formatMoney(minor, this.currency())
  }

  private currency() {
    return this.deps.store.get()?.currency ?? DEFAULT_CURRENCY
  }

  private require(saleReturnId: number): ReturnDetail {
    const found = this.deps.returns.get(saleReturnId)
    if (!found) throw new AppError('NOT_FOUND', 'That return no longer exists.')
    return found
  }
}
