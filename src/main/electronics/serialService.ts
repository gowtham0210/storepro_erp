import { AppError } from '@shared/ipc/errors'
import {
  isImeiShaped,
  checkIdentifiers,
  cleanIdentifier,
  isPlaceholder,
  placeholderSerial
} from '@shared/serials'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, can, forbidden, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { ModuleService } from '../modules/moduleService'
import type {
  SerialDevice,
  SerialHistoryEntry,
  SerialHolder,
  SerialLine,
  SerialRepository,
  SerialVariantInfo
} from './serialRepository'

export interface SerialServiceDeps {
  db: Database
  serials: SerialRepository
  modules: ModuleService
  audit: AuditLog
}

/** One device on a line: its identifiers as typed, or `null` for a device with no serial. */
export interface SerialEntry {
  serialPrimary: string | null
  serialSecondary?: string | null
}

/** The document that brings the devices in: one goods-receipt line, or one adjustment line. */
export type SerialSource =
  | { kind: 'receipt'; goodsReceiptItemId: number }
  | { kind: 'adjustment'; stockAdjustmentItemId: number }

export interface AddDevicesInput {
  source: SerialSource
  /** One entry per unit on the line. */
  entries: readonly SerialEntry[]
  /** Needed (and used for every one) when an entry has no serial; needs `serial.override`. */
  placeholderReason?: string
  /** The person has seen the IMEI check-digit warnings and wants to go on. */
  confirmImeiWarnings?: boolean
}

export interface SerialWarningDetails {
  requiresConfirmation: true
  warnings: string[]
}

/** How many serials the audit entry of a business event lists (docs/electronics.md §10). */
export const AUDIT_SERIAL_LIMIT = 15

/** For a business event's audit entry: the first serials, and how many there were. */
export function serialAuditSummary(devices: readonly SerialDevice[]): {
  count: number
  serials: string[]
} {
  return {
    count: devices.length,
    serials: devices.slice(0, AUDIT_SERIAL_LIMIT).map((d) => d.serialPrimary)
  }
}

function describeHolder(holder: SerialHolder): string {
  const name = holder.variantName
    ? `${holder.productName} ${holder.variantName}`
    : holder.productName
  return `${name}, ${statusWords(holder.status)}`
}

export function statusWords(status: SerialHolder['status']): string {
  switch (status) {
    case 'IN_STOCK':
      return 'in stock'
    case 'SOLD':
      return 'sold'
    case 'FAULTY':
      return 'faulty'
    case 'WRITTEN_OFF':
      return 'written off'
  }
}

/**
 * Serial and IMEI numbers (M25-02): bringing devices in, finding a device, its history
 * and its status. Rules are in docs/electronics.md.
 *
 * `addDevices` is called by the services that own a stock document (goods receipt,
 * stock adjustment) inside their own transaction, so the stock lines, the devices and
 * the audit entry are saved together or not at all. A store with the module off is
 * not affected: every method refuses while it is switched off.
 */
export class SerialService {
  constructor(private readonly deps: SerialServiceDeps) {}

  /** Find devices by a serial or IMEI, either slot. A typed value is cleaned first. */
  find(actor: Actor, text: string): SerialDevice[] {
    assertCan(actor, 'inventory.view')
    this.deps.modules.assertEnabled('electronics')
    const trimmed = text.trim().toUpperCase()
    if (trimmed === '') return []
    // A placeholder is looked up as it is: it can't be typed in as a new serial.
    const cleaned = isPlaceholder(trimmed)
      ? { ok: true as const, value: trimmed }
      : cleanIdentifier(trimmed)
    if (!cleaned.ok) return []
    return this.deps.serials.findByIdentifier(cleaned.value)
  }

  get(actor: Actor, serialUnitId: number): SerialDevice {
    assertCan(actor, 'inventory.view')
    this.deps.modules.assertEnabled('electronics')
    return this.require(serialUnitId)
  }

  /** A device's history, oldest first. */
  history(actor: Actor, serialUnitId: number): SerialHistoryEntry[] {
    assertCan(actor, 'inventory.view')
    this.deps.modules.assertEnabled('electronics')
    this.require(serialUnitId)
    return this.deps.serials.history(serialUnitId)
  }

