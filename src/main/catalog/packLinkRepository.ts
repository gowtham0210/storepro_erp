import { Repository } from '../db/repository'

export interface PackLink {
  variantId: number
  stockVariantId: number
  factorMilli: number
}

interface PackLinkRow {
  variant_id: number
  stock_variant_id: number
  factor_milli: number
}

function toPackLink(row: PackLinkRow): PackLink {
  return {
    variantId: row.variant_id,
    stockVariantId: row.stock_variant_id,
    factorMilli: row.factor_milli
  }
}

/**
 * Pack size links (Inventory Phase 3): maps a larger pack size (`variant_id`)
 * to the smaller pack size (`stock_variant_id`) that holds its stock, at one
 * level only. Every read is an indexed single-variant or single-product query.
 */
export class PackLinkRepository extends Repository {
  find(variantId: number): PackLink | null {
    const row = this.db.get<PackLinkRow>(
      'SELECT variant_id, stock_variant_id, factor_milli FROM pack_links WHERE variant_id = ?',
      [variantId]
    )
    return row ? toPackLink(row) : null
  }

  packsOf(stockVariantId: number): PackLink[] {
    return this.db
      .all<PackLinkRow>(
        `SELECT variant_id, stock_variant_id, factor_milli
         FROM pack_links
         WHERE stock_variant_id = ?
         ORDER BY variant_id`,
        [stockVariantId]
      )
      .map(toPackLink)
  }

  forProduct(productId: number): PackLink[] {
    return this.db
      .all<PackLinkRow>(
        `SELECT l.variant_id, l.stock_variant_id, l.factor_milli
         FROM pack_links l
         JOIN product_variants v ON v.variant_id = l.variant_id
         WHERE v.product_id = ?
         ORDER BY l.variant_id`,
        [productId]
      )
      .map(toPackLink)
  }

  add(variantId: number, stockVariantId: number, factorMilli: number): void {
    this.insertWithTimestamps('pack_links', {
      variant_id: variantId,
      stock_variant_id: stockVariantId,
      factor_milli: factorMilli
    })
  }

  setFactor(variantId: number, factorMilli: number): void {
    this.update('pack_links', 'variant_id', variantId, { factor_milli: factorMilli })
  }

  remove(variantId: number): boolean {
    return this.db.run('DELETE FROM pack_links WHERE variant_id = ?', [variantId]).changes > 0
  }

  /** Stock held directly on this variant, read with a single-variant indexed lookup. */
  ownStockMilli(variantId: number): number {
    return (
      this.db.get<{ q: number }>(
        'SELECT coalesce(sum(quantity_delta_milli), 0) AS q FROM v_inventory_movements WHERE variant_id = ?',
        [variantId]
      )?.q ?? 0
    )
  }
}
