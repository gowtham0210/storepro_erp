/**
 * One-time help code for an administrator who lost both their password and recovery key.
 *
 * The computer shows a 20-character request code (five groups of four) built from the machine
 * code, username and the administrator's current password hash. Deep Web Studio signs that
 * request code with the licence private key to produce `H1.<expiry>.<signature>`, valid for
 * 24 hours and only until the password changes. This file has no runtime dependencies.
 */
export const HELP_REQUEST_LENGTH = 20
export const HELP_REQUEST_GROUP = 4
export const HELP_CODE_VALID_HOURS = 24

/** Upper case, letters and digits only: strips spaces and dashes from a request code. */
export function normaliseHelpRequest(typed: string): string {
  return typed.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** `ABCD-EFGH-...` from a request code. Anything past 20 characters is cut off. */
export function formatHelpRequest(typed: string): string {
  const plain = normaliseHelpRequest(typed).slice(0, HELP_REQUEST_LENGTH)
  return plain.match(new RegExp(`.{1,${HELP_REQUEST_GROUP}}`, 'g'))?.join('-') ?? ''
}

/** The exact text signed by the licence key and checked by the app. */
export function helpCodeMessage(request: string, expiry: string): string {
  return `storepro-help-code:v1:${normaliseHelpRequest(request)}:${expiry}`
}
