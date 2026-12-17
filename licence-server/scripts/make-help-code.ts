import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  HELP_CODE_VALID_HOURS,
  HELP_REQUEST_ALPHABET,
  HELP_REQUEST_LENGTH,
  signHelpCode
} from '../src/helpCode.ts'

const raw = process.argv[2] ?? ''
const request = raw.trim().toUpperCase().replace(/[-\s]/g, '')
if (request.length !== HELP_REQUEST_LENGTH) {
  console.error(
    `Usage: node scripts/make-help-code.ts <${HELP_REQUEST_LENGTH}-character request code>`
  )
  process.exit(1)
}
for (const ch of request) {
  if (!HELP_REQUEST_ALPHABET.includes(ch)) {
    console.error(`Invalid character "${ch}" in request code.`)
    process.exit(1)
  }
}

const root = resolve(import.meta.dirname, '..')
const env = process.env
const keyFile = env['LICENCE_PRIVATE_KEY_FILE'] ?? join(root, '.licence-private-key.pem')
const privateKeyPem =
  env['LICENCE_PRIVATE_KEY'] ?? (existsSync(keyFile) ? readFileSync(keyFile, 'utf8') : '')
if (!privateKeyPem) {
  console.error(
    'No signing key. Run `node scripts/generate-keys.ts`, or set LICENCE_PRIVATE_KEY or LICENCE_PRIVATE_KEY_FILE.'
  )
  process.exit(1)
}

const expiresAt = Date.now() + HELP_CODE_VALID_HOURS * 3_600_000
const code = signHelpCode(request, expiresAt, privateKeyPem)
const until = new Date(Math.floor(expiresAt / 60_000) * 60_000)

console.log(code)
console.log(`Works until: ${until.toLocaleString()} (${until.toISOString()})`)
