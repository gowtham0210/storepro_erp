import { z } from 'zod'
import {
  createRecoveryKeySchema,
  credentialsSchema,
  enteredPassword,
  helpCodeResetSchema,
  helpRequestSchema,
  overrideRequestSchema,
  passwordChangeSchema,
  recoveryKeyResetSchema
} from '@shared/schemas/users'
import type { AuthService } from '../../auth/authService'
import type { HandlerDefinition } from '../serviceHost'

type Channel =
  | 'auth:get-state'
  | 'auth:sign-in'
  | 'auth:sign-out'
  | 'auth:lock'
  | 'auth:unlock'
  | 'auth:change-password'
  | 'auth:approve-override'
  | 'auth:reset-with-recovery-key'
  | 'auth:get-help-request'
  | 'auth:reset-with-help-code'
  | 'auth:get-recovery-key-status'
  | 'auth:create-recovery-key'

/**
 * The session channels are public: they are how a session starts. Each one
 * checks the state it needs itself (no users yet, a locked session, ...).
 */
export function createAuthHandlers(auth: AuthService): { [C in Channel]: HandlerDefinition<C> } {
  return {
    'auth:get-state': { access: 'public', input: z.void(), handle: () => auth.getState() },
    'auth:sign-in': {
      access: 'public',
      input: credentialsSchema,
      handle: (input) => auth.signIn(input)
    },
    'auth:sign-out': { access: 'public', input: z.void(), handle: () => auth.signOut() },
    'auth:lock': { access: 'public', input: z.void(), handle: () => auth.lock() },
    'auth:unlock': {
      access: 'public',
      input: z.object({ password: enteredPassword }),
      handle: ({ password }) => auth.unlock(password)
    },
    'auth:change-password': {
      access: 'password-change',
      beforeSetup: true,
      input: passwordChangeSchema,
      handle: (input) => auth.changePassword(input)
    },
    'auth:approve-override': {
      access: 'signed-in',
      input: overrideRequestSchema,
      handle: (input, { actor }) => auth.approveOverride(actor, input)
    },
    // Public: the person who forgot their password can't be signed in. The key, the throttle
    // and the audit log are what protect it (FP-03).
    'auth:reset-with-recovery-key': {
      access: 'public',
      input: recoveryKeyResetSchema,
      handle: (input) => auth.resetWithRecoveryKey(input)
    },
    'auth:get-help-request': {
      access: 'public',
      input: helpRequestSchema,
      handle: (input) => auth.getHelpRequest(input)
    },
    'auth:reset-with-help-code': {
      access: 'public',
      input: helpCodeResetSchema,
      handle: (input) => auth.resetWithHelpCode(input)
    },
    'auth:get-recovery-key-status': {
      access: 'signed-in',
      input: z.void(),
      handle: () => auth.getRecoveryKeyStatus()
    },
    'auth:create-recovery-key': {
      access: 'signed-in',
      input: createRecoveryKeySchema,
      handle: ({ currentPassword }) => auth.createRecoveryKey(currentPassword)
    }
  }
}
