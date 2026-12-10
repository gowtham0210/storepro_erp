/**
 * The recovery key (FP-03): 24 characters, written as six groups of four, like `7KQM-2XWD-...`.
 * The alphabet leaves out 0, O, 1, I and L, which look alike on paper, so what is written down can
 * be read back without guessing. 31 characters in 24 places is about 119 bits: it cannot be
 * guessed. This file has no runtime dependencies: the screens use it to tidy what the person
 * types, and the main process uses it to make and check keys.
 */
export const RECOVERY_KEY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const RECOVERY_KEY_LENGTH = 24
export const RECOVERY_KEY_GROUP = 4
/** The developer's own recovery code is 15 letters and digits, so it is allowed beside a 24-character key. */
export const MASTER_RECOVERY_CODE_LENGTH = 15

/** Upper case, letters and digits only: what is compared, so spaces and dashes don't matter. */
export function normaliseRecoveryKey(typed: string): string {
  return typed.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** `ABCD-EFGH-...` from what was typed. Anything past the key's length is cut off. */
export function formatRecoveryKey(typed: string): string {
  const plain = normaliseRecoveryKey(typed).slice(0, RECOVERY_KEY_LENGTH)
  return plain.match(new RegExp(`.{1,${RECOVERY_KEY_GROUP}}`, 'g'))?.join('-') ?? ''
}

/** True when the typed text has the right number of characters to be a key. */
export function looksLikeRecoveryKey(typed: string): boolean {
  return normaliseRecoveryKey(typed).length === RECOVERY_KEY_LENGTH
}
