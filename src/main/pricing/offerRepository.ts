import type { Offer } from '@shared/ipc/contract'
import type { OfferRule } from '@shared/offers'
import type { VariantForPricing } from './priceListRepository'
import { Repository } from '../db/repository'

interface OfferRow {
  offer_id: number
  name: string
  kind: 'percent' | 'amount'
  value: number
  product_id: number | null
  product_name: string | null
  category_id: number | null
  category_name: string | null
  valid_from: string
  valid_to: string
  can_combine: number
  archived_at: number | null
}

const SELECT = `SELECT o.offer_id, o.name, o.kind, o.value, o.product_id, p.name AS product_name,
  o.category_id, c.name AS category_name, o.valid_from, o.valid_to, o.can_combine, o.archived_at
  FROM offers o
  LEFT JOIN products p ON p.product_id = o.product_id
  LEFT JOIN categories c ON c.category_id = o.category_id`

export type OfferFields = Omit<
  Offer,
  'offerId' | 'productName' | 'categoryName' | 'archived' | 'state'
>

/** The offers (M10-14). The only code that writes the offers table. */
export class OfferRepository extends Repository {
  /** Offers as screens read them; `today` decides each one's state. */
  list(today: string, includeArchived: boolean): Offer[] {
    return this.db
      .all<OfferRow>(
        `${SELECT} ${includeArchived ? '' : 'WHERE o.archived_at IS NULL'}
         ORDER BY o.valid_to DESC, o.offer_id DESC`
      )
      .map((row) => toOffer(row, today))
  }

  find(offerId: number, today: string): Offer | null {
    const row = this.db.get<OfferRow>(`${SELECT} WHERE o.offer_id = ?`, [offerId])
    return row ? toOffer(row, today) : null
  }

  findByName(name: string): { offerId: number; name: string } | null {
    const row = this.db.get<{ offer_id: number; name: string }>(
      'SELECT offer_id, name FROM offers WHERE name = ?',
      [name]
    )
    return row ? { offerId: row.offer_id, name: row.name } : null
  }

  create(fields: OfferFields): number {
    return this.insert('offers', {
      name: fields.name,
      kind: fields.kind,
      value: fields.value,
      product_id: fields.productId,
      category_id: fields.categoryId,
      valid_from: fields.validFrom,
      valid_to: fields.validTo,
      can_combine: fields.canCombine ? 1 : 0,
      created_at: this.now(),
      updated_at: this.now()
    })
  }

  change(offerId: number, fields: OfferFields): void {
    this.db.run(
      `UPDATE offers SET name = ?, kind = ?, value = ?, product_id = ?, category_id = ?,
              valid_from = ?, valid_to = ?, can_combine = ?, updated_at = ?
        WHERE offer_id = ?`,
      [
        fields.name,
        fields.kind,
        fields.value,
        fields.productId,
        fields.categoryId,
        fields.validFrom,
        fields.validTo,
        fields.canCombine ? 1 : 0,
        this.now(),
        offerId
      ]
    )
  }

  setArchived(offerId: number, archived: boolean): void {
    this.db.run('UPDATE offers SET archived_at = ?, updated_at = ? WHERE offer_id = ?', [
      archived ? this.now() : null,
      this.now(),
      offerId
    ])
  }

  /** Whether a product or a category can have an offer (it exists and is not archived). */
  productExists(productId: number): boolean {
    return (
      this.db.get('SELECT 1 FROM products WHERE product_id = ? AND archived_at IS NULL', [
        productId
      ]) !== undefined
    )
  }

  categoryExists(categoryId: number): boolean {
    return (
      this.db.get('SELECT 1 FROM categories WHERE category_id = ? AND archived_at IS NULL', [
        categoryId
      ]) !== undefined
    )
  }

  /** The active goods an offer covers: one product's variants, or every product in a category. */
  variantsFor(productId: number | null, categoryId: number | null): VariantForPricing[] {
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
           FROM product_variants v
           JOIN products p ON p.product_id = v.product_id
           JOIN tax_classes t ON t.tax_class_id = p.tax_class_id
          WHERE v.archived_at IS NULL AND p.archived_at IS NULL
            AND (p.product_id = ? OR p.category_id = ?)`,
        [productId, categoryId]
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

  /** The offers on for a product's variant on a day: its own and its category's. */
  rulesFor(variantId: number, today: string): OfferRule[] {
    return this.db
      .all<OfferRow>(
        `${SELECT}
         JOIN product_variants v ON v.variant_id = ?
         JOIN products pr ON pr.product_id = v.product_id
         WHERE o.archived_at IS NULL AND o.valid_from <= ? AND o.valid_to >= ?
           AND (o.product_id = pr.product_id OR o.category_id = pr.category_id)`,
        [variantId, today, today]
      )
      .map((row) => ({
        offerId: row.offer_id,
        name: row.name,
        kind: row.kind,
        value: row.value,
        canCombine: row.can_combine === 1,
        validFrom: row.valid_from,
        validTo: row.valid_to
      }))
  }
}

function toOffer(row: OfferRow, today: string): Offer {
  const archived = row.archived_at !== null
  return {
    offerId: row.offer_id,
    name: row.name,
    kind: row.kind,
    value: row.value,
    productId: row.product_id,
    productName: row.product_name,
    categoryId: row.category_id,
    categoryName: row.category_name,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    canCombine: row.can_combine === 1,
    archived,
    state: archived
      ? 'archived'
      : row.valid_to < today
        ? 'ended'
        : row.valid_from > today
          ? 'upcoming'
          : 'active'
  }
}
