import type {
  PriceList,
  PriceListBulkInput,
  PriceListBulkResult,
  PriceListItem,
  PriceListItemFilter,
  PriceListItemInput,
  PriceListItemPage,
  PriceListItemUpdate,
  CustomerSummary
} from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { applyRate, formatMoney, type CurrencyFormat } from '@shared/money'
import { roundToStep } from '@shared/pricing'
import { formatQuantity } from '@shared/quantity'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { conflict } from '../catalog/catalogService'
import { itemName } from '../catalog/productRepository'
import type { Database } from '../db/database'
import type { CustomerRepository } from '../customers/customerRepository'
import type { PriceListRepository } from './priceListRepository'

export interface PriceListServiceDeps {
  db: Database
  lists: PriceListRepository
  customers: CustomerRepository
  audit: AuditLog
  currency: () => CurrencyFormat
}

/** What a price rule says in words, for the audit log. */
export function describeRule(
  rule: { minQuantityMilli: number; validFrom: string | null; validTo: string | null },
  currency: CurrencyFormat,
  priceMinor: number
): string {
  const parts = [formatMoney(priceMinor, currency)]
  if (rule.minQuantityMilli > 0) parts.push(`from ${formatQuantity(rule.minQuantityMilli)}`)
  if (rule.validFrom && rule.validTo) parts.push(`${rule.validFrom} to ${rule.validTo}`)
  else if (rule.validFrom) parts.push(`from ${rule.validFrom}`)
  else if (rule.validTo) parts.push(`until ${rule.validTo}`)
  return parts.join(', ')
}

/**
 * Price lists (M10-10): add and rename lists, set prices (with a smallest
 * quantity or dates), set many prices from the catalogue price at once, and
 * archive. A price that is removed is archived so the history stays. Every
 * change needs `price.manage` and is written to the audit log.
 */
export class PriceListService {
  constructor(private readonly deps: PriceListServiceDeps) {}

  /** The lists' names are shown to anyone who can assign one to a customer or see a bill. */
  list(actor: Actor): PriceList[] {
    assertCan(actor, 'sale.view')
    return this.deps.lists.lists()
  }

  create(actor: Actor, { name }: { name: string }): PriceList {
    assertCan(actor, 'price.manage')
    const { db, lists, audit } = this.deps
    const id = db.transaction(() => {
      this.assertNameFree(name, null)
      const created = lists.create(name)
      audit.change({
        action: 'price_list.created',
        actor,
        entity: { type: 'price_list', id: created },
        details: { name }
      })
      return created
    })
    return this.require(id)
  }

  rename(actor: Actor, { priceListId, name }: { priceListId: number; name: string }): PriceList {
    assertCan(actor, 'price.manage')
    const { db, lists, audit } = this.deps
    db.transaction(() => {
      const before = this.require(priceListId)
      if (before.isStandard) throw new AppError('CONFLICT', 'The Standard list keeps its name.')
      this.assertNameFree(name, priceListId)
      if (before.name === name) return
      lists.rename(priceListId, name)
      audit.change({
        action: 'price_list.renamed',
        actor,
        entity: { type: 'price_list', id: priceListId },
        details: { name, changes: { name: { from: before.name, to: name } } }
      })
    })
    return this.require(priceListId)
  }

  setArchived(
    actor: Actor,
    { priceListId, archived }: { priceListId: number; archived: boolean }
  ): PriceList {
    assertCan(actor, 'price.manage')
    const { db, lists, audit } = this.deps
    db.transaction(() => {
      const before = this.require(priceListId)
      if (before.archived === archived) return
      if (archived) {
        if (before.isStandard) {
          throw new AppError('CONFLICT', 'The Standard list applies to everyone and stays.')
        }
        if (before.customerCount > 0) {
          const n = before.customerCount
          throw new AppError(
            'CONFLICT',
            `${n} customer${n === 1 ? ' uses' : 's use'} this list. Give them another list first.`
          )
        }
      }
      lists.setArchived(priceListId, archived)
      audit.change({
        action: archived ? 'price_list.archived' : 'price_list.restored',
        actor,
        entity: { type: 'price_list', id: priceListId },
        details: { name: before.name }
      })
    })
    return this.require(priceListId)
  }

