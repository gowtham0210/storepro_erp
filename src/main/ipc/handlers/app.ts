import { z } from 'zod'
import type { AppInfo, StartupStatus } from '@shared/ipc/contract'
import type { UpdateCheck } from '@shared/updates'
import type { HandlerDefinition } from '../serviceHost'

export interface AppHandlerDeps {
  getAppInfo(): AppInfo
  getStartupStatus(): StartupStatus
  checkForUpdates(): Promise<UpdateCheck>
}

export function createAppHandlers(deps: AppHandlerDeps): {
  'app:get-info': HandlerDefinition<'app:get-info'>
  'app:get-startup-status': HandlerDefinition<'app:get-startup-status'>
  'app:check-for-updates': HandlerDefinition<'app:check-for-updates'>
} {
  return {
    'app:get-info': {
      access: 'public',
      input: z.void(),
      handle: () => deps.getAppInfo()
    },
    'app:get-startup-status': {
      access: 'public',
      input: z.void(),
      handle: () => deps.getStartupStatus()
    },
    'app:check-for-updates': {
      access: 'signed-in',
      input: z.void(),
      handle: () => deps.checkForUpdates()
    }
  }
}
