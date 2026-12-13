import { generateKeyPairSync } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * Makes the key pair that signs the update feed (latest.yml). The PRIVATE key stays with the
 * developers who release (never on the licence server, never in git). The PUBLIC key goes on the
 * licence server (UPDATE_PUBLIC_KEY) and, in a later step, into StorePro itself.
 */
const file = join(resolve(import.meta.dirname, '..', '..'), '.update-private-key.pem')
if (existsSync(file)) {
  console.error(`${file} already exists. Not overwriting it.`)
  process.exit(1)
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
console.log(`Private key written to ${file}. Back it up somewhere safe; never share or commit it.`)
console.log('\nSet this public key as UPDATE_PUBLIC_KEY on the licence server:\n')
console.log(publicKey.export({ type: 'spki', format: 'pem' }))
