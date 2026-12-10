import type { IpcArgs, IpcChannel, IpcOutput } from '@shared/ipc/contract'
import type { Actor } from '../auth/access'
import type { HandlerDefinition, HandlerMap } from '../ipc/serviceHost'

/** Calls a channel and returns its result, or throws the error the handler threw. */
export type Invoke = <C extends IpcChannel>(
  channel: C,
  ...args: IpcArgs<C>
) => Promise<IpcOutput<C>>

/**
 * Calls the real handlers from inside the main process, as `actor`, so the sample shop is filled
 * in through exactly the code the screens use: the same checks, the same audit entries, the same
 * stock and ledger rules. The input is validated like any request. Only the sender and the
 * permission checks are skipped, because the caller is StorePro itself.
 */
export function createInvoker(handlers: HandlerMap, actor: Actor): Invoke {
  return async (channel, ...args) => {
    const handler = handlers[channel] as HandlerDefinition<IpcChannel>
    const parsed = handler.input.parse(args[0])
    const context = { webContentsId: 0 }
    const result =
      handler.access === 'public'
        ? await handler.handle(parsed, context)
        : await handler.handle(parsed, { ...context, actor })
    return result as IpcOutput<typeof channel>
  }
}
