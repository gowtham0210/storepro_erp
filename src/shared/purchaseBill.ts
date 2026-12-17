/**
 * Goods, GST and round-off totals for a supplier bill (goods receipt).
 *
 * Kept in sync with SQLite's `v_goods_receipt_item_amounts` and
 * `v_goods_receipt_totals` (migration 0039): integer minor units everywhere,
 * half-up rounding per line, no floating-point arithmetic.
 */
import { assertMinorUnits } from './money'

/** Most a typed round-off can move a supplier bill either way (₹10.00). */
export const MAX_PURCHASE_ROUND_OFF_MINOR = 1000

export interface PurchaseBillLine {
  goodsMinor: number
  rateBp: number | null
}

export interface PurchaseBillTotals {
  goodsMinor: number
  gstMinor: number
  roundOffMinor: number
  totalMinor: number
  gstMissingLines: number
}

/**
 * GST on one received line: 0 when no rate is given, else half-up integer
 * division `(goods * rate + 5000) / 10000`, matching `v_goods_receipt_item_amounts`.
 */
export function purchaseGstMinor(goodsMinor: number, rateBp: number | null): number {
  assertMinorUnits(goodsMinor, 'goods amount')
  if (goodsMinor < 0) throw new RangeError(`goods amount must not be negative, got ${goodsMinor}`)
  if (rateBp === null) return 0
  if (!Number.isSafeInteger(rateBp) || rateBp < 0) {
    throw new RangeError(`GST rate must be a non-negative integer of basis points, got ${rateBp}`)
  }
  const product = BigInt(goodsMinor) * BigInt(rateBp)
  return Number((product + 5000n) / 10_000n)
}

/** Sum of goods, per-line GST, round-off and bill total across receipt lines. */
export function purchaseBillTotals(
  lines: readonly PurchaseBillLine[],
  roundOffMinor = 0
): PurchaseBillTotals {
  assertMinorUnits(roundOffMinor, 'round-off')
  let goodsMinor = 0
  let gstMinor = 0
  let gstMissingLines = 0
  for (const line of lines) {
    goodsMinor += line.goodsMinor
    if (line.rateBp === null) gstMissingLines += 1
    else gstMinor += purchaseGstMinor(line.goodsMinor, line.rateBp)
  }
  return {
    goodsMinor,
    gstMinor,
    roundOffMinor,
    totalMinor: goodsMinor + gstMinor + roundOffMinor,
    gstMissingLines
  }
}
