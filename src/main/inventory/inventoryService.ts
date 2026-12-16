import type {
  AdjustmentListFilter,
  AdjustmentListPage,
  AdjustmentReason,
  MovementListFilter,
  MovementListPage,
  StockAdjustmentDetail,
  StockAdjustmentInput,
  StockCountInput,
  StockSerialsInput,
  StockListFilter,
  StockListPage
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'
import { summariseLines, type AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { invalid } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { StoreRepository } from '../store/storeRepository'
import type { InventoryRepository, VariantStockInfo } from './inventoryRepository'

/**
 * M25-05: what the Electronics module does for a stock adjustment or count. This service
 * knows only this narrow hook, never the serial tables. Without the hook (or with the module
 * off) adjustments behave as before and refuse serial numbers.
 */
export interface StockSerialHooks {
  /** Inside the adjustment's transaction: bring devices in or take them out, for each line of a tracked item. */
  applyToAdjustment(
    actor: Actor,
    stockAdjustmentId: number,
    input: StockSerialsInput | undefined
  ): { item: string; direction: 'in' | 'out'; count: number; serials: string[] }[]
}

export interface InventoryServiceDeps {
  db: Database
  inventory: InventoryRepository
  store: StoreRepository
  audit: AuditLog
  serials?: StockSerialHooks
}

function formatSignedQuantity(milli: number): string {
  return `${milli > 0 ? '+' : ''}${formatQuantity(milli)}`
}

/**
 * Stock levels, movements, adjustments and physical stock counts (M14-01 to
 * M14-08).
 *
 * Every stock movement is recorded as a document line (`sale_items`,
 * `sale_voids`, `sale_return_items`, `goods_receipt_items`,
 * `stock_adjustment_items`) and surfaced through `v_inventory_movements` and
 * `v_stock_on_hand`. This service is the single entry point for manual stock
 * changes, physical count reconciliation and negative-stock enforcement.
 */
export class InventoryService {
  constructor(private readonly deps: InventoryServiceDeps) {}

  listReasons(actor: Actor): AdjustmentReason[] {
    assertCan(actor, 'inventory.view')
    return this.deps.inventory.listReasons()
  }

  /** M14-02, M14-05: current stock and low-stock list. */
  list(actor: Actor, filter: StockListFilter = {}): StockListPage {
    assertCan(actor, 'inventory.view')
    return this.deps.inventory.listStock(filter)
  }

  /** M14-07: movement history for one item, newest first. */
  movements(actor: Actor, filter: MovementListFilter): MovementListPage {
    assertCan(actor, 'inventory.view')
    const variant = this.requireTrackedVariant(filter.variantId)
    const page = this.deps.inventory.listMovements(filter)
    return {
      variantId: variant.variantId,
      name: variant.name,
      sku: variant.sku,
      unitCode: variant.unitCode,
      allowsFraction: variant.allowsFraction,
      onHandMilli: variant.onHandMilli,
      reorderLevelMilli: variant.reorderLevelMilli,
      items: page.items,
      total: page.total
    }
  }

  listAdjustments(actor: Actor, filter: AdjustmentListFilter = {}): AdjustmentListPage {
    assertCan(actor, 'inventory.view')
    return this.deps.inventory.listAdjustments(filter)
  }

  /**
   * M14-01, M14-03: check whether an outgoing stock movement (a sale or a
   * downward stock adjustment) is allowed under the store's negative-stock
   * policy. Aggregates duplicate lines for the same variant before checking.
   */
  assertOutflowAllowed(lines: readonly { variantId: number; quantityMilli: number }[]): void {
    if (!lines.some((line) => line.quantityMilli > 0)) return

    const allowNegativeStock = this.deps.store.get()?.allowNegativeStock ?? false
    if (allowNegativeStock) return

    const variantCache = new Map<number, VariantStockInfo>()
    const loadVariant = (variantId: number): VariantStockInfo => {
      let cached = variantCache.get(variantId)
      if (!cached) {
        const found = this.deps.inventory.findVariantStock(variantId)
        if (!found) throw new AppError('NOT_FOUND', 'That item no longer exists.')
        variantCache.set(variantId, found)
        cached = found
      }
      return cached
    }

    const neededByStockVariant = new Map<
      number,
      {
        neededMilli: number
        firstVariantId: number
        firstLinked: { variant: VariantStockInfo; factorMilli: number } | null
      }
    >()

    for (const line of lines) {
      if (line.quantityMilli <= 0) continue
      const variant = loadVariant(line.variantId)
      if (!variant.tracksInventory) continue

      const link = variant.packLink
      const stockVariantId = link ? link.stockVariantId : variant.variantId
      const lineNeedMilli = link
        ? Number((BigInt(line.quantityMilli) * BigInt(link.factorMilli)) / BigInt(QUANTITY_SCALE))
        : line.quantityMilli
      if (lineNeedMilli <= 0) continue

      const existing = neededByStockVariant.get(stockVariantId)
      if (existing) {
        existing.neededMilli += lineNeedMilli
        if (!existing.firstLinked && link) {
          existing.firstLinked = { variant, factorMilli: link.factorMilli }
        }
      } else {
        neededByStockVariant.set(stockVariantId, {
          neededMilli: lineNeedMilli,
          firstVariantId: line.variantId,
          firstLinked: link ? { variant, factorMilli: link.factorMilli } : null
        })
      }
    }

    for (const [stockVariantId, entry] of neededByStockVariant) {
      if (entry.neededMilli <= 0) continue
      const stockVariant = loadVariant(stockVariantId)
      if (!stockVariant.tracksInventory) continue
      if (stockVariant.onHandMilli - entry.neededMilli < 0) {
        const baseMessage = `Not enough ${stockVariant.name} in stock (${formatQuantity(stockVariant.onHandMilli)} ${stockVariant.unitCode} on hand, ${formatQuantity(entry.neededMilli)} ${stockVariant.unitCode} needed).`
        const linkedHint = entry.firstLinked
          ? ` 1 ${entry.firstLinked.variant.name} needs ${formatQuantity(entry.firstLinked.factorMilli)} ${stockVariant.unitCode}.`
          : ''
        throw new AppError('CONFLICT', `${baseMessage}${linkedHint}`, {
          field: 'quantityDeltaMilli',
          variantId: entry.firstVariantId,
          onHandMilli: stockVariant.onHandMilli,
          requestedMilli: entry.neededMilli
        })
      }
    }
  }

  /** M14-04: adjust stock for one or more items with a reason and audit log entry. */
  adjust(actor: Actor, input: StockAdjustmentInput): StockAdjustmentDetail {
    assertCan(actor, 'stock.adjust')
    const { db, inventory, audit } = this.deps
    return db.transaction(() => {
      const reason = inventory.findReason(input.reasonCode)
      if (!reason) throw invalid('reasonCode', 'Choose a reason for the adjustment')

      input.items.forEach((line, index) => {
        const variant = this.requireActiveTrackedVariant(line.variantId, `items.${index}.variantId`)
        if (!variant.allowsFraction && Math.abs(line.quantityDeltaMilli) % QUANTITY_SCALE !== 0) {
          throw invalid(
            `items.${index}.quantityDeltaMilli`,
            'This item is counted in whole numbers'
          )
        }
      })

      this.assertOutflowAllowed(
        input.items
          .filter((line) => line.quantityDeltaMilli < 0)
          .map((line) => ({ variantId: line.variantId, quantityMilli: -line.quantityDeltaMilli }))
      )

      const created = inventory.createAdjustment({
        reasonCode: input.reasonCode,
        adjustedByUserId: actor.userId,
        notes: input.notes,
        items: input.items
      })
      const devices = this.applySerials(actor, created.stockAdjustmentId, input.serials)

      audit.change({
        action: 'stock.adjusted',
        actor,
        entity: { type: 'stock_adjustment', id: created.stockAdjustmentId },
        details: {
          adjustmentNumber: created.adjustmentNumber,
          reason: created.reasonName,
          ...(created.notes ? { notes: created.notes } : {}),
          ...summariseLines(
            created.items.map((item) => ({
              item: item.name,
              change: `${formatSignedQuantity(item.quantityDeltaMilli)} ${item.unitCode}`,
              onHandAfter: `${formatQuantity(item.onHandAfterMilli)} ${item.unitCode}`
            }))
          ),
          ...(devices.length > 0 ? { devices } : {})
        }
      })

      return created
    })
  }

  /** M25-05: devices behind a saved adjustment; refused if there is no Electronics hook. */
  private applySerials(
    actor: Actor,
    stockAdjustmentId: number,
    serials: StockSerialsInput | undefined
  ): { item: string; direction: 'in' | 'out'; count: number; serials: string[] }[] {
    const hooks = this.deps.serials
    if (!hooks) {
      if (serials && serials.lines.length > 0) {
        throw invalid('serials', 'Serial numbers are not available')
      }
      return []
    }
    return hooks.applyToAdjustment(actor, stockAdjustmentId, serials)
  }

  /**
   * M14-06: reconcile physical stock counts against recorded stock. Computes
   * each item's variance inside the transaction, records a `count_correction`
   * stock adjustment for items with a non-zero variance, and returns null when
   * every counted item already matches its recorded stock.
   */
  reconcile(actor: Actor, input: StockCountInput): StockAdjustmentDetail | null {
    assertCan(actor, 'stock.adjust')
    const { db, inventory, audit } = this.deps
    return db.transaction(() => {
      const variances: {
        variant: VariantStockInfo
        recordedMilli: number
        countedMilli: number
        quantityDeltaMilli: number
      }[] = []

      input.items.forEach((line, index) => {
        const variant = this.requireActiveTrackedVariant(line.variantId, `items.${index}.variantId`)
        if (!variant.allowsFraction && line.countedMilli % QUANTITY_SCALE !== 0) {
          throw invalid(`items.${index}.countedMilli`, 'This item is counted in whole numbers')
        }
        const quantityDeltaMilli = line.countedMilli - variant.onHandMilli
        if (quantityDeltaMilli !== 0) {
          variances.push({
            variant,
            recordedMilli: variant.onHandMilli,
            countedMilli: line.countedMilli,
            quantityDeltaMilli
          })
        }
      })

      if (variances.length === 0) return null

      this.assertOutflowAllowed(
        variances
          .filter((v) => v.quantityDeltaMilli < 0)
          .map((v) => ({ variantId: v.variant.variantId, quantityMilli: -v.quantityDeltaMilli }))
      )

      const created = inventory.createAdjustment({
        reasonCode: 'count_correction',
        adjustedByUserId: actor.userId,
        notes: input.notes,
        items: variances.map((v) => ({
          variantId: v.variant.variantId,
          quantityDeltaMilli: v.quantityDeltaMilli
        }))
      })
      const devices = this.applySerials(actor, created.stockAdjustmentId, input.serials)

      audit.change({
        action: 'stock.counted',
        actor,
        entity: { type: 'stock_adjustment', id: created.stockAdjustmentId },
        details: {
          adjustmentNumber: created.adjustmentNumber,
          ...(created.notes ? { notes: created.notes } : {}),
          ...summariseLines(
            variances.map((v) => ({
              item: v.variant.name,
              recorded: `${formatQuantity(v.recordedMilli)} ${v.variant.unitCode}`,
              counted: `${formatQuantity(v.countedMilli)} ${v.variant.unitCode}`,
              change: `${formatSignedQuantity(v.quantityDeltaMilli)} ${v.variant.unitCode}`
            }))
          ),
          ...(devices.length > 0 ? { devices } : {})
        }
      })

      return created
    })
  }

  /** M14-08: check that every tracked variant's stock balance equals its ledger sum. */
  verifyLedgerConsistency(): {
    ok: boolean
    mismatches: { variantId: number; onHandMilli: number; ledgerSumMilli: number }[]
  } {
    const mismatches = this.deps.inventory.findLedgerMismatches()
    return { ok: mismatches.length === 0, mismatches }
  }

  private requireTrackedVariant(variantId: number): VariantStockInfo {
    const variant = this.deps.inventory.findVariantStock(variantId)
    if (!variant) throw new AppError('NOT_FOUND', 'That item no longer exists.')
    if (!variant.tracksInventory) {
      throw new AppError('CONFLICT', `Stock is not tracked for ${variant.name}.`)
    }
    return variant
  }

  private requireActiveTrackedVariant(variantId: number, field: string): VariantStockInfo {
    const variant = this.deps.inventory.findVariantStock(variantId)
    if (!variant) throw invalid(field, 'Choose an item')
    if (!variant.tracksInventory) {
      throw new AppError('CONFLICT', `Stock is not tracked for ${variant.name}.`)
    }
    if (!variant.active) {
      throw new AppError(
        'CONFLICT',
        `${variant.name} is archived. Restore it before adjusting stock.`
      )
    }
    if (variant.packLink) {
      const smaller = this.deps.inventory.findVariantStock(variant.packLink.stockVariantId)
      const smallerName = smaller?.name ?? 'the smaller pack'
      throw new AppError(
        'CONFLICT',
        `${variant.name} shares its stock with ${smallerName}. Change the stock of ${smallerName} instead.`
      )
    }
    return variant
  }
}
