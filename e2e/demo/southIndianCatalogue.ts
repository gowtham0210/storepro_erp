import type { Page } from '@playwright/test'
import type { Invoke } from '../../src/main/demo/invoker'
import { fillCatalogue as fillThrough } from '../../src/main/demo/sampleCatalogue'
import { invokeIpc } from '../fixtures'

/**
 * The South Indian provision store's catalogue now lives in src/main/demo, because the app's own
 * "Try with a sample shop" button uses it too. This fills it in through a signed-in window.
 */
export function fillCatalogue(ui: Page): Promise<string> {
  const invoke = ((channel: string, input?: unknown) => invokeIpc(ui, channel, input)) as Invoke
  return fillThrough(invoke)
}
