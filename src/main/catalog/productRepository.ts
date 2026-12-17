import type {
  BulkItemListFilter,
  BulkItemListPage,
  BulkItemRow,
  ItemLookup,
  ItemPackStock,
  ProductDetail,
  ProductInput,
  ProductListFilter,
  ProductListItem,
  ProductListPage,
  ProductStatusFilter,
  VariantDetail,
  VariantInput
} from '@shared/ipc/contract'
import type { SQLInputValue } from 'node:sqlite'
import { Repository } from '../db/repository'
import { buildPrefixMatchQuery } from '../db/search'
import { lookupPackStock, withItemPackStock, withPackStock } from './packStock'

export const DEFAULT_PAGE_SIZE = 50
const BULK_ROW_CHUNK_SIZE = 500
const MS_PER_DAY = 86_400_000

export interface BulkVariantRow extends BulkItemRow {
  variantName: string | null
  productName: string
  /** The pack size and its product are both active. */
  active: boolean
}

export interface BulkActiveRow {
  variantId: number
  productId: number
  productName: string
  variantName: string | null
  sku: string
  barcodes: string[]
  productActive: boolean
  variantActive: boolean
  /** The pack size and its product are both active. */
  active: boolean
}

interface ProductRow {
  product_id: number
  name: string
  category_id: number | null
  tax_class_id: number
  hsn_code: string | null
  tracks_inventory: number
  returnable: number
  archived_at: number | null
  created_at: number
  updated_at: number
}

interface VariantRow {
  variant_id: number
  variant_name: string | null
  sku: string
  unit_code: string
  selling_price_minor: number
  mrp_minor: number | null
  cost_price_minor: number | null
  reorder_level_milli: number | null
  location: string | null
  archived_at: number | null
  barcodes: string | null
  on_hand_milli: number | null
  has_history: number
}

interface ListRow {
  variant_id: number
  product_id: number
  product_name: string
  variant_name: string | null
  sku: string
  barcodes: string | null
  unit_code: string
  category_name: string | null
  selling_price_minor: number
  mrp_minor: number | null
  tracks_inventory: number
  on_hand_milli: number | null
  active: number
  product_active: number
  variant_active: number
  last_sold_at?: number | null
}

interface BulkSqlRow {
  variant_id: number
  product_id: number
  product_name: string
  variant_name: string | null
  sku: string
  unit_code: string
  allows_fraction: number
  category_id: number | null
  category_name: string | null
  pack_size_count: number
  selling_price_minor: number
  mrp_minor: number | null
  cost_price_minor: number | null
  reorder_level_milli: number | null
  location: string | null
  tracks_inventory: number
  active: number
}

interface LookupRow {
  variant_id: number
  product_id: number
  product_name: string
  variant_name: string | null
  sku: string
  unit_code: string
  allows_fraction: number
  selling_price_minor: number
  mrp_minor: number | null
  tax_class_id: number
  tracks_inventory: number
  reorder_level_milli: number | null
}

interface CustomValueRow {
  product_field_id: number
  name: string
  value: string
}

/** A variant's name with its product, as printed on bills: "Toor Dal 1 kg". */
export function itemName(productName: string, variantName: string | null): string {
  return variantName ? `${productName} ${variantName}` : productName
}

function splitList(value: string | null): string[] {
  return value ? value.split('\u001f') : []
}

/** Stock on hand, or null for products that don't track it. */
const ON_HAND = `CASE WHEN p.tracks_inventory = 1
  THEN (SELECT coalesce(sum(m.quantity_delta_milli), 0) FROM v_inventory_movements m
        WHERE m.variant_id = v.variant_id)
  END`

const BARCODES = `(SELECT group_concat(b.barcode, char(31)) FROM
  (SELECT barcode FROM barcodes WHERE variant_id = v.variant_id ORDER BY created_at, barcode) b)`