  items(actor: Actor, filter: PriceListItemFilter): PriceListItemPage {
    assertCan(actor, 'price.manage')
    this.require(filter.priceListId)
    return this.deps.lists.items(filter)
  }

  addItem(actor: Actor, input: PriceListItemInput): PriceListItem {
    assertCan(actor, 'price.manage')
    const { db, lists, audit } = this.deps
    const id = db.transaction(() => {
      const list = this.requireOpen(input.priceListId)
      const variant = this.requireVariant(input.variantId)
      this.assertWithinMrp(variant, input.priceMinor)
      this.assertRuleFree(input)
      const created = lists.insertItem(input)
      audit.change({
        action: 'price_list.item_added',
        actor,
        entity: { type: 'price_list', id: list.priceListId },
        details: {
          list: list.name,
          item: itemName(variant.productName, variant.variantName),
          price: describeRule(input, this.deps.currency(), input.priceMinor)
        }
      })
      return created
    })
    return this.requireItem(id)
  }

  updateItem(actor: Actor, input: PriceListItemUpdate): PriceListItem {
    assertCan(actor, 'price.manage')
    const { db, lists, audit } = this.deps
    db.transaction(() => {
      const before = this.requireItem(input.priceListItemId)
      if (before.archived) throw new AppError('CONFLICT', 'That price has been removed.')
      const list = this.requireOpen(before.priceListId)
      this.assertRuleFree(
        { ...input, priceListId: before.priceListId, variantId: before.variantId },
        before.priceListItemId
      )
      this.assertWithinMrp(this.requireVariant(before.variantId), input.priceMinor)
      const currency = this.deps.currency()
      const was = describeRule(before, currency, before.priceMinor)
      const now = describeRule(input, currency, input.priceMinor)
      if (was === now) return
      lists.updateItem(before.priceListItemId, input)
      audit.change({
        action: 'price_list.item_updated',
        actor,
        entity: { type: 'price_list', id: list.priceListId },
        details: {
          list: list.name,
          item: itemName(before.productName, before.variantName),
          changes: { price: { from: was, to: now } }
        }
      })
    })
    return this.requireItem(input.priceListItemId)
  }

  removeItem(actor: Actor, { priceListItemId }: { priceListItemId: number }): void {
    assertCan(actor, 'price.manage')
    const { db, lists, audit } = this.deps
    db.transaction(() => {
      const item = this.requireItem(priceListItemId)
      if (item.archived) return
      const list = this.requireOpen(item.priceListId)
      lists.archiveItem(priceListItemId)
      audit.change({
        action: 'price_list.item_removed',
        actor,
        entity: { type: 'price_list', id: list.priceListId },
        details: {
          list: list.name,
          item: itemName(item.productName, item.variantName),
          price: describeRule(item, this.deps.currency(), item.priceMinor)
        }
      })
    })
  }

  /**
   * Set a plain price (no smallest quantity, no dates) for every active product,
   * or every product in one category, at a percentage over or under the
   * catalogue price, rounded to the chosen step. A plain price already in the
   * list is changed; other prices (quantity, dated) are left alone.
   */
  bulkSet(actor: Actor, input: PriceListBulkInput): PriceListBulkResult {
    assertCan(actor, 'price.manage')
    const { db, lists, audit } = this.deps
    return db.transaction(() => {
      const list = this.requireOpen(input.priceListId)
      let added = 0
      let updated = 0
      let capped = 0
      const variants = lists.variantsForBulk(input.categoryId)
      if (variants.length === 0) {
        throw new AppError('VALIDATION_FAILED', 'There are no products to set prices for.')
      }
      for (const variant of variants) {
        const change = applyRate(variant.catalogueMinor, Math.abs(input.percentBp))
        const raw = variant.catalogueMinor + (input.percentBp < 0 ? -change : change)
        const wanted = Math.max(0, roundToStep(raw, input.roundingMinor))
        // A price can never be over the MRP printed on the goods.
        const priceMinor = variant.mrpMinor === null ? wanted : Math.min(wanted, variant.mrpMinor)
        if (priceMinor !== wanted) capped++
        const plain = {
          priceListId: list.priceListId,
          variantId: variant.variantId,
          minQuantityMilli: 0,
          validFrom: null,
          validTo: null
        }
        const same = lists.findSameRule(plain)
        if (same) {
          if (same.priceMinor !== priceMinor) {
            lists.updateItem(same.priceListItemId, { ...plain, priceMinor })
            updated++
          }
        } else {
          lists.insertItem({ ...plain, priceMinor })
          added++
        }
      }
      audit.change({
        action: 'price_list.bulk_set',
        actor,
        entity: { type: 'price_list', id: list.priceListId },
        details: {
          list: list.name,
          change: `${input.percentBp / 100}% of the catalogue price`,
          rounding: formatMoney(input.roundingMinor, this.deps.currency()),
          added,
          updated,
          ...(capped > 0 ? { heldDownToMrp: capped } : {})
        }
      })
      return { added, updated, capped }
    })
  }

