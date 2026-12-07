import type {
  ReturnPolicy,
  ReturnableSale,
  ReturnDetail,
  ReturnInput,
  ReturnListFilter,
  ReturnListPage,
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
  quoteReturn,
  RETURN_DISPOSITION_LABELS,
  returnWindowStatus,
  ReturnError,
  type ReturnLineRequest
} from '@shared/returns'
import { buildReturnReceiptDocument } from '@shared/returnReceipt'
import { changesBetween, summariseLines, type AuditLog } from '../audit/auditLog'
import { assertCan, forbidden, type Actor } from '../auth/access'
import { conflict, invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import type { PaymentRepository } from '../payments/paymentRepository'
import type { PrintingService } from '../printing/printingService'
import type { StoreRepository } from '../store/storeRepository'
import type { ReturnPolicyRepository } from './returnPolicyRepository'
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
  payments: PaymentRepository
  store: StoreRepository
  audit: AuditLog
  printing: PrintingService
  clock: Clock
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

  /** M16-01: find an invoice to return against, with what can still come back. */
  findSale(actor: Actor, { invoiceNumber }: { invoiceNumber: string }): ReturnableSale | null {
    assertCan(actor, 'sale.view')
    const saleId = this.deps.returns.findSaleId(invoiceNumber)
    if (saleId === null) return null
    const sale = this.deps.returns.getReturnableSale(saleId)
    return sale ? { ...sale, window: this.windowOf(sale.completedAt) } : null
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
      const sale = returns.getReturnableSale(input.saleId)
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
      for (const line of input.lines) {
        const key = `${line.saleItemId}:${line.disposition}`
        const existing = merged.get(key)
        merged.set(key, {
          ...line,
          quantityMilli: (existing?.quantityMilli ?? 0) + line.quantityMilli
        })
      }
      const requested = [...merged.values()]

      const facts = returns.loadFacts(input.saleId)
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
              credit: money(line.creditMinor)
            }))
          ),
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

  // ---- Internals -----------------------------------------------------------

  /** A receipt is a duplicate when one is asked for, or once the original's window has passed. */
  private isDuplicate(ret: ReturnDetail, asked: boolean): boolean {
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
      managerCanOverride: policy.managerCanOverride ? 'yes' : 'no'
    }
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