const LAST_SOLD_AT = `nullif(max(
  coalesce((SELECT max(s.completed_at) FROM sale_items si
    JOIN sales s ON s.sale_id = si.sale_id
    WHERE si.variant_id = v.variant_id
      AND NOT EXISTS (SELECT 1 FROM sale_voids sv WHERE sv.sale_id = s.sale_id)), 0),
  coalesce((SELECT max(s.completed_at) FROM sale_items si
    JOIN sales s ON s.sale_id = si.sale_id
    WHERE si.stock_variant_id = v.variant_id
      AND si.stock_variant_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM sale_voids sv WHERE sv.sale_id = s.sale_id)), 0),
  coalesce((SELECT max(s.completed_at) FROM sale_items si
    JOIN sales s ON s.sale_id = si.sale_id
    WHERE si.variant_id IN (SELECT k.variant_id FROM pack_links k WHERE k.stock_variant_id = v.variant_id)
      AND NOT EXISTS (SELECT 1 FROM sale_voids sv WHERE sv.sale_id = s.sale_id)), 0)
), 0)`

const LIST_ORDER =
  'ORDER BY p.name COLLATE NOCASE, p.product_id, v.variant_name IS NOT NULL, v.variant_name, v.variant_id'

const BULK_SELECT = `
  SELECT v.variant_id, p.product_id, p.name AS product_name, v.variant_name, v.sku,
         v.unit_code, u.allows_fraction, p.category_id, c.name AS category_name,
         (SELECT count(*) FROM product_variants av
          WHERE av.product_id = p.product_id AND av.archived_at IS NULL) AS pack_size_count,
         v.selling_price_minor, v.mrp_minor, v.cost_price_minor, v.reorder_level_milli,
         v.location, p.tracks_inventory,
         (v.archived_at IS NULL AND p.archived_at IS NULL) AS active
  FROM product_variants v
  JOIN products p ON p.product_id = v.product_id
  JOIN units u ON u.unit_code = v.unit_code
  LEFT JOIN categories c ON c.category_id = p.category_id`

function toBulkItemRow(row: BulkSqlRow): BulkItemRow {
  return {
    variantId: row.variant_id,
    productId: row.product_id,
    name: itemName(row.product_name, row.variant_name),
    sku: row.sku,
    unitCode: row.unit_code,
    allowsFraction: row.allows_fraction === 1,
    categoryId: row.category_id,
    categoryName: row.category_name,
    packSizeCount: row.pack_size_count,
    sellingPriceMinor: row.selling_price_minor,
    mrpMinor: row.mrp_minor,
    costPriceMinor: row.cost_price_minor,
    reorderLevelMilli: row.reorder_level_milli,
    location: row.location,
    tracksInventory: row.tracks_inventory === 1
  }
}

function buildProductListWhere(filter: {
  search?: string | undefined
  categoryId?: number | undefined
  status: ProductStatusFilter
  notSoldCutoff?: number | undefined
}): { whereSql: string; params: SQLInputValue[] } | null {
  const where: string[] = []
  const params: SQLInputValue[] = []
  const match = filter.search ? buildPrefixMatchQuery(filter.search) : null
  if (filter.search && match === null) return null
  if (match !== null) {
    where.push('v.variant_id IN (SELECT rowid FROM variant_search WHERE variant_search MATCH ?)')
    params.push(match)
  }
  if (filter.categoryId !== undefined) {
    where.push('p.category_id = ?')
    params.push(filter.categoryId)
  }
  if (filter.status === 'active') where.push('v.archived_at IS NULL AND p.archived_at IS NULL')
  if (filter.status === 'archived')
    where.push('(v.archived_at IS NOT NULL OR p.archived_at IS NOT NULL)')
  if (filter.notSoldCutoff !== undefined) {
    where.push('v.created_at < ?')
    params.push(filter.notSoldCutoff)
    where.push(
      `NOT EXISTS (
         SELECT 1 FROM sale_items si
         JOIN sales s ON s.sale_id = si.sale_id
         WHERE si.variant_id = v.variant_id
           AND s.completed_at >= ?
           AND NOT EXISTS (SELECT 1 FROM sale_voids sv WHERE sv.sale_id = s.sale_id)
       )`
    )
    params.push(filter.notSoldCutoff)
    where.push(
      `NOT EXISTS (
         SELECT 1 FROM sale_items si
         JOIN sales s ON s.sale_id = si.sale_id
         WHERE si.stock_variant_id = v.variant_id
           AND si.stock_variant_id IS NOT NULL
           AND s.completed_at >= ?
           AND NOT EXISTS (SELECT 1 FROM sale_voids sv WHERE sv.sale_id = s.sale_id)
       )`
    )
    params.push(filter.notSoldCutoff)
    where.push(
      `NOT EXISTS (
         SELECT 1 FROM sale_items si
         JOIN sales s ON s.sale_id = si.sale_id
         WHERE si.variant_id IN (SELECT k.variant_id FROM pack_links k WHERE k.stock_variant_id = v.variant_id)
           AND s.completed_at >= ?
           AND NOT EXISTS (SELECT 1 FROM sale_voids sv WHERE sv.sale_id = s.sale_id)
       )`
    )
    params.push(filter.notSoldCutoff)
  }
  return {
    whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
    params
  }
}

