import type {
  InvoicePrintJobResult,
  PrintJobResult,
  SaveAsPdf,
  SupplierBill,
  SupplierBillListFilter,
  SupplierOpeningBalance,
  SupplierOpeningBalanceInput,
  SupplierOpeningBalanceReversal,
  SupplierPayment,
  SupplierPaymentAllocationInput,
  SupplierPaymentAllocationUpdate,
  SupplierPaymentDetail,
  SupplierPaymentInput,
  SupplierPaymentListFilter,
  SupplierPaymentListPage,
  SupplierPaymentResult,
  SupplierPaymentReversalInput,
  SupplierStatement,
  SupplierStatementInput,
  SupplierSummary
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney } from '@shared/money'
import { SUPPLIER_PAYMENT_METHOD_LABELS } from '@shared/schemas/purchasing'
import { addDays, businessDateOf, startOfBusinessDay } from '@shared/storeTime'
import {
  buildPaymentVoucherA4,
  buildSupplierStatementA4,
  renderPaymentVoucherA4Html,
  renderSupplierStatementA4Html,
  type SupplierParty
} from '@shared/supplierA4'
import {
  buildPaymentVoucherDocument,
  buildSupplierStatementDocument,
  type SupplierDocumentOptions
} from '@shared/supplierDocuments'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { conflict, invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import type { PrintingService } from '../printing/printingService'
import type { StoreRepository } from '../store/storeRepository'
import type {
  OpeningBalanceRow,
  SupplierLedgerRepository,
  SupplierPaymentRow
} from './supplierLedgerRepository'
import type { SupplierRepository } from './supplierRepository'

export interface SupplierAccountServiceDeps {
  db: Database
  suppliers: SupplierRepository
  ledger: SupplierLedgerRepository
  store: StoreRepository
  audit: AuditLog
  clock: Clock
  /** M15-18: prints the payment voucher and the statement on the receipt printer. */
  printing: PrintingService
}

/**
 * What the store owes its suppliers (Release 1.1, docs/ledgers.md).
 *
 * M15-09: the **opening balance** is what was already owed to a supplier on
 * the day the store started recording purchases here. It is entered once per
 * supplier. It can't be edited: to correct it, remove it (which adds a
 * reversal and keeps the original in the statement) and enter it again.
 * A positive amount means the store owes the supplier; a negative one means
 * the supplier owes the store (an advance already paid).
 *
 * M15-10: a **payment** lowers what the store owes. It is one append-only
 * row with its own number (PV000001); a mistake is reversed (M15-12), never
 * edited. Setting it against bills is M15-11; until then it is on account.
 * Paying more than is owed is allowed and leaves an advance.
 *
 * M15-11: a payment can be **set against bills** (posted goods receipts of
 * the same supplier), when it is recorded or later. The rest stays on
 * account. Allocations never change the balance; they only decide whether a
 * bill shows as unpaid, part-paid or paid. Changing them replaces the whole
 * set in one transaction.
 *
 * M15-12: a payment entered by mistake is **reversed**, never edited or
 * deleted. The reversal names the payment, takes its amount back onto the
 * balance and stops its allocations counting, so its bills show as unpaid
 * again. The payment stays in the list and the statement, marked reversed.
 * It needs a reason, and `supplier.pay` or a manager's approval.
 *
 * M15-16: the **statement** lists the account's entries for a date range with
 * the running balance, the balance brought forward and the closing balance.
 *
 * M15-18: the **payment voucher** and the statement print on the receipt
 * printer. Printing never changes the account; a failed print loses nothing.
 */
const DEFAULT_PAYMENT_PAGE_SIZE = 50

export class SupplierAccountService {
  constructor(private readonly deps: SupplierAccountServiceDeps) {}

  getOpeningBalance(
    actor: Actor,
    { supplierId }: { supplierId: number }
  ): SupplierOpeningBalance | null {
    assertCan(actor, 'supplier.view')
    this.requireSupplier(supplierId)
    const row = this.deps.ledger.findOpeningBalance(supplierId)
    return row ? this.toOpeningBalance(row) : null
  }

  setOpeningBalance(actor: Actor, input: SupplierOpeningBalanceInput): SupplierOpeningBalance {
    assertCan(actor, 'supplier.pay')
    const { db, ledger, audit, clock } = this.deps
    return db.transaction(() => {
      const supplier = this.requireSupplier(input.supplierId)
      if (!supplier.active) {
        throw new AppError(
          'CONFLICT',
          `${supplier.name} is archived. Restore the supplier before entering an opening balance.`
        )
      }
      if (ledger.findOpeningBalance(input.supplierId)) {
        throw new AppError(
          'CONFLICT',
          `${supplier.name} already has an opening balance. Remove it first, then enter the right amount.`
        )
      }
      const occurredAt = startOfBusinessDay(input.asOfDate, this.timeZone())
      if (occurredAt > clock.now()) {
        throw conflict('asOfDate', "The date can't be in the future")
      }
      ledger.insertOpeningBalance({
        supplierId: input.supplierId,
        amountMinor: input.amountMinor,
        occurredAt,
        userId: actor.userId
      })
      audit.change({
        action: 'supplier.opening_balance_set',
        actor,
        entity: { type: 'supplier', id: input.supplierId },
        details: { name: supplier.name, ...this.readable(input.amountMinor), asOf: input.asOfDate }
      })
      const saved = ledger.findOpeningBalance(input.supplierId)
      if (!saved) throw new Error('The opening balance was not saved')
      return this.toOpeningBalance(saved)
    })
  }

  /** Take the opening balance off the account, so that a corrected one can be entered. */
  reverseOpeningBalance(actor: Actor, input: SupplierOpeningBalanceReversal): void {
    assertCan(actor, 'supplier.pay')
    const { db, ledger, audit } = this.deps
    db.transaction(() => {
      const supplier = this.requireSupplier(input.supplierId)
      const opening = ledger.findOpeningBalance(input.supplierId)
      if (!opening) {
        throw new AppError('CONFLICT', `${supplier.name} has no opening balance to remove.`)
      }
      ledger.insertEntryReversal({
        supplierId: input.supplierId,
        supplierLedgerEntryId: opening.supplierLedgerEntryId,
        reason: input.reason,
        userId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null
      })
      audit.change({
        action: 'supplier.opening_balance_reversed',
        actor,
        entity: { type: 'supplier', id: input.supplierId },
        details: {
          name: supplier.name,
          ...this.readable(opening.amountMinor),
          asOf: businessDateOf(opening.occurredAt, this.timeZone()),
          reason: input.reason
        }
      })
    })
  }

  // ---- Payments (M15-10) ---------------------------------------------------

  listPayments(actor: Actor, filter: SupplierPaymentListFilter): SupplierPaymentListPage {
    assertCan(actor, 'supplier.view')
    this.requireSupplier(filter.supplierId)
    const page = this.deps.ledger.listPayments(filter.supplierId, {
      limit: filter.limit ?? DEFAULT_PAYMENT_PAGE_SIZE,
      offset: filter.offset ?? 0
    })
    const timeZone = this.timeZone()
    return { total: page.total, items: page.items.map((row) => this.toPayment(row, timeZone)) }
  }

  /**
   * Record money paid to a supplier, with its audit entry, in one transaction.
   * Repeating the same `requestKey` returns the payment already recorded, so a
   * double click or a retry after a lost reply never pays twice.
   */
  recordPayment(actor: Actor, input: SupplierPaymentInput): SupplierPaymentResult {
    assertCan(actor, 'supplier.pay')
    const { db, ledger, audit, clock } = this.deps

    const paymentId = db.transaction(() => {
      const already = ledger.findPaymentIdByRequestKey(input.requestKey)
      if (already !== null) {
        const existing = ledger.findPayment(already)
        if (
          existing?.supplierId !== input.supplierId ||
          existing.amountMinor !== input.amountMinor
        ) {
          throw new AppError(
            'CONFLICT',
            'This payment form was already used for a different payment. Close it and start again.'
          )
        }
        return already
      }

      const supplier = this.requireSupplier(input.supplierId)
      if (!supplier.active) {
        throw new AppError(
          'CONFLICT',
          `${supplier.name} is archived. Restore the supplier before recording a payment.`
        )
      }
      const timeZone = this.timeZone()
      const now = clock.now()
      const today = businessDateOf(now, timeZone)
      if (input.paidOn > today) throw conflict('paidOn', "The date can't be in the future")
      // Today's payment is dated now. An earlier one is dated at the end of
      // its day, so it follows that day's goods receipts in the statement.
      const paidAt =
        input.paidOn === today ? now : startOfBusinessDay(addDays(input.paidOn, 1), timeZone) - 1

      const id = ledger.insertPayment({
        requestKey: input.requestKey,
        supplierId: input.supplierId,
        paidAt,
        method: input.method,
        amountMinor: input.amountMinor,
        reference: input.reference,
        note: input.note,
        userId: actor.userId
      })
      const saved = ledger.findPayment(id)
      if (!saved) throw new Error('The payment was not saved')
      const bills = this.applyAllocations(saved, input.allocations ?? [], actor)
      audit.change({
        action: 'supplier.payment_recorded',
        actor,
        entity: { type: 'supplier_payment', id },
        details: {
          paymentNumber: saved.paymentNumber,
          supplier: supplier.name,
          amount: this.formatAmount(input.amountMinor),
          method: SUPPLIER_PAYMENT_METHOD_LABELS[input.method],
          paidOn: input.paidOn,
          ...(input.reference ? { reference: input.reference } : {}),
          ...(bills.length > 0 ? { bills } : {}),
          balanceAfter: this.formatAmount(ledger.balance(input.supplierId))
        }
      })
      return id
    })

    const payment = this.requirePaymentDetail(paymentId)
    return { payment, balanceMinor: this.deps.ledger.balance(payment.supplierId) }
  }

  // ---- Bills and allocations (M15-11) -------------------------------------

  getPayment(
    actor: Actor,
    { supplierPaymentId }: { supplierPaymentId: number }
  ): SupplierPaymentDetail {
    assertCan(actor, 'supplier.view')
    return this.requirePaymentDetail(supplierPaymentId)
  }

  /** A supplier's posted bills, oldest first: by default only those with something left to pay. */
  listBills(actor: Actor, filter: SupplierBillListFilter): SupplierBill[] {
    assertCan(actor, 'supplier.view')
    this.requireSupplier(filter.supplierId)
    const today = businessDateOf(this.deps.clock.now(), this.timeZone())
    return this.deps.ledger
      .listBills(filter.supplierId, (filter.status ?? 'outstanding') === 'outstanding')
      .map((bill) => ({
        ...bill,
        overdue: bill.dueDate !== null && bill.dueDate < today && bill.outstandingMinor > 0
      }))
  }

  /** Replace the bills a payment is set against. An empty list puts it all on account. */
  setPaymentAllocations(
    actor: Actor,
    input: SupplierPaymentAllocationUpdate
  ): SupplierPaymentDetail {
    assertCan(actor, 'supplier.pay')
    const { db, ledger, audit } = this.deps
    db.transaction(() => {
      const payment = ledger.findPayment(input.supplierPaymentId)
      if (!payment) throw new AppError('NOT_FOUND', 'That payment no longer exists.')
      // A reversed payment keeps the bills it had, as a record; not even clearing them is allowed.
      if (payment.reversed) {
        throw new AppError(
          'CONFLICT',
          `Payment ${payment.paymentNumber} has been reversed and can't be set against bills.`
        )
      }
      const before = ledger.listAllocations(payment.supplierPaymentId)
      ledger.deleteAllocations(payment.supplierPaymentId)
      const bills = this.applyAllocations(payment, input.allocations, actor)
      const describe = (list: { receiptNumber: string; amountMinor: number }[]) =>
        list.map((a) => ({ receipt: a.receiptNumber, amount: this.formatAmount(a.amountMinor) }))
      const unchanged = JSON.stringify(describe(before)) === JSON.stringify(bills)
      if (unchanged) return
      audit.change({
        action: 'supplier.payment_allocated',
        actor,
        entity: { type: 'supplier_payment', id: payment.supplierPaymentId },
        details: {
          paymentNumber: payment.paymentNumber,
          supplier: payment.supplierName,
          amount: this.formatAmount(payment.amountMinor),
          before: describe(before),
          bills,
          onAccount: this.formatAmount(
            payment.amountMinor - input.allocations.reduce((sum, a) => sum + a.amountMinor, 0)
          )
        }
      })
    })
    return this.requirePaymentDetail(input.supplierPaymentId)
  }

  // ---- Reversals (M15-12) --------------------------------------------------

  reversePayment(actor: Actor, input: SupplierPaymentReversalInput): SupplierPaymentResult {
    assertCan(actor, 'supplier.pay')
    const { db, ledger, audit } = this.deps
    const payment = db.transaction(() => {
      const found = ledger.findPayment(input.supplierPaymentId)
      if (!found) throw new AppError('NOT_FOUND', 'That payment no longer exists.')
      if (found.reversed) {
        throw new AppError('CONFLICT', `Payment ${found.paymentNumber} has already been reversed.`)
      }
      const bills = ledger.listAllocations(found.supplierPaymentId)
      ledger.insertPaymentReversal({
        supplierId: found.supplierId,
        supplierPaymentId: found.supplierPaymentId,
        reason: input.reason,
        userId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null
      })
      audit.change({
        action: 'supplier.payment_reversed',
        actor,
        entity: { type: 'supplier_payment', id: found.supplierPaymentId },
        details: {
          paymentNumber: found.paymentNumber,
          supplier: found.supplierName,
          amount: this.formatAmount(found.amountMinor),
          method: SUPPLIER_PAYMENT_METHOD_LABELS[found.method],
          paidOn: businessDateOf(found.paidAt, this.timeZone()),
          reason: input.reason,
          ...(bills.length > 0
            ? {
                bills: bills.map((b) => ({
                  receipt: b.receiptNumber,
                  amount: this.formatAmount(b.amountMinor)
                }))
              }
            : {}),
          balanceAfter: this.formatAmount(ledger.balance(found.supplierId))
        }
      })
      return found
    })
    return {
      payment: this.requirePaymentDetail(payment.supplierPaymentId),
      balanceMinor: ledger.balance(payment.supplierId)
    }
  }

  // ---- Statement (M15-16) --------------------------------------------------

  /**
   * Every entry on the supplier's account between two business dates, both
   * included, with the balance after each line. The balance brought forward
   * is everything before `from`, so the closing balance always agrees with
   * the account, whatever range is chosen.
   */
  getStatement(actor: Actor, input: SupplierStatementInput): SupplierStatement {
    assertCan(actor, 'supplier.view')
    const supplier = this.requireSupplier(input.supplierId)
    const timeZone = this.timeZone()
    const to = input.to ?? businessDateOf(this.deps.clock.now(), timeZone)
    const from = input.from ?? null
    if (from !== null && from > to) throw invalid('to', 'The end date is before the start date')

    // Both reads run back to back on the one connection, so they see the same data.
    const { ledger } = this.deps
    const start = from === null ? null : startOfBusinessDay(from, timeZone)
    const broughtForwardMinor =
      start === null ? 0 : ledger.balanceBefore(supplier.supplierId, start)
    const until = startOfBusinessDay(addDays(to, 1), timeZone)
    const entries = ledger
      .statementEntries(supplier.supplierId, start, until)
      .map((row) => ({ ...row, date: businessDateOf(row.occurredAt, timeZone) }))

    const totals = { billedMinor: 0, paidMinor: 0, creditedMinor: 0, otherMinor: 0 }
    for (const entry of entries) {
      if (entry.of === 'bill') totals.billedMinor += entry.amountMinor
      else if (entry.of === 'payment') totals.paidMinor -= entry.amountMinor
      else if (entry.of === 'credit_note') totals.creditedMinor -= entry.amountMinor
      else totals.otherMinor += entry.amountMinor
    }
    return {
      supplierId: supplier.supplierId,
      supplierName: supplier.name,
      from,
      to,
      broughtForwardMinor,
      entries,
      totals,
      closingBalanceMinor: entries.at(-1)?.balanceMinor ?? broughtForwardMinor
    }
  }

  // ---- Printing (M15-18) ---------------------------------------------------

  /** Print a payment's voucher. Each print is audited, so copies can be traced. */
  async printPaymentVoucher(
    actor: Actor,
    { supplierPaymentId }: { supplierPaymentId: number }
  ): Promise<PrintJobResult> {
    assertCan(actor, 'supplier.view')
    const payment = this.requirePaymentDetail(supplierPaymentId)
    const store = this.requireStore()
    const doc = buildPaymentVoucherDocument(store, payment, this.printOptions(actor))
    const result = await this.deps.printing.printDocument(doc)
    this.deps.audit.event({
      action: 'supplier.voucher_printed',
      actor,
      entity: { type: 'supplier_payment', id: payment.supplierPaymentId },
      details: {
        paymentNumber: payment.paymentNumber,
        supplier: payment.supplierName,
        amount: this.formatAmount(payment.amountMinor),
        ...(payment.reversed ? { reversed: true } : {})
      }
    })
    return result
  }

  /** Print the statement for the same dates as on screen. */
  async printStatement(actor: Actor, input: SupplierStatementInput): Promise<PrintJobResult> {
    const statement = this.getStatement(actor, input)
    const store = this.requireStore()
    const doc = buildSupplierStatementDocument(store, statement, this.printOptions(actor))
    return this.deps.printing.printDocument(doc)
  }

  /**
   * A4-10: the payment voucher on A4 paper, on the invoice printer, with the supplier's address
   * as it is now. Audited like the receipt voucher, with the format `a4`.
   */
  async printPaymentVoucherA4(
    actor: Actor,
    { supplierPaymentId, pdf }: { supplierPaymentId: number } & SaveAsPdf
  ): Promise<InvoicePrintJobResult> {
    assertCan(actor, 'supplier.view')
    this.deps.printing.assertElectronicsOn()
    const payment = this.requirePaymentDetail(supplierPaymentId)
    const doc = buildPaymentVoucherA4(
      this.requireStore(),
      payment,
      this.partyOf(payment.supplierId),
      { printedAt: this.deps.clock.now(), printedByName: actor.displayName }
    )
    const result = await this.deps.printing.printA4Html(renderPaymentVoucherA4Html(doc), {
      pdf,
      name: `Voucher ${payment.paymentNumber}`
    })
    if (!result.printed) return result
    this.deps.audit.event({
      action: 'supplier.voucher_printed',
      actor,
      entity: { type: 'supplier_payment', id: payment.supplierPaymentId },
      details: {
        paymentNumber: payment.paymentNumber,
        supplier: payment.supplierName,
        amount: this.formatAmount(payment.amountMinor),
        format: 'a4',
        ...(pdf ? { output: 'pdf' } : {}),
        ...(payment.reversed ? { reversed: true } : {})
      }
    })
    return result
  }

  /** A4-10: the supplier statement on A4, for the same dates as on screen. Leaves no audit entry. */
  async printStatementA4(
    actor: Actor,
    input: SupplierStatementInput & SaveAsPdf
  ): Promise<InvoicePrintJobResult> {
    this.deps.printing.assertElectronicsOn()
    const statement = this.getStatement(actor, input)
    const doc = buildSupplierStatementA4(
      this.requireStore(),
      statement,
      this.partyOf(statement.supplierId),
      { printedAt: this.deps.clock.now(), printedByName: actor.displayName }
    )
    return this.deps.printing.printA4Html(renderSupplierStatementA4Html(doc), {
      pdf: input.pdf,
      name: `Statement ${statement.supplierName}`
    })
  }

  /** The supplier's details as they are now, for the top of an A4 page. */
  private partyOf(supplierId: number): SupplierParty | null {
    const supplier = this.deps.suppliers.find(supplierId)
    return supplier
      ? {
          name: supplier.name,
          phone: supplier.phone,
          address: supplier.address,
          taxRegistrationNumber: supplier.taxRegistrationNumber
        }
      : null
  }

  private printOptions(actor: Actor): SupplierDocumentOptions {
    return {
      paperWidthMm: this.deps.printing.getPrinterConfig(actor).paperWidthMm,
      printedAt: this.deps.clock.now(),
      printedByName: actor.displayName
    }
  }

  private requireStore() {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before printing')
    return store
  }

  /**
   * Set a payment against bills, inside the caller's transaction, after any
   * earlier allocations of the payment were removed. Returns them as the
   * audit log shows them.
   */
  private applyAllocations(
    payment: SupplierPaymentRow,
    allocations: readonly SupplierPaymentAllocationInput[],
    actor: Actor
  ): { receipt: string; amount: string }[] {
    const { ledger } = this.deps
    if (allocations.length > 0 && payment.reversed) {
      throw new AppError(
        'CONFLICT',
        `Payment ${payment.paymentNumber} has been reversed and can't be set against bills.`
      )
    }
    const seen = new Set<number>()
    let total = 0
    const described: { receipt: string; amount: string }[] = []
    allocations.forEach((allocation, index) => {
      const path = `allocations.${index}`
      if (seen.has(allocation.goodsReceiptId)) {
        throw invalid(`${path}.goodsReceiptId`, 'This bill is listed twice')
      }
      seen.add(allocation.goodsReceiptId)
      const bill = ledger.findBill(allocation.goodsReceiptId)
      if (!bill || bill.supplierId !== payment.supplierId) {
        throw invalid(
          `${path}.goodsReceiptId`,
          `Choose a received bill from ${payment.supplierName}`
        )
      }
      if (allocation.amountMinor > bill.outstandingMinor) {
        throw invalid(
          `${path}.amountMinor`,
          bill.outstandingMinor === 0
            ? `${bill.receiptNumber} is already paid`
            : `Only ${this.formatAmount(bill.outstandingMinor)} is still owed on ${bill.receiptNumber}`
        )
      }
      total += allocation.amountMinor
      if (total > payment.amountMinor) {
        throw invalid(
          `${path}.amountMinor`,
          `The bills add up to more than the payment of ${this.formatAmount(payment.amountMinor)}`
        )
      }
      ledger.insertAllocation({
        supplierPaymentId: payment.supplierPaymentId,
        goodsReceiptId: allocation.goodsReceiptId,
        amountMinor: allocation.amountMinor,
        userId: actor.userId
      })
      described.push({
        receipt: bill.receiptNumber,
        amount: this.formatAmount(allocation.amountMinor)
      })
    })
    return described
  }

  private requirePaymentDetail(supplierPaymentId: number): SupplierPaymentDetail {
    const row = this.deps.ledger.findPayment(supplierPaymentId)
    if (!row) throw new AppError('NOT_FOUND', 'That payment no longer exists.')
    return {
      ...this.toPayment(row, this.timeZone()),
      allocations: this.deps.ledger.listAllocations(supplierPaymentId),
      reversal: this.deps.ledger.findPaymentReversal(supplierPaymentId)
    }
  }

  private toPayment(row: SupplierPaymentRow, timeZone: string): SupplierPayment {
    return { ...row, paidOn: businessDateOf(row.paidAt, timeZone) }
  }

  private formatAmount(amountMinor: number): string {
    const currency = this.deps.store.get()?.currency
    if (!currency) throw new AppError('SETUP_REQUIRED', 'Set up the store first')
    return formatMoney(amountMinor, currency)
  }

  /** The amount as people read it: never negative, with who owes whom beside it. */
  private readable(amountMinor: number): { amount: string; owedBy: 'store' | 'supplier' } {
    const currency = this.deps.store.get()?.currency
    if (!currency) throw new AppError('SETUP_REQUIRED', 'Set up the store first')
    return {
      amount: formatMoney(Math.abs(amountMinor), currency),
      owedBy: amountMinor > 0 ? 'store' : 'supplier'
    }
  }

  private toOpeningBalance(row: OpeningBalanceRow): SupplierOpeningBalance {
    return {
      supplierLedgerEntryId: row.supplierLedgerEntryId,
      supplierId: row.supplierId,
      amountMinor: row.amountMinor,
      asOfDate: businessDateOf(row.occurredAt, this.timeZone()),
      recordedAt: row.recordedAt,
      recordedByName: row.recordedByName
    }
  }

  private timeZone(): string {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store first')
    return store.timeZone
  }

  private requireSupplier(supplierId: number): SupplierSummary {
    const found = this.deps.suppliers.find(supplierId)
    if (!found) throw new AppError('NOT_FOUND', 'That supplier no longer exists.')
    return found
  }
}
