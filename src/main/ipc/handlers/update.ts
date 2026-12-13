import { z } from 'zod'
import type { BackupService } from '../../backup/backupService'
import type { UpdateService } from '../../updates/updateService'
import type { HandlerDefinition } from '../serviceHost'

type UpdateChannel = 'update:get-status' | 'update:check' | 'update:download' | 'update:install'

/**
 * Anyone signed in can see and check for updates. Downloading and installing change the program
 * for the whole shop, so they need `settings.edit` (an administrator).
 */
export function createUpdateHandlers(
  updates: UpdateService,
  backups: BackupService
): { [C in UpdateChannel]: HandlerDefinition<C> } {
  return {
    'update:get-status': { access: 'signed-in', input: z.void(), handle: () => updates.status() },
    'update:check': { access: 'signed-in', input: z.void(), handle: () => updates.check() },
    'update:download': {
      access: 'settings.edit',
      input: z.void(),
      handle: () => updates.download()
    },
    'update:install': {
      access: 'settings.edit',
      input: z.object({ withoutBackup: z.boolean() }),
      // The safety copy is made as the person who asked, so it is in the audit trail as theirs.
      handle: (input, { actor }) =>
        updates.install(input, () => {
          backups.createBackup(actor)
        })
    }
  }
}
