import type {
  BulkItemChange,
  BulkItemListFilter,
  BulkItemListPage,
  CategorySummary,
  ItemLookup,
  NewProduct,
  ProductDetail,
  ProductInput,
  ProductListFilter,
  ProductListPage,
  ProductUpdate,
  VariantDetail,
  VariantInput,
  VariantUpdate
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney, type CurrencyFormat } from '@shared/money'
import { formatQuantity, QUANTITY_SCALE } from '@shared/quantity'
import {
  DEFAULT_WEIGH_BARCODE_CONFIG,
  parseWeighBarcode,
  type WeighBarcodeConfig
} from '@shared/scanner'
import { changesBetween, type AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import type { Database } from '../db/database'
import type { CatalogRepository } from './catalogRepository'
import { conflict, invalid } from './catalogService'
import type { PackLinkRepository } from './packLinkRepository'
import type { PackLinkService, SyncedPackCost } from './packLinkService'
import { itemName, type ProductRepository } from './productRepository'
import type { TaxClassRepository } from './taxClassRepository'

export interface ProductServiceDeps {
  db: Database
  products: ProductRepository
  catalog: CatalogRepository
  taxClasses: TaxClassRepository
  audit: AuditLog
  /** The store's currency, for amounts in audit entries. */
  currency(): CurrencyFormat
  /** Variable-weight barcode configuration for grocery scales (M24-02). */
  weighBarcodeConfig?: () => WeighBarcodeConfig
  /**
   * M25-03: whether a product tracks serial numbers (Electronics module on). Such a
   * product must keep tracking stock and be counted in whole units, because a device
   * is one whole unit and stock must equal the devices in stock.
   */
  tracksSerials?: (productId: number) => boolean
  /** Inventory Phase 3: pack link guards when archiving, restoring, or editing units/stock tracking. */
  packLinks?: PackLinkRepository
  /** Inventory Phase 3: keeps linked packs' costs in step when a cost changes. */
  packCosts?: Pick<PackLinkService, 'syncCosts'> | undefined
}

const SEARCH_LIMIT = 20

/**
 * The product catalogue (M09-02 to M09-09): products, their pack sizes
 * (variants), barcodes and prices. Products and variants are archived, never
 * deleted: past bills refer to them (M09-08). Every change is audited, and
 * price changes get their own entry (M09-09).
 */
export class ProductService {
  constructor(private readonly deps: ProductServiceDeps) {}

  list(actor: Actor, filter: ProductListFilter): ProductListPage {
    assertCan(actor, 'product.view')
    return this.deps.products.list(filter)
  }

  listBulk(actor: Actor, filter: BulkItemListFilter): BulkItemListPage {
    assertCan(actor, 'product.manage')
    return this.deps.products.listBulk(filter)
  }

  get(actor: Actor, { productId }: { productId: number }): ProductDetail {
    assertCan(actor, 'product.view')
    return this.require(productId)
  }

  /**
   * M09-07 & M24-02: what a scanner typed, as an exact barcode, SKU, or
   * variable-weight/embedded-price grocery scale barcode. Only active items.
   */
  findByBarcode(actor: Actor, { barcode }: { barcode: string }): ItemLookup | null {
    assertCan(actor, 'product.view')
    const code = barcode.trim()
    if (code === '') return null

    const exact = this.deps.products.findByCode(code)
    if (exact) return exact

    const weighConfig = this.deps.weighBarcodeConfig?.() ?? DEFAULT_WEIGH_BARCODE_CONFIG
    const parsedWeigh = parseWeighBarcode(code, weighConfig)
    if (!parsedWeigh) return null

    const item = this.deps.products.findForWeighItemCode(parsedWeigh.itemCode)
    if (!item) return null

    if (parsedWeigh.kind === 'weight') {
      return {
        ...item,
        scannedQuantityMilli: parsedWeigh.quantityMilli
      }
    }

    if (item.sellingPriceMinor <= 0) return null
    const derivedQtyMilli = Math.max(
      1,
      Math.round((parsedWeigh.amountMinor * QUANTITY_SCALE) / item.sellingPriceMinor)
    )
    return {
      ...item,
      scannedQuantityMilli: derivedQtyMilli
    }
  }

  search(
    actor: Actor,
    { query, limit }: { query: string; limit?: number | undefined }
  ): ItemLookup[] {
    assertCan(actor, 'product.view')
    return this.deps.products.search(query, limit ?? SEARCH_LIMIT)
  }

  create(actor: Actor, input: NewProduct): ProductDetail {
    assertCan(actor, 'product.manage')
    const { db, products, audit } = this.deps
    const productId = db.transaction(() => {
      this.checkProduct(input, null)
      const customFields = this.resolveCustomValues(input.customValues)
      this.checkVariantSet(input.variants)
      const id = products.createProduct(input)
      if (customFields.length > 0) {
        products.setCustomValues(
          id,
          customFields.map(({ productFieldId, value }) => ({ productFieldId, value }))
        )
      }
      input.variants.forEach((variant, index) => {
        const resolved = this.checkVariant(variant, null, `variants.${index}.`)
        products.createVariant(id, resolved)
      })
      const fields = Object.fromEntries(
        customFields
          .filter(
            (field): field is { productFieldId: number; name: string; value: string } =>
              field.value !== null
          )
          .map((field) => [field.name, field.value])
      )
      audit.change({
        action: 'product.created',
        actor,
        entity: { type: 'product', id },
        details: {
          name: input.name,
          items: input.variants.map((variant) => this.describeVariant(input.name, variant)),
          ...(Object.keys(fields).length > 0 ? { fields } : {})
        }
      })
      return id
    })
    return this.require(productId)
  }

  update(actor: Actor, input: ProductUpdate): ProductDetail {
    assertCan(actor, 'product.manage')
    const { db, products } = this.deps
    db.transaction(() => {
      const before = this.require(input.productId)
      this.checkProduct(input, before)
      const customFields = this.resolveCustomValues(input.customValues)
      if (!input.tracksInventory && this.deps.tracksSerials?.(input.productId)) {
        throw invalid(
          'tracksInventory',
          'This product tracks serial numbers, so its stock must stay tracked. Switch serial tracking off first.'
        )
      }
      if (
        !input.tracksInventory &&
        (this.deps.packLinks?.forProduct(input.productId).length ?? 0) > 0
      ) {
        throw invalid('tracksInventory', 'Remove the pack links first.')
      }
      const beforeCustom = new Map(
        (before.customValues ?? []).map((entry) => [entry.productFieldId, entry.value])
      )
      const beforeCustomSnapshot: Record<string, string | null> = {}
      const afterCustomSnapshot: Record<string, string | null> = {}
      for (const field of customFields) {
        const key = `field “${field.name}”`
        beforeCustomSnapshot[key] = beforeCustom.get(field.productFieldId) ?? null
        afterCustomSnapshot[key] = field.value
      }
      this.applyProductChanges(actor, {
        productId: input.productId,
        name: input.name,
        before: { ...this.readableProduct(before), ...beforeCustomSnapshot },
        after: {
          ...this.readableProduct({ ...input, returnable: input.returnable ?? before.returnable }),
          ...afterCustomSnapshot
        },
        bulk: false,
        write: () => {
          products.updateProduct(input.productId, input)
          if (customFields.length > 0) {
            products.setCustomValues(
              input.productId,
              customFields.map(({ productFieldId, value }) => ({ productFieldId, value }))
            )
          }
        }
      })
    })
    return this.require(input.productId)
  }

  addVariant(
    actor: Actor,
    { productId, ...variant }: VariantInput & { productId: number }
  ): ProductDetail {
    assertCan(actor, 'product.manage')
    const { db, products, audit } = this.deps
    db.transaction(() => {
      const product = this.require(productId)
      this.checkVariantSet([...product.variants.map(toInput), variant])
      this.checkWholeUnit(productId, variant.unitCode)
      const resolved = this.checkVariant(variant, null, '')
      const variantId = products.createVariant(productId, resolved)
      audit.change({
        action: 'variant.created',
        actor,
        entity: { type: 'product', id: productId },
        details: { item: this.describeVariant(product.name, resolved), variantId }
      })
    })
    return this.require(productId)
  }

  /**
   * Prices are changed here (M09-09). They take effect on the next bill: past
   * bills keep the price they were sold at. A price change is audited on its
   * own, with the amounts before and after.
   */
  updateVariant(actor: Actor, { variantId, ...variant }: VariantUpdate): ProductDetail {
    assertCan(actor, 'product.manage')
    const { db } = this.deps
    const productId = this.requireProductOf(variantId)
    db.transaction(() => {
      const product = this.require(productId)
      const before = product.variants.find((v) => v.variantId === variantId)
      if (!before) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
      this.checkVariantSet(
        product.variants.map((v) => (v.variantId === variantId ? variant : toInput(v)))
      )
      if (before.hasHistory && variant.unitCode !== before.unitCode) {
        throw invalid(
          'unitCode',
          "The unit can't change once the item has been sold, bought or counted. Add a new pack size instead."
        )
      }
      if (
        variant.unitCode !== before.unitCode &&
        this.deps.packLinks &&
        (this.deps.packLinks.find(variantId) !== null ||
          this.deps.packLinks.packsOf(variantId).length > 0)
      ) {
        throw invalid('unitCode', 'Remove the pack link first.')
      }
      this.checkWholeUnit(productId, variant.unitCode)
      this.applyVariantUpdate(actor, {
        productId,
        productName: product.name,
        variantId,
        before: toInput(before),
        beforeLocation: before.location ?? null,
        next: variant,
        path: '',
        touchBarcodes: true,
        bulk: false
      })
      if (this.deps.packCosts && variant.costPriceMinor !== before.costPriceMinor) {
        const followers = this.deps.packCosts.syncCosts(
          new Map([[variantId, variant.costPriceMinor]])
        )
        const changedName = itemName(product.name, variant.variantName)
        this.auditFollowerCosts(actor, followers, () => changedName, false)
      }
    })
    return this.require(productId)
  }

  /** Updates pricing, stock level, location and category across many active items at once. */
  bulkUpdate(actor: Actor, { items }: { items: BulkItemChange[] }): { updatedItems: number } {
    assertCan(actor, 'product.manage')
    if (items.length === 0) return { updatedItems: 0 }
    const { db, products } = this.deps
    return db.transaction(() => {
      const rowsById = products.bulkRows(items.map((item) => item.variantId))
      const chosenCategoryByProduct = new Map<number, number | null>()
      const changedProducts = new Set<number>()
      const changedVariants = new Set<number>()
      const givenCosts: {
        variantId: number
        productId: number
        name: string
        costPriceMinor: number | null
        changed: boolean
      }[] = []
      const issues: ValidationIssue[] = []

      for (const [index, change] of items.entries()) {
        try {
          const row = rowsById.get(change.variantId)
          if (!row) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
          if (!row.active) {
            throw new AppError(
              'CONFLICT',
              'Archived items cannot be changed. Restore the item first.'
            )
          }
          if (change.categoryId !== undefined) {
            if (chosenCategoryByProduct.has(row.productId)) {
              if (chosenCategoryByProduct.get(row.productId) !== change.categoryId) {
                throw invalid(
                  `items.${index}.categoryId`,
                  'Pack sizes of the same product must have the same category'
                )
              }
            } else {
              chosenCategoryByProduct.set(row.productId, change.categoryId)
              const category = this.checkCategory(
                change.categoryId,
                row.categoryId,
                `items.${index}.`
              )
              const nextCategoryId = change.categoryId
              const categoryChanged = this.applyProductChanges(actor, {
                productId: row.productId,
                name: row.productName,
                before: { category: row.categoryName },
                after: { category: category?.name ?? null },
                bulk: true,
                write: () => products.setProductCategory(row.productId, nextCategoryId)
              })
              if (categoryChanged) changedProducts.add(row.productId)
            }
          }
          const before: VariantInput & { sku: string } = {
            variantName: row.variantName,
            sku: row.sku,
            unitCode: row.unitCode,
            sellingPriceMinor: row.sellingPriceMinor,
            mrpMinor: row.mrpMinor,
            costPriceMinor: row.costPriceMinor,
            reorderLevelMilli: row.reorderLevelMilli,
            location: row.location,
            barcodes: []
          }
          const next: VariantInput = {
            variantName: row.variantName,
            sku: row.sku,
            unitCode: row.unitCode,
            sellingPriceMinor: change.sellingPriceMinor ?? row.sellingPriceMinor,
            mrpMinor: change.mrpMinor === undefined ? row.mrpMinor : change.mrpMinor,
            costPriceMinor:
              change.costPriceMinor === undefined ? row.costPriceMinor : change.costPriceMinor,
            reorderLevelMilli:
              change.reorderLevelMilli === undefined
                ? row.reorderLevelMilli
                : change.reorderLevelMilli,
            location: change.location === undefined ? row.location : change.location,
            barcodes: []
          }
          const variantChanged = this.applyVariantUpdate(actor, {
            productId: row.productId,
            productName: row.productName,
            variantId: row.variantId,
            before,
            beforeLocation: row.location,
            next,
            path: `items.${index}.`,
            touchBarcodes: false,
            bulk: true
          })
          if (variantChanged) changedVariants.add(row.variantId)
          if (change.costPriceMinor !== undefined) {
            givenCosts.push({
              variantId: row.variantId,
              productId: row.productId,
              name: row.name,
              costPriceMinor: change.costPriceMinor,
              changed: change.costPriceMinor !== row.costPriceMinor
            })
          }
        } catch (error) {
          if (error instanceof AppError) {
            if (isFieldIssues(error.details)) {
              for (const issue of error.details) {
                const path = issue.path.startsWith(`items.${index}`)
                  ? issue.path
                  : issue.path
                    ? `items.${index}.${issue.path}`
                    : `items.${index}`
                issues.push({ path, message: issue.message })
              }
              continue
            }
            if (error.code === 'CONFLICT' || error.code === 'NOT_FOUND') {
              issues.push({ path: `items.${index}`, message: error.message })
              continue
            }
          }
          throw error
        }
      }

      if (issues.length > 0) {
        const n = issues.length
        throw new AppError(
          'VALIDATION_FAILED',
          `${n} ${n === 1 ? 'item has' : 'items have'} a problem. Nothing was saved.`,
          issues
        )
      }

      if (this.deps.packCosts && givenCosts.some((entry) => entry.changed)) {
        const productsWithCostChange = new Set(
          givenCosts.filter((entry) => entry.changed).map((entry) => entry.productId)
        )
        const given = new Map<number, number | null>()
        const entriesByProduct = new Map<number, typeof givenCosts>()
        for (const entry of givenCosts) {
          if (!productsWithCostChange.has(entry.productId)) continue
          given.delete(entry.variantId)
          given.set(entry.variantId, entry.costPriceMinor)
          const list = entriesByProduct.get(entry.productId)
          if (list) list.push(entry)
          else entriesByProduct.set(entry.productId, [entry])
        }
        const followers = this.deps.packCosts.syncCosts(given)
        const sourceNameFor = (productId: number): string => {
          const entries = entriesByProduct.get(productId) ?? []
          const smaller = entries.find(
            (entry) => (this.deps.packLinks?.packsOf(entry.variantId).length ?? 0) > 0
          )
          return (smaller ?? entries.at(-1))?.name ?? ''
        }
        this.auditFollowerCosts(actor, followers, sourceNameFor, true)
      }

      let updatedItems = 0
      for (const item of items) {
        const row = rowsById.get(item.variantId)
        if (
          changedVariants.has(item.variantId) ||
          (row !== undefined && changedProducts.has(row.productId))
        ) {
          updatedItems++
        }
      }
      return { updatedItems }
    })
  }

  /** M09-08: archived products can't be sold or bought, but their history stays. */
  setActive(
    actor: Actor,
    { productId, active }: { productId: number; active: boolean }
  ): ProductDetail {
    assertCan(actor, 'product.manage')
    const { db } = this.deps
    db.transaction(() => {
      const before = this.require(productId)
      if (before.active === active) return
      this.applyProductActive(actor, { productId, name: before.name, active, bulk: false })
    })
    return this.require(productId)
  }

  setVariantActive(
    actor: Actor,
    { variantId, active }: { variantId: number; active: boolean }
  ): ProductDetail {
    assertCan(actor, 'product.manage')
    const { db } = this.deps
    const productId = this.requireProductOf(variantId)
    db.transaction(() => {
      const product = this.require(productId)
      const variant = product.variants.find((v) => v.variantId === variantId)
      if (!variant || variant.active === active) return
      if (!active && product.variants.filter((v) => v.active).length === 1) {
        throw new AppError(
          'CONFLICT',
          'This is the only pack size still on sale. Archive the whole product instead.'
        )
      }
      this.applyVariantActive(actor, {
        productId,
        productName: product.name,
        variant,
        active,
        bulk: false
      })
    })
    return this.require(productId)
  }

  /**
   * Archives or restores many items at once, archiving whole products when every
   * active pack size is included.
   */
  bulkSetActive(
    actor: Actor,
    { variantIds, active }: { variantIds: number[]; active: boolean }
  ): { changedItems: number } {
    assertCan(actor, 'product.manage')
    if (variantIds.length === 0) return { changedItems: 0 }
    const { db, products } = this.deps
    return db.transaction(() => {
      const rowsById = products.bulkActiveRows(variantIds)
      const issues: ValidationIssue[] = []

      for (const [index, variantId] of variantIds.entries()) {
        const row = rowsById.get(variantId)
        if (!row) {
          issues.push({ path: `variantIds.${index}`, message: 'That pack size no longer exists.' })
          continue
        }
        if (active && !row.active && !row.variantActive) {
          try {
            this.assertCodesFree(row.sku, row.barcodes, row.variantId, '')
          } catch (error) {
            if (error instanceof AppError && error.code === 'CONFLICT') {
              issues.push({
                path: `variantIds.${index}`,
                message: `${itemName(row.productName, row.variantName)}: ${error.message}`
              })
              continue
            }
            throw error
          }
        }
      }

      if (issues.length > 0) {
        const n = issues.length
        throw new AppError(
          'VALIDATION_FAILED',
          `${n} ${n === 1 ? 'item has' : 'items have'} a problem. Nothing was changed.`,
          issues
        )
      }

      if (!active) {
        const listedSet = new Set(variantIds)
        const productIds = [
          ...new Set([...rowsById.values()].filter((r) => r.active).map((r) => r.productId))
        ]
        const activeVariantsByProduct = products.activeVariantIdsByProduct(productIds)
        const archivedProducts = new Set<number>()
        // Archive linked larger packs before smaller packs so both can be archived together.
        const orderedIds = this.orderByPackLink(variantIds, true)
        let changedItems = 0
        for (const variantId of orderedIds) {
          const row = rowsById.get(variantId)
          if (!row || !row.active) continue
          changedItems++
          if (archivedProducts.has(row.productId)) continue
          const activeIds = activeVariantsByProduct.get(row.productId) ?? []
          if (activeIds.every((id) => listedSet.has(id))) {
            this.applyProductActive(actor, {
              productId: row.productId,
              name: row.productName,
              active: false,
              bulk: true
            })
            archivedProducts.add(row.productId)
          } else {
            this.applyVariantActive(actor, {
              productId: row.productId,
              productName: row.productName,
              variant: row,
              active: false,
              bulk: true,
              checkCodes: false
            })
          }
        }
        return { changedItems }
      }

      const restoredProducts = new Set<number>()
      // Restore smaller stock-holding packs before larger packs linked to them.
      const orderedIds = this.orderByPackLink(variantIds, false)
      let changedItems = 0
      for (const variantId of orderedIds) {
        const row = rowsById.get(variantId)
        if (!row || row.active) continue
        if (!row.productActive && !restoredProducts.has(row.productId)) {
          this.applyProductActive(actor, {
            productId: row.productId,
            name: row.productName,
            active: true,
            bulk: true
          })
          restoredProducts.add(row.productId)
        }
        if (!row.variantActive) {
          this.applyVariantActive(actor, {
            productId: row.productId,
            productName: row.productName,
            variant: row,
            active: true,
            bulk: true,
            checkCodes: false
          })
        }
        changedItems++
      }
      return { changedItems }
    })
  }

  private applyProductActive(
    actor: Actor,
    params: { productId: number; name: string; active: boolean; bulk: boolean }
  ): void {
    this.deps.products.setProductActive(params.productId, params.active)
    this.deps.audit.change({
      action: params.active ? 'product.restored' : 'product.archived',
      actor,
      entity: { type: 'product', id: params.productId },
      details: {
        name: params.name,
        ...(params.bulk ? { bulk: true } : {})
      }
    })
  }

  private orderByPackLink(variantIds: readonly number[], linkedFirst: boolean): number[] {
    const packLinks = this.deps.packLinks
    if (!packLinks) return [...variantIds]
    const linked: number[] = []
    const unlinked: number[] = []
    for (const id of variantIds) {
      if (packLinks.find(id) !== null) linked.push(id)
      else unlinked.push(id)
    }
    return linkedFirst ? [...linked, ...unlinked] : [...unlinked, ...linked]
  }

  private applyVariantActive(
    actor: Actor,
    params: {
      productId: number
      productName: string
      variant: Pick<VariantDetail, 'variantId' | 'variantName' | 'sku' | 'barcodes'>
      active: boolean
      bulk: boolean
      checkCodes?: boolean
    }
  ): void {
    const { variant } = params
    if (params.active) {
      const link = this.deps.packLinks?.find(variant.variantId)
      if (link) {
        const product = this.require(params.productId)
        const smaller = product.variants.find((v) => v.variantId === link.stockVariantId)
        if (smaller && !smaller.active) {
          throw new AppError('CONFLICT', `Restore ${smaller.variantName ?? product.name} first.`)
        }
      }
      if (params.checkCodes !== false) {
        this.assertCodesFree(variant.sku, variant.barcodes, variant.variantId, '')
      }
    } else {
      const dependents = this.deps.packLinks?.packsOf(variant.variantId) ?? []
      if (dependents.length > 0) {
        const product = this.require(params.productId)
        const activeDependent = product.variants.find(
          (v) => v.active && dependents.some((d) => d.variantId === v.variantId)
        )
        if (activeDependent) {
          throw new AppError(
            'CONFLICT',
            `${activeDependent.variantName ?? product.name} is linked to this pack size. Remove the link first.`
          )
        }
      }
    }
    this.deps.products.setVariantActive(variant.variantId, params.active)
    this.deps.audit.change({
      action: params.active ? 'variant.restored' : 'variant.archived',
      actor,
      entity: { type: 'product', id: params.productId },
      details: {
        item: itemName(params.productName, variant.variantName),
        variantId: variant.variantId,
        ...(params.bulk ? { bulk: true } : {})
      }
    })
  }

  private applyProductChanges(
    actor: Actor,
    params: {
      productId: number
      name: string
      before: Record<string, unknown>
      after: Record<string, unknown>
      bulk: boolean
      write: () => void
    }
  ): boolean {
    const changes = changesBetween(params.before, params.after)
    if (!changes) return false
    params.write()
    this.deps.audit.change({
      action: 'product.updated',
      actor,
      entity: { type: 'product', id: params.productId },
      details: {
        name: params.name,
        changes,
        ...(params.bulk ? { bulk: true } : {})
      }
    })
    return true
  }

  private applyVariantUpdate(
    actor: Actor,
    params: {
      productId: number
      productName: string
      variantId: number
      before: VariantInput & { sku: string }
      beforeLocation: string | null
      next: VariantInput
      path: string
      touchBarcodes: boolean
      bulk: boolean
    }
  ): boolean {
    const { products, audit } = this.deps
    const resolved = this.checkVariant(
      params.next,
      { variantId: params.variantId, sku: params.before.sku },
      params.path
    )
    const item = itemName(params.productName, resolved.variantName)
    const prices = changesBetween(this.readablePrices(params.before), this.readablePrices(resolved))
    const other = changesBetween(
      this.readableVariant({ ...params.before, location: params.beforeLocation }),
      this.readableVariant({
        ...resolved,
        location: resolved.location === undefined ? params.beforeLocation : resolved.location
      })
    )
    if (!prices && !other) return false
    products.updateVariant(params.variantId, resolved, { touchBarcodes: params.touchBarcodes })
    const entity = { type: 'product', id: params.productId }
    const bulkDetails = params.bulk ? { bulk: true } : {}
    if (prices) {
      audit.change({
        action: 'product.price_changed',
        actor,
        entity,
        details: { item, variantId: params.variantId, changes: prices, ...bulkDetails }
      })
    }
    if (other) {
      audit.change({
        action: 'product.updated',
        actor,
        entity,
        details: { item, variantId: params.variantId, changes: other, ...bulkDetails }
      })
    }
    return true
  }

  private auditFollowerCosts(
    actor: Actor,
    followers: readonly SyncedPackCost[],
    changedPackName: (productId: number) => string,
    bulk: boolean
  ): void {
    for (const follower of followers) {
      this.deps.audit.change({
        action: 'product.price_changed',
        actor,
        entity: { type: 'product', id: follower.productId },
        details: {
          item: follower.item,
          variantId: follower.variantId,
          changes: {
            costPrice: {
              from: this.money(follower.from),
              to: this.money(follower.to)
            }
          },
          because: `Linked to ${changedPackName(follower.productId)}`,
          ...(bulk ? { bulk: true } : {})
        }
      })
    }
  }

  // --- checks ---------------------------------------------------------------

  /** References that must exist and be active (archived ones may stay on a product that has them). */
  private checkCategory(
    categoryId: number | null,
    previousCategoryId: number | null,
    path = ''
  ): CategorySummary | null {
    if (categoryId === null) return null
    const category = this.deps.catalog.findCategory(categoryId)
    if (!category) throw invalid(`${path}categoryId`, 'Choose a category')
    if (!category.active && categoryId !== previousCategoryId) {
      throw invalid(`${path}categoryId`, `The category “${category.name}” is archived`)
    }
    return category
  }

  private checkProduct(input: ProductInput, before: ProductDetail | null): void {
    this.checkCategory(input.categoryId, before?.categoryId ?? null)
    const taxClass = this.deps.taxClasses.find(input.taxClassId)
    if (!taxClass) throw invalid('taxClassId', 'Choose a tax rate')
    if (!taxClass.active && input.taxClassId !== before?.taxClassId) {
      throw invalid('taxClassId', `The tax rate “${taxClass.name}” is archived`)
    }
  }

  private resolveCustomValues(
    customValues: ProductInput['customValues']
  ): { productFieldId: number; name: string; value: string | null }[] {
    if (!customValues || customValues.length === 0) return []
    const byId = new Map(this.deps.catalog.listFields().map((f) => [f.productFieldId, f]))
    const seen = new Set<number>()
    return customValues.map(({ productFieldId, value }) => {
      if (seen.has(productFieldId)) {
        throw invalid('customValues', 'A field is listed twice')
      }
      seen.add(productFieldId)
      const field = byId.get(productFieldId)
      if (!field || !field.active) {
        throw invalid('customValues', 'Choose one of the shop’s fields')
      }
      const trimmed = value === null ? null : value.trim()
      return { productFieldId, name: field.name, value: trimmed === '' ? null : trimmed }
    })
  }

  /** A product that tracks serial numbers is counted in whole units only (M25-03). */
  private checkWholeUnit(productId: number, unitCode: string): void {
    if (!this.deps.tracksSerials?.(productId)) return
    const unit = this.deps.catalog.findUnit(unitCode)
    if (unit?.allowsFraction) {
      throw invalid(
        'unitCode',
        'This product tracks serial numbers, so it is counted in whole units. Choose a unit that does not allow fractions.'
      )
    }
  }

  /** Pack sizes of one product need different names, and only one can be left unnamed. */
  private checkVariantSet(variants: readonly Pick<VariantInput, 'variantName'>[]): void {
    const names = variants.map((v) => v.variantName?.toLowerCase() ?? null)
    if (names.filter((name) => name === null).length > 1) {
      throw invalid(
        'variantName',
        'Only one pack size can be left without a name. Name this one, e.g. “1 kg”.'
      )
    }
    const named = names.filter((name): name is string => name !== null)
    if (new Set(named).size !== named.length) {
      throw invalid('variantName', 'Another pack size of this product already has this name')
    }
  }

  /** Unit, low-stock level and unique codes. Returns the input with its SKU resolved. */
  private checkVariant(
    input: VariantInput,
    before: { variantId: number; sku: string } | null,
    path: string
  ): VariantInput & { sku: string } {
    const unit = this.deps.catalog.findUnit(input.unitCode)
    if (!unit) throw invalid(`${path}unitCode`, 'Choose a unit')
    if (input.mrpMinor !== null && input.sellingPriceMinor > input.mrpMinor) {
      throw invalid(`${path}sellingPriceMinor`, "The selling price can't be more than the MRP")
    }
    if (
      input.reorderLevelMilli !== null &&
      !unit.allowsFraction &&
      input.reorderLevelMilli % QUANTITY_SCALE !== 0
    ) {
      throw invalid(`${path}reorderLevelMilli`, `${unit.name} are counted in whole numbers`)
    }
    const sku = input.sku ?? before?.sku ?? this.deps.products.nextSku()
    this.assertCodesFree(sku, input.barcodes, before?.variantId ?? null, path)
    return { ...input, sku }
  }

  private assertCodesFree(
    sku: string,
    barcodes: readonly string[],
    variantId: number | null,
    path: string
  ): void {
    const skuOwner = this.deps.products.skuOwner(sku)
    if (skuOwner && skuOwner.variantId !== variantId) {
      throw conflict(`${path}sku`, `The SKU ${sku} is already used by ${skuOwner.name}`)
    }
    for (const code of barcodes) {
      const owner = this.deps.products.barcodeOwner(code)
      if (owner && owner.variantId !== variantId) {
        // FR-022: one barcode, one item.
        throw conflict(`${path}barcodes`, `The barcode ${code} is already used by ${owner.name}`)
      }
    }
  }

  // --- audit wording ---------------------------------------------------------

  private money(minor: number | null): string | null {
    return minor === null ? null : formatMoney(minor, this.deps.currency())
  }

  private describeVariant(productName: string, variant: VariantInput): string {
    return `${itemName(productName, variant.variantName)} at ${this.money(variant.sellingPriceMinor) ?? ''}`
  }

  private readableProduct(product: ProductInput): Record<string, unknown> {
    return {
      name: product.name,
      category:
        product.categoryId === null
          ? null
          : (this.deps.catalog.findCategory(product.categoryId)?.name ?? null),
      taxClass: this.deps.taxClasses.find(product.taxClassId)?.name ?? null,
      hsnCode: product.hsnCode,
      tracksInventory: product.tracksInventory ? 'yes' : 'no',
      returnable: product.returnable === false ? 'no' : 'yes'
    }
  }

  private readablePrices(variant: VariantInput): Record<string, unknown> {
    return {
      sellingPrice: this.money(variant.sellingPriceMinor),
      mrp: this.money(variant.mrpMinor),
      costPrice: this.money(variant.costPriceMinor)
    }
  }

  private readableVariant(variant: VariantInput): Record<string, unknown> {
    return {
      variantName: variant.variantName,
      sku: variant.sku,
      unit: variant.unitCode,
      reorderLevel:
        variant.reorderLevelMilli === null
          ? null
          : `${formatQuantity(variant.reorderLevelMilli)} ${variant.unitCode}`,
      location: variant.location ?? null,
      barcodes: variant.barcodes.length > 0 ? [...variant.barcodes].sort().join(', ') : null
    }
  }

  private require(productId: number): ProductDetail {
    const product = this.deps.products.get(productId)
    if (!product) throw new AppError('NOT_FOUND', 'That product no longer exists.')
    return product
  }

  private requireProductOf(variantId: number): number {
    const productId = this.deps.products.productIdOf(variantId)
    if (productId === null) throw new AppError('NOT_FOUND', 'That pack size no longer exists.')
    return productId
  }
}

interface ValidationIssue {
  path: string
  message: string
}

function isFieldIssues(details: unknown): details is ValidationIssue[] {
  return (
    Array.isArray(details) &&
    details.length > 0 &&
    details.every(
      (d) =>
        typeof d === 'object' &&
        d !== null &&
        typeof (d as { path?: unknown }).path === 'string' &&
        typeof (d as { message?: unknown }).message === 'string'
    )
  )
}

function toInput(variant: VariantDetail): VariantInput & { sku: string } {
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
