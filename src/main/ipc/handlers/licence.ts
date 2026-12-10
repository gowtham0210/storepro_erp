import { z } from 'zod'
import { activateLicenceSchema, applyLicenceCodeSchema } from '@shared/schemas/licence'
import type { LicenceService } from '../../licence/licenceService'
import type { HandlerDefinition } from '../serviceHost'

type LicenceChannel =
  'licence:get-status' | 'licence:activate' | 'licence:apply-code' | 'licence:refresh'

/**
 * The licence channels are public and are the only ones, besides `app:*`, that work before
 * StorePro is activated or after the trial has ended (see the gate in `serviceHost.ts`).
 */
export function createLicenceHandlers(licence: LicenceService): {
  [C in LicenceChannel]: HandlerDefinition<C>
} {
  return {
    'licence:get-status': { access: 'public', input: z.void(), handle: () => licence.status() },
    'licence:activate': {
      access: 'public',
      input: activateLicenceSchema,
      handle: (input) => licence.activate(input)
    },
    'licence:apply-code': {
      access: 'public',
      input: applyLicenceCodeSchema,
      handle: ({ code }) => licence.applyCode(code)
    },
    'licence:refresh': { access: 'public', input: z.void(), handle: () => licence.refresh(true) }
  }
}
