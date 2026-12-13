import { createPublicKey } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { hasPublisherName, signatureCheckIsOff } from '../../../scripts/release/releaseLib.ts'
import { UPDATE_FEED_URL, UPDATE_PUBLIC_KEY } from './updateConfig'

const builderYml = readFileSync(new URL('../../../electron-builder.yml', import.meta.url), 'utf8')

describe('Update settings that ship with the app', () => {
  it('has a public key that is either empty (updates off) or a real Ed25519 key', () => {
    if (UPDATE_PUBLIC_KEY === '') return
    const key = createPublicKey(UPDATE_PUBLIC_KEY)
    expect(key.asymmetricKeyType).toBe('ed25519')
    // A private key pasted by mistake would be a disaster: it must never be in the app.
    expect(UPDATE_PUBLIC_KEY).not.toContain('PRIVATE')
  })

  it('looks for updates at the same address electron-builder writes into the app', () => {
    const publishUrl = /^\s*url:\s*(\S+)\s*$/m.exec(builderYml)?.[1]
    expect(publishUrl).toBe(UPDATE_FEED_URL)
    expect(UPDATE_FEED_URL.startsWith('https://')).toBe(true)
  })

  it('never half turns on the check that an update is signed by our Windows certificate', () => {
    // Off needs no name. On needs the certificate's exact name, or the build has nothing to check
    // and every shop would refuse every update. Both together is a mistake too: the name is unused.
    expect(signatureCheckIsOff(builderYml) !== hasPublisherName(builderYml)).toBe(true)
  })
})

describe('Checking the signature setting', () => {
  it('reads both settings from electron-builder.yml text', () => {
    expect(signatureCheckIsOff('win:\n  verifyUpdateCodeSignature: false\n')).toBe(true)
    expect(signatureCheckIsOff('win:\n  verifyUpdateCodeSignature: true\n')).toBe(false)
    expect(signatureCheckIsOff('win:\n  target: nsis\n')).toBe(false)
    expect(hasPublisherName('win:\n  signtoolOptions:\n    publisherName: [Acme]\n')).toBe(true)
    expect(hasPublisherName('# publisherName: not set\nwin: {}\n')).toBe(false)
  })
})
