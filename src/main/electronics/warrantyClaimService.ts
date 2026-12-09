import type {
  InvoicePrintJobResult,
  OpenWarrantyClaimInput,
  PrintJobResult,
  SaveAsPdf,
  ReplaceWarrantyClaimInput,
  SendWarrantyClaimInput,
  WarrantyClaim,
  WarrantyClaimFilter,
  WarrantyClaimList,
  WarrantyClaimStatus,
  WarrantyClaimStepInput,
  WarrantyClaimStepType
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import {
  checkIdentifiers,
  deviceWarrantyEnd,
  isImeiShaped,
  isPlaceholder,
  warrantyStatus
} from '@shared/serials'
import { businessDateOf } from '@shared/storeTime'
import { buildClaimSlipDocument, renderClaimSlipA4Html } from '@shared/warrantyClaimSlip'
import type { AuditAction } from '@shared/audit'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, can, forbidden, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { Clock } from '../lib/clock'
import type { ModuleService } from '../modules/moduleService'
import type { PrintingService } from '../printing/printingService'
import type { StoreRepository } from '../store/storeRepository'
import type { SerialRepository } from './serialRepository'
import { statusWords, type SerialWarningDetails } from './serialService'
import type { WarrantyClaimRepository } from './warrantyClaimRepository'

export interface WarrantyClaimServiceDeps {
  db: Database
  claims: WarrantyClaimRepository
  serials: SerialRepository
  modules: ModuleService
  audit: AuditLog
  /** The store's time zone, to work out whether the warranty has ended. */
  store: StoreRepository
  clock: Clock
  /** M25-21: prints the claim slip on the receipt printer or on A4. */
  printing: PrintingService
}

const CLAIM_STATUS_WORDS: Record<WarrantyClaimStatus, string> = {
  OPEN: 'open',
  SENT: 'with the service centre',
  REPAIRED: 'repaired',
  REPLACED: 'replaced',
  REJECTED: 'rejected',
  HANDED_BACK: 'handed back to the customer',
  CANCELLED: 'cancelled'
}

/** Which statuses each step may follow, what it is called in a message, and its audit action. */
const STEPS: Record<
  Exclude<WarrantyClaimStepType, 'REPLACED'>,
  { from: readonly WarrantyClaimStatus[]; words: string; action: AuditAction }
> = {
  SENT: { from: ['OPEN'], words: 'sent to the service centre', action: 'warranty.claim_sent' },
  REPAIRED: { from: ['SENT'], words: 'recorded as repaired', action: 'warranty.claim_repaired' },
  REJECTED: { from: ['OPEN', 'SENT'], words: 'rejected', action: 'warranty.claim_rejected' },
  HANDED_BACK: {
    from: ['REPAIRED', 'REPLACED', 'REJECTED'],
    words: 'handed back',
    action: 'warranty.claim_handed_back'
  },
  CANCELLED: { from: ['OPEN'], words: 'cancelled', action: 'warranty.claim_cancelled' }
}

const MAX_LIST = 200

/**
 * Warranty claims (M25-19, Release 1.2.2). A claim records a problem with a device a customer
 * bought and how it ended. Opening one needs only the right to sell, because the customer is at
 * the counter; every later step, and a claim on a device whose warranty has ended, needs
 * `warranty.manage` (D2, D3), which a cashier can get with a manager's approval.
 *
 * A claim never changes stock or the device's status: the device belongs to the customer before
 * and after. A replacement (REPLACED, M25-20) gives the customer a new device from the service
 * centre, which never touches the shop's stock either (D1). Rules: docs/electronics.md §2.2,
 * §4 and §10.
 */
export class WarrantyClaimService {
  constructor(private readonly deps: WarrantyClaimServiceDeps) {}

  open(actor: Actor, input: OpenWarrantyClaimInput): WarrantyClaim {
    assertCan(actor, 'sale.create')
    const { db, claims, serials, modules, audit } = this.deps
    modules.assertEnabled('electronics')
    const problem = input.problem.trim()
    if (problem === '') throw invalid('problem', 'Describe the problem')

    const claimId = db.transaction(() => {
      const already = claims.findByRequestKey(input.requestKey)
      if (already) {
        if (already.serialUnitId !== input.serialUnitId) {
          throw new AppError(
            'CONFLICT',
            'This form was already used for a claim on another device. Close it and start again.'
          )
        }
        return already.claimId
      }

      const device = serials.findById(input.serialUnitId)
      if (!device) throw new AppError('NOT_FOUND', 'That device no longer exists.')
      const sale = device.status === 'SOLD' ? serials.lastSale(device.serialUnitId) : undefined
      if (!sale || sale.endedBy !== null) {
        throw new AppError(
          'CONFLICT',
          `${device.serialPrimary} is ${statusWords(device.status)}. A warranty claim is only for a device a customer has bought.`
        )
      }
      const open = claims.unfinishedClaimFor(device.serialUnitId)
      if (open) {
        throw new AppError(
          'CONFLICT',
          `${device.serialPrimary} already has an open warranty claim, ${open.claimNumber}. Finish or cancel it first.`
        )
      }

      const timeZone = this.deps.store.get()?.timeZone ?? 'UTC'
      const endsOn = deviceWarrantyEnd(sale, timeZone)
      const today = businessDateOf(this.deps.clock.now(), timeZone)
      const outOfWarranty = endsOn === null || warrantyStatus(endsOn, today) === 'expired'
      const typedReason = input.reason?.trim() ?? ''
      if (outOfWarranty) {
        // The reason first, so a cashier has it ready before asking a manager to approve.
        if (typedReason === '') {
          throw invalid(
            'reason',
            endsOn === null
              ? 'This device has no warranty. Give a reason to open a claim anyway.'
              : `The warranty ended on ${endsOn}. Give a reason to open a claim anyway.`
          )
        }
        if (!can(actor, 'warranty.manage')) throw forbidden('warranty.manage', true)
      }

      const created = claims.insertClaim({
        serialUnitId: device.serialUnitId,
        saleItemId: sale.saleItemId,
        problem,
        outOfWarranty,
        reason: outOfWarranty ? typedReason : null,
        openedByUserId: actor.userId,
        approvedByUserId: outOfWarranty ? (actor.override?.approvedBy.userId ?? null) : null,
        requestKey: input.requestKey
      })
      audit.change({
        action: 'warranty.claim_opened',
        actor,
        entity: { type: 'warranty_claim', id: created.claimId },
        details: {
          claimNumber: created.claimNumber,
          product: device.productName,
          serial: device.serialPrimary,
          invoice: sale.invoiceNumber,
          problem,
          warrantyEndsOn: endsOn,
          outOfWarranty,
          ...(outOfWarranty ? { reason: typedReason } : {})
        }
      })
      return created.claimId
    })
    return this.require(claimId)
  }

  send(actor: Actor, input: SendWarrantyClaimInput): WarrantyClaim {
    const serviceCentre = input.serviceCentre.trim()
    if (serviceCentre === '') {
      throw invalid('serviceCentre', 'Name the service centre the device goes to')
    }
    return this.step(actor, 'SENT', input, { serviceCentre })
  }

  repaired(actor: Actor, input: WarrantyClaimStepInput): WarrantyClaim {
    return this.step(actor, 'REPAIRED', input)
  }

  reject(actor: Actor, input: WarrantyClaimStepInput): WarrantyClaim {
    return this.step(actor, 'REJECTED', input, { noteRequired: 'Say why the claim is rejected' })
  }

  /**
   * M25-20: the service centre gave a new device in place of the claimed one (D1). In one
   * transaction: a new device for the same product variant, WARRANTY_REPLACED_OUT on the old
   * device, WARRANTY_REPLACEMENT_IN on the new one (held under the claim's sale line), then the
   * REPLACED step with the warranty end date. The end date is the old device's (D4) unless the
   * service centre gave a new one, which needs a note saying why. Stock does not move.
   */
  replace(actor: Actor, input: ReplaceWarrantyClaimInput): WarrantyClaim {
    if (!can(actor, 'warranty.manage')) throw forbidden('warranty.manage', true)
    const { db, claims, serials, modules, audit } = this.deps
    modules.assertEnabled('electronics')
    const note = input.note?.trim() ?? ''

    const checked = checkIdentifiers(input.serialPrimary, input.serialSecondary ?? null)
    if (!checked.ok) throw invalid(checked.field, checked.message)
    if (isPlaceholder(checked.serialPrimary)) {
      throw invalid('serialPrimary', 'Type the serial number of the new device')
    }

    db.transaction(() => {
      const claim = claims.status(input.claimId)
      if (!claim) throw new AppError('NOT_FOUND', 'That warranty claim no longer exists.')
      if (claim.status !== 'SENT') {
        throw new AppError(
          'CONFLICT',
          `Claim ${claim.claimNumber} is ${CLAIM_STATUS_WORDS[claim.status]}, so it can't be recorded as replaced now. Only a claim with the service centre can.`
        )
      }
      const old = serials.findById(claim.serialUnitId)
      const sale = serials.lastSale(claim.serialUnitId)
      if (!old || !sale) throw new AppError('NOT_FOUND', 'The claimed device no longer exists.')

      for (const [field, value] of [
        ['serialPrimary', checked.serialPrimary],
        ['serialSecondary', checked.serialSecondary]
      ] as const) {
        if (value === null) continue
        const holder = serials.findHolder(
          value,
          isImeiShaped(value) ? { imei: true } : { imei: false, productId: old.productId }
        )
        if (holder) {
          throw invalid(
            field,
            holder.serialUnitId === old.serialUnitId
              ? `${value} is the device being replaced. Type the serial number of the new device`
              : `${value} is already in StorePro: ${holder.productName} ${holder.serialPrimary}, ${statusWords(holder.status)}`
          )
        }
      }

      const timeZone = this.deps.store.get()?.timeZone ?? 'UTC'
      const oldEndsOn = deviceWarrantyEnd(sale, timeZone)
      const typedEndsOn = input.warrantyEndsOn?.trim() ?? ''
      const endsOn = typedEndsOn === '' ? oldEndsOn : typedEndsOn
      if (endsOn === null) {
        throw invalid(
          'warrantyEndsOn',
          'The old device had no warranty. Type the warranty end date the service centre gave'
        )
      }
      const endDateChanged = endsOn !== oldEndsOn
      if (endDateChanged && note === '') {
        throw invalid(
          'note',
          oldEndsOn === null
            ? 'Say where the new warranty end date comes from'
            : `The old device's warranty ended on ${oldEndsOn}. Say why the new device's end date is different`
        )
      }

      if (checked.warnings.length > 0 && !input.confirmImeiWarnings) {
        const details: SerialWarningDetails = {
          requiresConfirmation: true,
          warnings: checked.warnings
        }
        throw new AppError(
          'CONFLICT',
          `${checked.warnings.join('. ')}. Check the number, or confirm to keep it.`,
          details
        )
      }

      const approvedByUserId = actor.override?.approvedBy.userId ?? null
      const newUnitId = serials.insertUnit({
        variantId: old.variantId,
        serialPrimary: checked.serialPrimary,
        serialSecondary: checked.serialSecondary
      })
      serials.insertEvent({
        serialUnitId: old.serialUnitId,
        eventType: 'WARRANTY_REPLACED_OUT',
        byUserId: actor.userId,
        approvedByUserId,
        warrantyClaimId: input.claimId
      })
      serials.insertEvent({
        serialUnitId: newUnitId,
        eventType: 'WARRANTY_REPLACEMENT_IN',
        byUserId: actor.userId,
        approvedByUserId,
        saleItemId: sale.saleItemId,
        warrantyClaimId: input.claimId
      })
      claims.insertStep({
        claimId: input.claimId,
        type: 'REPLACED',
        byUserId: actor.userId,
        approvedByUserId,
        replacementSerialUnitId: newUnitId,
        warrantyEndsOn: endsOn,
        note: note === '' ? null : note
      })
      if (checked.warnings.length > 0) {
        audit.change({
          action: 'serial.imei_warning_confirmed',
          actor,
          details: { product: old.productName, warnings: checked.warnings }
        })
      }
      audit.change({
        action: 'warranty.claim_replaced',
        actor,
        entity: { type: 'warranty_claim', id: input.claimId },
        details: {
          claimNumber: claim.claimNumber,
          product: old.productName,
          oldSerial: old.serialPrimary,
          newSerial: checked.serialPrimary,
          ...(checked.serialSecondary ? { newSecondSerial: checked.serialSecondary } : {}),
          invoice: sale.invoiceNumber,
          warrantyEndsOn: endsOn,
          ...(endDateChanged ? { oldWarrantyEndsOn: oldEndsOn } : {}),
          ...(note === '' ? {} : { note })
        }
      })
    })
    return this.require(input.claimId)
  }

  handBack(actor: Actor, input: WarrantyClaimStepInput): WarrantyClaim {
    return this.step(actor, 'HANDED_BACK', input)
  }

  cancel(actor: Actor, input: WarrantyClaimStepInput): WarrantyClaim {
    return this.step(actor, 'CANCELLED', input, { noteRequired: 'Say why the claim is cancelled' })
  }

  /**
   * M25-21: the claim slip for the customer, on the receipt printer. Anyone who can look a claim
   * up may print it; a print never changes the claim. Each print is in the audit log.
   */
  async printSlip(actor: Actor, { claimId }: { claimId: number }): Promise<PrintJobResult> {
    const { claim, store } = this.forSlip(actor, claimId)
    const config = this.deps.printing.getPrinterConfig(actor)
    const doc = buildClaimSlipDocument(store, claim, {
      paperWidthMm: config.paperWidthMm,
      printedAt: this.deps.clock.now(),
      printedByName: actor.displayName
    })
    const result = await this.deps.printing.printDocument(doc)
    this.auditSlip(actor, claim, 'receipt')
    return result
  }

  /** M25-21: the same slip on A4, on the invoice printer, or saved as a PDF. */
  async printSlipA4(
    actor: Actor,
    { claimId, pdf }: { claimId: number } & SaveAsPdf
  ): Promise<InvoicePrintJobResult> {
    const { claim, store } = this.forSlip(actor, claimId)
    const html = renderClaimSlipA4Html(store, claim, {
      printedAt: this.deps.clock.now(),
      printedByName: actor.displayName
    })
    const result = await this.deps.printing.printA4Html(html, {
      pdf,
      name: `Warranty claim ${claim.claimNumber}`
    })
    // A PDF the person did not save is not a copy; nothing is recorded.
    if (result.printed) this.auditSlip(actor, claim, pdf ? 'pdf' : 'a4')
    return result
  }

  get(actor: Actor, claimId: number): WarrantyClaim {
    assertCan(actor, 'inventory.view')
    this.deps.modules.assertEnabled('electronics')
    return this.require(claimId)
  }

  list(actor: Actor, filter: WarrantyClaimFilter): WarrantyClaimList {
    assertCan(actor, 'inventory.view')
    this.deps.modules.assertEnabled('electronics')
    return this.deps.claims.list({ ...filter, limit: Math.min(filter.limit ?? 50, MAX_LIST) })
  }

  private step(
    actor: Actor,
    type: keyof typeof STEPS,
    input: WarrantyClaimStepInput,
    extra: { serviceCentre?: string; noteRequired?: string } = {}
  ): WarrantyClaim {
    if (!can(actor, 'warranty.manage')) throw forbidden('warranty.manage', true)
    const { db, claims, modules, audit } = this.deps
    modules.assertEnabled('electronics')
    const note = input.note?.trim() ?? ''
    if (extra.noteRequired && note === '') throw invalid('note', extra.noteRequired)
    const rule = STEPS[type]

    db.transaction(() => {
      const claim = claims.status(input.claimId)
      if (!claim) throw new AppError('NOT_FOUND', 'That warranty claim no longer exists.')
      if (!rule.from.includes(claim.status)) {
        throw new AppError(
          'CONFLICT',
          `Claim ${claim.claimNumber} is ${CLAIM_STATUS_WORDS[claim.status]}, so it can't be ${rule.words} now.`
        )
      }
      claims.insertStep({
        claimId: input.claimId,
        type,
        byUserId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null,
        serviceCentre: extra.serviceCentre ?? null,
        note: note === '' ? null : note
      })
      audit.change({
        action: rule.action,
        actor,
        entity: { type: 'warranty_claim', id: input.claimId },
        details: {
          claimNumber: claim.claimNumber,
          from: claim.status,
          ...(extra.serviceCentre ? { serviceCentre: extra.serviceCentre } : {}),
          ...(note === '' ? {} : { note })
        }
      })
    })
    return this.require(input.claimId)
  }

  private forSlip(actor: Actor, claimId: number) {
    assertCan(actor, 'inventory.view')
    this.deps.modules.assertEnabled('electronics')
    const store = this.deps.store.get()
    if (!store) throw new AppError('SETUP_REQUIRED', 'Set up the store before printing')
    return { claim: this.require(claimId), store }
  }

  private auditSlip(actor: Actor, claim: WarrantyClaim, format: 'receipt' | 'a4' | 'pdf'): void {
    this.deps.audit.event({
      action: 'warranty.claim_slip_printed',
      actor,
      entity: { type: 'warranty_claim', id: claim.claimId },
      details: { claimNumber: claim.claimNumber, status: claim.status, format }
    })
  }

  private require(claimId: number): WarrantyClaim {
    const claim = this.deps.claims.find(claimId)
    if (!claim) throw new AppError('NOT_FOUND', 'That warranty claim no longer exists.')
    return claim
  }
}
