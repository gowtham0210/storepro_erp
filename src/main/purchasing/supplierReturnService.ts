import type {
  SupplierCreditNote,
  SupplierCreditNoteAllocationUpdate,
  SupplierCreditNoteDetail,
  SupplierCreditNoteInput,
  SupplierCreditNoteLine,
  SupplierCreditNoteListFilter,
  SupplierCreditNoteListPage,
  SupplierCreditNoteResult,
  SupplierCreditNoteReversalInput,
  SupplierPaymentAllocationInput,
  SupplierReturnableFilter,
  SupplierReturnableLine,
  SupplierReturnDevice,
  SupplierReturnInput,
  SupplierSummary
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney } from '@shared/money'
import { supplierReturnCredits, type SupplierReturnCreditLine } from '@shared/purchaseBill'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'
import { addDays, businessDateOf, startOfBusinessDay } from '@shared/storeTime'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { conflict, invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { SupplierReturnPlan } from '../electronics/serialService'
import type { Clock } from '../lib/clock'
import type { StoreRepository } from '../store/storeRepository'
import type { SupplierLedgerRepository } from './supplierLedgerRepository'
import type { CreditNoteRow, SupplierReturnRepository } from './supplierReturnRepository'
import type { SupplierRepository } from './supplierRepository'

export interface SupplierReturnServiceDeps {
  db: Database
  suppliers: SupplierRepository
  ledger: SupplierLedgerRepository
  returns: SupplierReturnRepository
  store: StoreRepository
  audit: AuditLog
  clock: Clock
  /** M15-20: devices with serial numbers go back by name. Left out when the module is not built in. */
  serials?: SupplierReturnSerialHooks
  /** Settles own stock on linked packs after a pre-link return or reversal. */
  packs?: { settle(actor: Actor, variantIds: readonly number[]): void }
}

/** What the Electronics module does for purchase returns (Release 1.2.2, M15-20). */
export interface SupplierReturnSerialHooks {
  supplierReturnDevices(
    goodsReceiptItemId: number,
    variantId: number
  ): SupplierReturnDevice[] | null
  planSupplierReturn(
    actor: Actor,
    lines: readonly {
      goodsReceiptItemId: number
      variantId: number
      quantityMilli: number
      serialUnitIds?: readonly number[] | undefined
    }[]
  ): SupplierReturnPlan | null
  devicesOnSupplierReturn(
    supplierCreditNoteId: number
  ): Map<number, { serialPrimary: string; serialSecondary: string | null; faulty: boolean }[]>
  assertSupplierReturnReversible(
    supplierCreditNoteId: number,
    goodsLines: readonly {
      supplierCreditNoteItemId: number
      variantId: number
      quantityMilli: number
    }[]
  ): void
  reverseSupplierReturn(
    actor: Actor,
    supplierCreditNoteId: number
  ): { serial: string; faulty: boolean }[]
}

const DEFAULT_PAGE_SIZE = 50

/**
 * Goods sent back to a supplier, and supplier credit notes (Release 1.1,
 * M15-13 and M15-14).
 *
 * A **purchase return** sends goods from a received bill back to the supplier.
 * It takes the goods out of stock and lowers what the store owes by their cost
 * on that bill, plus their GST (and remaining bill round-off once the whole bill
 * has gone back) when the bill included GST. It can't send back more than was
 * received (less what already went back), or more than is on the shelf. By
 * default its value is set against the bill the goods came from.
 *
 * A **supplier credit note** is a credit with no goods going back: a rate
 * difference, a discount, compensation. It lowers what the store owes and
 * never touches stock. Both are kept as one append-only record with lines;
 * a return is the one that has goods on it.
 *
 * What a note leaves unsettled is credit the store can set against a later
 * bill. Setting it against bills never changes the balance (the note already
 * did); it only decides whether a bill shows as unpaid, part-paid or paid.
 *
 * A note entered by mistake is **reversed**, never edited or deleted. A
 * reversal takes the amount back onto the balance and puts any goods back in
 * stock. The note stays in the list and the statement, marked reversed.
 *
 * Money owed now includes GST; GST input credit on returns in the GST workbook
 * still waits for the practitioner.
 */
export class SupplierReturnService {
  constructor(private readonly deps: SupplierReturnServiceDeps) {}

  listReturnable(actor: Actor, filter: SupplierReturnableFilter): SupplierReturnableLine[] {
    assertCan(actor, 'supplier.view')
    this.requireSupplier(filter.supplierId)
    return this.deps.returns
      .listReturnable(filter.supplierId, filter.goodsReceiptId ?? null)
      .map((line) => {
        // An item that tracks serial numbers goes back one named device at a time (M15-20).
        const devices =
          this.deps.serials?.supplierReturnDevices(line.goodsReceiptItemId, line.variantId) ?? null
        if (devices === null) return line
        return {
          ...line,
          devices,
          returnableMilli: Math.min(
            1000 * devices.length,
            Math.max(0, line.receivedMilli - line.returnedMilli)
          )
        }
      })
  }

  // ---- M15-13: goods going back ---------------------------------------------

  recordReturn(actor: Actor, input: SupplierReturnInput): SupplierCreditNoteResult {
    assertCan(actor, 'purchase.return')
    const { db, returns, ledger, audit } = this.deps

    const noteId = db.transaction(() => {
      const already = this.existingByKey(input.requestKey, input.supplierId)
      if (already !== null) return already

      const supplier = this.requireActiveSupplier(input.supplierId, 'a return')
      const issuedAt = this.datedAt(input.returnedOn, 'returnedOn')

      // Check every item before anything is written, so the message names the first problem.
      const lines = input.items.map((item, index) => {
        const path = `items.${index}.quantityMilli`
        const row = returns.findReturnableItem(item.goodsReceiptItemId)
        if (!row || row.supplierId !== input.supplierId) {
          throw invalid(
            `items.${index}.goodsReceiptItemId`,
            `Choose goods from a received bill from ${supplier.name}`
          )
        }
        if (!row.allowsFraction && item.quantityMilli % QUANTITY_SCALE !== 0) {
          throw invalid(path, `${row.name} is sold in whole units`)
        }
        const left = row.quantityMilli - row.returnedMilli
        if (item.quantityMilli > left) {
          throw invalid(
            path,
            left === 0
              ? `All of ${row.name} on this bill has already gone back`
              : `Only ${formatQuantity(left)} of ${row.name} is left on this bill to send back`
          )
        }
        return { row, quantityMilli: item.quantityMilli, path }
      })

      // M15-20: items that track serial numbers name their devices. A faulty device goes back too,
      // but it was never counted in stock, so it does not lower stock again (D5).
      const plan =
        this.deps.serials?.planSupplierReturn(
          actor,
          lines.map((l, index) => ({
            goodsReceiptItemId: l.row.goodsReceiptItemId,
            variantId: l.row.variantId,
            quantityMilli: l.quantityMilli,
            serialUnitIds: input.items[index]?.serialUnitIds
          }))
        ) ?? null
      for (const { row, quantityMilli, path } of lines) {
        // Goods that are not on the shelf cannot go back, whatever the store's stock rule says.
        const fromShelf = quantityMilli - (plan?.faultyMilli(row.goodsReceiptItemId) ?? 0)
        if (row.tracksInventory && fromShelf > (row.onHandMilli ?? 0)) {
          throw invalid(
            path,
            `Only ${formatQuantity(Math.max(0, row.onHandMilli ?? 0))} of ${row.name} is in stock`
          )
        }
      }

      const chosenByBill = new Map<number, Map<number, number>>()
      for (const { row, quantityMilli } of lines) {
        const map = chosenByBill.get(row.goodsReceiptId) ?? new Map<number, number>()
        map.set(row.goodsReceiptItemId, quantityMilli)
        chosenByBill.set(row.goodsReceiptId, map)
      }
      const creditByItem = new Map<number, SupplierReturnCreditLine>()
      for (const [goodsReceiptId, chosen] of chosenByBill) {
        const bill = returns.findBillForReturn(goodsReceiptId)
        if (!bill) continue
        for (const credit of supplierReturnCredits(bill, chosen)) {
          creditByItem.set(credit.goodsReceiptItemId, credit)
        }
      }

      const id = returns.insertNote({
        requestKey: input.requestKey,
        isReturn: true,
        supplierId: input.supplierId,
        issuedAt,
        supplierReference: input.supplierReference,
        reason: input.note ? `${input.reason}: ${input.note}` : input.reason,
        userId: actor.userId
      })
      const valueByBill = new Map<number, number>()
      const noteItemIds = new Map<number, number>()
      let totalGstMinor = 0
      lines.forEach(({ row, quantityMilli }, index) => {
        const credit = creditByItem.get(row.goodsReceiptItemId)
        if (!credit)
          throw new AppError('INTERNAL', 'The value of the return could not be worked out')
        const noteItemId = returns.insertGoodsLine({
          supplierCreditNoteId: id,
          lineNumber: index + 1,
          goodsReceiptItemId: row.goodsReceiptItemId,
          quantityMilli,
          creditAmountMinor: credit.creditMinor,
          gstMinor: credit.gstMinor
        })
        noteItemIds.set(row.goodsReceiptItemId, noteItemId)
        valueByBill.set(
          row.goodsReceiptId,
          (valueByBill.get(row.goodsReceiptId) ?? 0) + credit.creditMinor
        )
        totalGstMinor += credit.gstMinor
      })

      // The devices go back with their lines, in the same transaction (a trigger checks each one).
      const sent = plan?.record(noteItemIds) ?? []
      this.deps.packs?.settle(
        actor,
        lines.map(({ row }) => row.variantId)
      )

      // Set the value against the bills the goods came from, as far as each still owes.
      const settled: { receipt: string; amount: string }[] = []
      if (input.settleAgainstBills !== false) {
        for (const [goodsReceiptId, value] of valueByBill) {
          const bill = ledger.findBill(goodsReceiptId)
          const amountMinor = Math.min(value, bill?.outstandingMinor ?? 0)
          if (!bill || amountMinor <= 0) continue
          returns.insertAllocation({
            supplierCreditNoteId: id,
            goodsReceiptId,
            amountMinor,
            userId: actor.userId
          })
          settled.push({ receipt: bill.receiptNumber, amount: this.formatAmount(amountMinor) })
        }
      }

      const saved = this.requireNote(id)
      audit.change({
        action: 'supplier.return_recorded',
        actor,
        entity: { type: 'supplier_credit_note', id },
        details: {
          number: saved.creditNoteNumber,
          supplier: supplier.name,
          amount: this.formatAmount(saved.totalMinor),
          ...(totalGstMinor !== 0 ? { gst: this.formatAmount(totalGstMinor) } : {}),
          reason: saved.reason,
          returnedOn: input.returnedOn,
          ...(input.supplierReference ? { supplierReference: input.supplierReference } : {}),
          items: returns.listLines(id).map((line) => ({
            item: line.description,
            quantity: formatQuantity(line.quantityMilli ?? 0),
            bill: line.receiptNumber
          })),
          ...(sent.length > 0
            ? {
                devices: sent.map((d) => ({
                  serial: d.serial,
                  state: d.faulty ? 'faulty (stock not lowered)' : 'in stock'
                }))
              }
            : {}),
          ...(settled.length > 0 ? { settledAgainst: settled } : {}),
          balanceAfter: this.formatAmount(ledger.balance(input.supplierId))
        }
      })
      return id
    })
    return this.result(noteId)
  }

  // ---- M15-14: credit notes ----------------------------------------------------

  recordCreditNote(actor: Actor, input: SupplierCreditNoteInput): SupplierCreditNoteResult {
    assertCan(actor, 'purchase.return')
    const { db, returns, ledger, audit } = this.deps

    const noteId = db.transaction(() => {
      const already = this.existingByKey(input.requestKey, input.supplierId)
      if (already !== null) return already

      const supplier = this.requireActiveSupplier(input.supplierId, 'a credit note')
      const issuedAt = this.datedAt(input.issuedOn, 'issuedOn')

      const id = returns.insertNote({
        requestKey: input.requestKey,
        isReturn: false,
        supplierId: input.supplierId,
        issuedAt,
        supplierReference: input.supplierReference,
        reason: input.reason,
        userId: actor.userId
      })
      input.lines.forEach((line, index) => {
        returns.insertAmountLine({
          supplierCreditNoteId: id,
          lineNumber: index + 1,
          description: line.description,
          creditAmountMinor: line.amountMinor
        })
      })
      const saved = this.requireNote(id)
      audit.change({
        action: 'supplier.credit_note_recorded',
        actor,
        entity: { type: 'supplier_credit_note', id },
        details: {
          number: saved.creditNoteNumber,
          supplier: supplier.name,
          amount: this.formatAmount(saved.totalMinor),
          reason: input.reason,
          issuedOn: input.issuedOn,
          ...(input.supplierReference ? { supplierReference: input.supplierReference } : {}),
          lines: input.lines.map((line) => ({
            description: line.description,
            amount: this.formatAmount(line.amountMinor)
          })),
          balanceAfter: this.formatAmount(ledger.balance(input.supplierId))
        }
      })
      return id
    })
    return this.result(noteId)
  }

  listNotes(actor: Actor, filter: SupplierCreditNoteListFilter): SupplierCreditNoteListPage {
    assertCan(actor, 'supplier.view')
    this.requireSupplier(filter.supplierId)
    const page = this.deps.returns.list(filter.supplierId, {
      limit: filter.limit ?? DEFAULT_PAGE_SIZE,
      offset: filter.offset ?? 0
    })
    const timeZone = this.timeZone()
    return { total: page.total, items: page.items.map((row) => this.toNote(row, timeZone)) }
  }

  getNote(actor: Actor, { supplierCreditNoteId }: { supplierCreditNoteId: number }) {
    assertCan(actor, 'supplier.view')
    return this.requireDetail(supplierCreditNoteId)
  }

  // ---- Setting a note against bills --------------------------------------------

  /** Replace the bills a note is set against. An empty list leaves all of it as credit for later. */
  setAllocations(
    actor: Actor,
    input: SupplierCreditNoteAllocationUpdate
  ): SupplierCreditNoteDetail {
    assertCan(actor, 'purchase.return')
    const { db, returns, audit } = this.deps
    db.transaction(() => {
      const note = this.requireNote(input.supplierCreditNoteId)
      if (note.reversed) {
        throw new AppError(
          'CONFLICT',
          `${note.creditNoteNumber} has been reversed and can't be set against bills.`
        )
      }
      const before = returns.listAllocations(note.supplierCreditNoteId)
      returns.deleteAllocations(note.supplierCreditNoteId)
      const bills = this.applyAllocations(note, input.allocations, actor)
      const describe = (list: { receiptNumber: string; amountMinor: number }[]) =>
        list.map((a) => ({ receipt: a.receiptNumber, amount: this.formatAmount(a.amountMinor) }))
      if (JSON.stringify(describe(before)) === JSON.stringify(bills)) return
      const used = input.allocations.reduce((sum, a) => sum + a.amountMinor, 0)
      audit.change({
        action: 'supplier.credit_note_allocated',
        actor,
        entity: { type: 'supplier_credit_note', id: note.supplierCreditNoteId },
        details: {
          number: note.creditNoteNumber,
          supplier: note.supplierName,
          amount: this.formatAmount(note.totalMinor),
          before: describe(before),
          bills,
          credit: this.formatAmount(note.totalMinor - used)
        }
      })
    })
    return this.requireDetail(input.supplierCreditNoteId)
  }

  // ---- Reversal ----------------------------------------------------------------

  reverse(actor: Actor, input: SupplierCreditNoteReversalInput): SupplierCreditNoteResult {
    assertCan(actor, 'purchase.return')
    const { db, returns, ledger, audit } = this.deps
    const found = db.transaction(() => {
      const note = this.requireNote(input.supplierCreditNoteId)
      if (note.reversed) {
        throw new AppError('CONFLICT', `${note.creditNoteNumber} has already been reversed.`)
      }
      // Stock goes up by the in-stock quantity, so a tracked item's devices must be named on the note.
      this.deps.serials?.assertSupplierReturnReversible(
        note.supplierCreditNoteId,
        returns.goodsLines(note.supplierCreditNoteId)
      )
      const goodsVariantIds =
        note.kind === 'return' ? returns.goodsVariantIds(note.supplierCreditNoteId) : []
      const lines = returns.listLines(note.supplierCreditNoteId)
      returns.insertReversal({
        supplierId: note.supplierId,
        supplierCreditNoteId: note.supplierCreditNoteId,
        reason: input.reason,
        userId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null
      })
      // Each device goes back to where it was; a trigger checks the reversal now exists.
      const backInShop =
        this.deps.serials?.reverseSupplierReturn(actor, note.supplierCreditNoteId) ?? []
      if (goodsVariantIds.length > 0) {
        this.deps.packs?.settle(actor, goodsVariantIds)
      }
      audit.change({
        action: 'supplier.credit_note_reversed',
        actor,
        entity: { type: 'supplier_credit_note', id: note.supplierCreditNoteId },
        details: {
          number: note.creditNoteNumber,
          supplier: note.supplierName,
          kind: note.kind,
          amount: this.formatAmount(note.totalMinor),
          reason: input.reason,
          ...(note.kind === 'return'
            ? {
                goodsBackInStock: lines.map((line) => ({
                  item: line.description,
                  quantity: formatQuantity(line.quantityMilli ?? 0)
                })),
                ...(backInShop.length > 0
                  ? {
                      devicesBack: backInShop.map((d) => ({
                        serial: d.serial,
                        state: d.faulty ? 'faulty' : 'in stock'
                      }))
                    }
                  : {})
              }
            : {}),
          balanceAfter: this.formatAmount(ledger.balance(note.supplierId))
        }
      })
      return note
    })
    return this.result(found.supplierCreditNoteId)
  }

  // ---- Helpers -------------------------------------------------------------------

  /** Set a note against bills, inside the caller's transaction, after any earlier ones were removed. */
  private applyAllocations(
    note: CreditNoteRow,
    allocations: readonly SupplierPaymentAllocationInput[],
    actor: Actor
  ): { receipt: string; amount: string }[] {
    const { ledger, returns } = this.deps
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
      if (!bill || bill.supplierId !== note.supplierId) {
        throw invalid(`${path}.goodsReceiptId`, `Choose a received bill from ${note.supplierName}`)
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
      if (total > note.totalMinor) {
        throw invalid(
          `${path}.amountMinor`,
          `The bills add up to more than the note of ${this.formatAmount(note.totalMinor)}`
        )
      }
      returns.insertAllocation({
        supplierCreditNoteId: note.supplierCreditNoteId,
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

  /** A repeated request key returns the note already saved, if it was for the same supplier. */
  private existingByKey(requestKey: string, supplierId: number): number | null {
    const already = this.deps.returns.findIdByRequestKey(requestKey)
    if (already === null) return null
    if (this.deps.returns.find(already)?.supplierId !== supplierId) {
      throw new AppError(
        'CONFLICT',
        'This form was already used for a different note. Close it and start again.'
      )
    }
    return already
  }

  /** Today's note is dated now. An earlier one is dated at the end of its day. */
  private datedAt(date: string, field: string): number {
    const timeZone = this.timeZone()
    const now = this.deps.clock.now()
    const today = businessDateOf(now, timeZone)
    if (date > today) throw conflict(field, "The date can't be in the future")
    return date === today ? now : startOfBusinessDay(addDays(date, 1), timeZone) - 1
  }

  private result(supplierCreditNoteId: number): SupplierCreditNoteResult {
    const creditNote = this.requireDetail(supplierCreditNoteId)
    return { creditNote, balanceMinor: this.deps.ledger.balance(creditNote.supplierId) }
  }

  private requireDetail(supplierCreditNoteId: number): SupplierCreditNoteDetail {
    const row = this.requireNote(supplierCreditNoteId)
    const { returns } = this.deps
    return {
      ...this.toNote(row, this.timeZone()),
      lines: this.withDevices(supplierCreditNoteId, returns.listLines(supplierCreditNoteId)),
      allocations: returns.listAllocations(supplierCreditNoteId),
      reversal: returns.findReversal(supplierCreditNoteId)
    }
  }

  /** The devices that went back on each goods line (M15-20), for the note's details. */
  private withDevices(
    supplierCreditNoteId: number,
    lines: SupplierCreditNoteLine[]
  ): SupplierCreditNoteLine[] {
    const byLine = this.deps.serials?.devicesOnSupplierReturn(supplierCreditNoteId)
    if (!byLine || byLine.size === 0) return lines
    return lines.map((line) => ({ ...line, devices: byLine.get(line.lineNumber) ?? [] }))
  }

  private requireNote(supplierCreditNoteId: number): CreditNoteRow {
    const row = this.deps.returns.find(supplierCreditNoteId)
    if (!row) throw new AppError('NOT_FOUND', 'That credit note no longer exists.')
    return row
  }

  private toNote(row: CreditNoteRow, timeZone: string): SupplierCreditNote {
    return { ...row, issuedOn: businessDateOf(row.issuedAt, timeZone) }
  }

  private formatAmount(amountMinor: number): string {
    const currency = this.deps.store.get()?.currency
    if (!currency) throw new AppError('SETUP_REQUIRED', 'Set up the store first')
    return formatMoney(amountMinor, currency)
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

  private requireActiveSupplier(supplierId: number, what: string): SupplierSummary {
    const supplier = this.requireSupplier(supplierId)
    if (!supplier.active) {
      throw new AppError(
        'CONFLICT',
        `${supplier.name} is archived. Restore the supplier before recording ${what}.`
      )
    }
    return supplier
  }
}
