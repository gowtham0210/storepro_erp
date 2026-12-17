import { createPrivateKey, sign } from 'node:crypto'

/**
 * The same one-time help code format StorePro checks (src/main/auth/helpCode.ts):
 * `H1.<expiry>.<signature>`, where `expiry` is epoch minutes in base 36 and `signature` is
 * base64url Ed25519 over `storepro-help-code:v1:<request without dashes>:<expiry>`.
 */
export const HELP_REQUEST_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const HELP_REQUEST_LENGTH = 20
export const HELP_CODE_VALID_HOURS = 24

export function normaliseHelpRequest(typed: string): string {
  return typed.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function isValidHelpRequest(typed: string): boolean {
  const clean = normaliseHelpRequest(typed)
  if (clean.length !== HELP_REQUEST_LENGTH) return false
  for (const ch of clean) {
    if (!HELP_REQUEST_ALPHABET.includes(ch)) return false
  }
  return true
}

export function signHelpCode(request: string, expiresAt: number, privateKeyPem: string): string {
  if (!Number.isFinite(expiresAt) || expiresAt < 0) {
    throw new Error('Invalid expiry timestamp.')
  }
  const expiry = Math.floor(expiresAt / 60_000).toString(36)
  const message = `storepro-help-code:v1:${normaliseHelpRequest(request)}:${expiry}`
  const signature = sign(null, Buffer.from(message, 'utf8'), createPrivateKey(privateKeyPem))
  return `H1.${expiry}.${signature.toString('base64url')}`
}
