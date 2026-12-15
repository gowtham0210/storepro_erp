import type {
  InvoicePrintJobResult,
  SaveAsPdf,
  PrintJobResult,
  CreditSettings,
  CustomerCreditInput,
  CustomerCreditStatus,
  CustomerOpeningBalance,
  CustomerOpeningBalanceInput,
  CustomerOpeningBalanceReversal,
  CustomerInvoice,
  CustomerInvoiceListFilter,
  CustomerReceipt,
  CustomerReceiptAllocationInput,
  CustomerReceiptAllocationUpdate,
  CustomerReceiptDetail,
  CustomerReceiptInput,
  CustomerReceiptListFilter,
  CustomerReceiptListPage,
  CustomerDevice,
  CustomerReceiptResult,
  CustomerReceiptReversalInput,
  CustomerStatement,
  CustomerStatementInput,
  CustomerSummary
} from '@shared/ipc/contract'
import { addDays, businessDateOf, startOfBusinessDay } from '@shared/storeTime'
import { AppError } from '@shared/ipc/errors'
import { formatMoney } from '@shared/money'
import type { AuditLog } from '../audit/auditLog'
import { changesBetween } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { conflict, invalid } from '../catalog/catalogService'
import type { CustomerRepository } from '../customers/customerRepository'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import type { StoreRepository } from '../store/storeRepository'
import type { PaymentRepository } from '../payments/paymentRepository'
import type { PrintingService } from '../printing/printingService'
import { buildCustomerReceiptA4, renderCustomerReceiptA4Html } from '@shared/customerReceiptA4'
import {
  buildCustomerStatementA4,
  renderCustomerStatementA4Html
} from '@shared/customerStatementA4'
import {
  buildCustomerStatementDocument,
  buildRepaymentReceiptDocument,
  type CustomerDocumentOptions,
  type PrintedDevice
} from '@shared/customerDocuments'
import type { CreditLimits } from './creditLimits'
import type { CreditSettingsRepository } from './creditSettingsRepository'
import type {
  CustomerLedgerRepository,
  CustomerOpeningBalanceRow,
  CustomerReceiptRow
} from './customerLedgerRepository'

export interface CreditServiceDeps {
  db: Database
  customers: CustomerRepository
  settings: CreditSettingsRepository
  ledger: CustomerLedgerRepository
  limits: CreditLimits
  /** M17-09: the counter's payment methods, for how a repayment was made. */
  payments: PaymentRepository
  /** M17-15: prints the repayment receipt and the statement on the receipt printer. */
  printing: PrintingService
  store: StoreRepository
  audit: AuditLog
  clock: Clock
  /** M25-16: the Electronics module lists the devices a customer bought; absent otherwise. */
  devices?: CustomerDevicesHook | undefined
}

/**
 * M25-16: lets the printed statement list a customer's devices without the credit code knowing
 * anything about serial numbers. It returns nothing while the module is off.
 */
export interface CustomerDevicesHook {
  forCustomer(actor: Actor, customerId: number): CustomerDevice[]
}