  /**
   * Give a customer a price list, or take theirs away (M10-11). Their next bill is
   * priced from it; bills already made keep the prices they were made at.
   */
  assign(
    actor: Actor,
    { customerId, priceListId }: { customerId: number; priceListId: number | null }
  ): CustomerSummary {
    assertCan(actor, 'price.manage')
    const { db, lists, customers, audit } = this.deps
    db.transaction(() => {
      const customer = customers.find(customerId)
      if (!customer) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
      if (!customer.active) {
        throw new AppError('CONFLICT', `${customer.name} is archived. Restore them first.`)
      }
      const list = priceListId === null ? null : this.requireOpen(priceListId)
      if (list?.isStandard) {
        throw new AppError('CONFLICT', 'Standard applies to everyone already. Choose another list.')
      }
      if (customer.priceListId === (list?.priceListId ?? null)) return
      lists.setCustomerList(customerId, list?.priceListId ?? null)
      audit.change({
        action: 'customer.price_list_changed',
        actor,
        entity: { type: 'customer', id: customerId },
        details: {
          name: customer.name,
          changes: { priceList: { from: customer.priceListName, to: list?.name ?? null } }
        }
      })
    })
    const saved = customers.find(customerId)
    if (!saved) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
    return saved
  }

  private assertWithinMrp(
    variant: { mrpMinor: number | null; productName: string },
    priceMinor: number
  ): void {
    if (variant.mrpMinor !== null && priceMinor > variant.mrpMinor) {
      throw conflict(
        'priceMinor',
        `The price cannot be over the MRP of ${formatMoney(variant.mrpMinor, this.deps.currency())}`
      )
    }
  }

  private assertNameFree(name: string, exceptId: number | null): void {
    const same = this.deps.lists.findByName(name)
    if (same && same.priceListId !== exceptId) {
      throw conflict('name', `There is already a price list called “${same.name}”`)
    }
  }

  /** The same quantity and days is one price, not two. */
  private assertRuleFree(
    rule: {
      priceListId: number
      variantId: number
      minQuantityMilli: number
      validFrom: string | null
      validTo: string | null
    },
    exceptId: number | null = null
  ): void {
    const same = this.deps.lists.findSameRule(rule)
    if (same && same.priceListItemId !== exceptId) {
      throw conflict(
        'minQuantityMilli',
        'This list already has a price for these goods with the same quantity and days. Change that one instead.'
      )
    }
  }

  private require(priceListId: number): PriceList {
    const list = this.deps.lists.find(priceListId)
    if (!list) throw new AppError('NOT_FOUND', 'That price list was not found.')
    return list
  }

  private requireOpen(priceListId: number): PriceList {
    const list = this.require(priceListId)
    if (list.archived) throw new AppError('CONFLICT', 'That price list is archived.')
    return list
  }

  private requireItem(priceListItemId: number): PriceListItem {
    const item = this.deps.lists.findItem(priceListItemId)
    if (!item) throw new AppError('NOT_FOUND', 'That price was not found.')
    return item
  }

  private requireVariant(variantId: number) {
    const variant = this.deps.lists.variantById(variantId)
    if (!variant) throw new AppError('NOT_FOUND', 'That product was not found, or it is archived.')
    return variant
  }
}
