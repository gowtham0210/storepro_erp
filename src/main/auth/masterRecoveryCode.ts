import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * The developer's own recovery code. An administrator who has no recovery key, or has lost it, can
 * type this code instead of a recovery key on the Forgot password screen. It is the same for every
 * store and is known only to the developer, who gives it out when a shop asks for help.
 *
 * Only a hash of it is kept here, so reading the program does not show the code. It is not
 * secret in the way a password is: anyone with the program and enough time could work it out, so
 * it must not be shared and it can be changed here for a new release. It is never deleted by use.
 */
const MASTER_CODE_HASH = '0cac29e4cd6a987241921ecbfdb60162925e6f421708cfc994e2e15f83067834'

/** What the code is hashed with, so the same text as a password somewhere else gives another hash. */
const SALT = 'storepro-master-recovery:'

/** True when `normalised` (upper case, letters and digits only) is the developer's code. */
export function isMasterRecoveryCode(normalised: string): boolean {
  const given = createHash('sha256')
    .update(SALT + normalised)
    .digest()
  const wanted = Buffer.from(MASTER_CODE_HASH, 'hex')
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}