/**
 * Customer credit (Release 1.1, docs/customers.md §6 and docs/ledgers.md).
 *
 * M17-05: who may buy on credit and up to what limit. A customer is allowed
 * credit one by one. Their limit is their own, or the store-wide default
 * when they have none; a customer can't be allowed credit with neither,
 * because a limit is what keeps credit in check. Changing either needs
 * `credit.override` (a cashier asks a manager to approve the one change),
 * and every change is audited with what it was before.
 *
 * M17-06: the **opening balance** is what a customer already owed on the day
 * the store started recording credit here. It is entered once per customer,
 * by a manager or administrator (`credit.override`). It can't be edited: to
 * correct it, remove it (a reversal that keeps the original in the account)
 * and enter it again. A negative amount is credit the store holds for them.
 * It doesn't need the customer to be allowed credit: it records a debt that
 * already exists.
 *
 * M17-09: a **repayment** is money received against what a customer owes,
 * numbered RCP000001 onwards. It is money in (cash, UPI, card…), never a
 * sale: it has no invoice, tax or stock, and the sales figures never count it.
 * It needs `credit.collect`. Repeating the same request key returns the
 * repayment already recorded. A mistake is reversed (M17-11), never edited.
 * Paying more than is owed leaves credit in the customer's favour.
 *
 * M17-10: a repayment can be **set against invoices** (sales of the same
 * customer that put something on account), when it is recorded or later; the
 * rest stays on account. Allocations never change the balance, only whether
 * an invoice shows as unpaid, part-paid or paid. Changing them replaces the
 * whole set in one transaction. An invoice is **overdue** once it is older
 * than the store's overdue days with something still owed.
 *
 * M17-11: a repayment recorded by mistake is **reversed**, never edited or
 * deleted. The reversal takes its amount back onto the balance and stops its
 * allocations counting, so its invoices show as unpaid again; the repayment
 * stays in the account, marked reversed. It needs a reason and
 * `credit.override`: a cashier asks a manager to approve the one reversal.
 *
 * M17-15: the **repayment receipt** ("Payment received", not a tax invoice)
 * and the **statement** print on the receipt printer. Printing never changes
 * the account; a failed print loses nothing.
 */
const DEFAULT_RECEIPT_PAGE_SIZE = 50
export class CreditService {
  constructor(private readonly deps: CreditServiceDeps) {}

  getSettings(_actor: Actor): CreditSettings {
    return this.deps.settings.get()
  }

  setSettings(actor: Actor, input: CreditSettings): CreditSettings {
    assertCan(actor, 'settings.edit')
    const { db, settings, customers, audit } = this.deps
    return db.transaction(() => {
      const before = settings.get()
      if (input.defaultLimitMinor === null && before.defaultLimitMinor !== null) {
        const relying = customers.countOnDefaultLimit()
        if (relying > 0) {
          throw conflict(
            'defaultLimitMinor',
            `${relying === 1 ? '1 customer uses' : `${relying} customers use`} the default limit. Give them a limit of their own first.`
          )
        }
      }
      const saved = settings.set(input)
      const changes = changesBetween(this.readableSettings(before), this.readableSettings(saved))
      if (changes) {
        audit.change({
          action: 'credit.settings_updated',
          actor,
          entity: { type: 'business', id: 1 },
          details: { changes }
        })
      }
      return saved
    })
  }

  /** Allow or stop credit for a customer, and set their own limit. */
  setCustomerCredit(actor: Actor, input: CustomerCreditInput): CustomerSummary {
    assertCan(actor, 'customer.manage')
    assertCan(actor, 'credit.override')
    const { db, customers, settings, audit } = this.deps
    db.transaction(() => {
      const before = customers.find(input.customerId)
      if (!before) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
      if (input.allowCredit && !before.active) {
        throw new AppError(
          'CONFLICT',
          `${before.name} is archived. Restore them before allowing credit.`
        )
      }
      if (
        input.allowCredit &&
        input.creditLimitMinor === null &&
        settings.get().defaultLimitMinor === null
      ) {
        throw conflict(
          'creditLimitMinor',
          'Enter a limit, or set a default limit for the store in Settings first'
        )
      }
      const was = { allowCredit: before.allowCredit, creditLimitMinor: before.creditLimitMinor }
      const now = { allowCredit: input.allowCredit, creditLimitMinor: input.creditLimitMinor }
      if (was.allowCredit === now.allowCredit && was.creditLimitMinor === now.creditLimitMinor) {
        return
      }
      customers.setCredit(input.customerId, now)
      audit.change({
        action: 'customer.credit_limit_changed',
        actor,
        entity: { type: 'customer', id: input.customerId },
        details: {
          name: before.name,
          before: this.readableCredit(was),
          after: this.readableCredit(now)
        }
      })
    })
    const saved = customers.find(input.customerId)
    if (!saved) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
    return saved
  }

