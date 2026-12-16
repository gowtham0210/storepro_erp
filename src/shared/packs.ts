import type { ItemLookup } from './ipc/contract'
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
