import type { ResolvedLinePrice } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { chooseOffers } from '@shared/offers'
import { resolveUnitPrice } from '@shared/pricing'
import { businessDateOf } from '@shared/storeTime'
import type { Clock } from '../lib/clock'
import type { OfferRepository } from './offerRepository'
import type { PriceListRepository } from './priceListRepository'

/**
 * Chooses the unit price of a bill line (M10-09, M10-11): the customer's own
 * list, then Standard, then the catalogue price. The cashier's screen asks
 * for it as the bill is built, and checkout asks again to know the price the
 * line should have, so the two always agree.
 */
export class PriceResolver {
  constructor(
    private readonly deps: {
      lists: PriceListRepository
      offers: OfferRepository
      clock: Clock
      timeZone: () => string
    }
  ) {}

  /** The store day prices are chosen for. */
  today(): string {
    return businessDateOf(this.deps.clock.now(), this.deps.timeZone())
  }

  /** The price for one line, when the catalogue price and the customer's list are already known. */
  forLine(line: {
    variantId: number
    quantityMilli: number
    catalogueMinor: number
    customerListId: number | null
  }): ResolvedLinePrice {
    const { lists } = this.deps
    const today = this.today()
    const standardListId = lists.standardListId()
    const listIds = [standardListId, ...(line.customerListId === null ? [] : [line.customerListId])]
    const resolved = resolveUnitPrice({
      catalogueMinor: line.catalogueMinor,
      quantityMilli: line.quantityMilli,
      onDate: today,
      customerListId: line.customerListId,
      standardListId,
      rules: lists.rulesFor(line.variantId, listIds)
    })
    // M10-14: offers come off the price the lists gave.
    const offered = chooseOffers(
      resolved.unitPriceMinor,
      this.deps.offers.rulesFor(line.variantId, today),
      today
    )
    return {
      variantId: line.variantId,
      unitPriceMinor: resolved.unitPriceMinor - offered.savingMinor,
      listUnitPriceMinor: resolved.unitPriceMinor,
      offers: offered.offers,
      source: resolved.source,
      priceListId: resolved.priceListId,
      priceListName:
        resolved.priceListId === null ? null : (lists.find(resolved.priceListId)?.name ?? null),
      minQuantityMilli: resolved.rule?.minQuantityMilli ?? 0,
      validFrom: resolved.rule?.validFrom ?? null,
      validTo: resolved.rule?.validTo ?? null
    }
  }

  /** The prices for a bill's lines, for one customer or a walk-in. */
  forLines(
    customerId: number | null,
    lines: readonly { variantId: number; quantityMilli: number }[]
  ): ResolvedLinePrice[] {
    const { lists } = this.deps
    const customerListId = customerId === null ? null : lists.customerListId(customerId)
    return lines.map((line) => {
      const catalogue = lists.catalogueOf(line.variantId)
      if (!catalogue)
        throw new AppError('NOT_FOUND', 'One of the items on the bill no longer exists.')
      return this.forLine({ ...line, catalogueMinor: catalogue.catalogueMinor, customerListId })
    })
  }
}