  /** M17-08: balance, limit and headroom, for the bill and the account screen. */
  getCreditStatus(actor: Actor, { customerId }: { customerId: number }): CustomerCreditStatus {
    assertCan(actor, 'customer.view')
    const status = this.deps.limits.status(customerId)
    if (!status) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
    return status
  }

  // ---- Repayments (M17-09) -------------------------------------------------

  listRepayments(actor: Actor, filter: CustomerReceiptListFilter): CustomerReceiptListPage {
    assertCan(actor, 'customer.view')
    this.requireCustomer(filter.customerId)
    const page = this.deps.ledger.listReceipts(filter.customerId, {
      limit: filter.limit ?? DEFAULT_RECEIPT_PAGE_SIZE,
      offset: filter.offset ?? 0
    })
    const timeZone = this.timeZone()
    return { total: page.total, items: page.items.map((row) => this.toReceipt(row, timeZone)) }
  }

  /** Record money received from a customer, with its audit entry, in one transaction. */
  recordRepayment(actor: Actor, input: CustomerReceiptInput): CustomerReceiptResult {
    assertCan(actor, 'credit.collect')
    const { db, ledger, audit, clock, payments } = this.deps

    const receiptId = db.transaction(() => {
      const already = ledger.findReceiptIdByRequestKey(input.requestKey)
      if (already !== null) {
        const existing = ledger.findReceipt(already)
        if (
          existing?.customerId !== input.customerId ||
          existing.amountMinor !== input.amountMinor
        ) {
          throw new AppError(
            'CONFLICT',
            'This repayment form was already used for a different repayment. Close it and start again.'
          )
        }
        return already
      }

      const customer = this.requireCustomer(input.customerId)
      if (!customer.active) {
        throw new AppError(
          'CONFLICT',
          `${customer.name} is archived. Restore them before recording a repayment.`
        )
      }
      // Real money only: findMethod leaves out "On account".
      const method = payments.findMethod(input.paymentMethodId)
      if (!method) throw conflict('paymentMethodId', 'Choose how it was paid')
      if (!method.active) {
        throw conflict('paymentMethodId', `“${method.name}” is archived. Choose another way.`)
      }
      const timeZone = this.timeZone()
      const now = clock.now()
      const today = businessDateOf(now, timeZone)
      if (input.receivedOn > today) throw conflict('receivedOn', "The date can't be in the future")
      // Today's repayment is dated now; an earlier one at the end of its day.
      const receivedAt =
        input.receivedOn === today
          ? now
          : startOfBusinessDay(addDays(input.receivedOn, 1), timeZone) - 1

      const id = ledger.insertReceipt({
        requestKey: input.requestKey,
        customerId: input.customerId,
        receivedAt,
        paymentMethodId: method.paymentMethodId,
        amountMinor: input.amountMinor,
        reference: input.reference,
        note: input.note,
        userId: actor.userId
      })
      const saved = ledger.findReceipt(id)
      if (!saved) throw new Error('The repayment was not saved')
      const invoices = this.applyAllocations(saved, input.allocations ?? [], actor)
      audit.change({
        action: 'credit.repayment_recorded',
        actor,
        entity: { type: 'customer_receipt', id },
        details: {
          receiptNumber: saved.receiptNumber,
          customer: customer.name,
          amount: this.money(input.amountMinor),
          method: method.name,
          receivedOn: input.receivedOn,
          ...(input.reference ? { reference: input.reference } : {}),
          ...(invoices.length > 0 ? { invoices } : {}),
          balanceAfter: this.money(ledger.balance(input.customerId))
        }
      })
      return id
    })

    const receipt = this.requireReceipt(receiptId)
    return { receipt, balanceMinor: this.deps.ledger.balance(receipt.customerId) }
  }