const LOOKUP = `
  SELECT v.variant_id, p.product_id, p.name AS product_name, v.variant_name, v.sku, v.unit_code,
         u.allows_fraction, v.selling_price_minor, v.mrp_minor, p.tax_class_id, p.tracks_inventory,
         v.reorder_level_milli
  FROM product_variants v
  JOIN products p ON p.product_id = v.product_id
  JOIN units u ON u.unit_code = v.unit_code`

function toLookup(
  row: LookupRow,
  onHandMilli: number | null,
  packStock?: ItemPackStock | undefined
): ItemLookup {
  return {
    variantId: row.variant_id,
    productId: row.product_id,
    name: itemName(row.product_name, row.variant_name),
    sku: row.sku,
    unitCode: row.unit_code,
    allowsFraction: row.allows_fraction === 1,
    sellingPriceMinor: row.selling_price_minor,
    mrpMinor: row.mrp_minor,
    taxClassId: row.tax_class_id,
    tracksInventory: row.tracks_inventory === 1,
    onHandMilli,
    reorderLevelMilli: row.reorder_level_milli,
    ...(packStock === undefined ? {} : { packStock })
  }
}

/** Where a variant has been used: any of these makes its unit permanent. */
const HAS_HISTORY = `(
  EXISTS (SELECT 1 FROM sale_items x WHERE x.variant_id = v.variant_id) OR
  EXISTS (SELECT 1 FROM goods_receipt_items x WHERE x.variant_id = v.variant_id) OR
  EXISTS (SELECT 1 FROM purchase_order_items x WHERE x.variant_id = v.variant_id) OR
  EXISTS (SELECT 1 FROM stock_adjustment_items x WHERE x.variant_id = v.variant_id) OR
  EXISTS (SELECT 1 FROM held_bill_items x WHERE x.variant_id = v.variant_id))`

/**
 * The product aggregate (M09-02): a product with its variants and their
 * barcodes. The only code that writes `products`, `product_variants` and
 * `barcodes`; the FTS search index follows them through triggers.
 */
