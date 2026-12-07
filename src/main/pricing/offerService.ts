import type { Offer, OfferInput } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { offerSaving } from '@shared/offers'
import { formatMoney, type CurrencyFormat } from '@shared/money'
import type { AuditLog } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { conflict } from '../catalog/catalogService'
import type { Database } from '../db/database'
import type { MarginGuard } from './marginGuard'
import type { OfferRepository } from './offerRepository'

export interface OfferServiceDeps {
  db: Database
  offers: OfferRepository
  margins: MarginGuard
  audit: AuditLog
  currency: () => CurrencyFormat
  /** The store's day today. */
  today: () => string
}

/** What an offer takes off, in words: "10% off", "₹5.00 off each". */
export function describeOfferValue(
  offer: { kind: 'percent' | 'amount'; value: number },
  currency: CurrencyFormat
): string {
  if (offer.kind === 'amount') return `${formatMoney(offer.value, currency)} off each`
  const percent = offer.value / 100
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0$/, '')}% off`
}

/** What an offer is for, with its days, for the audit log. */
function summary(offer: Offer, currency: CurrencyFormat): string {
  const what = offer.productName ?? `category ${offer.categoryName ?? ''}`
  return `${describeOfferValue(offer, currency)} on ${what}, ${offer.validFrom} to ${offer.validTo}${offer.canCombine ? ', can combine' : ''}`
}

/**
 * Offers (M10-14): a percentage or an amount off a product or a category between two days.
 * Offers do not stack unless marked "can combine" (`src/shared/offers.ts`). Every change needs
 * `price.manage` and is written to the audit log. An offer is archived, not deleted, so sales
 * can still say which offer they were sold with.
 */
export class OfferService {
  constructor(private readonly deps: OfferServiceDeps) {}

  list(actor: Actor, { includeArchived }: { includeArchived?: boolean | undefined }): Offer[] {
    assertCan(actor, 'price.manage')
    return this.deps.offers.list(this.deps.today(), includeArchived === true)
  }

  create(actor: Actor, input: OfferInput): Offer {
    assertCan(actor, 'price.manage')
    const { db, offers, audit } = this.deps
    const id = db.transaction(() => {
      const warned = this.check(input, null)
      if (input.validTo < this.deps.today()) {
        throw conflict('validTo', 'The last day has already passed.')
      }
      const created = offers.create(input)
      const offer = this.require(created)
      audit.change({
        action: 'offer.created',
        actor,
        entity: { type: 'offer', id: created },
        details: {
          name: offer.name,
          offer: summary(offer, this.deps.currency()),
          ...(warned > 0 ? { lowPriceAccepted: true } : {})
        }
      })
      return created
    })
    return this.require(id)
  }

  update(actor: Actor, input: OfferInput & { offerId: number }): Offer {
    assertCan(actor, 'price.manage')
    const { db, offers, audit } = this.deps
    db.transaction(() => {
      const before = this.require(input.offerId)
      if (before.archived)
        throw new AppError('CONFLICT', 'That offer is archived. Restore it first.')
      const warned = this.check(input, input.offerId)
      const was = summary(before, this.deps.currency())
      offers.change(input.offerId, input)
      const after = this.require(input.offerId)
      const now = summary(after, this.deps.currency())
      const renamed = before.name !== after.name
      if (was === now && !renamed) return
      audit.change({
        action: 'offer.updated',
        actor,
        entity: { type: 'offer', id: input.offerId },
        details: {
          name: after.name,
          changes: {
            ...(renamed ? { name: { from: before.name, to: after.name } } : {}),
            ...(was === now ? {} : { offer: { from: was, to: now } })
          },
          ...(warned > 0 ? { lowPriceAccepted: true } : {})
        }
      })
    })
    return this.require(input.offerId)
  }

  setArchived(actor: Actor, { offerId, archived }: { offerId: number; archived: boolean }): Offer {
    assertCan(actor, 'price.manage')
    const { db, offers, audit } = this.deps
    db.transaction(() => {
      const before = this.require(offerId)
      if (before.archived === archived) return
      offers.setArchived(offerId, archived)
      audit.change({
        action: archived ? 'offer.archived' : 'offer.restored',
        actor,
        entity: { type: 'offer', id: offerId },
        details: { name: before.name }
      })
    })
    return this.require(offerId)
  }

  /** Checks the offer; returns how many goods it would sell too low, once accepted. */
  private check(input: OfferInput, exceptId: number | null): number {
    const { offers } = this.deps
    const same = offers.findByName(input.name)
    if (same && same.offerId !== exceptId) {
      throw conflict('name', `There is already an offer called “${same.name}”`)
    }
    if (input.productId !== null && !offers.productExists(input.productId)) {
      throw new AppError('NOT_FOUND', 'That product was not found, or it is archived.')
    }
    if (input.categoryId !== null && !offers.categoryExists(input.categoryId)) {
      throw new AppError('NOT_FOUND', 'That category was not found, or it is archived.')
    }
    // M10-15: the offer on top of the catalogue price must not sell under the cost.
    const prices = offers.variantsFor(input.productId, input.categoryId).map((variant) => ({
      variant,
      priceMinor: variant.catalogueMinor - offerSaving(input, variant.catalogueMinor)
    }))
    return this.deps.margins.assert(prices, input.acknowledgeLowPrice).warned
  }

  private require(offerId: number): Offer {
    const offer = this.deps.offers.find(offerId, this.deps.today())
    if (!offer) throw new AppError('NOT_FOUND', 'That offer was not found.')
    return offer
  }
}