  // ---- Statement (M17-13) --------------------------------------------------

  /**
   * Every entry on the customer's account between two business dates, both
   * included, with the balance after each line. The balance before `from` is
   * brought forward, so the closing balance always agrees with the account.
   */
  getStatement(actor: Actor, input: CustomerStatementInput): CustomerStatement {
    assertCan(actor, 'customer.view')
    const customer = this.requireCustomer(input.customerId)
    const timeZone = this.timeZone()
    const to = input.to ?? businessDateOf(this.deps.clock.now(), timeZone)
    const from = input.from ?? null
    if (from !== null && from > to) throw invalid('to', 'The end date is before the start date')
    const { ledger } = this.deps
    const start = from === null ? null : startOfBusinessDay(from, timeZone)
    const broughtForwardMinor =
      start === null ? 0 : ledger.balanceBefore(customer.customerId, start)
    const until = startOfBusinessDay(addDays(to, 1), timeZone)
    const entries = ledger
      .statementEntries(customer.customerId, start, until)
      .map((row) => ({ ...row, date: businessDateOf(row.occurredAt, timeZone) }))
    const totals = { soldMinor: 0, refundedMinor: 0, repaidMinor: 0, otherMinor: 0 }
    for (const entry of entries) {
      if (entry.of === 'sale') totals.soldMinor += entry.amountMinor
      else if (entry.of === 'refund') totals.refundedMinor -= entry.amountMinor
      else if (entry.of === 'repayment') totals.repaidMinor -= entry.amountMinor
      else totals.otherMinor += entry.amountMinor
    }
    return {
      customerId: customer.customerId,
      customerName: customer.name,
      from,
      to,
      broughtForwardMinor,
      entries,
      totals,
      closingBalanceMinor: entries.at(-1)?.balanceMinor ?? broughtForwardMinor
    }
  }

  // ---- Printing (M17-15) ---------------------------------------------------

  /** Print a repayment's receipt for the customer. Each print is audited. */
  async printRepaymentReceipt(
    actor: Actor,
    { customerReceiptId }: { customerReceiptId: number }
  ): Promise<PrintJobResult> {
    assertCan(actor, 'customer.view')
    const receipt = this.requireReceipt(customerReceiptId)
    const doc = buildRepaymentReceiptDocument(
      this.requireStore(),
      receipt,
      this.deps.ledger.balance(receipt.customerId),
      this.printOptions(actor)
    )
    const result = await this.deps.printing.printDocument(doc)
    this.deps.audit.event({
      action: 'credit.repayment_receipt_printed',
      actor,
      entity: { type: 'customer_receipt', id: receipt.customerReceiptId },
      details: {
        receiptNumber: receipt.receiptNumber,
        customer: receipt.customerName,
        amount: this.money(receipt.amountMinor),
        ...(receipt.reversed ? { reversed: true } : {})
      }
    })
    return result
  }

  /**
   * The same receipt on A4 paper, on the invoice printer, with the customer's address as it is
   * now. Audited like the receipt-printer copy, with the format `a4`.
   */
  async printRepaymentReceiptA4(
    actor: Actor,
    { customerReceiptId, pdf }: { customerReceiptId: number } & SaveAsPdf
  ): Promise<InvoicePrintJobResult> {
    assertCan(actor, 'customer.view')
    this.deps.printing.assertA4Available()
    const receipt = this.requireReceipt(customerReceiptId)
    const record = this.requireCustomer(receipt.customerId)
    const doc = buildCustomerReceiptA4(
      this.requireStore(),
      receipt,
      this.deps.ledger.balance(receipt.customerId),
      {
        name: record.name,
        phone: record.phone,
        address: record.address,
        taxRegistrationNumber: record.taxRegistrationNumber
      },
      { printedAt: this.deps.clock.now(), printedByName: actor.displayName }
    )
    const result = await this.deps.printing.printA4Html(renderCustomerReceiptA4Html(doc), {
      pdf,
      name: `Receipt ${receipt.receiptNumber}`
    })
    if (!result.printed) return result
    this.deps.audit.event({
      action: 'credit.repayment_receipt_printed',
      actor,
      entity: { type: 'customer_receipt', id: receipt.customerReceiptId },
      details: {
        receiptNumber: receipt.receiptNumber,
        customer: receipt.customerName,
        amount: this.money(receipt.amountMinor),
        format: 'a4',
        ...(pdf ? { output: 'pdf' } : {}),
        ...(receipt.reversed ? { reversed: true } : {})
      }
    })
    return result
  }