export class ProductRepository extends Repository {
  get(productId: number): ProductDetail | null {
    const product = this.db.get<ProductRow>('SELECT * FROM products WHERE product_id = ?', [
      productId
    ])
    if (!product) return null
    const linksByVariant = new Map(
      this.db
        .all<{ variant_id: number; stock_variant_id: number; factor_milli: number }>(
          `SELECT l.variant_id, l.stock_variant_id, l.factor_milli
           FROM pack_links l
           JOIN product_variants v ON v.variant_id = l.variant_id
           WHERE v.product_id = ?`,
          [productId]
        )
        .map((row) => [
          row.variant_id,
          { stockVariantId: row.stock_variant_id, factorMilli: row.factor_milli }
        ])
    )
    const variants = this.db
      .all<VariantRow>(
        `SELECT v.variant_id, v.variant_name, v.sku, v.unit_code, v.selling_price_minor, v.mrp_minor,
                v.cost_price_minor, v.reorder_level_milli, v.location, v.archived_at,
                ${BARCODES} AS barcodes, ${ON_HAND} AS on_hand_milli, ${HAS_HISTORY} AS has_history
         FROM product_variants v JOIN products p ON p.product_id = v.product_id
         WHERE v.product_id = ?
         ORDER BY v.archived_at IS NOT NULL, v.variant_id`,
        [productId]
      )
      .map((row): VariantDetail => ({
        variantId: row.variant_id,
        variantName: row.variant_name,
        sku: row.sku,
        unitCode: row.unit_code,
        sellingPriceMinor: row.selling_price_minor,
        mrpMinor: row.mrp_minor,
        costPriceMinor: row.cost_price_minor,
        reorderLevelMilli: row.reorder_level_milli,
        location: row.location,
        barcodes: splitList(row.barcodes),
        active: row.archived_at === null,
        onHandMilli: row.on_hand_milli,
        hasHistory: row.has_history === 1,
        packLink: linksByVariant.get(row.variant_id) ?? null
      }))
    withPackStock(
      this.db,
      variants,
      (v) => ({ variantId: v.variantId, onHandMilli: v.onHandMilli }),
      (v, onHand) => {
        v.onHandMilli = onHand
      }
    )
    const customValues = this.db
      .all<CustomValueRow>(
        `SELECT f.product_field_id, f.name, fv.value
         FROM product_field_values fv
         JOIN product_fields f ON f.product_field_id = fv.product_field_id
         WHERE fv.product_id = ? AND f.archived_at IS NULL
         ORDER BY f.position, f.product_field_id`,
        [productId]
      )
      .map((row) => ({
        productFieldId: row.product_field_id,
        name: row.name,
        value: row.value
      }))
    return {
      productId: product.product_id,
      name: product.name,
      categoryId: product.category_id,
      taxClassId: product.tax_class_id,
      hsnCode: product.hsn_code,
      tracksInventory: product.tracks_inventory === 1,
      returnable: product.returnable === 1,
      active: product.archived_at === null,
      createdAt: product.created_at,
      updatedAt: product.updated_at,
      variants,
      customValues
    }
  }

  productIdOf(variantId: number): number | null {
    return (
      this.db.get<{ product_id: number }>(
        'SELECT product_id FROM product_variants WHERE variant_id = ?',
        [variantId]
      )?.product_id ?? null
    )
  }

  /** Items (variants) matching the filter, by product name (M09-05). */
  list(filter: ProductListFilter): ProductListPage {
    const notSoldCutoff =
      filter.notSoldDays === undefined ? undefined : this.now() - filter.notSoldDays * MS_PER_DAY
    const built = buildProductListWhere({
      search: filter.search,
      categoryId: filter.categoryId,
      status: filter.status ?? 'active',
      notSoldCutoff
    })
    if (!built) return { items: [], total: 0 }
    const { whereSql, params } = built
    const from = 'FROM product_variants v JOIN products p ON p.product_id = v.product_id'

    const total = this.db.get<{ n: number }>(`SELECT count(*) AS n ${from} ${whereSql}`, params)?.n
    const lastSoldSelect = notSoldCutoff !== undefined ? `, ${LAST_SOLD_AT} AS last_sold_at` : ''
    const rows = this.db.all<ListRow>(
      `SELECT v.variant_id, p.product_id, p.name AS product_name, v.variant_name, v.sku,
              ${BARCODES} AS barcodes, v.unit_code, c.name AS category_name,
              v.selling_price_minor, v.mrp_minor, p.tracks_inventory,
              ${ON_HAND} AS on_hand_milli,
              (v.archived_at IS NULL AND p.archived_at IS NULL) AS active,
              (p.archived_at IS NULL) AS product_active,
              (v.archived_at IS NULL) AS variant_active
              ${lastSoldSelect}
       ${from}
       LEFT JOIN categories c ON c.category_id = p.category_id
       ${whereSql}
       ${LIST_ORDER}
       LIMIT ? OFFSET ?`,
      [...params, filter.limit ?? DEFAULT_PAGE_SIZE, filter.offset ?? 0]
    )
    const items: ProductListItem[] = rows.map((row) => ({
      variantId: row.variant_id,
      productId: row.product_id,
      productName: row.product_name,
      variantName: row.variant_name,
      sku: row.sku,
      barcodes: splitList(row.barcodes),
      unitCode: row.unit_code,
      categoryName: row.category_name,
      sellingPriceMinor: row.selling_price_minor,
      mrpMinor: row.mrp_minor,
      tracksInventory: row.tracks_inventory === 1,
      onHandMilli: row.on_hand_milli,
      active: row.active === 1,
      productActive: row.product_active === 1,
      variantActive: row.variant_active === 1,
      ...(notSoldCutoff !== undefined ? { lastSoldAt: row.last_sold_at ?? null } : {})
    }))
    withItemPackStock(this.db, items)
    return {
      total: total ?? 0,
      items
    }
  }

