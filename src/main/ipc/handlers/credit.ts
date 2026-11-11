import { z } from 'zod'
import { creditSettingsSchema, customerCreditSchema } from '@shared/schemas/credit'
import type { CreditService } from '../../credit/creditService'
import type { HandlerDefinition } from '../serviceHost'

type Channel = 'customers:set-credit' | 'credit:get-settings' | 'credit:set-settings'

/** Customer credit (M17, Release 1.1). */
export function createCreditHandlers(credit: CreditService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    // A cashier manages customers but needs a manager to approve a credit change.
    'customers:set-credit': {
      access: 'credit.override',
      overridable: true,
      input: customerCreditSchema,
      handle: (input, { actor }) => credit.setCustomerCredit(actor, input)
    },
    'credit:get-settings': {
      access: 'customer.view',
      input: z.void(),
      handle: (_input, { actor }) => credit.getSettings(actor)
    },
    'credit:set-settings': {
      access: 'settings.edit',
      input: creditSettingsSchema,
      handle: (input, { actor }) => credit.setSettings(actor, input)
    }
  }
}