  /** Print the account statement for the same dates as on screen. */
  async printStatement(actor: Actor, input: CustomerStatementInput): Promise<PrintJobResult> {
    const statement = this.getStatement(actor, input)
    const doc = buildCustomerStatementDocument(this.requireStore(), statement, {
      ...this.printOptions(actor),
      devices: this.printedDevices(actor, input.customerId)
    })
    return this.deps.printing.printDocument(doc)
  }

  /**
   * A4-09: the same statement on A4 paper, on the invoice printer, with the customer's address
   * as it is now and the devices they bought. It prints what the screen shows for the dates
   * given, and (like the receipt-printer statement) leaves no audit entry.
   */
  async printStatementA4(
    actor: Actor,
    input: CustomerStatementInput & SaveAsPdf
  ): Promise<InvoicePrintJobResult> {
    this.deps.printing.assertA4Available()
    const statement = this.getStatement(actor, input)
    const record = this.requireCustomer(input.customerId)
    const doc = buildCustomerStatementA4(
      this.requireStore(),
      statement,
      {
        name: record.name,
        phone: record.phone,
        address: record.address,
        taxRegistrationNumber: record.taxRegistrationNumber
      },
      {
        printedAt: this.deps.clock.now(),
        printedByName: actor.displayName,
        devices: this.printedDevices(actor, input.customerId)
      }
    )
    return this.deps.printing.printA4Html(renderCustomerStatementA4Html(doc), {
      pdf: input.pdf,
      name: `Statement ${statement.customerName}`
    })
  }

  /** The devices a customer bought, as both statements list them. None while Electronics is off. */
  private printedDevices(actor: Actor, customerId: number): PrintedDevice[] {
    return (this.deps.devices?.forCustomer(actor, customerId) ?? []).map((d): PrintedDevice => ({
      name: d.variantName ? `${d.productName} (${d.variantName})` : d.productName,
      serial: d.serialSecondary ? `${d.serialPrimary} / ${d.serialSecondary}` : d.serialPrimary,
      invoiceNumber: d.invoiceNumber,
      warrantyEndsOn: d.warranty.state === 'ended' ? null : d.warranty.endsOn,
      // A device on a voided sale is not listed, so "ended" here means it was returned.
      warrantyNote: d.warranty.state === 'ended' ? 'Returned' : null
    }))
  }

