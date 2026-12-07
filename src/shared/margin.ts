/**
 * Margin check (M10-15): does a selling price leave enough over the cost? Pure, so the main
 * process and the tests use one rule. Margin is measured on the price before tax, as a share
 * of that price: a price of ₹100.00 before tax on goods that cost ₹80.00 has a 20% margin.
 *
 * Goods with no cost entered cannot be checked and are always fine.
 *
 * Runtime-dependency free: used by both processes.
 */
import { taxIncludedIn } from './money'

export type MarginLevel = 'ok' | 'below_margin' | 'below_cost'

export interface MarginCheck {
  level: MarginLevel
  /** The margin in basis points; null when the cost is not known. Negative below cost. */
  marginBp: number | null
  /** The price before tax. */
  netPriceMinor: number
}

export function checkMargin(input: {
  priceMinor: number
  costMinor: number | null
  /** Tax rate plus cess, in basis points. */
  taxRateBp: number
  pricesIncludeTax: boolean
  minMarginBp: number
}): MarginCheck {
  const netPriceMinor = input.pricesIncludeTax
    ? input.priceMinor - taxIncludedIn(input.priceMinor, input.taxRateBp)
    : input.priceMinor
  if (input.costMinor === null) return { level: 'ok', marginBp: null, netPriceMinor }
  if (netPriceMinor < input.costMinor) {
    const marginBp =
      netPriceMinor > 0
        ? Math.floor(((netPriceMinor - input.costMinor) * 10_000) / netPriceMinor)
        : -10_000
    return { level: 'below_cost', marginBp, netPriceMinor }
  }
  const marginBp =
    netPriceMinor > 0 ? Math.floor(((netPriceMinor - input.costMinor) * 10_000) / netPriceMinor) : 0
  return {
    level: input.minMarginBp > 0 && marginBp < input.minMarginBp ? 'below_margin' : 'ok',
    marginBp,
    netPriceMinor
  }
}