  /**
   * Bring devices in against one stock line: a `RECEIVED` (goods receipt) or `ADJUSTED_IN`
   * (stock adjustment) entry for each. The number of entries must equal the line's
   * quantity. Nothing is saved if any serial is blank, repeated, already in StorePro, or
   * breaks the rules. A device with no serial needs `serial.override` and a reason.
   *
   * Call it inside the transaction that saves the line. The caller writes the
   * business event's own audit entry, using `serialAuditSummary`.
   */
  addDevices(actor: Actor, input: AddDevicesInput): SerialDevice[] {
    const { db, serials, modules, audit } = this.deps
    modules.assertEnabled('electronics')
    return db.transaction(() => {
      const line =
        input.source.kind === 'receipt'
          ? serials.receiptLine(input.source.goodsReceiptItemId)
          : serials.adjustmentLine(input.source.stockAdjustmentItemId)
      if (!line) throw new AppError('NOT_FOUND', 'That stock line no longer exists.')
      const variant = this.requireTrackedVariant(line.variantId)
      this.assertCount(variant, line, input.entries.length)

      const placeholders = input.entries.filter((e) => this.isBlank(e.serialPrimary)).length
      const reason = input.placeholderReason?.trim() ?? ''
      if (placeholders > 0) {
        if (!can(actor, 'serial.override')) throw forbidden('serial.override', true)
        if (reason === '') {
          throw invalid(
            'placeholderReason',
            'Give a reason for bringing in a device with no serial number'
          )
        }
      }

      // Clean and check every typed entry before anything is saved.
      const warnings: string[] = []
      const clean = input.entries.map((entry, index) => {
        if (this.isBlank(entry.serialPrimary)) {
          if (entry.serialSecondary?.trim()) {
            throw invalid(
              `entries.${index}.serialSecondary`,
              'A device with no serial number cannot have an IMEI'
            )
          }
          return null
        }
        const checked = checkIdentifiers(entry.serialPrimary as string, entry.serialSecondary)
        if (!checked.ok) throw invalid(`entries.${index}.${checked.field}`, checked.message)
        warnings.push(...checked.warnings)
        return checked
      })

      this.assertNoRepeats(clean)
      clean.forEach((checked, index) => {
        if (checked) this.assertNotTaken(checked, variant, index)
      })

      if (warnings.length > 0 && !input.confirmImeiWarnings) {
        const details: SerialWarningDetails = { requiresConfirmation: true, warnings }
        throw new AppError(
          'CONFLICT',
          `${warnings.join('. ')}. Check the number, or confirm to keep it.`,
          details
        )
      }

      const eventType = input.source.kind === 'receipt' ? 'RECEIVED' : 'ADJUSTED_IN'
      const approvedByUserId = actor.override?.approvedBy.userId ?? null
      const devices: SerialDevice[] = clean.map((checked) => {
        let unitId: number
        if (checked) {
          unitId = serials.insertUnit({
            variantId: variant.variantId,
            serialPrimary: checked.serialPrimary,
            serialSecondary: checked.serialSecondary
          })
        } else {
          const id = serials.nextUnitId()
          unitId = serials.insertUnit({
            serialUnitId: id,
            variantId: variant.variantId,
            serialPrimary: placeholderSerial(id),
            serialSecondary: null
          })
        }
        serials.insertEvent({
          serialUnitId: unitId,
          eventType,
          byUserId: actor.userId,
          approvedByUserId: checked ? null : approvedByUserId,
          ...(input.source.kind === 'receipt'
            ? { goodsReceiptItemId: input.source.goodsReceiptItemId }
            : { stockAdjustmentItemId: input.source.stockAdjustmentItemId }),
          reason: checked ? null : reason
        })
        return this.require(unitId)
      })

      if (warnings.length > 0) {
        audit.change({
          action: 'serial.imei_warning_confirmed',
          actor,
          details: { product: variant.name, warnings }
        })
      }
      if (placeholders > 0) {
        const made = devices.filter((d) => d.isPlaceholder)
        audit.change({
          action: 'serial.placeholder_created',
          actor,
          details: { product: variant.name, reason, ...serialAuditSummary(made) }
        })
        audit.change({
          action: 'serial.override_used',
          actor,
          details: {
            product: variant.name,
            what: 'brought in without a serial number',
            count: placeholders,
            reason
          }
        })
      }
      return devices
    })
  }

  private isBlank(value: string | null | undefined): boolean {
    return value === null || value === undefined || value.trim() === ''
  }

  private require(serialUnitId: number): SerialDevice {
    const device = this.deps.serials.findById(serialUnitId)
    if (!device) throw new AppError('NOT_FOUND', 'That device no longer exists.')
    return device
  }

  private requireTrackedVariant(variantId: number): SerialVariantInfo {
    const variant = this.deps.serials.variantInfo(variantId)
    if (!variant) throw new AppError('NOT_FOUND', 'That item no longer exists.')
    if (!variant.tracksSerials) {
      throw new AppError('CONFLICT', `${variant.name} does not track serial numbers.`)
    }
    return variant
  }

  private assertCount(variant: SerialVariantInfo, line: SerialLine, entries: number): void {
    if (line.quantityMilli <= 0 || line.quantityMilli % 1000 !== 0) {
      throw new AppError(
        'CONFLICT',
        `${variant.name}: a device line must add a whole number of units.`
      )
    }
    if (line.deviceCount > 0) {
      throw new AppError(
        'CONFLICT',
        `${variant.name}: serial numbers are already saved for this line.`
      )
    }
    const units = line.quantityMilli / 1000
    if (entries !== units) {
      throw invalid(
        'entries',
        `${variant.name}: ${units} ${units === 1 ? 'device needs' : 'devices need'} ${units} serial ${units === 1 ? 'number' : 'numbers'}, but ${entries} ${entries === 1 ? 'was' : 'were'} given`
      )
    }
  }

  /** A value twice in the list: an IMEI anywhere (either slot), any other serial within the line. */
  private assertNoRepeats(
    clean: readonly ({ serialPrimary: string; serialSecondary: string | null } | null)[]
  ): void {
    const seen = new Map<string, number>()
    clean.forEach((checked, index) => {
      if (!checked) return
      for (const [field, value] of [
        ['serialPrimary', checked.serialPrimary],
        ['serialSecondary', checked.serialSecondary]
      ] as const) {
        if (value === null) continue
        const earlier = seen.get(value)
        if (earlier !== undefined) {
          throw invalid(
            `entries.${index}.${field}`,
            `${value} is entered twice (rows ${earlier + 1} and ${index + 1})`
          )
        }
        seen.set(value, index)
      }
    })
  }

  private assertNotTaken(
    checked: { serialPrimary: string; serialSecondary: string | null },
    variant: SerialVariantInfo,
    index: number
  ): void {
    for (const [field, value] of [
      ['serialPrimary', checked.serialPrimary],
      ['serialSecondary', checked.serialSecondary]
    ] as const) {
      if (value === null) continue
      const holder = this.deps.serials.findHolder(
        value,
        isImeiShaped(value) ? { imei: true } : { imei: false, productId: variant.productId }
      )
      if (holder) {
        throw invalid(
          `entries.${index}.${field}`,
          `${value} is already in StorePro: ${describeHolder(holder)}`
        )
      }
    }
  }
}
