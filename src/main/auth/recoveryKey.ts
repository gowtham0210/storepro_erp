import { randomInt } from 'node:crypto'
import { formatRecoveryKey, RECOVERY_KEY_ALPHABET, RECOVERY_KEY_LENGTH } from '@shared/recoveryKey'

/** A new random recovery key, written in groups: `7KQM-2XWD-...`. Uses the system's secure random. */
export function generateRecoveryKey(): string {
  let key = ''
  for (let i = 0; i < RECOVERY_KEY_LENGTH; i += 1) {
    key += RECOVERY_KEY_ALPHABET[randomInt(RECOVERY_KEY_ALPHABET.length)]
  }
  return formatRecoveryKey(key)
}