  /** Active items matching the filter for bulk editing, without computing stock. */
  listBulk(filter: BulkItemListFilter): BulkItemListPage {
    const built = buildProductListWhere({
      search: filter.search,
      categoryId: filter.categoryId,
      status: 'active'
    })
    if (!built) return { items: [], total: 0 }
    const { whereSql, params } = built
    const from = 'FROM product_variants v JOIN products p ON p.product_id = v.product_id'

    const total = this.db.get<{ n: number }>(`SELECT count(*) AS n ${from} ${whereSql}`, params)?.n
    const rows = this.db.all<BulkSqlRow>(
      `${BULK_SELECT}
       ${whereSql}
       ${LIST_ORDER}
       LIMIT ? OFFSET ?`,
      [...params, filter.limit ?? DEFAULT_PAGE_SIZE, filter.offset ?? 0]
    )
    return {
      total: total ?? 0,
      items: rows.map(toBulkItemRow)
    }
  }

  /** Bulk fields for the given pack sizes, in one query per 500 ids, without computing stock. */
  bulkRows(variantIds: readonly number[]): Map<number, BulkVariantRow> {
    const result = new Map<number, BulkVariantRow>()
    forEachIdChunk(variantIds, (chunk, placeholders) => {
      const rows = this.db.all<BulkSqlRow>(
        `${BULK_SELECT}
         WHERE v.variant_id IN (${placeholders})`,
        chunk
      )
      for (const row of rows) {
        result.set(row.variant_id, {
          ...toBulkItemRow(row),
          variantName: row.variant_name,
          productName: row.product_name,
          active: row.active === 1
        })
      }
    })
    return result
  }

  /** Active state, SKU and barcodes for the given pack sizes, in one query per 500 ids. */
  bulkActiveRows(variantIds: readonly number[]): Map<number, BulkActiveRow> {
    const result = new Map<number, BulkActiveRow>()
    forEachIdChunk(variantIds, (chunk, placeholders) => {
      const rows = this.db.all<{
        variant_id: number
        product_id: number
        product_name: string
        variant_name: string | null
        sku: string
        barcodes: string | null
        product_active: number
        variant_active: number
      }>(
        `SELECT v.variant_id, p.product_id, p.name AS product_name, v.variant_name, v.sku,
                ${BARCODES} AS barcodes,
                (p.archived_at IS NULL) AS product_active,
                (v.archived_at IS NULL) AS variant_active
         FROM product_variants v
         JOIN products p ON p.product_id = v.product_id
         WHERE v.variant_id IN (${placeholders})`,
        chunk
      )
      for (const row of rows) {
        const productActive = row.product_active === 1
        const variantActive = row.variant_active === 1
        result.set(row.variant_id, {
          variantId: row.variant_id,
          productId: row.product_id,
          productName: row.product_name,
          variantName: row.variant_name,
          sku: row.sku,
          barcodes: splitList(row.barcodes),
          productActive,
          variantActive,
          active: productActive && variantActive
        })
      }
    })
    return result
  }

