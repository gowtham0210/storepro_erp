import type {
  PriceList,
  PriceListItem,
  PriceListItemFilter,
  PriceListItemPage
} from '@shared/ipc/contract'
import type { PriceRule } from '@shared/pricing'
import { Repository } from '../db/repository'

interface ListRow {
  price_list_id: number
  name: string
  is_standard: number
  archived_at: number | null
  item_count: number
  customer_count: number
}

interface ItemRow {
  price_list_item_id: number
  price_list_id: number
  variant_id: number
  product_name: string
  variant_name: string | null
  sku: string
  catalogue_minor: number
  price_minor: number
  min_quantity_milli: number
  valid_from: string | null
  valid_to: string | null
  archived_at: number | null
}

export interface VariantForPricing {
  variantId: number
  productName: string
  variantName: string | null
  sku: string
  catalogueMinor: number
  mrpMinor: number | null
  /** M10-15: what the goods cost; null when it was never entered. */
  costMinor: number | null
  /** Tax rate plus cess, in basis points. */
  taxRateBp: number
}

const LIST_SELECT = `SELECT l.price_list_id, l.name, l.is_standard, l.archived_at,
  (SELECT COUNT(*) FROM price_list_items i
     WHERE i.price_list_id = l.price_list_id AND i.archived_at IS NULL) AS item_count,
  (SELECT COUNT(*) FROM customers c WHERE c.price_list_id = l.price_list_id) AS customer_count
  FROM price_lists l`

const ITEM_SELECT = `SELECT i.price_list_item_id, i.price_list_id, i.variant_id,
  p.name AS product_name, v.variant_name, v.sku, v.selling_price_minor AS catalogue_minor,
  i.price_minor, i.min_quantity_milli, i.valid_from, i.valid_to, i.archived_at
  FROM price_list_items i
  JOIN product_variants v ON v.variant_id = i.variant_id
  JOIN products p ON p.product_id = v.product_id`

function toList(row: ListRow): PriceList {
  return {
    priceListId: row.price_list_id,
    name: row.name,
    isStandard: row.is_standard === 1,
    archived: row.archived_at !== null,
    itemCount: row.item_count,
    customerCount: row.customer_count
  }
}

function toItem(row: ItemRow): PriceListItem {
  return {
    priceListItemId: row.price_list_item_id,
    priceListId: row.price_list_id,
    variantId: row.variant_id,
    productName: row.product_name,
    variantName: row.variant_name,
    sku: row.sku,
    catalogueMinor: row.catalogue_minor,
    priceMinor: row.price_minor,
    minQuantityMilli: row.min_quantity_milli,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    archived: row.archived_at !== null
  }
}

/** The price lists and their prices (M10-08). The only code that writes those tables. */
export class PriceListRepository extends Repository {
  lists(): PriceList[] {
    return this.db
      .all<ListRow>(`${LIST_SELECT} ORDER BY l.is_standard DESC, l.archived_at IS NOT NULL, l.name`)
      .map(toList)
  }

  find(priceListId: number): PriceList | null {
    const row = this.db.get<ListRow>(`${LIST_SELECT} WHERE l.price_list_id = ?`, [priceListId])
    return row ? toList(row) : null
  }

  findByName(name: string): PriceList | null {
    const row = this.db.get<ListRow>(`${LIST_SELECT} WHERE l.name = ? COLLATE NOCASE`, [name])
    return row ? toList(row) : null
  }

  standardListId(): number {
    const row = this.db.get<{ price_list_id: number }>(
      'SELECT price_list_id FROM price_lists WHERE is_standard = 1'
    )
    if (!row) throw new Error('The Standard price list is missing')
    return row.price_list_id
  }

  create(name: string): number {
    return this.insert('price_lists', {
      name,
      is_standard: 0,
      created_at: this.now(),
      updated_at: this.now()
    })
  }

  rename(priceListId: number, name: string): void {
    this.db.run('UPDATE price_lists SET name = ?, updated_at = ? WHERE price_list_id = ?', [
      name,
      this.now(),
      priceListId
    ])
  }

  setArchived(priceListId: number, archived: boolean): void {
    this.db.run('UPDATE price_lists SET archived_at = ?, updated_at = ? WHERE price_list_id = ?', [
      archived ? this.now() : null,
      this.now(),
      priceListId
    ])
  }

