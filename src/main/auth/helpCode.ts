import { createHash, createPublicKey, verify } from 'node:crypto'
import {
  formatHelpRequest,
  HELP_CODE_VALID_HOURS,
  HELP_REQUEST_LENGTH,
  helpCodeMessage
} from '@shared/helpCode'
import { RECOVERY_KEY_ALPHABET } from '@shared/recoveryKey'

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000

/**
 * Derives the 20-character request code shown when an administrator forgets their password and
 * lost their recovery key. Tying it to `stamp` (their current password hash, or `'none'`) keeps
 * the code identical across retries, hides which accounts exist, and invalidates any issued
 * help code as soon as the password changes.
 */
export function helpRequestFor({
  machineCode,
  username,
  stamp
}: {
  machineCode: string
  username: string
  stamp: string
}): string {
  const digest = createHash('sha256')
    .update(`storepro-help:${machineCode}:${username.trim().toLowerCase()}:${stamp}`)
    .digest()
  let raw = ''
  for (let i = 0; i < HELP_REQUEST_LENGTH; i += 1) {
    raw += RECOVERY_KEY_ALPHABET.charAt(digest.readUInt8(i) % RECOVERY_KEY_ALPHABET.length)
  }
  return formatHelpRequest(raw)
}

/**
 * Verifies a pasted `H1.<expiry>.<signature>` help code against the expected request code and
 * public key at `now`. Ignores white space from chat apps, never throws, and rejects malformed,
 * expired or overly long-lived codes.
 */
export function readHelpCode(
  code: string,
  request: string,
  publicKeyPem: string,
  now: number
): boolean {
  if (!Number.isFinite(now)) return false
  const cleaned = code.replace(/\s+/g, '')
  const parts = cleaned.split('.')
  if (parts.length !== 3) return false
  const [prefix, expiry, signature] = parts
  if (prefix !== 'H1' || !expiry || !signature) return false
  if (!/^[0-9a-z]+$/.test(expiry) || !/^[A-Za-z0-9_-]+$/.test(signature)) return false

  const expiryMinutes = Number.parseInt(expiry, 36)
  if (!Number.isSafeInteger(expiryMinutes) || expiryMinutes.toString(36) !== expiry) return false
  const expiresAtMs = expiryMinutes * MINUTE_MS
  const maxAheadMs = (HELP_CODE_VALID_HOURS + 1) * HOUR_MS
  if (expiresAtMs <= now || expiresAtMs > now + maxAheadMs) return false

  try {
    const signatureBytes = Buffer.from(signature, 'base64url')
    if (signatureBytes.length !== 64) return false
    return verify(
      null,
      Buffer.from(helpCodeMessage(request, expiry), 'utf8'),
      createPublicKey(publicKeyPem),
      signatureBytes
    )
  } catch {
    return false
  }
}