  /** Active variant IDs (own archived_at IS NULL) grouped by product ID. */
  activeVariantIdsByProduct(productIds: readonly number[]): Map<number, number[]> {
    const result = new Map<number, number[]>()
    forEachIdChunk(productIds, (chunk, placeholders) => {
      const rows = this.db.all<{ product_id: number; variant_id: number }>(
        `SELECT product_id, variant_id
         FROM product_variants
         WHERE product_id IN (${placeholders}) AND archived_at IS NULL`,
        chunk
      )
      for (const row of rows) {
        const list = result.get(row.product_id)
        if (list) list.push(row.variant_id)
        else result.set(row.product_id, [row.variant_id])
      }
    })
    return result
  }

  /**
   * A lookup row with its stock on hand. Stock is read per item with the variant
   * as a bound value, which lets SQLite use the indexes behind the ledger view.
   * Done as one correlated column of the lookup query instead, it rebuilt the
   * whole ledger for every row: 27 ms per scan and 200 ms per search at one month
   * of trading, growing with the history (found by the M30-08 performance tests).
   */
  private toLookup(row: LookupRow): ItemLookup {
    if (row.tracks_inventory !== 1) return toLookup(row, null)
    const { onHandMilli: onHand, packStock } = lookupPackStock(this.db, row.variant_id)
    return toLookup(row, onHand, packStock)
  }

  /**
   * The active item with this barcode, or failing that this SKU, as a scanner
   * would type either (M09-07). Exact match on the primary key: well under 100 ms.
   */
  findByCode(code: string): ItemLookup | null {
    const active = 'v.archived_at IS NULL AND p.archived_at IS NULL'
    const byBarcode = this.db.get<LookupRow>(
      `${LOOKUP} JOIN barcodes b ON b.variant_id = v.variant_id WHERE b.barcode = ? AND ${active}`,
      [code]
    )
    if (byBarcode) return this.toLookup(byBarcode)
    const bySku = this.db.get<LookupRow>(`${LOOKUP} WHERE v.sku = ? COLLATE NOCASE AND ${active}`, [
      code
    ])
    return bySku ? this.toLookup(bySku) : null
  }

  /**
   * Resolves a 5-digit variable-weight barcode item code (e.g. "00007") to an
   * active fractional-unit variant by 5-digit barcode, `ITEM-00007` SKU, or
   * `variant_id` (M24-02).
   */
  findForWeighItemCode(itemCode: string): ItemLookup | null {
    const activeFraction =
      'v.archived_at IS NULL AND p.archived_at IS NULL AND u.allows_fraction = 1'
    const byBarcode = this.db.get<LookupRow>(
      `${LOOKUP} JOIN barcodes b ON b.variant_id = v.variant_id
       WHERE b.barcode = ? AND ${activeFraction}`,
      [itemCode]
    )
    if (byBarcode) return this.toLookup(byBarcode)

    const skuCandidate = `ITEM-${itemCode}`
    const bySku = this.db.get<LookupRow>(
      `${LOOKUP} WHERE (v.sku = ? COLLATE NOCASE OR v.sku = ? COLLATE NOCASE) AND ${activeFraction}`,
      [skuCandidate, itemCode]
    )
    if (bySku) return this.toLookup(bySku)

    const numericId = Number(itemCode)
    if (Number.isInteger(numericId) && numericId > 0) {
      const byId = this.db.get<LookupRow>(
        `${LOOKUP} WHERE v.variant_id = ? AND ${activeFraction}`,
        [numericId]
      )
      if (byId) return this.toLookup(byId)
    }
    return null
  }

