import { generateKeyPairSync } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * Makes the signing key pair. The PRIVATE key stays on the licence server and is never shared or
 * committed. The PUBLIC key goes into src/main/licence/licenceConfig.ts of StorePro. If you make a
 * new pair, every licence signed with the old key stops working.
 */
const file = join(resolve(import.meta.dirname, '..'), '.licence-private-key.pem')
if (existsSync(file)) {
  console.error(`${file} already exists. Not overwriting it.`)
  process.exit(1)
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
console.log(`Private key written to ${file}. Keep it safe and back it up.`)
console.log('\nPut this public key in src/main/licence/licenceConfig.ts:\n')
console.log(publicKey.export({ type: 'spki', format: 'pem' }))
