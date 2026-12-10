import { createPublicKey, createPrivateKey, sign, verify } from 'node:crypto'

/**
 * A licence is a small signed note: `payload.signature`, both base64url. The licence server signs it
 * with a private key that only Deep Web Studio holds; StorePro carries the matching public key and
 * can check the note on the computer, with no internet. A note that was changed by even one
 * character no longer matches its signature.
 */
export interface LicencePayload {
  /** Always 1; room to change the format later. */
  v: 1
  licenceId: string
  /** The computer this licence is for (a hash, see machineCode.ts). */
  machineId: string
  businessName: string
  plan: 'trial' | 'paid'
  modules: string[]
  /** Epoch milliseconds. */
  startsAt: number
  /** Epoch milliseconds; the licence stops working after this moment. */
  expiresAt: number
}

const b64 = (data: Buffer | string): string => Buffer.from(data).toString('base64url')

export function signLicence(payload: LicencePayload, privateKeyPem: string): string {
  const body = b64(JSON.stringify(payload))
  const signature = sign(null, Buffer.from(body), createPrivateKey(privateKeyPem))
  return `${body}.${b64(signature)}`
}

/** The payload when the signature is good and the shape is right; otherwise null. */
export function readLicence(token: string, publicKeyPem: string): LicencePayload | null {
  const parts = token.trim().split('.')
  if (parts.length !== 2) return null
  const [body, signature] = parts as [string, string]
  try {
    const ok = verify(
      null,
      Buffer.from(body),
      createPublicKey(publicKeyPem),
      Buffer.from(signature, 'base64url')
    )
    if (!ok) return null
    const value = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as Partial<LicencePayload>
    if (
      value.v !== 1 ||
      typeof value.licenceId !== 'string' ||
      typeof value.machineId !== 'string' ||
      typeof value.businessName !== 'string' ||
      (value.plan !== 'trial' && value.plan !== 'paid') ||
      !Array.isArray(value.modules) ||
      typeof value.startsAt !== 'number' ||
      typeof value.expiresAt !== 'number'
    ) {
      return null
    }
    return value as LicencePayload
  } catch {
    return null
  }
}
