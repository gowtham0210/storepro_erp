import type {
  SalesDocumentDetail,
  SalesDocumentFilter,
  SalesDocumentInput,
  SalesDocumentKind,
  SalesDocumentPage,
  SalesDocumentUpdate
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney } from '@shared/money'
import { businessDateOf, startOfBusinessDay } from '@shared/storeTime'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import type { SalesService } from '../sales/salesService'
import type { StoreRepository } from '../store/storeRepository'
import type { DocumentRecord, SalesDocumentRepository } from './salesDocumentRepository'

export interface SalesDocumentServiceDeps {
  db: Database
  documents: SalesDocumentRepository
  sales: SalesService
  store: StoreRepository
  audit: AuditLog
  clock: Clock
}

const PERMISSION = {
  estimate: 'quote.manage',
  sale_order: 'order.manage',
  delivery_challan: 'challan.manage'
} as const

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
export class SalesDocumentService {
  constructor(private readonly deps: SalesDocumentServiceDeps) {}

  create(actor: Actor, input: SalesDocumentInput): SalesDocumentDetail {
    assertCan(actor, PERMISSION[input.kind])
    const { db, documents, audit } = this.deps
    const id = db.transaction(() => {
      const record = this.record(actor, input.kind, input)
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
      documents.replace(input.salesDocumentId, record)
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
      audit.change({
        action: `${head.kind}.cancelled` as const,
        actor,
        entity: { type: 'sales_document', id: input.salesDocumentId },
        details: {
          ...this.details(this.require(input.salesDocumentId)),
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

  // ---- internals -----------------------------------------------------------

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
