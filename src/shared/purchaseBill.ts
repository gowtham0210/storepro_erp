/**
 * Goods, GST and round-off totals for a supplier bill (goods receipt), plus
 * what returning goods from that bill credits (Part B, B1–B3).
 *
 * Kept in sync with SQLite's `v_goods_receipt_item_amounts` and
 * `v_goods_receipt_totals` (migration 0039): integer minor units everywhere,
 * half-up rounding per line, no floating-point arithmetic.
 */
import { assertMinorUnits, multiplyByQuantity } from './money'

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

export interface SupplierReturnBillLine {
  goodsReceiptItemId: number
  receivedMilli: number
  returnedMilli: number
  unitCostMinor: number
  gstRateBp: number | null
  creditedGoodsMinor: number
  creditedGstMinor: number
}

export interface SupplierReturnBill {
  totalMinor: number
  includesGst: boolean
  creditedMinor: number
  lines: readonly SupplierReturnBillLine[]
}

export interface SupplierReturnCreditLine {
  goodsReceiptItemId: number
  goodsMinor: number
  gstMinor: number
  creditMinor: number
}

/**
 * What returning `chosen` quantities from one supplier bill credits, split into
 * goods, GST and total credit (Part B, B3). Used by both the service and the
 * return form so previews and saved credits never differ.
 */
export function supplierReturnCredits(
  bill: SupplierReturnBill,
  chosen: ReadonlyMap<number, number>
): SupplierReturnCreditLine[] {
  assertMinorUnits(bill.totalMinor, 'bill total')
  assertMinorUnits(bill.creditedMinor, 'credited amount')
  const byId = new Map(bill.lines.map((line) => [line.goodsReceiptItemId, line]))
  const results: SupplierReturnCreditLine[] = []

  for (const [goodsReceiptItemId, quantityMilli] of chosen) {
    if (!Number.isSafeInteger(quantityMilli) || quantityMilli < 0) {
      throw new RangeError(`quantity must be a non-negative integer, got ${quantityMilli}`)
    }
    if (quantityMilli === 0) continue
    const line = byId.get(goodsReceiptItemId)
    if (!line) {
      throw new RangeError(`goodsReceiptItemId ${goodsReceiptItemId} is not on this bill`)
    }
    const leftQty = line.receivedMilli - line.returnedMilli
    if (quantityMilli > leftQty) {
      throw new RangeError(
        `quantity ${quantityMilli} exceeds remaining ${leftQty} on line ${goodsReceiptItemId}`
      )
    }

    if (!bill.includesGst) {
      const creditMinor = multiplyByQuantity(line.unitCostMinor, quantityMilli)
      results.push({
        goodsReceiptItemId,
        goodsMinor: creditMinor,
        gstMinor: 0,
        creditMinor
      })
      continue
    }

    const lineGoodsTotal = multiplyByQuantity(line.unitCostMinor, line.receivedMilli)
    const lineGstTotal = purchaseGstMinor(lineGoodsTotal, line.gstRateBp)
    const leftGoods = Math.max(0, lineGoodsTotal - line.creditedGoodsMinor)
    const leftGst = Math.max(0, lineGstTotal - line.creditedGstMinor)
    const finishesLine = line.returnedMilli + quantityMilli === line.receivedMilli

    let goodsMinor: number
    let gstMinor: number
    if (finishesLine) {
      goodsMinor = leftGoods
      gstMinor = leftGst
    } else {
      goodsMinor = Math.min(multiplyByQuantity(line.unitCostMinor, quantityMilli), leftGoods)
      gstMinor = Math.min(purchaseGstMinor(goodsMinor, line.gstRateBp), leftGst)
    }

    results.push({
      goodsReceiptItemId,
      goodsMinor,
      gstMinor,
      creditMinor: goodsMinor + gstMinor
    })
  }

  const last = results.at(-1)
  if (!bill.includesGst || !last) return results

  const allLinesFinished = bill.lines.every(
    (line) => line.returnedMilli + (chosen.get(line.goodsReceiptItemId) ?? 0) >= line.receivedMilli
  )
  if (allLinesFinished) {
    const otherCredits = results.slice(0, -1).reduce((sum, item) => sum + item.creditMinor, 0)
    last.creditMinor = Math.max(0, bill.totalMinor - bill.creditedMinor - otherCredits)
  }

  return results
}