  /** Variant details needed for printing shelf/pack price labels (M24-03). */
  findVariantForLabel(variantId: number): {
    variantId: number
    productName: string
    variantName: string | null
    sku: string
    barcode: string | null
    unitCode: string
    sellingPriceMinor: number
    mrpMinor: number | null
    location: string | null
  } | null {
    const row = this.db.get<{
      variant_id: number
      product_name: string
      variant_name: string | null
      sku: string
      barcodes: string | null
      unit_code: string
      selling_price_minor: number
      mrp_minor: number | null
      location: string | null
    }>(
      `SELECT v.variant_id, p.name AS product_name, v.variant_name, v.sku,
              ${BARCODES} AS barcodes, v.unit_code, v.selling_price_minor, v.mrp_minor,
              v.location
       FROM product_variants v
       JOIN products p ON p.product_id = v.product_id
       WHERE v.variant_id = ?`,
      [variantId]
    )
    if (!row) return null
    const barcodes = splitList(row.barcodes)
    return {
      variantId: row.variant_id,
      productName: row.product_name,
      variantName: row.variant_name,
      sku: row.sku,
      barcode: barcodes[0] ?? null,
      unitCode: row.unit_code,
      sellingPriceMinor: row.selling_price_minor,
      mrpMinor: row.mrp_minor,
      location: row.location
    }
  }

  /** Active items whose name, SKU or barcode starts with the typed words, best match first. */
  search(query: string, limit: number): ItemLookup[] {
    const match = buildPrefixMatchQuery(query)
    if (match === null) return []
    return this.db
      .all<LookupRow>(
        `SELECT l.* FROM variant_search s JOIN (${LOOKUP}
           WHERE v.archived_at IS NULL AND p.archived_at IS NULL) l ON l.variant_id = s.rowid
         WHERE variant_search MATCH ?
         ORDER BY s.rank LIMIT ?`,
        [match, limit]
      )
      .map((row) => this.toLookup(row))
  }

  /** Which variant, if any, already has this barcode. */
  barcodeOwner(barcode: string): { variantId: number; name: string } | null {
    const row = this.db.get<{ variant_id: number; name: string; variant_name: string | null }>(
      `SELECT v.variant_id, p.name, v.variant_name FROM barcodes b
       JOIN product_variants v ON v.variant_id = b.variant_id
       JOIN products p ON p.product_id = v.product_id
       WHERE b.barcode = ?`,
      [barcode]
    )
    return row ? { variantId: row.variant_id, name: itemName(row.name, row.variant_name) } : null
  }

  skuOwner(sku: string): { variantId: number; name: string } | null {
    const row = this.db.get<{ variant_id: number; name: string; variant_name: string | null }>(
      `SELECT v.variant_id, p.name, v.variant_name FROM product_variants v
       JOIN products p ON p.product_id = v.product_id
       WHERE v.sku = ? COLLATE NOCASE`,
      [sku]
    )
    return row ? { variantId: row.variant_id, name: itemName(row.name, row.variant_name) } : null
  }

  /** A free SKU like ITEM-00042, numbered after the variant it is for. */
  nextSku(): string {
    let number =
      this.db.get<{ n: number }>(
        'SELECT coalesce(max(variant_id), 0) + 1 AS n FROM product_variants'
      )?.n ?? 1
    for (;;) {
      const candidate = `ITEM-${String(number).padStart(5, '0')}`
      if (!this.skuOwner(candidate)) return candidate
      number++
    }
  }

  createProduct(input: ProductInput): number {
    return this.insertWithTimestamps('products', {
      name: input.name,
      category_id: input.categoryId,
      tax_class_id: input.taxClassId,
      hsn_code: input.hsnCode,
      tracks_inventory: input.tracksInventory ? 1 : 0,
      // The column defaults to returnable, so only the exception is written.
      ...(input.returnable === false ? { returnable: 0 } : {})
    })
  }

  updateProduct(productId: number, input: ProductInput): void {
    this.update('products', 'product_id', productId, {
      name: input.name,
      category_id: input.categoryId,
      tax_class_id: input.taxClassId,
      hsn_code: input.hsnCode,
      tracks_inventory: input.tracksInventory ? 1 : 0,
      // Left out, an edit keeps what the product had.
      ...(input.returnable === undefined ? {} : { returnable: input.returnable ? 1 : 0 })
    })
  }

  setProductCategory(productId: number, categoryId: number | null): void {
    this.update('products', 'product_id', productId, { category_id: categoryId })
  }

