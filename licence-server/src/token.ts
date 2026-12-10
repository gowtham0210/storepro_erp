import { createPrivateKey, sign } from 'node:crypto'

/**
 * The same note format that StorePro checks (src/main/licence/licenceToken.ts): `payload.signature`,
 * both base64url, signed with Ed25519. A test in src/main/licence checks that the two stay in step.
 */
export interface LicencePayload {
  v: 1
  licenceId: string
  machineId: string
  businessName: string
  plan: 'trial' | 'paid'
  modules: string[]
  startsAt: number
  expiresAt: number
}

export function signLicence(payload: LicencePayload, privateKeyPem: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  const signature = sign(null, Buffer.from(body), createPrivateKey(privateKeyPem))
  return `${body}.${signature.toString('base64url')}`
}
