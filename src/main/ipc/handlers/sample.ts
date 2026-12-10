import { z } from 'zod'
import type { SampleShopService } from '../../demo/sampleShopService'
import type { HandlerDefinition } from '../serviceHost'

type Channel = 'sample:load' | 'sample:get-status' | 'sample:start-real-shop'

export function createSampleHandlers(sample: SampleShopService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    // First run only: the service refuses once a store exists, so it can never touch a real shop.
    'sample:load': { access: 'public', input: z.void(), handle: () => sample.load() },
    'sample:get-status': {
      access: 'signed-in',
      beforeSetup: true,
      input: z.void(),
      handle: () => sample.status()
    },
    // Only an administrator, and only for a sample shop.
    'sample:start-real-shop': {
      access: 'settings.edit',
      input: z.void(),
      handle: () => {
        sample.startRealShop()
      }
    }
  }
}
