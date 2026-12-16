import type { ItemPackStock, PackLinkInfo } from '@shared/ipc/contract'
import { QUANTITY_SCALE } from '@shared/quantity'
import type { Database } from '../db/database'
import type { Row } from '../db/repository'

const PACK_LINK_CHUNK_SIZE = 500

interface PackStockRow {
  variant_id: number
  stock_variant_id: number
  factor_milli: number
  stock_variant_name: string | null
  stock_product_name: string
  stock_unit_code: string
  stock_reorder_level_milli: number | null
}

const PACK_STOCK_SELECT = `
  SELECT l.variant_id, l.stock_variant_id, l.factor_milli,
         sv.variant_name AS stock_variant_name, sp.name AS stock_product_name,
         sv.unit_code AS stock_unit_code, sv.reorder_level_milli AS stock_reorder_level_milli
  FROM pack_links l
  JOIN product_variants sv ON sv.variant_id = l.stock_variant_id
  JOIN products sp ON sp.product_id = sv.product_id`

function toPackStock(row: PackStockRow, stockOnHandMilli: number): ItemPackStock {
  return {
    stockVariantId: row.stock_variant_id,
    stockName: row.stock_variant_name || row.stock_product_name,
    stockUnitCode: row.stock_unit_code,
    factorMilli: row.factor_milli,
    stockOnHandMilli,
    stockReorderLevelMilli: row.stock_reorder_level_milli
  }
}

/**
 * Current pack link for `variantId`, or null when the pack holds its own stock.
 */
export function findPackLink(db: Database, variantId: number): PackLinkInfo | null {
  const row = db.get<{ stock_variant_id: number; factor_milli: number }>(
    'SELECT stock_variant_id, factor_milli FROM pack_links WHERE variant_id = ?',
    [variantId]
  )
  return row ? { stockVariantId: row.stock_variant_id, factorMilli: row.factor_milli } : null
}

/**
 * Snapshot columns (`stock_variant_id`, `pack_factor_milli`) for a line insert,
 * or `{}` when `variantId` is not linked.
 */
export function packColumns(db: Database, variantId: number): Row {
  const link = findPackLink(db, variantId)
  return link ? { stock_variant_id: link.stockVariantId, pack_factor_milli: link.factorMilli } : {}
}

/**
 * Stock held directly on `variantId` in `v_inventory_movements`, using an
 * indexed single-variant lookup.
 */
export function ownStockMilli(db: Database, variantId: number): number {
  return (
    db.get<{ q: number }>(
      'SELECT coalesce(sum(quantity_delta_milli), 0) AS q FROM v_inventory_movements WHERE variant_id = ?',
      [variantId]
    )?.q ?? 0
  )
}

/**
 * Whole packs that can be made from `stockMilli` of the smaller pack at
 * `factorMilli` per pack, using exact integer floor division.
 */
export function packsFromStockMilli(stockMilli: number, factorMilli: number): number {
  const stock = BigInt(stockMilli)
  const factor = BigInt(factorMilli)
  const quotient = stock / factor
  const packs = stock % factor < 0n ? quotient - 1n : quotient
  return Number(packs) * QUANTITY_SCALE
}

/**
 * Stock on hand in `variantId`'s own unit: own ledger balance when unlinked, or
 * whole packs that can be made from the smaller pack's stock when linked.
 */
export function onHandMilli(db: Database, variantId: number): number {
  const link = findPackLink(db, variantId)
  if (!link) return ownStockMilli(db, variantId)
  return packsFromStockMilli(ownStockMilli(db, link.stockVariantId), link.factorMilli)
}

/**
 * Stock on hand and smaller-pack stock details for a tracked lookup item: one query for
 * the link and smaller pack, and one `ownStockMilli` read (never reads stock twice).
 */
export function lookupPackStock(
  db: Database,
  variantId: number
): { onHandMilli: number; packStock?: ItemPackStock | undefined } {
  const row = db.get<PackStockRow>(`${PACK_STOCK_SELECT} WHERE l.variant_id = ?`, [variantId])
  if (!row) return { onHandMilli: ownStockMilli(db, variantId) }
  const stockOnHandMilli = ownStockMilli(db, row.stock_variant_id)
  return {
    onHandMilli: packsFromStockMilli(stockOnHandMilli, row.factor_milli),
    packStock: toPackStock(row, stockOnHandMilli)
  }
}

function applyPackStock<T>(
  db: Database,
  rows: readonly T[],
  get: (row: T) => { variantId: number; onHandMilli: number | null },
  apply: (row: T, onHandMilli: number, packStock: ItemPackStock) => void
): void {
  if (rows.length === 0) return

  const trackedIds: number[] = []
  for (const row of rows) {
    const info = get(row)
    if (info.onHandMilli !== null) trackedIds.push(info.variantId)
  }
  if (trackedIds.length === 0) return

  const links = new Map<number, PackStockRow>()
  const uniqueIds = [...new Set(trackedIds)]
  for (let offset = 0; offset < uniqueIds.length; offset += PACK_LINK_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + PACK_LINK_CHUNK_SIZE)
    const placeholders = chunk.map(() => '?').join(', ')
    const found = db.all<PackStockRow>(
      `${PACK_STOCK_SELECT}
       WHERE l.variant_id IN (${placeholders})`,
      chunk
    )
    for (const row of found) {
      links.set(row.variant_id, row)
    }
  }
  if (links.size === 0) return

  const stockCache = new Map<number, number>()
  for (const row of rows) {
    const info = get(row)
    if (info.onHandMilli === null) continue
    const link = links.get(info.variantId)
    if (!link) continue
    let stock = stockCache.get(link.stock_variant_id)
    if (stock === undefined) {
      stock = ownStockMilli(db, link.stock_variant_id)
      stockCache.set(link.stock_variant_id, stock)
    }
    apply(row, packsFromStockMilli(stock, link.factor_milli), toPackStock(link, stock))
  }
}

/**
 * Replaces on-hand stock on linked rows in `rows` with `onHandMilli()`, reading
 * `pack_links` in chunks of at most 500 ids. Rows whose on-hand is `null`
 * (untracked products) stay `null`.
 */
export function withPackStock<T>(
  db: Database,
  rows: readonly T[],
  get: (row: T) => { variantId: number; onHandMilli: number | null },
  set: (row: T, onHandMilli: number) => void
): void {
  applyPackStock(db, rows, get, (row, onHand) => set(row, onHand))
}

/**
 * Replaces `onHandMilli` and fills `packStock` on linked tracked items,
 * skipping untracked items (`onHandMilli === null`).
 */
export function withItemPackStock<
  T extends { variantId: number; onHandMilli: number | null; packStock?: ItemPackStock | undefined }
>(db: Database, items: readonly T[]): void {
  applyPackStock(
    db,
    items,
    (item) => ({ variantId: item.variantId, onHandMilli: item.onHandMilli }),
    (item, onHand, packStock) => {
      item.onHandMilli = onHand
      item.packStock = packStock
    }
  )
}