  /** Inserts, updates or deletes only the listed fields whose value differs from what is stored. */
  setCustomValues(
    productId: number,
    changes: readonly { productFieldId: number; value: string | null }[]
  ): void {
    if (changes.length === 0) return
    const current = new Map(
      this.db
        .all<{ product_field_id: number; value: string }>(
          'SELECT product_field_id, value FROM product_field_values WHERE product_id = ?',
          [productId]
        )
        .map((row) => [row.product_field_id, row.value])
    )
    for (const { productFieldId, value } of changes) {
      const existing = current.get(productFieldId)
      if (value === null || value === '') {
        if (existing !== undefined) {
          this.db.run(
            'DELETE FROM product_field_values WHERE product_id = ? AND product_field_id = ?',
            [productId, productFieldId]
          )
        }
      } else if (existing === undefined) {
        this.insert('product_field_values', {
          product_id: productId,
          product_field_id: productFieldId,
          value
        })
      } else if (existing !== value) {
        this.db.run(
          'UPDATE product_field_values SET value = ? WHERE product_id = ? AND product_field_id = ?',
          [value, productId, productFieldId]
        )
      }
    }
  }

  setProductActive(productId: number, active: boolean): void {
    if (active) this.update('products', 'product_id', productId, { archived_at: null })
    else this.archive('products', 'product_id', productId)
  }

  /** `sku` must already be resolved (see nextSku). */
  createVariant(productId: number, input: VariantInput & { sku: string }): number {
    const variantId = this.insertWithTimestamps('product_variants', {
      product_id: productId,
      ...variantColumns(input)
    })
    this.replaceBarcodes(variantId, input.barcodes)
    return variantId
  }

  updateVariant(
    variantId: number,
    input: VariantInput & { sku: string },
    options: { touchBarcodes?: boolean } = {}
  ): void {
    if (options.touchBarcodes === false) {
      // Only update bulk-editable columns so barcodes and FTS search triggers are untouched.
      this.update('product_variants', 'variant_id', variantId, {
        selling_price_minor: input.sellingPriceMinor,
        mrp_minor: input.mrpMinor,
        cost_price_minor: input.costPriceMinor,
        reorder_level_milli: input.reorderLevelMilli,
        ...(input.location === undefined ? {} : { location: input.location })
      })
      return
    }
    this.update('product_variants', 'variant_id', variantId, variantColumns(input))
    this.replaceBarcodes(variantId, input.barcodes)
  }

  setVariantActive(variantId: number, active: boolean): void {
    if (active) this.update('product_variants', 'variant_id', variantId, { archived_at: null })
    else this.archive('product_variants', 'variant_id', variantId)
  }

  /** Keeps barcodes that stay (and when they were added); adds and removes the rest. */
  private replaceBarcodes(variantId: number, barcodes: readonly string[]): void {
    const current = new Set(
      this.db
        .all<{ barcode: string }>('SELECT barcode FROM barcodes WHERE variant_id = ?', [variantId])
        .map((row) => row.barcode)
    )
    for (const code of current) {
      if (!barcodes.includes(code)) this.db.run('DELETE FROM barcodes WHERE barcode = ?', [code])
    }
    for (const code of barcodes) {
      if (!current.has(code)) {
        this.insert('barcodes', { barcode: code, variant_id: variantId, created_at: this.now() })
      }
    }
  }
}

function forEachIdChunk(
  ids: readonly number[],
  visit: (chunk: number[], placeholders: string) => void
): void {
  if (ids.length === 0) return
  const uniqueIds = [...new Set(ids)]
  for (let offset = 0; offset < uniqueIds.length; offset += BULK_ROW_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + BULK_ROW_CHUNK_SIZE)
    visit(chunk, chunk.map(() => '?').join(', '))
  }
}

function variantColumns(input: VariantInput & { sku: string }) {
  return {
    variant_name: input.variantName,
    sku: input.sku,
    unit_code: input.unitCode,
    selling_price_minor: input.sellingPriceMinor,
    mrp_minor: input.mrpMinor,
    cost_price_minor: input.costPriceMinor,
    reorder_level_milli: input.reorderLevelMilli,
    // Left out: a new pack size has none, an edit keeps what it had.
    ...(input.location === undefined ? {} : { location: input.location })
  }
}
