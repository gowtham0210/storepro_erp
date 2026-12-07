import {
  returnReasonActiveSchema,
  returnReasonNameSchema,
  returnReasonUpdateSchema
} from '@shared/schemas/returns'
import { z } from 'zod'
import type { ReturnReasonService } from '../../returns/returnReasonService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'returns:list-reasons'
  | 'returns:create-reason'
  | 'returns:update-reason'
  | 'returns:set-reason-active'

export function createReturnReasonHandlers(reasons: ReturnReasonService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    'returns:list-reasons': {
      access: 'sale.view',
      input: z.void(),
      handle: (_input, { actor }) => reasons.list(actor)
    },
    'returns:create-reason': {
      access: 'settings.edit',
      input: returnReasonNameSchema,
      handle: (input, { actor }) => reasons.create(actor, input)
    },
    'returns:update-reason': {
      access: 'settings.edit',
      input: returnReasonUpdateSchema,
      handle: (input, { actor }) => reasons.rename(actor, input)
    },
    'returns:set-reason-active': {
      access: 'settings.edit',
      input: returnReasonActiveSchema,
      handle: (input, { actor }) => reasons.setActive(actor, input)
    }
  }
}
