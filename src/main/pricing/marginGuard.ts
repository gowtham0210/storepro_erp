import { AppError } from '@shared/ipc/errors'
import { checkMargin, type MarginLevel } from '@shared/margin'
import { formatMoney, type CurrencyFormat } from '@shared/money'
import { itemName } from '../catalog/productRepository'
import type { VariantForPricing } from './priceListRepository'

export interface MarginGuardDeps {
  /** The store's minimum margin, and whether the prices it sets include tax. */
  policy: () => { minMarginBp: number; pricesIncludeTax: boolean }
  currency: () => CurrencyFormat
}

/** What a warning carries to the screen, so it can ask "Save anyway?". */
export interface LowPriceDetails {
  lowPrice: {
    belowCost: number
    belowMargin: number
    items: { item: string; priceMinor: number; costMinor: number | null; level: MarginLevel }[]
  }
}

function percent(bp: number): string {
  const value = bp / 100
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`
}

/**
 * M10-15: warns when a price or an offer sells goods under their cost, or leaves less than
 * the store's minimum margin. It is a warning, not a ban: the person setting the price
 * (they need `price.manage`) can save it anyway by saying they have seen it, and the
 * audit entry notes that they did.
 */
export class MarginGuard {
  constructor(private readonly deps: MarginGuardDeps) {}

  /** Throws a warning for the prices that are too low, unless the caller has acknowledged it. */
  assert(
    prices: readonly { variant: VariantForPricing; priceMinor: number }[],
    acknowledged: boolean | undefined
  ): { warned: number } {
    const { minMarginBp, pricesIncludeTax } = this.deps.policy()
    const low = prices
      .map(({ variant, priceMinor }) => ({
        variant,
        priceMinor,
        check: checkMargin({
          priceMinor,
          costMinor: variant.costMinor,
          taxRateBp: variant.taxRateBp,
          pricesIncludeTax,
          minMarginBp
        })
      }))
      .filter((entry) => entry.check.level !== 'ok')
    const first = low[0]
    if (!first) return { warned: 0 }
    if (acknowledged === true) return { warned: low.length }

    const currency = this.deps.currency()
    const belowCost = low.filter((entry) => entry.check.level === 'below_cost').length
    const belowMargin = low.length - belowCost
    const name = itemName(first.variant.productName, first.variant.variantName)
    const cost = formatMoney(first.variant.costMinor ?? 0, currency)
    const price = formatMoney(first.priceMinor, currency)
    const one =
      first.check.level === 'below_cost'
        ? `${name} would sell at ${price}, which is below its cost of ${cost}.`
        : `${name} would sell at ${price}, which leaves a margin of ${percent(first.check.marginBp ?? 0)}, under the store’s minimum of ${percent(minMarginBp)}.`
    const message =
      low.length === 1
        ? one
        : `${low.length} prices are too low (${belowCost} below cost, ${belowMargin} under the minimum margin). For example: ${one}`
    const details: LowPriceDetails = {
      lowPrice: {
        belowCost,
        belowMargin,
        items: low.slice(0, 5).map((entry) => ({
          item: itemName(entry.variant.productName, entry.variant.variantName),
          priceMinor: entry.priceMinor,
          costMinor: entry.variant.costMinor,
          level: entry.check.level
        }))
      }
    }
    throw new AppError('CONFLICT', message, details)
  }
}
