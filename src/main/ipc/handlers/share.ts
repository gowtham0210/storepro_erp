import { z } from 'zod'
import { messageTemplatesSchema, shareOpenSchema, shareTargetSchema } from '@shared/schemas/share'
import type { ShareService } from '../../share/shareService'
import type { HandlerDefinition } from '../serviceHost'

type Channel = 'share:compose' | 'share:open' | 'share:get-templates' | 'share:set-templates'

/** Sharing documents by WhatsApp or email, and the messages sent with them (Phase D, M33). */
export function createShareHandlers(share: ShareService): {
  [C in Channel]: HandlerDefinition<C>
} {
  return {
    // What can be composed depends on what is shared; the service checks that permission.
    'share:compose': {
      access: 'signed-in',
      input: shareTargetSchema,
      handle: (input, { actor }) => share.compose(actor, input)
    },
    'share:open': {
      access: 'signed-in',
      input: shareOpenSchema,
      handle: (input, { actor }) => share.open(actor, input)
    },
    'share:get-templates': {
      access: 'settings.view',
      input: z.void(),
      handle: (_input, { actor }) => share.getTemplates(actor)
    },
    'share:set-templates': {
      access: 'settings.edit',
      input: messageTemplatesSchema,
      handle: (input, { actor }) => share.setTemplates(actor, input)
    }
  }
}
