import {
  serialSettingsQuerySchema,
  setSerialTrackingSchema,
  trackedVariantsSchema
} from '@shared/schemas/electronics'
import type { SerialService } from '../../electronics/serialService'
import type { HandlerDefinition } from '../serviceHost'

type Channel = 'serials:get-settings' | 'serials:set-tracking' | 'serials:tracked-variants'

/** The Electronics module's requests. All are refused while the module is switched off. */
export function createElectronicsHandlers(serials: SerialService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    'serials:get-settings': {
      access: 'product.view',
      module: 'electronics',
      input: serialSettingsQuerySchema,
      handle: ({ productId }, { actor }) => serials.getSettings(actor, productId)
    },
    'serials:tracked-variants': {
      access: 'product.view',
      input: trackedVariantsSchema,
      handle: ({ variantIds }, { actor }) => serials.trackedVariants(actor, variantIds)
    },
    'serials:set-tracking': {
      access: 'product.manage',
      module: 'electronics',
      input: setSerialTrackingSchema,
      handle: (input, { actor }) => serials.setTracking(actor, input)
    }
  }
}