  private printOptions(actor: Actor): CustomerDocumentOptions {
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

  // ---- Invoices and allocations (M17-10) -----------------------------------

  getRepayment(
    actor: Actor,
    { customerReceiptId }: { customerReceiptId: number }
  ): CustomerReceiptDetail {
    assertCan(actor, 'customer.view')
    return this.requireReceipt(customerReceiptId)
  }

  /** A customer's credit invoices, oldest first: by default only those with something owed. */
  listInvoices(actor: Actor, filter: CustomerInvoiceListFilter): CustomerInvoice[] {
    assertCan(actor, 'customer.view')
    this.requireCustomer(filter.customerId)
    const timeZone = this.timeZone()
    const today = businessDateOf(this.deps.clock.now(), timeZone)
    const storeDays = this.deps.settings.get().overdueDays
    return this.deps.ledger
      .listInvoices(filter.customerId, (filter.status ?? 'outstanding') === 'outstanding')
      .map((invoice) => {
        const billedOn = businessDateOf(invoice.completedAt, timeZone)
        const terms = invoice.paymentTermsDays ?? null
        // M11-17: a bill with payment terms is due that many days after it was made, and is overdue
        // the day after. Without terms, the store's overdue days apply, as before.
        const dueOn = terms === null ? null : addDays(billedOn, terms)
        return {
          ...invoice,
          dueOn,
          overdue:
            invoice.outstandingMinor > 0 &&
            (dueOn !== null ? dueOn < today : billedOn < addDays(today, -storeDays))
        }
      })
  }

  /** Replace the invoices a repayment is set against. An empty list puts it all on account. */
  setRepaymentAllocations(
    actor: Actor,
    input: CustomerReceiptAllocationUpdate
  ): CustomerReceiptDetail {
    assertCan(actor, 'credit.collect')
    const { db, ledger, audit } = this.deps
    db.transaction(() => {
      const receipt = ledger.findReceipt(input.customerReceiptId)
      if (!receipt) throw new AppError('NOT_FOUND', 'That repayment no longer exists.')
      // A reversed repayment keeps the invoices it had, as a record.
      if (receipt.reversed) {
        throw new AppError(
          'CONFLICT',
          `Repayment ${receipt.receiptNumber} has been reversed and can't be set against invoices.`
        )
      }
      const before = ledger.listAllocations(receipt.customerReceiptId)
      ledger.deleteAllocations(receipt.customerReceiptId)
      const invoices = this.applyAllocations(receipt, input.allocations, actor)
      const describe = (list: { invoiceNumber: string; amountMinor: number }[]) =>
        list.map((a) => ({ invoice: a.invoiceNumber, amount: this.money(a.amountMinor) }))
      if (JSON.stringify(describe(before)) === JSON.stringify(invoices)) return
      audit.change({
        action: 'credit.repayment_allocated',
        actor,
        entity: { type: 'customer_receipt', id: receipt.customerReceiptId },
        details: {
          receiptNumber: receipt.receiptNumber,
          customer: receipt.customerName,
          amount: this.money(receipt.amountMinor),
          before: describe(before),
          invoices,
          onAccount: this.money(
            receipt.amountMinor - input.allocations.reduce((sum, a) => sum + a.amountMinor, 0)
          )
        }
      })
    })
    return this.requireReceipt(input.customerReceiptId)
  }

  /**
   * Set a repayment against invoices, inside the caller's transaction, after
   * any earlier allocations were removed. Returns them as the audit log shows them.
   */
  private applyAllocations(
    receipt: CustomerReceiptRow,
    allocations: readonly CustomerReceiptAllocationInput[],
    actor: Actor
  ): { invoice: string; amount: string }[] {
    const { ledger } = this.deps
    let total = 0
    const seen = new Set<number>()
    const described: { invoice: string; amount: string }[] = []
    allocations.forEach((allocation, index) => {
      const path = `allocations.${index}`
      if (seen.has(allocation.saleId))
        throw invalid(`${path}.saleId`, 'This invoice is listed twice')
      seen.add(allocation.saleId)
      const invoice = ledger.findInvoice(allocation.saleId)
      if (!invoice || invoice.customerId !== receipt.customerId) {
        throw invalid(
          `${path}.saleId`,
          `Choose an invoice of ${receipt.customerName} sold on credit`
        )
      }
      if (allocation.amountMinor > invoice.outstandingMinor) {
        throw invalid(
          `${path}.amountMinor`,
          invoice.outstandingMinor === 0
            ? `${invoice.invoiceNumber} is already paid`
            : `Only ${this.money(invoice.outstandingMinor)} is still owed on ${invoice.invoiceNumber}`
        )
      }
      total += allocation.amountMinor
      if (total > receipt.amountMinor) {
        throw invalid(
          `${path}.amountMinor`,
          `The invoices add up to more than the repayment of ${this.money(receipt.amountMinor)}`
        )
      }
      ledger.insertAllocation({
        customerReceiptId: receipt.customerReceiptId,
        saleId: allocation.saleId,
        amountMinor: allocation.amountMinor,
        userId: actor.userId
      })
      described.push({ invoice: invoice.invoiceNumber, amount: this.money(allocation.amountMinor) })
    })
    return described
  }

  private requireReceipt(customerReceiptId: number): CustomerReceiptDetail {
    const row = this.deps.ledger.findReceipt(customerReceiptId)
    if (!row) throw new AppError('NOT_FOUND', 'That repayment no longer exists.')
    return {
      ...this.toReceipt(row, this.timeZone()),
      allocations: this.deps.ledger.listAllocations(customerReceiptId),
      reversal: this.deps.ledger.findReceiptReversal(customerReceiptId)
    }
  }

  // ---- Reversals (M17-11) --------------------------------------------------

  reverseRepayment(actor: Actor, input: CustomerReceiptReversalInput): CustomerReceiptResult {
    assertCan(actor, 'credit.override')
    const { db, ledger, audit } = this.deps
    const receipt = db.transaction(() => {
      const found = ledger.findReceipt(input.customerReceiptId)
      if (!found) throw new AppError('NOT_FOUND', 'That repayment no longer exists.')
      if (found.reversed) {
        throw new AppError(
          'CONFLICT',
          `Repayment ${found.receiptNumber} has already been reversed.`
        )
      }
      const invoices = ledger.listAllocations(found.customerReceiptId)
      ledger.insertReceiptReversal({
        customerId: found.customerId,
        customerReceiptId: found.customerReceiptId,
        reason: input.reason,
        userId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null
      })
      audit.change({
        action: 'credit.repayment_reversed',
        actor,
        entity: { type: 'customer_receipt', id: found.customerReceiptId },
        details: {
          receiptNumber: found.receiptNumber,
          customer: found.customerName,
          amount: this.money(found.amountMinor),
          method: found.methodName,
          receivedOn: businessDateOf(found.receivedAt, this.timeZone()),
          reason: input.reason,
          ...(invoices.length > 0
            ? {
                invoices: invoices.map((a) => ({
                  invoice: a.invoiceNumber,
                  amount: this.money(a.amountMinor)
                }))
              }
            : {}),
          balanceAfter: this.money(ledger.balance(found.customerId))
        }
      })
      return found
    })
    return {
      receipt: this.requireReceipt(receipt.customerReceiptId),
      balanceMinor: ledger.balance(receipt.customerId)
    }
  }

  private toReceipt(row: CustomerReceiptRow, timeZone: string): CustomerReceipt {
    return { ...row, receivedOn: businessDateOf(row.receivedAt, timeZone) }
  }

  // ---- Opening balance (M17-06) -------------------------------------------

  getOpeningBalance(
    actor: Actor,
    { customerId }: { customerId: number }
  ): CustomerOpeningBalance | null {
    assertCan(actor, 'customer.view')
    this.requireCustomer(customerId)
    const row = this.deps.ledger.findOpeningBalance(customerId)
    return row ? this.toOpeningBalance(row) : null
  }

  setOpeningBalance(actor: Actor, input: CustomerOpeningBalanceInput): CustomerOpeningBalance {
    assertCan(actor, 'credit.override')
    const { db, ledger, audit, clock } = this.deps
    return db.transaction(() => {
      const customer = this.requireCustomer(input.customerId)
      if (!customer.active) {
        throw new AppError(
          'CONFLICT',
          `${customer.name} is archived. Restore them before entering an opening balance.`
        )
      }
      if (ledger.findOpeningBalance(input.customerId)) {
        throw new AppError(
          'CONFLICT',
          `${customer.name} already has an opening balance. Remove it first, then enter the right amount.`
        )
      }
      const occurredAt = startOfBusinessDay(input.asOfDate, this.timeZone())
      if (occurredAt > clock.now()) {
        throw conflict('asOfDate', "The date can't be in the future")
      }
      ledger.insertOpeningBalance({
        customerId: input.customerId,
        amountMinor: input.amountMinor,
        occurredAt,
        userId: actor.userId
      })
      audit.change({
        action: 'customer.opening_balance_set',
        actor,
        entity: { type: 'customer', id: input.customerId },
        details: {
          name: customer.name,
          ...this.readableBalance(input.amountMinor),
          asOf: input.asOfDate,
          balanceAfter: this.money(ledger.balance(input.customerId))
        }
      })
      const saved = ledger.findOpeningBalance(input.customerId)
      if (!saved) throw new Error('The opening balance was not saved')
      return this.toOpeningBalance(saved)
    })
  }

  /** Take the opening balance off the account, so that a corrected one can be entered. */
  reverseOpeningBalance(actor: Actor, input: CustomerOpeningBalanceReversal): void {
    assertCan(actor, 'credit.override')
    const { db, ledger, audit } = this.deps
    db.transaction(() => {
      const customer = this.requireCustomer(input.customerId)
      const opening = ledger.findOpeningBalance(input.customerId)
      if (!opening) {
        throw new AppError('CONFLICT', `${customer.name} has no opening balance to remove.`)
      }
      ledger.insertEntryReversal({
        customerId: input.customerId,
        customerCreditEntryId: opening.customerCreditEntryId,
        reason: input.reason,
        userId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null
      })
      audit.change({
        action: 'customer.opening_balance_reversed',
        actor,
        entity: { type: 'customer', id: input.customerId },
        details: {
          name: customer.name,
          ...this.readableBalance(opening.amountMinor),
          asOf: businessDateOf(opening.occurredAt, this.timeZone()),
          reason: input.reason,
          balanceAfter: this.money(ledger.balance(input.customerId))
        }
      })
    })
  }

  private toOpeningBalance(row: CustomerOpeningBalanceRow): CustomerOpeningBalance {
    return {
      customerCreditEntryId: row.customerCreditEntryId,
      customerId: row.customerId,
      amountMinor: row.amountMinor,
      asOfDate: businessDateOf(row.occurredAt, this.timeZone()),
      recordedAt: row.recordedAt,
      recordedByName: row.recordedByName
    }
  }

  /** The amount as people read it: never negative, with who owes whom beside it. */
  private readableBalance(amountMinor: number): { amount: string; owedBy: 'customer' | 'store' } {
    return {
      amount: this.money(Math.abs(amountMinor)),
      owedBy: amountMinor > 0 ? 'customer' : 'store'
    }
  }

  private requireCustomer(customerId: number): CustomerSummary {
    const found = this.deps.customers.find(customerId)
    if (!found) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
    return found
  }

  private timeZone(): string {
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store first')
    return store.timeZone
  }

  private readableCredit(credit: { allowCredit: boolean; creditLimitMinor: number | null }): {
    allowCredit: boolean
    limit?: string
  } {
    if (!credit.allowCredit) return { allowCredit: false }
    return {
      allowCredit: true,
      limit:
        credit.creditLimitMinor === null ? 'store default' : this.money(credit.creditLimitMinor)
    }
  }

  private readableSettings(settings: CreditSettings): Record<string, string> {
    return {
      defaultLimit:
        settings.defaultLimitMinor === null ? 'none' : this.money(settings.defaultLimitMinor),
      overdueDays: `${settings.overdueDays} days`
    }
  }

  private money(minor: number): string {
    const currency = this.deps.store.get()?.currency
    if (!currency) throw new AppError('SETUP_REQUIRED', 'Set up the store first')
    return formatMoney(minor, currency)
  }
}
