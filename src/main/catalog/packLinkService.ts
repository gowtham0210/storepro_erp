import type {
  LinkPackInput,
  ProductDetail,
  VariantDetail,
  VariantInput
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { DEFAULT_CURRENCY, divideRounded, formatMoney, type CurrencyFormat } from '@shared/money'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'
import { MAX_LISTED_LINES, summariseLines, type AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import type { Database } from '../db/database'
import type { InventoryRepository } from '../inventory/inventoryRepository'
import type { CatalogRepository } from './catalogRepository'
import { conflict, invalid } from './catalogService'
import type { PackLink, PackLinkRepository } from './packLinkRepository'
import { itemName, type ProductRepository } from './productRepository'

const MAX_COST_MINOR = 1_000_000_000
const PACK_LINK_CHUNK_SIZE = 450

export interface SyncedPackCost {
  variantId: number
  productId: number
  item: string
  from: number | null
  to: number | null
}

export interface PackLinkServiceDeps {
  db: Database
  links: PackLinkRepository
  products: ProductRepository
  catalog: CatalogRepository
  inventory: InventoryRepository
  audit: AuditLog
  /** The store's currency, for cost amounts in link audit entries. */
  currency?: (() => CurrencyFormat) | undefined
  /** M25-03: products that track serial numbers cannot link pack sizes. */
  tracksSerials?: (productId: number) => boolean
}

function formatSignedQuantity(milli: number): string {
  return `${milli > 0 ? '+' : ''}${formatQuantity(milli)}`
}

/**
 * Links larger pack sizes to a smaller pack size of the same product so stock
 * is shared in the smaller pack (Inventory Phase 3, rules 1–6).
 */
export class PackLinkService {
  constructor(private readonly deps: PackLinkServiceDeps) {}

  link(actor: Actor, input: LinkPackInput): ProductDetail {
    assertCan(actor, 'product.manage')
    if (
      !Number.isSafeInteger(input.factorMilli) ||
      input.factorMilli < 1 ||
      input.factorMilli > 100_000_000
    ) {
      throw invalid('factorMilli', 'Enter a conversion rate between 0.001 and 100000')
    }

    const { db, links, products, catalog, audit } = this.deps
    const productId = db.transaction(() => {
      const pid = products.productIdOf(input.variantId)
      if (pid === null) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
      const stockPid = products.productIdOf(input.stockVariantId)
      if (stockPid === null) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
      if (input.variantId === input.stockVariantId) {
        throw invalid('stockVariantId', 'Choose a different pack size to hold stock')
      }
      if (pid !== stockPid) {
        throw conflict('stockVariantId', 'Choose a pack size of the same product')
      }

      const product = this.requireProduct(pid)
      const pack = product.variants.find((v) => v.variantId === input.variantId)
      const stockPack = product.variants.find((v) => v.variantId === input.stockVariantId)
      if (!pack || !stockPack) {
        throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
      }
      if (!product.active || !pack.active) {
        throw conflict('variantId', 'Archived pack sizes cannot be linked. Restore it first.')
      }
      if (!stockPack.active) {
        throw conflict('stockVariantId', 'The smaller pack size is archived. Restore it first.')
      }
      if (!product.tracksInventory) {
        throw conflict('variantId', 'This product does not track stock.')
      }
      if (this.deps.tracksSerials?.(pid)) {
        throw conflict('variantId', 'Items with serial numbers cannot be linked.')
      }

      const existing = links.find(input.variantId)
      if (existing) {
        if (existing.stockVariantId !== input.stockVariantId) {
          throw conflict('stockVariantId', 'Remove the link first, then link it again.')
        }
        if (existing.factorMilli === input.factorMilli) return pid
      }

      // One level only: neither end may participate in a chain.
      if (links.find(input.stockVariantId)) {
        throw conflict('stockVariantId', 'That pack size is already linked to another one.')
      }
      if (links.packsOf(input.variantId).length > 0) {
        throw conflict('variantId', 'Other pack sizes are linked to this one.')
      }

      const packUnit = catalog.findUnit(pack.unitCode)
      if (!packUnit) throw invalid('variantId', 'Choose a unit')
      const stockUnit = catalog.findUnit(stockPack.unitCode)
      if (!stockUnit) throw invalid('stockVariantId', 'Choose a unit')
      if (packUnit.allowsFraction) {
        throw invalid(
          'variantId',
          'Boxes are sold in whole numbers. Choose a unit such as Box or Pack.'
        )
      }
      if (
        !stockUnit.allowsFraction &&
        (input.factorMilli < 2 * QUANTITY_SCALE || input.factorMilli % QUANTITY_SCALE !== 0)
      ) {
        throw invalid('factorMilli', 'Enter a whole number of 2 or more')
      }

      const packName = itemName(product.name, pack.variantName)
      const stockName = itemName(product.name, stockPack.variantName)
      const formatRate = (factorMilli: number): string =>
        `1 ${pack.unitCode} = ${formatQuantity(factorMilli)} ${stockPack.unitCode}`

      if (existing) {
        links.setFactor(input.variantId, input.factorMilli)
        const synced =
          pack.costPriceMinor !== null
            ? this.syncCosts(new Map([[pack.variantId, pack.costPriceMinor]]))
            : stockPack.costPriceMinor !== null
              ? this.syncCosts(new Map([[stockPack.variantId, stockPack.costPriceMinor]]))
              : []
        audit.change({
          action: 'pack.rate_changed',
          actor,
          entity: { type: 'product', id: pid },
          details: {
            item: packName,
            smallerPack: stockName,
            variantId: input.variantId,
            stockVariantId: input.stockVariantId,
            changes: {
              rate: {
                from: formatRate(existing.factorMilli),
                to: formatRate(input.factorMilli)
              }
            },
            ...this.costAuditDetails(synced)
          }
        })
        return pid
      }

      // Move any own stock off the larger pack BEFORE inserting the link row so the
      // adjustment lines post as unlinked movements on each pack size.
      const own = links.ownStockMilli(input.variantId)
      if (own !== 0) {
        assertCan(actor, 'stock.adjust')
        this.moveOwnStock(actor, {
          variantId: input.variantId,
          stockVariantId: input.stockVariantId,
          factorMilli: input.factorMilli,
          ownMilli: own,
          packUnitCode: pack.unitCode,
          packName,
          stockUnitCode: stockPack.unitCode,
          stockName,
          notePrefix: 'Linked'
        })
      }

      links.add(input.variantId, input.stockVariantId, input.factorMilli)
      const synced =
        (pack.costPriceMinor === null) !== (stockPack.costPriceMinor === null)
          ? this.syncCosts(
              new Map([
                pack.costPriceMinor !== null
                  ? [pack.variantId, pack.costPriceMinor]
                  : [stockPack.variantId, stockPack.costPriceMinor]
              ])
            )
          : []
      audit.change({
        action: 'pack.linked',
        actor,
        entity: { type: 'product', id: pid },
        details: {
          item: packName,
          smallerPack: stockName,
          variantId: input.variantId,
          stockVariantId: input.stockVariantId,
          rate: formatRate(input.factorMilli),
          ...this.costAuditDetails(synced)
        }
      })
      return pid
    })
    return this.requireProduct(productId)
  }

  unlink(actor: Actor, { variantId }: { variantId: number }): ProductDetail {
    assertCan(actor, 'product.manage')
    const { db, links, products, audit } = this.deps
    const productId = db.transaction(() => {
      const existing = links.find(variantId)
      if (!existing) throw new AppError('NOT_FOUND', 'This pack size is not linked.')
      const pid = products.productIdOf(variantId)
      if (pid === null) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
      const product = this.requireProduct(pid)
      const pack = product.variants.find((v) => v.variantId === variantId)
      const stockPack = product.variants.find((v) => v.variantId === existing.stockVariantId)
      links.remove(variantId)
      if (pack && stockPack) {
        audit.change({
          action: 'pack.unlinked',
          actor,
          entity: { type: 'product', id: pid },
          details: {
            item: itemName(product.name, pack.variantName),
            smallerPack: itemName(product.name, stockPack.variantName),
            variantId,
            stockVariantId: existing.stockVariantId,
            rate: `1 ${pack.unitCode} = ${formatQuantity(existing.factorMilli)} ${stockPack.unitCode}`
          }
        })
      }
      return pid
    })
    return this.requireProduct(productId)
  }

  /**
   * Moves any own stock on linked packs in `variantIds` to their smaller packs.
   * Runs in the caller's transaction after an operation on a pre-link line
   * (void, return, challan cancel, purchase return or its reversal); skips the
   * permission check because it is part of the action the user was allowed to do.
   */
  settle(actor: Actor, variantIds: readonly number[]): void {
    const linked = this.queryLinkChunks(variantIds, (placeholders, chunk) => ({
      sql: `SELECT variant_id, stock_variant_id, factor_milli
            FROM pack_links
            WHERE variant_id IN (${placeholders})
            ORDER BY variant_id`,
      params: chunk
    }))
    if (linked.length === 0) return

    const { links, products } = this.deps
    for (const link of linked) {
      const ownMilli = links.ownStockMilli(link.variantId)
      if (ownMilli === 0) continue
      const pid = products.productIdOf(link.variantId)
      if (pid === null) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
      const product = this.requireProduct(pid)
      const pack = product.variants.find((v) => v.variantId === link.variantId)
      const stockPack = product.variants.find((v) => v.variantId === link.stockVariantId)
      if (!pack || !stockPack) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
      this.moveOwnStock(actor, {
        variantId: link.variantId,
        stockVariantId: link.stockVariantId,
        factorMilli: link.factorMilli,
        ownMilli,
        packUnitCode: pack.unitCode,
        packName: itemName(product.name, pack.variantName),
        stockUnitCode: stockPack.unitCode,
        stockName: itemName(product.name, stockPack.variantName),
        notePrefix: 'Moved to the smaller pack'
      })
    }
  }

  private moveOwnStock(
    actor: Actor,
    input: {
      variantId: number
      stockVariantId: number
      factorMilli: number
      ownMilli: number
      packUnitCode: string
      packName: string
      stockUnitCode: string
      stockName: string
      notePrefix: string
    }
  ): void {
    const scaled = BigInt(input.ownMilli) * BigInt(input.factorMilli)
    if (scaled % BigInt(QUANTITY_SCALE) !== 0n) {
      throw conflict(
        'factorMilli',
        'Existing stock cannot be converted to an exact quantity in the smaller pack.'
      )
    }
    const piecesMilli = Number(scaled / BigInt(QUANTITY_SCALE))
    if (!Number.isSafeInteger(piecesMilli)) {
      throw invalid('factorMilli', 'Converted quantity is too large')
    }
    const notes = `${input.notePrefix}: ${formatQuantity(input.ownMilli)} ${input.packUnitCode} (${input.packName}) is now ${formatQuantity(piecesMilli)} ${input.stockUnitCode} (${input.stockName})`
    const created = this.deps.inventory.createAdjustment({
      reasonCode: 'other',
      adjustedByUserId: actor.userId,
      notes,
      items: [
        { variantId: input.variantId, quantityDeltaMilli: -input.ownMilli },
        { variantId: input.stockVariantId, quantityDeltaMilli: piecesMilli }
      ]
    })
    this.deps.audit.change({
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
        )
      }
    })
  }

  /**
   * Keeps linked packs' cost prices in step with the costs in `given`.
   * Runs in the caller's transaction; returns only the followers whose cost changed.
   */
  syncCosts(given: ReadonlyMap<number, number | null>): SyncedPackCost[] {
    if (given.size === 0) return []

    const touchedLinks = this.findLinksForVariants([...given.keys()])
    if (touchedLinks.length === 0) return []

    const stockIds = [...new Set(touchedLinks.map((link) => link.stockVariantId))]
    const familyLinks = this.linksForStockVariants(stockIds)

    const linksByStock = new Map<number, PackLink[]>()
    const linkByVariant = new Map<number, PackLink>()
    for (const link of familyLinks) {
      linkByVariant.set(link.variantId, link)
      const list = linksByStock.get(link.stockVariantId)
      if (list) list.push(link)
      else linksByStock.set(link.stockVariantId, [link])
    }

    const productsById = new Map<number, ProductDetail>()
    const getProduct = (variantId: number): ProductDetail => {
      const pid = this.deps.products.productIdOf(variantId)
      if (pid === null) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
      let product = productsById.get(pid)
      if (!product) {
        product = this.requireProduct(pid)
        productsById.set(pid, product)
      }
      return product
    }

    const pending: {
      variantId: number
      productId: number
      item: string
      from: number | null
      to: number | null
      variant: VariantDetail
    }[] = []

    for (const [stockVariantId, links] of linksByStock) {
      let sourceCost: number | null
      let sourceFactor: number
      if (given.has(stockVariantId)) {
        sourceCost = given.get(stockVariantId) ?? null
        sourceFactor = QUANTITY_SCALE
      } else {
        let lastGivenId: number | undefined
        for (const id of given.keys()) {
          if (linkByVariant.get(id)?.stockVariantId === stockVariantId) {
            lastGivenId = id
          }
        }
        if (lastGivenId === undefined) continue
        const sourceLink = linkByVariant.get(lastGivenId)
        if (!sourceLink) continue
        sourceCost = given.get(lastGivenId) ?? null
        sourceFactor = sourceLink.factorMilli
      }

      const product = getProduct(stockVariantId)
      const variantsById = new Map(product.variants.map((v) => [v.variantId, v]))
      const members: { variantId: number; factorMilli: number }[] = [
        { variantId: stockVariantId, factorMilli: QUANTITY_SCALE },
        ...links.map((link) => ({ variantId: link.variantId, factorMilli: link.factorMilli }))
      ]

      for (const member of members) {
        if (given.has(member.variantId)) continue
        const variant = variantsById.get(member.variantId)
        if (!variant) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
        const item = itemName(product.name, variant.variantName)
        const nextCost = computeSyncedCost(sourceCost, sourceFactor, member.factorMilli, item)
        if (nextCost === variant.costPriceMinor) continue
        pending.push({
          variantId: member.variantId,
          productId: product.productId,
          item,
          from: variant.costPriceMinor,
          to: nextCost,
          variant
        })
      }
    }

    for (const change of pending) {
      this.deps.products.updateVariant(
        change.variantId,
        { ...toVariantInput(change.variant), costPriceMinor: change.to },
        { touchBarcodes: false }
      )
    }

    return pending.map(({ variantId, productId, item, from, to }) => ({
      variantId,
      productId,
      item,
      from,
      to
    }))
  }

  private findLinksForVariants(variantIds: readonly number[]): PackLink[] {
    return this.queryLinkChunks(variantIds, (placeholders, chunk) => ({
      sql: `SELECT variant_id, stock_variant_id, factor_milli
            FROM pack_links
            WHERE variant_id IN (${placeholders})
               OR stock_variant_id IN (${placeholders})`,
      params: [...chunk, ...chunk]
    }))
  }

  private linksForStockVariants(stockVariantIds: readonly number[]): PackLink[] {
    return this.queryLinkChunks(stockVariantIds, (placeholders, chunk) => ({
      sql: `SELECT variant_id, stock_variant_id, factor_milli
            FROM pack_links
            WHERE stock_variant_id IN (${placeholders})
            ORDER BY variant_id`,
      params: chunk
    }))
  }

  private queryLinkChunks(
    ids: readonly number[],
    buildQuery: (placeholders: string, chunk: number[]) => { sql: string; params: number[] }
  ): PackLink[] {
    const uniqueIds = [...new Set(ids)]
    if (uniqueIds.length === 0) return []
    const result: PackLink[] = []
    for (let offset = 0; offset < uniqueIds.length; offset += PACK_LINK_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(offset, offset + PACK_LINK_CHUNK_SIZE)
      const { sql, params } = buildQuery(chunk.map(() => '?').join(', '), chunk)
      const rows = this.deps.db.all<{
        variant_id: number
        stock_variant_id: number
        factor_milli: number
      }>(sql, params)
      for (const row of rows) {
        result.push({
          variantId: row.variant_id,
          stockVariantId: row.stock_variant_id,
          factorMilli: row.factor_milli
        })
      }
    }
    return result
  }

  private costAuditDetails(synced: readonly SyncedPackCost[]): Record<string, unknown> {
    if (synced.length === 0) return {}
    const currency = this.deps.currency?.() ?? DEFAULT_CURRENCY
    const money = (minor: number | null): string | null =>
      minor === null ? null : formatMoney(minor, currency)
    return {
      costPricesUpdated: synced.slice(0, MAX_LISTED_LINES).map((change) => ({
        item: change.item,
        from: money(change.from),
        to: money(change.to)
      })),
      ...(synced.length > MAX_LISTED_LINES ? { costPricesUpdatedCount: synced.length } : {})
    }
  }

  private requireProduct(productId: number): ProductDetail {
    const product = this.deps.products.get(productId)
    if (!product) throw new AppError('NOT_FOUND', 'That product no longer exists.')
    return product
  }
}

function computeSyncedCost(
  sourceCost: number | null,
  sourceFactor: number,
  targetFactor: number,
  item: string
): number | null {
  if (sourceCost === null) return null
  const scaled = divideRounded(BigInt(sourceCost) * BigInt(targetFactor), BigInt(sourceFactor))
  if (scaled > BigInt(MAX_COST_MINOR)) {
    throw invalid('costPriceMinor', `That cost is too large for ${item}.`)
  }
  return Number(scaled)
}

function toVariantInput(variant: VariantDetail): VariantInput & { sku: string } {
  return {
    variantName: variant.variantName,
    sku: variant.sku,
    unitCode: variant.unitCode,
    sellingPriceMinor: variant.sellingPriceMinor,
    mrpMinor: variant.mrpMinor,
    costPriceMinor: variant.costPriceMinor,
    reorderLevelMilli: variant.reorderLevelMilli,
    location: variant.location ?? null,
    barcodes: variant.barcodes
  }
}
