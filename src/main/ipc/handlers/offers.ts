import {
  offerArchiveSchema,
  offerFilterSchema,
  offerInputSchema,
  offerUpdateSchema
} from '@shared/schemas/pricing'
import type { OfferService } from '../../pricing/offerService'
import type { HandlerDefinition } from '../serviceHost'

type Channel = 'offers:list' | 'offers:create' | 'offers:update' | 'offers:set-archived'

export function createOfferHandlers(offers: OfferService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    'offers:list': {
      access: 'price.manage',
      input: offerFilterSchema,
      handle: (input, { actor }) => offers.list(actor, input)
    },
    'offers:create': {
      access: 'price.manage',
      input: offerInputSchema,
      handle: (input, { actor }) => offers.create(actor, input)
    },
    'offers:update': {
      access: 'price.manage',
      input: offerUpdateSchema,
      handle: (input, { actor }) => offers.update(actor, input)
    },
    'offers:set-archived': {
      access: 'price.manage',
      input: offerArchiveSchema,
      handle: (input, { actor }) => offers.setArchived(actor, input)
    }
  }
}
