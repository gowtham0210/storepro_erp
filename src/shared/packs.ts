import type { ItemLookup, MovementPack, StockListItem, StockListPack } from './ipc/contract'
import { formatQuantity, QUANTITY_SCALE } from './quantity'

/**
 * Pure integer helpers for linked pack sizes: converting whole packs into
 * pieces of the smaller stock-holding pack and formatting combined stock.
 */

export function piecesForPacks(packMilli: number, factorMilli: number): number {
  if (!Number.isSafeInteger(packMilli) || !Number.isSafeInteger(factorMilli)) {
    throw new RangeError('packMilli and factorMilli must be safe integers')
  }
  const pieces = (BigInt(packMilli) * BigInt(factorMilli)) / BigInt(QUANTITY_SCALE)
  if (pieces > BigInt(Number.MAX_SAFE_INTEGER) || pieces < -BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Converted quantity is too large')
  }
  return Number(pieces)
}

export interface PackConversion {
  factorMilli: number
  stockUnitCode: string
}

/** Format a pack quantity in pieces of the smaller stock-holding pack, e.g. 5 box at 12 -> "= 60 pcs". */
export function packPiecesText(quantityMilli: number, pack: PackConversion): string {
  return `= ${formatQuantity(piecesForPacks(quantityMilli, pack.factorMilli))} ${pack.stockUnitCode}`
}

export interface FormatPackStockInput {
  stockMilli: number
  factorMilli: number
  packUnit: string
  stockUnit: string
}

/**
 * Format stock kept in a smaller pack for a linked larger pack:
 * 45 pcs at 12 -> "3 box + 9 pcs", 60 pcs -> "5 box", 9 pcs -> "9 pcs",
 * 0 -> "0 pcs", negative -> "-9 pcs" (never split).
 */
export function formatPackStock({
  stockMilli,
  factorMilli,
  packUnit,
  stockUnit
}: FormatPackStockInput): string {
  if (!Number.isSafeInteger(stockMilli) || !Number.isSafeInteger(factorMilli) || factorMilli <= 0) {
    throw new RangeError('stockMilli must be an integer and factorMilli must be a positive integer')
  }
  if (stockMilli <= 0 || stockMilli < factorMilli) {
    return `${formatQuantity(stockMilli)} ${stockUnit}`
  }
  const packs = BigInt(stockMilli) / BigInt(factorMilli)
  const remainderMilli = Number(BigInt(stockMilli) % BigInt(factorMilli))
  if (remainderMilli === 0) {
    return `${packs} ${packUnit}`
  }
  return `${packs} ${packUnit} + ${formatQuantity(remainderMilli)} ${stockUnit}`
}

/**
 * Stock on hand formatted for billing, search and purchasing: combined pack + remainder
 * when linked to a smaller pack, otherwise own quantity and unit; null when untracked.
 */
export function itemStockText(
  item: Pick<ItemLookup, 'onHandMilli' | 'unitCode' | 'packStock'>
): string | null {
  if (item.onHandMilli === null) return null
  if (item.packStock) {
    return formatPackStock({
      stockMilli: item.packStock.stockOnHandMilli,
      factorMilli: item.packStock.factorMilli,
      packUnit: item.unitCode,
      stockUnit: item.packStock.stockUnitCode
    })
  }
  return `${formatQuantity(item.onHandMilli)} ${item.unitCode}`
}

/**
 * Format `stockMilli` using the first (largest) pack in `packs` when at least one
 * whole pack can be made ("6 box + 7 pcs"), otherwise null.
 */
export function largestPackText(
  stockMilli: number,
  stockUnit: string,
  packs: readonly Pick<StockListPack, 'unitCode' | 'factorMilli'>[] | null | undefined
): string | null {
  const first = packs?.[0]
  if (!first) return null
  if (
    !Number.isSafeInteger(stockMilli) ||
    !Number.isSafeInteger(first.factorMilli) ||
    first.factorMilli <= 0
  ) {
    throw new RangeError('stockMilli must be an integer and factorMilli must be a positive integer')
  }
  if (stockMilli < first.factorMilli) return null
  return formatPackStock({
    stockMilli,
    factorMilli: first.factorMilli,
    packUnit: first.unitCode,
    stockUnit
  })
}

/**
 * Format linked larger packs for the inventory list, e.g.
 * "Also sold as Carton (144 pcs), Box (12 pcs)".
 */
export function alsoSoldAsText(
  stockUnit: string,
  packs: readonly Pick<StockListPack, 'name' | 'factorMilli'>[] | null | undefined
): string | null {
  if (!packs || packs.length === 0) return null
  const list = packs.map((p) => `${p.name} (${formatQuantity(p.factorMilli)} ${stockUnit})`)
  return `Also sold as ${list.join(', ')}`
}

/** Format linked pack conversion rates, e.g. "1 Box = 12 pcs". */
export function packSizesText(
  stockUnit: string,
  packs: readonly Pick<StockListPack, 'name' | 'factorMilli'>[] | null | undefined
): string | null {
  if (!packs || packs.length === 0) return null
  return packs.map((p) => `1 ${p.name} = ${formatQuantity(p.factorMilli)} ${stockUnit}`).join(', ')
}

/** Hint shown on the count sheet when a linked pack's barcode or SKU is entered. */
export function packFoundCountText(
  stockUnit: string,
  pack: Pick<StockListPack, 'name' | 'factorMilli'>
): string {
  const rate = `1 ${pack.name} = ${formatQuantity(pack.factorMilli)} ${stockUnit}`
  return `${pack.name} found. Count in ${stockUnit}: ${rate}.`
}

/** Find a stock-holding row and its linked pack matching a barcode or case-insensitive SKU. */
export function findPackByCode<T extends Pick<StockListItem, 'packs'>>(
  items: readonly T[],
  code: string
): { item: T; pack: StockListPack } | null {
  const trimmed = code.trim()
  if (trimmed === '') return null
  const lower = trimmed.toLowerCase()
  for (const item of items) {
    const pack = item.packs?.find(
      (p) => p.sku.toLowerCase() === lower || p.barcodes.includes(trimmed)
    )
    if (pack) return { item, pack }
  }
  return null
}

/**
 * Format a movement's linked pack change without sign: "Box · 1 box" when the
 * pack name differs from the unit code (case-insensitive), otherwise "1 box".
 */
export function movementPackText(
  pack: Pick<MovementPack, 'name' | 'unitCode' | 'quantityMilli'>
): string {
  const qty = `${formatQuantity(Math.abs(pack.quantityMilli))} ${pack.unitCode}`
  return pack.name.toLowerCase() === pack.unitCode.toLowerCase() ? qty : `${pack.name} · ${qty}`
}
