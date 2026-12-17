import type {
  CorrectedSerial,
  CorrectSerialInput,
  HeldBillSerial,
  ReceiptSerialsInput,
  ReturnableSerial,
  ReturnInputSerial,
  SaleSerialMatch,
  SerialLookupDevice,
  SerialLookupResult,
  SerialLookupWarranty,
  CustomerDevice,
  SerialSettings,
  StockSerialsInput,
  SupplierReturnDevice,
  SetSerialTracking as SetTrackingInput
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { businessDateOf } from '@shared/storeTime'
import {
  deviceWarrantyEnd,
  isImeiShaped,
  checkIdentifiers,
  warrantyStatus,
  cleanIdentifier,
  isPlaceholder,
  placeholderSerial
} from '@shared/serials'
import { changesBetween, type AuditLog } from '../audit/auditLog'
import { assertCan, can, forbidden, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { TrackedGoodsAction, TrackedGoodsGuard } from '../inventory/trackedGoodsGuard'
import type { Clock } from '../lib/clock'
import type { ModuleService } from '../modules/moduleService'
import type { StoreRepository } from '../store/storeRepository'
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
  /** M25-11: the store's time zone, to work out warranty end dates and today. */
  store: StoreRepository
  clock: Clock
  /** Inventory Phase 3: serial-tracked products cannot have pack links. */
  hasPackLinks?: (productId: number) => boolean
}

/** M15-20: what `planSupplierReturn` found, ready to be saved with the note. */
export interface SupplierReturnPlan {
  /** Faulty devices on this bill line: they go back without lowering stock again (D5). */
  faultyMilli(goodsReceiptItemId: number): number
  /** Writes one event for each device, once the note's lines exist (bill line id to note line id). */
  record(
    noteItemIds: ReadonlyMap<number, number>
  ): { goodsReceiptItemId: number; serial: string; faulty: boolean }[]
}

/** A device that came back on a return, for the audit entry. */
export interface ReturnedDevice {
  serial: string
  condition: 'sealed' | 'opened' | 'faulty'
  disposition: 'restock' | 'quarantine' | 'write_off'
}

/** The most devices one lookup shows. */
export const LOOKUP_LIMIT = 25
/** Most devices listed for one customer. */
export const CUSTOMER_DEVICES_LIMIT = 200

/** One device on a line: its identifiers as typed, or `null` for a device with no serial. */
export interface SerialEntry {
  serialPrimary: string | null
  serialSecondary?: string | null | undefined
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

export type { SerialSettings, SetSerialTracking as SetTrackingInput } from '@shared/ipc/contract'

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

/** A validation error from `addDevices`, with its field paths placed under the receipt line. */
function forLine(error: unknown, lineNumber: number): unknown {
  if (
    error instanceof AppError &&
    error.code === 'VALIDATION_FAILED' &&
    Array.isArray(error.details)
  ) {
    const details = (error.details as { path: string; message: string }[]).map((d) => ({
      ...d,
      path: `serials.lines.${lineNumber}.${d.path}`
    }))
    return new AppError('VALIDATION_FAILED', error.message, details)
  }
  return error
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
    case 'WITH_SUPPLIER':
      return 'sent back to the supplier'
    case 'REPLACED':
      return 'replaced under warranty'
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
export class SerialService implements TrackedGoodsGuard {
  constructor(private readonly deps: SerialServiceDeps) {}

  /** M25-03: whether a product tracks serial numbers, and its warranty. */
  getSettings(actor: Actor, productId: number): SerialSettings {
    assertCan(actor, 'product.view')
    this.deps.modules.assertEnabled('electronics')
    const product = this.requireProduct(productId)
    const settings = this.deps.serials.settings(productId)
    const blocker = settings?.tracksSerials ? null : this.enableBlocker(product)
    return {
      productId,
      tracksSerials: settings?.tracksSerials ?? false,
      warrantyMonths: settings?.warrantyMonths ?? 0,
      cannotEnableReason: blocker?.message ?? null,
      needsEnableFlow: blocker?.kind === 'stock'
    }
  }

  /**
   * M25-03: switch serial tracking on or off for a product, and set its warranty.
   * On only while stock is zero (a product with stock uses the Enable serial tracking
   * flow, M25-05); off only while no device is in stock or set aside as faulty.
   * Changing only the warranty months is always allowed, and never changes devices
   * already sold (the months are copied onto each sale line).
   */
  setTracking(actor: Actor, input: SetTrackingInput): SerialSettings {
    assertCan(actor, 'product.manage')
    const { db, serials, modules, audit } = this.deps
    modules.assertEnabled('electronics')
    if (
      !Number.isInteger(input.warrantyMonths) ||
      input.warrantyMonths < 0 ||
      input.warrantyMonths > 120
    ) {
      throw invalid('warrantyMonths', 'Warranty is 0 to 120 whole months')
    }
    db.transaction(() => {
      const product = this.requireProduct(input.productId)
      const before = serials.settings(input.productId) ?? {
        tracksSerials: false,
        warrantyMonths: 0
      }
      if (input.tracksSerials && !before.tracksSerials) {
        const blocker = this.enableBlocker(product)
        if (blocker) {
          throw new AppError('CONFLICT', blocker.message, {
            field: 'tracksSerials',
            ...(blocker.kind === 'stock' ? { needsEnableFlow: true } : {})
          })
        }
      }
      if (
        !input.tracksSerials &&
        before.tracksSerials &&
        serials.hasDevices(input.productId, ['IN_STOCK', 'FAULTY'])
      ) {
        throw new AppError(
          'CONFLICT',
          `${product.name} still has devices in stock or set aside as faulty. Sell, write them off or adjust them first.`,
          { field: 'tracksSerials' }
        )
      }
      const readable = (s: { tracksSerials: boolean; warrantyMonths: number }) => ({
        tracksSerials: s.tracksSerials ? 'yes' : 'no',
        warrantyMonths: s.warrantyMonths
      })
      const changes = changesBetween(readable(before), readable(input))
      if (!changes) return
      serials.saveSettings(input.productId, input.tracksSerials, input.warrantyMonths)
      audit.change({
        action: 'product.updated',
        actor,
        entity: { type: 'product', id: input.productId },
        details: { name: product.name, changes }
      })
    })
    return this.getSettings(actor, input.productId)
  }

  /**
   * M25-13: the devices sold on each line of an invoice, and whether each can come back.
   * Nothing for a line that sold no devices, or with the module off.
   */
  returnableDevices(saleId: number): Map<number, ReturnableSerial[]> {
    const result = new Map<number, ReturnableSerial[]>()
    if (!this.deps.modules.isEnabled('electronics')) return result
    for (const d of this.deps.serials.saleDevices(saleId)) {
      const returnable = d.status === 'SOLD' && d.lastSoldItemId === d.saleItemId
      const problem = returnable
        ? null
        : d.status === 'SOLD'
          ? 'Sold again on another invoice'
          : d.status === 'REPLACED'
            ? 'Replaced under a warranty claim'
            : 'Already returned'
      result.set(d.saleItemId, [
        ...(result.get(d.saleItemId) ?? []),
        {
          serialUnitId: d.serialUnitId,
          serialPrimary: d.serialPrimary,
          serialSecondary: d.serialSecondary,
          returnable,
          problem
        }
      ])
    }
    return result
  }

  /**
   * M25-13: check the devices named on a return against an invoice. A line of a product that
   * tracks serial numbers must name one device for each unit, each sold on that line and not
   * returned since, with its condition (docs/returns.md §16). A faulty device is never put back
   * in stock. Saves nothing: call `record` on the result, inside the return transaction, once
   * the return exists. With the module off it does nothing, and refuses serials sent anyway.
   */
  planReturn(
    actor: Actor,
    saleId: number,
    lines: readonly {
      saleItemId: number
      disposition: 'restock' | 'quarantine' | 'write_off'
      quantityMilli: number
      serials?: readonly ReturnInputSerial[] | undefined
    }[]
  ): { record: (saleReturnId: number) => ReturnedDevice[] } | null {
    const { serials, modules } = this.deps
    if (lines.some((l) => (l.serials?.length ?? 0) > 0)) modules.assertEnabled('electronics')
    if (!modules.isEnabled('electronics')) return null

    const items = new Map(serials.saleItems(saleId).map((i) => [i.saleItemId, i]))
    const devices = serials.saleDevices(saleId)
    const eventOf = {
      restock: 'RETURNED_RESTOCK',
      quarantine: 'RETURNED_FAULTY',
      write_off: 'RETURNED_WRITTEN_OFF'
    } as const
    const planned: {
      saleItemId: number
      disposition: 'restock' | 'quarantine' | 'write_off'
      serialUnitId: number
      condition: ReturnInputSerial['condition']
      serial: string
    }[] = []
    const seen = new Set<number>()

    lines.forEach((line, index) => {
      const item = items.get(line.saleItemId)
      if (!item) return // the return itself refuses a line that is not on the invoice
      const own = devices.filter((d) => d.saleItemId === line.saleItemId)
      const path = `lines.${index}.serials`
      const given = line.serials ?? []
      const tracked = serials.variantInfo(item.variantId)?.tracksSerials === true || own.length > 0
      if (!tracked) {
        if (given.length > 0) throw invalid(path, 'This item does not have serial numbers')
        return
      }
      if (own.length === 0) {
        throw invalid(
          path,
          'This item was sold before serial numbers were kept, so it cannot be returned by serial number'
        )
      }
      if (line.quantityMilli % 1000 !== 0) {
        throw invalid(`lines.${index}.quantityMilli`, 'A device is returned one unit at a time')
      }
      const units = line.quantityMilli / 1000
      if (given.length !== units) {
        throw invalid(
          path,
          `Choose the ${units === 1 ? 'device' : `${units} devices`} coming back: ${given.length} chosen`
        )
      }
      given.forEach((entry, position) => {
        const at = `${path}.${position}`
        const device = own.find((d) => d.serialUnitId === entry.serialUnitId)
        if (!device) {
          throw invalid(at, 'That device was not sold on this line of the invoice')
        }
        if (seen.has(device.serialUnitId)) {
          throw invalid(at, `${device.serialPrimary} is chosen twice`)
        }
        if (device.status === 'REPLACED') {
          throw invalid(
            at,
            `${device.serialPrimary} was replaced under a warranty claim. Return the device that replaced it`
          )
        }
        if (device.status !== 'SOLD') {
          throw invalid(at, `${device.serialPrimary} has already been returned`)
        }
        if (device.lastSoldItemId !== device.saleItemId) {
          throw invalid(at, `${device.serialPrimary} was sold again on another invoice`)
        }
        if (line.disposition === 'restock' && entry.condition === 'faulty') {
          throw invalid(
            at,
            `${device.serialPrimary} is faulty, so it cannot go back into stock. Set it aside instead`
          )
        }
        seen.add(device.serialUnitId)
        planned.push({
          saleItemId: line.saleItemId,
          disposition: line.disposition,
          serialUnitId: device.serialUnitId,
          condition: entry.condition,
          serial: device.serialPrimary
        })
      })
    })
    if (planned.length === 0) return null

    return {
      record: (saleReturnId) => {
        const saved = serials.returnItems(saleReturnId)
        const approvedByUserId = actor.override?.approvedBy.userId ?? null
        return planned.map((p) => {
          const row = saved.find(
            (r) => r.saleItemId === p.saleItemId && r.disposition === p.disposition
          )
          if (!row) throw new Error(`Return ${saleReturnId} has no line for item ${p.saleItemId}`)
          serials.insertEvent({
            serialUnitId: p.serialUnitId,
            eventType: eventOf[p.disposition],
            byUserId: actor.userId,
            approvedByUserId,
            saleReturnItemId: row.saleReturnItemId,
            returnCondition: p.condition
          })
          return { serial: p.serial, condition: p.condition, disposition: p.disposition }
        })
      }
    }
  }

  /**
   * M25-10: refuse a flow that would change the stock of a tracked item without naming its
   * devices. Nothing happens for items that do not track serials, or with the module off.
   */
  refuse(variantIds: readonly number[], action: TrackedGoodsAction): void {
    if (!this.deps.modules.isEnabled('electronics')) return
    const tracked = [...new Set(variantIds)]
      .map((id) => this.deps.serials.variantInfo(id))
      .filter((v): v is SerialVariantInfo => v?.tracksSerials === true)
    const first = tracked[0]
    if (!first) return
    const what: Record<TrackedGoodsAction, string> = {
      no_invoice_return: `A device cannot be returned without an invoice. Find the invoice it was sold on`
    }
    const names = tracked.map((v) => v.name).join(', ')
    throw new AppError(
      'CONFLICT',
      `${names} ${tracked.length === 1 ? 'is' : 'are'} tracked by serial number. ${what[action]}.`,
      {
        field: 'lines',
        tracked: tracked.map((v) => v.variantId)
      }
    )
  }

  // ---- M15-20: devices going back to the supplier -----------------------------------------

  /**
   * The devices of a bill line that can go back to the supplier: in stock or faulty. Null when the
   * module is off or the item does not track serial numbers (then the quantity is typed as before).
   */
  supplierReturnDevices(
    goodsReceiptItemId: number,
    variantId: number
  ): SupplierReturnDevice[] | null {
    if (!this.deps.modules.isEnabled('electronics')) return null
    if (this.deps.serials.variantInfo(variantId)?.tracksSerials !== true) return null
    return this.deps.serials
      .devicesReceivedOn(goodsReceiptItemId)
      .flatMap((d): SupplierReturnDevice[] =>
        d.status === 'IN_STOCK' || d.status === 'FAULTY'
          ? [
              {
                serialUnitId: d.serialUnitId,
                serialPrimary: d.serialPrimary,
                serialSecondary: d.serialSecondary,
                status: d.status
              }
            ]
          : []
      )
  }

  /**
   * Checks the devices named on a purchase return (docs/electronics.md §4, D5 and D6): a line of an
   * item that tracks serial numbers must name one device for each unit, each of which came in on
   * that bill line and is in stock or faulty. A device with no supplier bill (opening stock, a stock
   * adjustment) is refused. Saves nothing: call `record` on the result, inside the return
   * transaction, once the note lines exist. Stock goes down only for the in-stock devices.
   */
  planSupplierReturn(
    actor: Actor,
    lines: readonly {
      goodsReceiptItemId: number
      variantId: number
      quantityMilli: number
      serialUnitIds?: readonly number[] | undefined
    }[]
  ): SupplierReturnPlan | null {
    const { serials, modules } = this.deps
    if (lines.some((l) => (l.serialUnitIds?.length ?? 0) > 0)) modules.assertEnabled('electronics')
    if (!modules.isEnabled('electronics')) return null

    const planned: {
      goodsReceiptItemId: number
      serialUnitId: number
      serial: string
      faulty: boolean
    }[] = []
    const seen = new Set<number>()
    lines.forEach((line, index) => {
      const path = `items.${index}.serialUnitIds`
      const given = line.serialUnitIds ?? []
      if (serials.variantInfo(line.variantId)?.tracksSerials !== true) {
        if (given.length > 0) throw invalid(path, 'This item does not have serial numbers')
        return
      }
      if (line.quantityMilli % 1000 !== 0) {
        throw invalid(`items.${index}.quantityMilli`, 'A device goes back one unit at a time')
      }
      const units = line.quantityMilli / 1000
      if (given.length !== units) {
        throw invalid(
          path,
          `Choose the ${units === 1 ? 'device' : `${units} devices`} going back: ${given.length} chosen`
        )
      }
      const own = serials.devicesReceivedOn(line.goodsReceiptItemId)
      given.forEach((serialUnitId, position) => {
        const at = `${path}.${position}`
        const device = own.find((d) => d.serialUnitId === serialUnitId)
        if (!device) {
          const known = serials.findById(serialUnitId)
          if (!known) throw invalid(at, 'That device does not exist')
          throw invalid(
            at,
            serials.receivedOn(serialUnitId) === null
              ? `${known.serialPrimary} did not come in on a supplier bill (opening stock or a stock adjustment), so it cannot go back to a supplier. Record a supplier credit note instead`
              : `${known.serialPrimary} did not come in on this bill line`
          )
        }
        if (seen.has(serialUnitId)) throw invalid(at, `${device.serialPrimary} is chosen twice`)
        if (device.status !== 'IN_STOCK' && device.status !== 'FAULTY') {
          const why: Record<string, string> = {
            SOLD: 'has been sold',
            WITH_SUPPLIER: 'has already gone back to a supplier',
            WRITTEN_OFF: 'has been written off',
            REPLACED: 'was replaced under a warranty claim'
          }
          throw invalid(
            at,
            `${device.serialPrimary} ${why[device.status] ?? 'is not in the shop'}, so it cannot go back`
          )
        }
        seen.add(serialUnitId)
        planned.push({
          goodsReceiptItemId: line.goodsReceiptItemId,
          serialUnitId,
          serial: device.serialPrimary,
          faulty: device.status === 'FAULTY'
        })
      })
    })
    if (planned.length === 0) return null

    return {
      faultyMilli: (goodsReceiptItemId) =>
        1000 *
        planned.filter((p) => p.goodsReceiptItemId === goodsReceiptItemId && p.faulty).length,
      record: (noteItemIds) => {
        const approvedByUserId = actor.override?.approvedBy.userId ?? null
        return planned.map((p) => {
          const supplierCreditNoteItemId = noteItemIds.get(p.goodsReceiptItemId)
          if (supplierCreditNoteItemId === undefined) {
            throw new Error(`The return has no line for bill line ${p.goodsReceiptItemId}`)
          }
          serials.insertEvent({
            serialUnitId: p.serialUnitId,
            eventType: p.faulty ? 'FAULTY_TO_SUPPLIER' : 'RETURNED_TO_SUPPLIER',
            byUserId: actor.userId,
            approvedByUserId,
            supplierCreditNoteItemId
          })
          return { goodsReceiptItemId: p.goodsReceiptItemId, serial: p.serial, faulty: p.faulty }
        })
      }
    }
  }

  /** The devices on a purchase return, by line number, for its details and the audit entry. */
  devicesOnSupplierReturn(
    supplierCreditNoteId: number
  ): Map<number, { serialPrimary: string; serialSecondary: string | null; faulty: boolean }[]> {
    const byLine = new Map<
      number,
      { serialPrimary: string; serialSecondary: string | null; faulty: boolean }[]
    >()
    for (const d of this.deps.serials.returnedToSupplier(supplierCreditNoteId)) {
      byLine.set(d.lineNumber, [
        ...(byLine.get(d.lineNumber) ?? []),
        { serialPrimary: d.serialPrimary, serialSecondary: d.serialSecondary, faulty: d.faulty }
      ])
    }
    return byLine
  }

  /**
   * Before a purchase return is reversed: stock would go up by its in-stock quantity, so every unit
   * of an item that tracks serial numbers must have its device named on the note. A note made before
   * the item tracked serial numbers has none, and cannot be reversed here.
   */
  assertSupplierReturnReversible(
    supplierCreditNoteId: number,
    goodsLines: readonly {
      supplierCreditNoteItemId: number
      variantId: number
      quantityMilli: number
    }[]
  ): void {
    const { serials, modules } = this.deps
    if (!modules.isEnabled('electronics')) return
    const named = serials.returnedToSupplier(supplierCreditNoteId)
    const lacking = goodsLines.filter(
      (line) =>
        serials.variantInfo(line.variantId)?.tracksSerials === true &&
        named.filter((d) => d.supplierCreditNoteItemId === line.supplierCreditNoteItemId).length *
          1000 !==
          line.quantityMilli
    )
    const first = lacking[0]
    if (!first) return
    const names = [...new Set(lacking.map((l) => serials.variantInfo(l.variantId)?.name ?? ''))]
    throw new AppError(
      'CONFLICT',
      `${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} tracked by serial number, but this note did not name the devices that went back. It cannot be reversed here, because it would put devices back in stock without their serial numbers.`,
      { field: 'lines' }
    )
  }

  /**
   * After the reversal is written: each device that went back on the note returns to where it was,
   * in stock or faulty. It runs whatever the module setting is now, so stock and devices keep
   * agreeing. Returns what was put back, for the audit entry.
   */
  reverseSupplierReturn(
    actor: Actor,
    supplierCreditNoteId: number
  ): { serial: string; faulty: boolean }[] {
    const { serials } = this.deps
    const approvedByUserId = actor.override?.approvedBy.userId ?? null
    return serials
      .returnedToSupplier(supplierCreditNoteId)
      .filter((d) => d.stillWithSupplier)
      .map((d) => {
        serials.insertEvent({
          serialUnitId: d.serialUnitId,
          eventType: d.faulty ? 'FAULTY_SUPPLIER_RETURN_REVERSED' : 'SUPPLIER_RETURN_REVERSED',
          byUserId: actor.userId,
          approvedByUserId,
          supplierCreditNoteItemId: d.supplierCreditNoteItemId
        })
        return { serial: d.serialPrimary, faulty: d.faulty }
      })
  }

  /** M25-04: which of these items carry serial numbers (so the receipt screen asks for them). */
  trackedVariants(actor: Actor, variantIds: readonly number[]): number[] {
    assertCan(actor, 'product.view')
    if (!this.deps.modules.isEnabled('electronics')) return []
    return variantIds.filter((id) => this.deps.serials.variantInfo(id)?.tracksSerials === true)
  }

  /**
   * M25-04: bring in the devices of a goods receipt that is being posted. Every line of a
   * tracked product needs one serial per unit; a line of any other product must have none.
   * Call it inside the posting transaction, after the lines exist. With the module off it
   * does nothing, and refuses serials that were sent anyway. Returns what the receipt's
   * audit entry lists.
   */
  receiveOnPosting(
    actor: Actor,
    goodsReceiptId: number,
    input: ReceiptSerialsInput | undefined
  ): { item: string; count: number; serials: string[] }[] {
    const { serials, modules } = this.deps
    const given = new Map<number, ReceiptSerialsInput['lines'][number]['entries']>()
    for (const line of input?.lines ?? []) {
      if (given.has(line.lineNumber)) {
        throw invalid('serials.lines', `Line ${line.lineNumber} has serial numbers twice`)
      }
      given.set(line.lineNumber, line.entries)
    }
    if (given.size > 0) modules.assertEnabled('electronics')
    if (!modules.isEnabled('electronics')) return []

    const items = serials.receiptItems(goodsReceiptId)
    const known = new Set(items.map((i) => i.lineNumber))
    for (const lineNumber of given.keys()) {
      if (!known.has(lineNumber)) {
        throw invalid('serials.lines', `Line ${lineNumber} is not on this receipt`)
      }
    }
    const summary: { item: string; count: number; serials: string[] }[] = []
    for (const item of items) {
      const variant = serials.variantInfo(item.variantId)
      const entries = given.get(item.lineNumber)
      if (!variant?.tracksSerials) {
        if (entries) {
          throw invalid(
            `serials.lines.${item.lineNumber}`,
            `${variant?.name ?? 'This item'} does not track serial numbers`
          )
        }
        continue
      }
      if (!entries) {
        const units = item.quantityMilli / 1000
        throw invalid(
          `serials.lines.${item.lineNumber}`,
          `${variant.name}: enter the serial number of each of the ${units} ${units === 1 ? 'device' : 'devices'}`
        )
      }
      try {
        const devices = this.addDevices(actor, {
          source: { kind: 'receipt', goodsReceiptItemId: item.goodsReceiptItemId },
          entries,
          ...(input?.placeholderReason === undefined
            ? {}
            : { placeholderReason: input.placeholderReason }),
          ...(input?.confirmImeiWarnings === undefined
            ? {}
            : { confirmImeiWarnings: input.confirmImeiWarnings })
        })
        summary.push({ item: variant.name, ...serialAuditSummary(devices) })
      } catch (error) {
        throw forLine(error, item.lineNumber)
      }
    }
    return summary
  }

  /**
   * M25-05: the devices behind a stock adjustment or count correction that was just saved.
   * A line that adds stock of a tracked item needs its new devices (`add`, one per unit);
   * a line that removes stock needs the devices that go (`remove`, one serial or IMEI per
   * unit, each one in stock). A line of an item that does not track serials must have
   * none. Call it inside the adjustment's transaction, after the lines exist. With the
   * module off it does nothing, and refuses devices that were sent anyway. Returns what the
   * adjustment's audit entry lists.
   */
  applyToAdjustment(
    actor: Actor,
    stockAdjustmentId: number,
    input: StockSerialsInput | undefined
  ): { item: string; direction: 'in' | 'out'; count: number; serials: string[] }[] {
    const { serials, modules } = this.deps
    const given = new Map<number, StockSerialsInput['lines'][number]>()
    for (const line of input?.lines ?? []) {
      if (given.has(line.variantId)) {
        throw invalid('serials.lines', 'An item has serial numbers listed twice')
      }
      given.set(line.variantId, line)
    }
    if (given.size > 0) modules.assertEnabled('electronics')
    if (!modules.isEnabled('electronics')) return []

    const items = serials.adjustmentItems(stockAdjustmentId)
    const onAdjustment = new Set(items.map((i) => i.variantId))
    for (const variantId of given.keys()) {
      if (!onAdjustment.has(variantId)) {
        throw invalid('serials.lines', 'Serial numbers were given for an item that is not changing')
      }
    }
    const summary: { item: string; direction: 'in' | 'out'; count: number; serials: string[] }[] =
      []
    for (const item of items) {
      const variant = serials.variantInfo(item.variantId)
      const line = given.get(item.variantId)
      const path = `serials.lines.${item.variantId}`
      if (!variant?.tracksSerials) {
        if (line) {
          throw invalid(path, `${variant?.name ?? 'This item'} does not track serial numbers`)
        }
        continue
      }
      const units = Math.abs(item.quantityDeltaMilli) / 1000
      const adding = item.quantityDeltaMilli > 0
      const names = adding ? line?.add : line?.remove
      if (!names || names.length === 0) {
        throw invalid(
          path,
          adding
            ? `${variant.name}: enter the serial number of each of the ${units} ${units === 1 ? 'device' : 'devices'} coming in`
            : `${variant.name}: name the ${units} ${units === 1 ? 'device' : 'devices'} going out`
        )
      }
      if (adding ? (line?.remove?.length ?? 0) > 0 : (line?.add?.length ?? 0) > 0) {
        throw invalid(
          path,
          `${variant.name}: ${adding ? 'devices cannot be removed from' : 'devices cannot be added to'} a line that ${adding ? 'adds' : 'removes'} stock`
        )
      }
      try {
        if (adding) {
          const devices = this.addDevices(actor, {
            source: { kind: 'adjustment', stockAdjustmentItemId: item.stockAdjustmentItemId },
            entries: line?.add ?? [],
            ...(input?.placeholderReason === undefined
              ? {}
              : { placeholderReason: input.placeholderReason }),
            ...(input?.confirmImeiWarnings === undefined
              ? {}
              : { confirmImeiWarnings: input.confirmImeiWarnings })
          })
          summary.push({
            item: variant.name,
            direction: 'in',
            ...serialAuditSummary(devices)
          })
        } else {
          const devices = this.removeDevices(actor, item, variant, line?.remove ?? [])
          summary.push({
            item: variant.name,
            direction: 'out',
            ...serialAuditSummary(devices)
          })
        }
      } catch (error) {
        throw forLine(error, item.variantId)
      }
    }
    return summary
  }

  /** Take named devices out of stock against one adjustment line that removes stock. */
  private removeDevices(
    actor: Actor,
    item: { stockAdjustmentItemId: number; quantityDeltaMilli: number },
    variant: SerialVariantInfo,
    names: readonly string[]
  ): SerialDevice[] {
    const { serials } = this.deps
    if (item.quantityDeltaMilli % 1000 !== 0) {
      throw new AppError('CONFLICT', `${variant.name}: a device line must remove whole units.`)
    }
    const units = -item.quantityDeltaMilli / 1000
    if (names.length !== units) {
      throw invalid(
        'remove',
        `${variant.name}: ${units} ${units === 1 ? 'device goes' : 'devices go'} out, but ${names.length} ${names.length === 1 ? 'was' : 'were'} named`
      )
    }
    const devices: SerialDevice[] = []
    names.forEach((typed, index) => {
      const cleaned = cleanIdentifier(typed)
      if (!cleaned.ok) throw invalid(`remove.${index}`, cleaned.message)
      const value = cleaned.value
      const matches = serials.findByIdentifier(value)
      const device = matches.find((d) => d.variantId === variant.variantId)
      if (!device) {
        const other = matches[0]
        throw invalid(
          `remove.${index}`,
          other
            ? `${value} belongs to a different item: ${other.productName}`
            : `${value} is not a device of ${variant.name} in StorePro`
        )
      }
      if (devices.some((d) => d.serialUnitId === device.serialUnitId)) {
        throw invalid(`remove.${index}`, `${value} is named twice`)
      }
      if (device.status !== 'IN_STOCK') {
        throw invalid(`remove.${index}`, `${value} is not in stock: ${statusWords(device.status)}`)
      }
      devices.push(device)
    })
    for (const device of devices) {
      serials.insertEvent({
        serialUnitId: device.serialUnitId,
        eventType: 'ADJUSTED_OUT',
        byUserId: actor.userId,
        stockAdjustmentItemId: item.stockAdjustmentItemId
      })
    }
    return devices
  }

  /**
   * M25-06: find devices by a serial or IMEI typed or scanned on the bill. Says for each
   * whether it can be sold now (it is in stock) and, if not, why.
   */
  findForSale(actor: Actor, text: string): SaleSerialMatch[] {
    assertCan(actor, 'sale.create')
    this.deps.modules.assertEnabled('electronics')
    const cleaned = cleanIdentifier(text)
    if (!cleaned.ok) return []
    return this.deps.serials.findByIdentifier(cleaned.value).map((d) => ({
      serialUnitId: d.serialUnitId,
      variantId: d.variantId,
      name: d.variantName ? `${d.productName} ${d.variantName}` : d.productName,
      sku: d.sku,
      serialPrimary: d.serialPrimary,
      serialSecondary: d.serialSecondary,
      isPlaceholder: d.isPlaceholder,
      sellable: d.status === 'IN_STOCK',
      problem: d.status === 'IN_STOCK' ? null : `not in stock: ${statusWords(d.status)}`
    }))
  }

  /**
   * M25-06: check the devices on a bill that is being paid. Every line of a tracked item
   * needs one device per unit, each in stock, none twice on the bill, each of the line's item.
   * A line of any other item must name none. A device with no serial number needs
   * `serial.override` and a reason. Saves nothing: call `record` on the result, inside the
   * checkout transaction, once the sale lines exist. With the module off it does nothing, and
   * refuses devices that were named anyway.
   */
  checkSale(
    actor: Actor,
    lines: readonly {
      variantId: number
      quantityMilli: number
      serialUnitIds?: readonly number[] | undefined
    }[],
    reasonText: string | undefined
  ): { record: (saleId: number) => { item: string; count: number; serials: string[] }[] } | null {
    const { serials, modules } = this.deps
    if (lines.some((l) => (l.serialUnitIds?.length ?? 0) > 0)) modules.assertEnabled('electronics')
    if (!modules.isEnabled('electronics')) return null

    const taken = new Map<number, string>()
    const planned: { lineNumber: number; variant: SerialVariantInfo; devices: SerialDevice[] }[] =
      []
    lines.forEach((line, index) => {
      const variant = serials.variantInfo(line.variantId)
      const ids = line.serialUnitIds ?? []
      const path = `lines.${index}.serialUnitIds`
      if (!variant?.tracksSerials) {
        if (ids.length > 0) {
          throw invalid(path, `${variant?.name ?? 'This item'} does not track serial numbers`)
        }
        return
      }
      if (line.quantityMilli % 1000 !== 0) {
        throw invalid(
          `lines.${index}.quantityMilli`,
          `${variant.name} is sold one device at a time`
        )
      }
      const units = line.quantityMilli / 1000
      if (ids.length !== units) {
        throw invalid(
          path,
          `${variant.name}: ${units} ${units === 1 ? 'device needs' : 'devices need'} ${units} serial ${units === 1 ? 'number' : 'numbers'}, but ${ids.length} ${ids.length === 1 ? 'was' : 'were'} chosen`
        )
      }
      const devices = ids.map((id) => {
        const device = serials.findById(id)
        if (!device) throw invalid(path, 'A chosen device no longer exists')
        if (device.variantId !== line.variantId) {
          throw invalid(
            path,
            `${device.serialPrimary} is a ${device.productName}, not a ${variant.name}`
          )
        }
        if (taken.has(id)) {
          throw invalid(path, `${device.serialPrimary} is on the bill twice`)
        }
        if (device.status !== 'IN_STOCK') {
          throw invalid(
            path,
            `${device.serialPrimary} is not in stock: ${statusWords(device.status)}`
          )
        }
        taken.set(id, device.serialPrimary)
        return device
      })
      planned.push({ lineNumber: index + 1, variant, devices })
    })

    const placeholders = planned.flatMap((p) => p.devices).filter((d) => d.isPlaceholder)
    const reason = reasonText?.trim() ?? ''
    if (placeholders.length > 0) {
      if (!can(actor, 'serial.override')) throw forbidden('serial.override', true)
      if (reason === '') {
        throw invalid('serialReason', 'Give a reason for selling a device with no serial number')
      }
    }
    if (planned.length === 0) return null

    return {
      record: (saleId) => {
        const items = new Map(serials.saleItems(saleId).map((i) => [i.lineNumber, i.saleItemId]))
        const approvedByUserId = actor.override?.approvedBy.userId ?? null
        const summary: { item: string; count: number; serials: string[] }[] = []
        for (const plan of planned) {
          const saleItemId = items.get(plan.lineNumber)
          if (saleItemId === undefined)
            throw new Error(`Sale ${saleId} has no line ${plan.lineNumber}`)
          serials.insertWarranty(saleItemId, plan.variant.warrantyMonths)
          for (const device of plan.devices) {
            serials.insertEvent({
              serialUnitId: device.serialUnitId,
              eventType: 'SOLD',
              byUserId: actor.userId,
              approvedByUserId: device.isPlaceholder ? approvedByUserId : null,
              saleItemId,
              reason: device.isPlaceholder ? reason : null
            })
          }
          summary.push({ item: plan.variant.name, ...serialAuditSummary(plan.devices) })
        }
        if (placeholders.length > 0) {
          this.deps.audit.change({
            action: 'serial.override_used',
            actor,
            details: {
              what: 'sold a device with no serial number',
              count: placeholders.length,
              reason
            }
          })
        }
        return summary
      }
    }
  }

  /**
   * M25-07: a sale was voided: each device sold on it goes back in stock, in the same
   * transaction as the void. A sale with returns cannot be voided, so every device should
   * still be sold; if one is not, the void is refused and nothing is saved. M25-20: a device
   * replaced under a warranty claim stays replaced; the device that replaced it is held under
   * the same line and goes back in stock instead, so stock still equals devices in stock.
   */
  voidSale(actor: Actor, saleId: number): { count: number } {
    const { serials, modules } = this.deps
    if (!modules.isEnabled('electronics')) return { count: 0 }
    const sold = serials.soldOnSale(saleId).filter((d) => d.status !== 'REPLACED')
    for (const { serialUnitId, status } of sold) {
      if (status !== 'SOLD') {
        const device = this.require(serialUnitId)
        throw new AppError(
          'CONFLICT',
          `${device.serialPrimary} is no longer sold (${statusWords(status)}), so this sale cannot be voided.`
        )
      }
    }
    for (const { serialUnitId, saleItemId } of sold) {
      serials.insertEvent({
        serialUnitId,
        eventType: 'SALE_VOIDED',
        byUserId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null,
        saleItemId
      })
    }
    return { count: sold.length }
  }

  /**
   * M25-09: fix a mistyped serial number, or give a placeholder device its real one. The
   * device keeps its id, history and sale link. A `SERIAL_CORRECTED` entry is added with both
   * new values, and the old values stay in the history. Needs `serial.edit` (a cashier asks a
   * manager) and a reason, except for a placeholder, which is recorded as a `backfill`.
   * The new values are checked as when a device comes in: spelling, uniqueness, and the IMEI
   * check digit as a warning that needs a confirmation.
   */
  correctSerial(actor: Actor, input: CorrectSerialInput): CorrectedSerial {
    const { db, serials, modules, audit } = this.deps
    if (!can(actor, 'serial.edit')) throw forbidden('serial.edit', true)
    modules.assertEnabled('electronics')
    return db.transaction(() => {
      const device = this.require(input.serialUnitId)
      const typedReason = input.reason?.trim() ?? ''
      if (!device.isPlaceholder && typedReason === '') {
        throw invalid('reason', 'Give a reason for the correction')
      }
      const reason = device.isPlaceholder
        ? typedReason === ''
          ? 'backfill'
          : `backfill: ${typedReason}`
        : typedReason

      const checked = checkIdentifiers(input.serialPrimary, input.serialSecondary ?? null)
      if (!checked.ok) throw invalid(checked.field, checked.message)
      if (
        checked.serialPrimary === device.serialPrimary &&
        checked.serialSecondary === device.serialSecondary
      ) {
        throw invalid('serialPrimary', 'The serial number is the same as it is now')
      }
      for (const [field, value] of [
        ['serialPrimary', checked.serialPrimary],
        ['serialSecondary', checked.serialSecondary]
      ] as const) {
        if (value === null) continue
        const holder = serials.findHolder(
          value,
          isImeiShaped(value) ? { imei: true } : { imei: false, productId: device.productId },
          device.serialUnitId
        )
        if (holder) {
          throw invalid(field, `${value} is already in StorePro: ${describeHolder(holder)}`)
        }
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

      serials.insertEvent({
        serialUnitId: device.serialUnitId,
        eventType: 'SERIAL_CORRECTED',
        byUserId: actor.userId,
        approvedByUserId: actor.override?.approvedBy.userId ?? null,
        newSerialPrimary: checked.serialPrimary,
        newSerialSecondary: checked.serialSecondary,
        reason
      })
      if (checked.warnings.length > 0) {
        audit.change({
          action: 'serial.imei_warning_confirmed',
          actor,
          details: { product: device.productName, warnings: checked.warnings }
        })
      }
      audit.change({
        action: 'serial.corrected',
        actor,
        entity: { type: 'serial_unit', id: device.serialUnitId },
        details: {
          product: device.productName,
          from: { serialPrimary: device.serialPrimary, serialSecondary: device.serialSecondary },
          to: { serialPrimary: checked.serialPrimary, serialSecondary: checked.serialSecondary },
          reason,
          backfill: device.isPlaceholder
        }
      })
      return {
        serialUnitId: device.serialUnitId,
        serialPrimary: checked.serialPrimary,
        serialSecondary: checked.serialSecondary,
        wasPlaceholder: device.isPlaceholder
      }
    })
  }

  /**
   * M25-08: the devices sold on a sale, for the invoice and the receipt. Nothing when the
   * Electronics module is off. The warranty months are the ones copied onto the sale line.
   */
  forSale(saleId: number): {
    saleItemId: number
    serialPrimary: string
    serialSecondary: string | null
    warrantyMonths: number
  }[] {
    if (!this.deps.modules.isEnabled('electronics')) return []
    return this.deps.serials.soldIdentifiers(saleId)
  }

  /** A4-08: the devices that came back on a return, for the credit note. None while Electronics is off. */
  forReturn(saleReturnId: number): ReturnType<SerialRepository['returnedDevices']> {
    if (!this.deps.modules.isEnabled('electronics')) return []
    return this.deps.serials.returnedDevices(saleReturnId)
  }

  /**
   * M25-06: keep the devices picked so far on a held bill that was just saved. Holding
   * reserves nothing: the devices are checked again when the bill is resumed and again at
   * checkout. Call it inside the hold transaction.
   */
  keepOnHeldBill(
    heldBillId: number,
    items: readonly { variantId: number; serialUnitIds?: readonly number[] | undefined }[]
  ): void {
    const { serials, modules } = this.deps
    if (items.some((i) => (i.serialUnitIds?.length ?? 0) > 0)) modules.assertEnabled('electronics')
    if (!modules.isEnabled('electronics')) return
    const lines = serials.heldItems(heldBillId)
    const taken = new Set<number>()
    items.forEach((item, index) => {
      const ids = item.serialUnitIds ?? []
      if (ids.length === 0) return
      const path = `items.${index}.serialUnitIds`
      const variant = serials.variantInfo(item.variantId)
      if (!variant?.tracksSerials) {
        throw invalid(path, `${variant?.name ?? 'This item'} does not track serial numbers`)
      }
      const heldItem = lines[index]
      if (!heldItem) throw new Error(`Held bill ${heldBillId} has no line ${index + 1}`)
      for (const id of ids) {
        const device = serials.findById(id)
        if (!device) throw invalid(path, 'A chosen device no longer exists')
        if (device.variantId !== item.variantId) {
          throw invalid(
            path,
            `${device.serialPrimary} is a ${device.productName}, not a ${variant.name}`
          )
        }
        if (taken.has(id)) throw invalid(path, `${device.serialPrimary} is on the bill twice`)
        if (device.status !== 'IN_STOCK') {
          throw invalid(
            path,
            `${device.serialPrimary} is not in stock: ${statusWords(device.status)}`
          )
        }
        taken.add(id)
        serials.insertHeldSerial(heldItem.heldBillItemId, id)
      }
    })
  }

  /**
   * M25-06: the devices picked on a held bill, by line number, each checked again now.
   * One no longer in stock is marked, and the cashier picks another.
   */
  forHeldBill(heldBillId: number): Map<number, HeldBillSerial[]> {
    const result = new Map<number, HeldBillSerial[]>()
    if (!this.deps.modules.isEnabled('electronics')) return result
    for (const { lineNumber, serialUnitId } of this.deps.serials.heldSerials(heldBillId)) {
      const device = this.deps.serials.findById(serialUnitId)
      if (!device) continue
      const list = result.get(lineNumber) ?? []
      list.push({
        serialUnitId,
        serialPrimary: device.serialPrimary,
        serialSecondary: device.serialSecondary,
        isPlaceholder: device.isPlaceholder,
        available: device.status === 'IN_STOCK',
        problem:
          device.status === 'IN_STOCK'
            ? null
            : `Serial not available: ${statusWords(device.status)}`
      })
      result.set(lineNumber, list)
    }
    return result
  }

  /** Whether a product tracks serials now. False while the module is off (its rules do not run). */
  tracksSerials(productId: number): boolean {
    if (!this.deps.modules.isEnabled('electronics')) return false
    return this.deps.serials.settings(productId)?.tracksSerials ?? false
  }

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

  /**
   * M25-16: the devices a customer bought and where each warranty stands, for their account page
   * and printed statement. Empty while the module is off. Shows nothing but what the customer
   * bought, so `customer.view` is enough.
   */
  customerDevices(actor: Actor, customerId: number): CustomerDevice[] {
    assertCan(actor, 'customer.view')
    if (!this.deps.modules.isEnabled('electronics')) return []
    const { serials, store, clock } = this.deps
    const timeZone = store.get()?.timeZone ?? 'UTC'
    const today = businessDateOf(clock.now(), timeZone)
    return serials
      .devicesBoughtBy(customerId)
      .slice(0, CUSTOMER_DEVICES_LIMIT)
      .flatMap((id): CustomerDevice[] => {
        const device = this.require(id)
        const sale = serials.lastSale(id)
        if (!sale) return []
        return [
          {
            serialUnitId: device.serialUnitId,
            productName: device.productName,
            variantName: device.variantName,
            serialPrimary: device.serialPrimary,
            serialSecondary: device.serialSecondary,
            isPlaceholder: device.isPlaceholder,
            saleId: sale.saleId,
            invoiceNumber: sale.invoiceNumber,
            soldAt: sale.soldAt,
            status: device.status,
            warranty: warrantyOf(sale, timeZone, today)
          }
        ]
      })
  }

  /**
   * M25-11: find devices by a serial or IMEI, an invoice number, or a customer phone number.
   * Each device comes with its history, who bought it, and where its warranty stands.
   */
  lookup(actor: Actor, query: string): SerialLookupResult {
    assertCan(actor, 'inventory.view')
    this.deps.modules.assertEnabled('electronics')
    const { serials, store, clock } = this.deps
    const text = query.trim()
    if (text === '') return { devices: [], truncated: false }

    const ids: number[] = []
    const add = (list: readonly number[]): void => {
      for (const id of list) if (!ids.includes(id)) ids.push(id)
    }
    add(this.find(actor, text).map((d) => d.serialUnitId))
    add(serials.devicesOnInvoice(text))
    const digits = text.replace(/[\s+()-]/g, '')
    if (/^\d{4,}$/.test(digits)) add(serials.devicesSoldToPhone(digits))

    const timeZone = store.get()?.timeZone ?? 'UTC'
    const today = businessDateOf(clock.now(), timeZone)
    const devices = ids.slice(0, LOOKUP_LIMIT).map((id): SerialLookupDevice => {
      const device = this.require(id)
      const sale = serials.lastSale(id)
      const warranty = sale ? warrantyOf(sale, timeZone, today) : null
      return {
        serialUnitId: device.serialUnitId,
        productName: device.productName,
        variantName: device.variantName,
        sku: device.sku,
        serialPrimary: device.serialPrimary,
        serialSecondary: device.serialSecondary,
        isPlaceholder: device.isPlaceholder,
        status: device.status,
        statusAt: device.statusAt,
        sale: sale
          ? {
              saleId: sale.saleId,
              invoiceNumber: sale.invoiceNumber,
              soldAt: sale.soldAt,
              customerName: sale.customerName,
              customerPhone: sale.customerPhone
            }
          : null,
        warranty,
        history: serials.history(id)
      }
    })
    return { devices, truncated: ids.length > LOOKUP_LIMIT }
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

  private requireProduct(
    productId: number
  ): NonNullable<ReturnType<SerialRepository['productForTracking']>> {
    const product = this.deps.serials.productForTracking(productId)
    if (!product) throw new AppError('NOT_FOUND', 'That product no longer exists.')
    return product
  }

  /**
   * M25-05: what stops tracking being switched on, other than the stock that the Enable flow
   * counts out first: null when the flow may go on. Also refuses a product already tracked.
   */
  enableFlowBlocker(productId: number): string | null {
    const product = this.requireProduct(productId)
    if (this.deps.serials.settings(productId)?.tracksSerials) {
      return `${product.name} already tracks serial numbers.`
    }
    const blocker = this.enableBlocker(product)
    return blocker && blocker.kind === 'other' ? blocker.message : null
  }

  /** What stops tracking being switched on, if anything. */
  private enableBlocker(
    product: NonNullable<ReturnType<SerialRepository['productForTracking']>>
  ): { kind: 'stock' | 'other'; message: string } | null {
    if (!product.tracksInventory) {
      return {
        kind: 'other',
        message: `${product.name} does not track stock. Turn on “tracks stock” first: serial numbers follow stock.`
      }
    }
    if (this.deps.hasPackLinks?.(product.productId)) {
      return {
        kind: 'other',
        message: 'Remove the pack links first.'
      }
    }
    const fraction = product.variants.find((v) => v.allowsFraction)
    if (fraction) {
      return {
        kind: 'other',
        message: `${fraction.name} is counted in a unit that allows fractions. A device is one whole unit: change its unit first.`
      }
    }
    const negative = product.variants.find((v) => v.onHandMilli < 0)
    if (negative) {
      return {
        kind: 'other',
        message: `${negative.name} has negative stock. Correct its stock before switching serial tracking on.`
      }
    }
    const withStock = product.variants.filter((v) => v.onHandMilli > 0)
    if (withStock.length > 0) {
      const units = withStock.reduce((sum, v) => sum + v.onHandMilli / 1000, 0)
      return {
        kind: 'stock',
        message: `${product.name} has ${units} in stock. Use “Enable serial tracking” to enter the serial number of each one.`
      }
    }
    return null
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

/** M25-11: where a device's warranty stands on the day, from the sale it was last sold on. */
function warrantyOf(
  sale: {
    invoiceNumber: string
    soldAt: number
    warrantyMonths: number
    warrantyEndsOn: string | null
    endedBy: 'voided' | 'returned' | 'replaced' | null
    replacedOnClaim: string | null
  },
  timeZone: string,
  today: string
): SerialLookupWarranty {
  const endsOn = deviceWarrantyEnd(sale, timeZone)
  if (sale.endedBy) {
    return {
      state: 'ended',
      months: sale.warrantyMonths,
      endsOn,
      note:
        sale.endedBy === 'voided'
          ? `Invoice ${sale.invoiceNumber} was voided`
          : sale.endedBy === 'replaced'
            ? `Replaced under warranty claim ${sale.replacedOnClaim ?? ''}`.trim()
            : `The device was returned from invoice ${sale.invoiceNumber}`
    }
  }
  if (endsOn === null) return { state: 'none', months: 0, endsOn: null, note: null }
  return {
    state: warrantyStatus(endsOn, today),
    months: sale.warrantyMonths,
    endsOn,
    note: null
  }
}
