import { exchangeFindSchema, exchangeInputSchema } from '@shared/schemas/returns'
import type { ExchangeService } from '../../returns/exchangeService'
import type { HandlerDefinition } from '../serviceHost'

type Channel = 'exchanges:create' | 'exchanges:find'

export function createExchangeHandlers(exchanges: ExchangeService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    // M16-13: needs return.create; a cashier asks a manager to approve, as for any return.
    'exchanges:create': {
      access: 'return.create',
      overridable: true,
      input: exchangeInputSchema,
      handle: (input, { actor }) => exchanges.create(actor, input)
    },
    'exchanges:find': {
      access: 'sale.view',
      input: exchangeFindSchema,
      handle: (input, { actor }) => exchanges.find(actor, input)
    }
  }
}