  items(filter: PriceListItemFilter): PriceListItemPage {
    const where = ['i.price_list_id = ?']
    const params: (string | number)[] = [filter.priceListId]
    if (!filter.includeArchived) where.push('i.archived_at IS NULL')
    const search = filter.search?.trim()
    if (search) {
      where.push(`(p.name LIKE ? ESCAPE '\\' OR v.sku LIKE ? ESCAPE '\\')`)
      const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      params.push(like, like)
    }
    const from = `FROM price_list_items i
      JOIN product_variants v ON v.variant_id = i.variant_id
      JOIN products p ON p.product_id = v.product_id
      WHERE ${where.join(' AND ')}`
    const total = this.db.get<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, params)?.n ?? 0
    const rows = this.db.all<ItemRow>(
      `${ITEM_SELECT} WHERE ${where.join(' AND ')}
       ORDER BY p.name COLLATE NOCASE, v.sku, i.min_quantity_milli, COALESCE(i.valid_from, ''), i.price_list_item_id
       LIMIT ? OFFSET ?`,
      [...params, filter.limit ?? 100, filter.offset ?? 0]
    )
    return { items: rows.map(toItem), total }
  }

  findItem(priceListItemId: number): PriceListItem | null {
    const row = this.db.get<ItemRow>(`${ITEM_SELECT} WHERE i.price_list_item_id = ?`, [
      priceListItemId
    ])
    return row ? toItem(row) : null
  }

  /** The price already entered with exactly this quantity and these days, if any. */
  findSameRule(rule: {
    priceListId: number
    variantId: number
    minQuantityMilli: number
    validFrom: string | null
    validTo: string | null
  }): PriceListItem | null {
    const row = this.db.get<ItemRow>(
      `${ITEM_SELECT}
       WHERE i.price_list_id = ? AND i.variant_id = ? AND i.min_quantity_milli = ?
         AND COALESCE(i.valid_from, '') = ? AND COALESCE(i.valid_to, '') = ?
         AND i.archived_at IS NULL`,
      [
        rule.priceListId,
        rule.variantId,
        rule.minQuantityMilli,
        rule.validFrom ?? '',
        rule.validTo ?? ''
      ]
    )
    return row ? toItem(row) : null
  }

  insertItem(item: {
    priceListId: number
    variantId: number
    priceMinor: number
    minQuantityMilli: number
    validFrom: string | null
    validTo: string | null
  }): number {
    return this.insert('price_list_items', {
      price_list_id: item.priceListId,
      variant_id: item.variantId,
      price_minor: item.priceMinor,
      min_quantity_milli: item.minQuantityMilli,
      valid_from: item.validFrom,
      valid_to: item.validTo,
      created_at: this.now(),
      updated_at: this.now()
    })
  }

  updateItem(
    priceListItemId: number,
    item: {
      priceMinor: number
      minQuantityMilli: number
      validFrom: string | null
      validTo: string | null
    }
  ): void {
    this.db.run(
      `UPDATE price_list_items
         SET price_minor = ?, min_quantity_milli = ?, valid_from = ?, valid_to = ?, updated_at = ?
       WHERE price_list_item_id = ?`,
      [
        item.priceMinor,
        item.minQuantityMilli,
        item.validFrom,
        item.validTo,
        this.now(),
        priceListItemId
      ]
    )
  }

  /** Every active price of this product in this list, for one quantity. */
  activeRules(priceListId: number, variantId: number): PriceListItem[] {
    return this.db
      .all<ItemRow>(
        `${ITEM_SELECT}
         WHERE i.price_list_id = ? AND i.variant_id = ? AND i.archived_at IS NULL
         ORDER BY i.min_quantity_milli, COALESCE(i.valid_from, ''), i.price_list_item_id`,
        [priceListId, variantId]
      )
      .map(toItem)
  }

  /** Every price this product has had in any list, removed ones included. */
  historyRows(variantId: number): (PriceListItem & { listName: string })[] {
    return this.db
      .all<ItemRow & { list_name: string }>(
        `SELECT i.price_list_item_id, i.price_list_id, i.variant_id,
                p.name AS product_name, v.variant_name, v.sku, v.selling_price_minor AS catalogue_minor,
                i.price_minor, i.min_quantity_milli, i.valid_from, i.valid_to, i.archived_at,
                l.name AS list_name
           FROM price_list_items i
           JOIN price_lists l ON l.price_list_id = i.price_list_id
           JOIN product_variants v ON v.variant_id = i.variant_id
           JOIN products p ON p.product_id = v.product_id
          WHERE i.variant_id = ?
          ORDER BY l.is_standard DESC, l.name COLLATE NOCASE, i.min_quantity_milli,
                   COALESCE(i.valid_from, ''), i.price_list_item_id`,
        [variantId]
      )
      .map((row) => ({ ...toItem(row), listName: row.list_name }))
  }

  archiveItem(priceListItemId: number): void {
    this.db.run(
      'UPDATE price_list_items SET archived_at = ?, updated_at = ? WHERE price_list_item_id = ?',
      [this.now(), this.now(), priceListItemId]
    )
  }

  /** The customer's own list, or null. */
  customerListId(customerId: number): number | null {
    return (
      this.db.get<{ price_list_id: number | null }>(
        'SELECT price_list_id FROM customers WHERE customer_id = ?',
        [customerId]
      )?.price_list_id ?? null
    )
  }

  setCustomerList(customerId: number, priceListId: number | null): void {
    this.db.run('UPDATE customers SET price_list_id = ?, updated_at = ? WHERE customer_id = ?', [
      priceListId,
      this.now(),
      customerId
    ])
  }

  /** The catalogue price and MRP of any variant, archived or not: what a bill line is measured against. */
  catalogueOf(variantId: number): { catalogueMinor: number; mrpMinor: number | null } | null {
    const row = this.db.get<{ selling_price_minor: number; mrp_minor: number | null }>(
      'SELECT selling_price_minor, mrp_minor FROM product_variants WHERE variant_id = ?',
      [variantId]
    )
    return row ? { catalogueMinor: row.selling_price_minor, mrpMinor: row.mrp_minor } : null
  }

  /** An active product variant by SKU, for imports. */
  variantBySku(sku: string): VariantForPricing | null {
    return this.variantRow('v.sku = ? COLLATE NOCASE', [sku])
  }

  variantById(variantId: number): VariantForPricing | null {
    return this.variantRow('v.variant_id = ?', [variantId])
  }

  /** Every active variant, optionally of one category: what a bulk change covers. */
  variantsForBulk(categoryId: number | null): VariantForPricing[] {
    return this.db
      .all<{
        variant_id: number
        product_name: string
        variant_name: string | null
        sku: string
        catalogue_minor: number
        mrp_minor: number | null
        cost_minor: number | null
        tax_rate_bp: number
      }>(
        `SELECT v.variant_id, p.name AS product_name, v.variant_name, v.sku,
                v.selling_price_minor AS catalogue_minor, v.mrp_minor,
                v.cost_price_minor AS cost_minor, t.rate_bp + t.cess_rate_bp AS tax_rate_bp
           FROM product_variants v JOIN products p ON p.product_id = v.product_id
           JOIN tax_classes t ON t.tax_class_id = p.tax_class_id
          WHERE v.archived_at IS NULL AND p.archived_at IS NULL
            AND (? IS NULL OR p.category_id = ?)
          ORDER BY p.name COLLATE NOCASE, v.sku`,
        [categoryId, categoryId]
      )
      .map((row) => ({
        variantId: row.variant_id,
        productName: row.product_name,
        variantName: row.variant_name,
        sku: row.sku,
        catalogueMinor: row.catalogue_minor,
        mrpMinor: row.mrp_minor,
        costMinor: row.cost_minor,
        taxRateBp: row.tax_rate_bp
      }))
  }

  /** Every active rule for these lists and this variant, for choosing a line's price. */
  rulesFor(variantId: number, priceListIds: number[]): PriceRule[] {
    if (priceListIds.length === 0) return []
    const marks = priceListIds.map(() => '?').join(', ')
    return this.db
      .all<{
        price_list_item_id: number
        price_list_id: number
        price_minor: number
        min_quantity_milli: number
        valid_from: string | null
        valid_to: string | null
      }>(
        `SELECT price_list_item_id, price_list_id, price_minor, min_quantity_milli, valid_from, valid_to
           FROM price_list_items
          WHERE variant_id = ? AND archived_at IS NULL AND price_list_id IN (${marks})`,
        [variantId, ...priceListIds]
      )
      .map((row) => ({
        id: row.price_list_item_id,
        priceListId: row.price_list_id,
        priceMinor: row.price_minor,
        minQuantityMilli: row.min_quantity_milli,
        validFrom: row.valid_from,
        validTo: row.valid_to
      }))
  }

  private variantRow(condition: string, params: (string | number)[]): VariantForPricing | null {
    const row = this.db.get<{
      variant_id: number
      product_name: string
      variant_name: string | null
      sku: string
      catalogue_minor: number
      mrp_minor: number | null
      cost_minor: number | null
      tax_rate_bp: number
    }>(
      `SELECT v.variant_id, p.name AS product_name, v.variant_name, v.sku,
              v.selling_price_minor AS catalogue_minor, v.mrp_minor,
              v.cost_price_minor AS cost_minor, t.rate_bp + t.cess_rate_bp AS tax_rate_bp
         FROM product_variants v JOIN products p ON p.product_id = v.product_id
         JOIN tax_classes t ON t.tax_class_id = p.tax_class_id
        WHERE ${condition} AND v.archived_at IS NULL AND p.archived_at IS NULL`,
      params
    )
    return row
      ? {
          variantId: row.variant_id,
          productName: row.product_name,
          variantName: row.variant_name,
          sku: row.sku,
          catalogueMinor: row.catalogue_minor,
          mrpMinor: row.mrp_minor,
          costMinor: row.cost_minor,
          taxRateBp: row.tax_rate_bp
        }
      : null
  }
}
