/**
 * Offers (M10-14): which offers a line gets, and what they take off. Pure, so the
 * main process and the tests use the same rule.
 *
 * - An offer takes a percentage, or an amount for each unit, off the unit price, on the days
 *   it runs (both included).
 * - Offers do not stack. The line gets the offer that takes off the most.
 * - Offers marked "can combine" add up with each other. If two or more of them are on, the
 *   line gets whichever is better for the customer: all of them together, or the single best
 *   offer.
 * - Every offer works on the same price (they are not taken off one after another), and what
 *   they take off together is never more than the price.
 *
 * Runtime-dependency free: used by both processes.
 */
import { applyRate } from './money'

export type OfferKind = 'percent' | 'amount'

export interface OfferRule {
  offerId: number
  name: string
  kind: OfferKind
  /** Basis points for a percentage, minor units for an amount. */
  value: number
  canCombine: boolean
  validFrom: string
  validTo: string
}

export interface AppliedOffer {
  offerId: number
  name: string
  /** Taken off each unit, in minor units. */
  savingMinor: number
}

/** What one offer takes off a unit price. */
export function offerSaving(
  offer: Pick<OfferRule, 'kind' | 'value'>,
  unitPriceMinor: number
): number {
  const saving = offer.kind === 'percent' ? applyRate(unitPriceMinor, offer.value) : offer.value
  return Math.max(0, Math.min(saving, unitPriceMinor))
}

/** The offers a unit price gets on a day, and what they take off together. */
export function chooseOffers(
  unitPriceMinor: number,
  offers: readonly OfferRule[],
  onDate: string
): { offers: AppliedOffer[]; savingMinor: number } {
  const on = offers
    .filter((offer) => offer.validFrom <= onDate && onDate <= offer.validTo)
    .map((offer) => ({
      offerId: offer.offerId,
      name: offer.name,
      canCombine: offer.canCombine,
      savingMinor: offerSaving(offer, unitPriceMinor)
    }))
    .filter((offer) => offer.savingMinor > 0)
    // The biggest saving first; on a tie the older offer.
    .sort((a, b) => b.savingMinor - a.savingMinor || a.offerId - b.offerId)
  const best = on[0]
  if (!best) return { offers: [], savingMinor: 0 }

  const combinable = on.filter((offer) => offer.canCombine)
  const together = Math.min(
    unitPriceMinor,
    combinable.reduce((sum, offer) => sum + offer.savingMinor, 0)
  )
  if (combinable.length >= 2 && together > best.savingMinor) {
    return {
      offers: combinable.map(({ offerId, name, savingMinor }) => ({ offerId, name, savingMinor })),
      savingMinor: together
    }
  }
  return {
    offers: [{ offerId: best.offerId, name: best.name, savingMinor: best.savingMinor }],
    savingMinor: best.savingMinor
  }
}
