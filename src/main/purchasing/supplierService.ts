import type {
  SupplierInput,
  SupplierListFilter,
  SupplierListPage,
  SupplierSummary,
  SupplierUpdate
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { changesBetween, type AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { conflict, invalid } from '../catalog/catalogService'
import { checkedGstin } from '@shared/regions'
import { businessDateOf } from '@shared/storeTime'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import type { SupplierRepository } from './supplierRepository'

export interface SupplierServiceDeps {
  db: Database
  suppliers: SupplierRepository
  audit: AuditLog
  /** M15-17: the store's time zone and clock, for working out which bills are overdue. */
  timeZone: () => string
  clock: Clock
  /** GST phase C: true for a store that charges GST, whose suppliers' GSTINs are checked on save. */
  chargesGst?: (() => boolean) | undefined
}

function readable(input: SupplierInput): Record<string, unknown> {
  return {
    name: input.name,
    contactPerson: input.contactPerson,
    phone: input.phone,
    email: input.email,
    address: input.address,
    taxRegistrationNumber: input.taxRegistrationNumber,
    paymentTermsDays: input.paymentTermsDays ?? null
  }
}

/** Supplier records (M15-01). Archiving hides a supplier from new documents but keeps history. */
export class SupplierService {
  constructor(private readonly deps: SupplierServiceDeps) {}

  list(actor: Actor, filter: SupplierListFilter = {}): SupplierListPage {
    assertCan(actor, 'supplier.view')
    const today = businessDateOf(this.deps.clock.now(), this.deps.timeZone())
    return this.deps.suppliers.list(filter, today)
  }

  create(actor: Actor, input: SupplierInput): SupplierSummary {
    assertCan(actor, 'supplier.manage')
    const { db, suppliers, audit } = this.deps
    const supplierId = db.transaction(() => {
      this.assertNameFree(input.name, null)
      input = this.checkedTaxNumber(input)
      const id = suppliers.create(input)
      audit.change({
        action: 'supplier.created',
        actor,
        entity: { type: 'supplier', id },
        details: {
          name: input.name,
          ...(input.paymentTermsDays != null ? { paymentTermsDays: input.paymentTermsDays } : {})
        }
      })
      return id
    })
    return this.require(supplierId)
  }

  update(actor: Actor, input: SupplierUpdate): SupplierSummary {
    assertCan(actor, 'supplier.manage')
    const { db, suppliers, audit } = this.deps
    db.transaction(() => {
      const before = this.require(input.supplierId)
      this.assertNameFree(input.name, input.supplierId)
      input = { ...this.checkedTaxNumber(input), supplierId: input.supplierId }
      const after = {
        ...input,
        paymentTermsDays:
          input.paymentTermsDays === undefined ? before.paymentTermsDays : input.paymentTermsDays
      }
      const changes = changesBetween(readable(before), readable(after))
      if (!changes) return
      suppliers.updateDetails(input.supplierId, input)
      audit.change({
        action: 'supplier.updated',
        actor,
        entity: { type: 'supplier', id: input.supplierId },
        details: { name: input.name, changes }
      })
    })
    return this.require(input.supplierId)
  }

  setActive(
    actor: Actor,
    { supplierId, active }: { supplierId: number; active: boolean }
  ): SupplierSummary {
    assertCan(actor, 'supplier.manage')
    const { db, suppliers, audit } = this.deps
    db.transaction(() => {
      const before = this.require(supplierId)
      if (before.active === active) return
      suppliers.setActive(supplierId, active)
      audit.change({
        action: active ? 'supplier.restored' : 'supplier.archived',
        actor,
        entity: { type: 'supplier', id: supplierId },
        details: { name: before.name }
      })
    })
    return this.require(supplierId)
  }

  /**
   * GST phase C: a GSTIN is cleaned (no spaces, capitals) and checked, so a typing mistake is caught
   * here and not by the auditor. Only a store that charges GST checks it; another country's tax
   * number is kept as typed.
   */
  private checkedTaxNumber<T extends SupplierInput>(input: T): T {
    const typed = input.taxRegistrationNumber
    if (typed === null || !this.deps.chargesGst?.()) return input
    if (typed.trim() === '') return { ...input, taxRegistrationNumber: null }
    const { gstin, problem } = checkedGstin(typed)
    if (problem !== null) throw invalid('taxRegistrationNumber', problem)
    return { ...input, taxRegistrationNumber: gstin }
  }

  private assertNameFree(name: string, supplierId: number | null): void {
    const existing = this.deps.suppliers.findByName(name)
    if (existing && existing.supplierId !== supplierId) {
      throw conflict(
        'name',
        existing.active
          ? `There is already a supplier called “${existing.name}”`
          : `There is already a supplier called “${existing.name}” (archived). Restore it instead.`
      )
    }
  }

  private require(supplierId: number): SupplierSummary {
    const found = this.deps.suppliers.find(supplierId)
    if (!found) throw new AppError('NOT_FOUND', 'That supplier no longer exists.')
    return found
  }
}
