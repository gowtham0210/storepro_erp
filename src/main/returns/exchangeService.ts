import type {
  CheckoutPaymentInput,
  ExchangeDetail,
  ExchangeInput,
  ExchangeLink,
  ReturnRefundInput
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { DEFAULT_CURRENCY, formatMoney } from '@shared/money'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { PaymentRepository } from '../payments/paymentRepository'
import type { SalesService } from '../sales/salesService'
import type { StoreRepository } from '../store/storeRepository'
import type { ExchangeRepository } from './exchangeRepository'
import type { ReturnService } from './returnService'

export interface ExchangeServiceDeps {
  db: Database
  exchanges: ExchangeRepository
  returns: ReturnService
  sales: SalesService
  payments: PaymentRepository
  store: StoreRepository
  audit: AuditLog
}

/**
 * Exchange in one step (M16-13): take the goods back, bill the replacement and
 * settle the difference once. It is an ordinary return and an ordinary sale,
 * made in one transaction (both are saved, or neither), and linked.
 *
 * The customer pays or is paid only the difference, once. The two documents
 * are each booked in full, so each stands on its own, and the till nets out:
 * the part of the bill covered by the goods coming back is booked as paid, and
 * the same amount as refunded, in the same payment method. The method is the
 * one the difference is settled in (cash when there is no difference).
 */
export class ExchangeService {
  constructor(private readonly deps: ExchangeServiceDeps) {}

  find(
    actor: Actor,
    input: { saleReturnId?: number | undefined; saleId?: number | undefined }
  ): ExchangeLink | null {
    assertCan(actor, 'sale.view')
    const { exchanges } = this.deps
    if (input.saleReturnId !== undefined) return exchanges.findByReturn(input.saleReturnId)
    if (input.saleId !== undefined) return exchanges.findBySale(input.saleId)
    return null
  }

  create(actor: Actor, input: ExchangeInput): ExchangeDetail {
    assertCan(actor, 'return.create')
    assertCan(actor, 'sale.create')
    const { db, exchanges, returns, sales, audit } = this.deps

    const done = exchanges.findByCheckoutKey(input.checkoutKey)
    if (done) return this.detail(actor, done)

    const link = db.transaction(() => {
      const again = exchanges.findByCheckoutKey(input.checkoutKey)
      if (again) return again

      const returnBase = {
        saleId: input.saleId,
        reason: input.reason,
        lines: input.returnLines,
        ...(input.acceptLate === undefined ? {} : { acceptLate: input.acceptLate })
      }
      const quoted = returns.quoteRefund(actor, returnBase)
      const customerId =
        input.customerId !== undefined
          ? input.customerId
          : this.originalCustomerId(actor, input.saleId)
      const billed = sales.quote(actor, {
        lines: input.replacementLines,
        billDiscount: input.billDiscount ?? null,
        customerId,
        supply: input.supply ?? null
      }).payableMinor
      const goodsMinor = quoted.refundDueMinor
      if (goodsMinor <= 0) {
        throw invalid(
          'returnLines',
          'Nothing is due back for these goods, so there is nothing to exchange.'
        )
      }
      const differenceMinor = billed - goodsMinor
      const money = (minor: number): string => formatMoney(minor, this.currency())

      const settled = input.settlement.reduce((sum, p) => sum + p.amountMinor, 0)
      if (differenceMinor === 0 && input.settlement.length > 0) {
        throw invalid(
          'settlement',
          'The goods and the new bill come to the same amount, so nothing is paid or refunded.'
        )
      }
      if (differenceMinor !== 0 && settled !== Math.abs(differenceMinor)) {
        throw invalid(
          'settlement',
          differenceMinor > 0
            ? `The customer pays ${money(differenceMinor)} (new bill ${money(billed)} less goods ${money(goodsMinor)}), but ${money(settled)} was entered.`
            : `${money(-differenceMinor)} is refunded (goods ${money(goodsMinor)} less new bill ${money(billed)}), but ${money(settled)} was entered.`
        )
      }

      const settleMethod = this.settlementMethod(input.settlement)

      // The goods first, so what comes back to the shelf can go straight out again.
      const returned = returns.create(actor, {
        ...returnBase,
        refunds:
          differenceMinor < 0
            ? addTo(input.settlement.map(toRefund), settleMethod, billed)
            : [{ paymentMethodId: settleMethod, amountMinor: goodsMinor }]
      })
      const sale = sales.checkout(actor, {
        checkoutKey: input.checkoutKey,
        customerId,
        supply: input.supply ?? null,
        lines: input.replacementLines,
        billDiscount: input.billDiscount ?? null,
        ...(input.serialReason === undefined ? {} : { serialReason: input.serialReason }),
        payments:
          differenceMinor > 0
            ? addToPayments(input.settlement, settleMethod, goodsMinor)
            : billed > 0
              ? [{ paymentMethodId: settleMethod, amountMinor: billed }]
              : []
      })

      const exchangeId = exchanges.create(returned.saleReturnId, sale.saleId)
      audit.change({
        action: 'exchange.created',
        actor,
        entity: { type: 'exchange', id: exchangeId },
        details: {
          returnNumber: returned.returnNumber,
          originalInvoice: returned.invoiceNumber,
          invoiceNumber: sale.invoiceNumber,
          goodsReturned: money(goodsMinor),
          newBill: money(billed),
          ...(differenceMinor > 0
            ? { customerPaid: money(differenceMinor) }
            : differenceMinor < 0
              ? { refunded: money(-differenceMinor) }
              : {})
        }
      })
      return {
        exchangeId,
        saleReturnId: returned.saleReturnId,
        returnNumber: returned.returnNumber,
        saleId: sale.saleId,
        invoiceNumber: sale.invoiceNumber
      }
    })
    return this.detail(actor, link)
  }

  private detail(actor: Actor, link: ExchangeLink): ExchangeDetail {
    const { returns, sales, exchanges } = this.deps
    const returned = returns.get(actor, { saleReturnId: link.saleReturnId })
    const sale = sales.get(actor, link.saleId)
    return {
      exchangeId: link.exchangeId,
      createdAt: exchanges.createdAt(link.exchangeId),
      returned,
      sale,
      differenceMinor: sale.grandTotalMinor - returned.refundDueMinor
    }
  }

  /** The method the part covered by the goods is booked in: the difference's own, else cash. */
  private settlementMethod(settlement: readonly CheckoutPaymentInput[]): number {
    const { payments } = this.deps
    for (const payment of settlement) {
      const method = payments.findMethod(payment.paymentMethodId, { includeCredit: true })
      if (method && method.kind !== 'credit') return method.paymentMethodId
    }
    const active = payments.listMethods({ activeOnly: true })
    const method = active.find((m) => m.kind === 'cash') ?? active[0]
    if (!method)
      throw new AppError('CONFLICT', 'There is no payment method to book the exchange in.')
    return method.paymentMethodId
  }

  private originalCustomerId(actor: Actor, saleId: number): number | null {
    return this.deps.sales.get(actor, saleId).customerId
  }

  private currency() {
    return this.deps.store.get()?.currency ?? DEFAULT_CURRENCY
  }
}

function toRefund(payment: CheckoutPaymentInput): ReturnRefundInput {
  return {
    paymentMethodId: payment.paymentMethodId,
    amountMinor: payment.amountMinor,
    ...(payment.reference ? { reference: payment.reference } : {})
  }
}

/** Add an amount to a method's line, or add a line for it. */
function addTo(
  refunds: ReturnRefundInput[],
  paymentMethodId: number,
  amountMinor: number
): ReturnRefundInput[] {
  if (amountMinor <= 0) return refunds
  const found = refunds.find((r) => r.paymentMethodId === paymentMethodId)
  if (!found) return [...refunds, { paymentMethodId, amountMinor }]
  return refunds.map((r) => (r === found ? { ...r, amountMinor: r.amountMinor + amountMinor } : r))
}

function addToPayments(
  payments: readonly CheckoutPaymentInput[],
  paymentMethodId: number,
  amountMinor: number
): CheckoutPaymentInput[] {
  const found = payments.find((p) => p.paymentMethodId === paymentMethodId)
  if (!found) return [...payments, { paymentMethodId, amountMinor }]
  return payments.map((p) =>
    p === found
      ? {
          ...p,
          amountMinor: p.amountMinor + amountMinor,
          // Cash handed over covers only the difference; the rest was covered by the goods.
          ...(p.tenderedMinor ? { tenderedMinor: p.tenderedMinor + amountMinor } : {})
        }
      : p
  )
}
