import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { LICENCE_SERVER_URL } from '../../src/main/licence/licenceConfig.ts'
import {
  addMinimumVersion,
  artifactNames,
  checkArtifacts,
  ensureNewer,
  liveVersion,
  loadSigningKey,
  parseArgs,
  signatureCheckIsOff,
  publicKeyOf,
  signFeed,
  uploadRelease,
  verifyFeed
} from './releaseLib.ts'

/**
 * npm run release -- --notes "What is new" [--minimum 1.2.5] [--rollout 10]
 *
 * Builds the signed installer, signs latest.yml with our update key, uploads the files to the
 * licence server and makes the version live. Nothing is uploaded unless every check passes.
 * Use --dry-run to do everything except the upload.
 */
const root = resolve(import.meta.dirname, '..', '..')
const run = (command: string, args: string[]): string =>
  execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const show = (command: string, args: string[]): void => {
  execFileSync(command, args, { cwd: root, stdio: 'inherit' })
}
const step = (text: string): void => console.log(`\n==> ${text}`)

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const env = process.env
  const serverUrl = env['STOREPRO_LICENCE_URL'] ?? LICENCE_SERVER_URL
  const version = (
    JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
  ).version
  const adminToken = env['STOREPRO_ADMIN_TOKEN'] ?? ''
  const names = artifactNames(version)
  const dist = join(root, 'dist')

  step(
    `Releasing StorePro ${version} to ${serverUrl}${options.dryRun ? ' (dry run: nothing is uploaded)' : ''}`
  )
  if (!options.dryRun && !adminToken) {
    throw new Error('Set STOREPRO_ADMIN_TOKEN to the licence server admin token.')
  }
  const signingKey = loadSigningKey(env, root)
  if (!signingKey) {
    throw new Error('No update signing key. Run "npm run update-keys" once, and back the key up.')
  }

  step('Checking the code is ready')
  if (run('git', ['status', '--porcelain']).trim() !== '') {
    const message =
      'There are changes that are not committed. Commit them first, so the release matches the code in git.'
    // A dry run uploads nothing, so it may be used to try things on uncommitted work.
    if (!options.dryRun) throw new Error(message)
    console.log(`Note: ${message}`)
  }
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
  if (branch !== 'main' && !options.dryRun) {
    throw new Error(`You are on "${branch}". Release from main.`)
  }
  if (!options.dryRun) ensureNewer(version, await liveVersion(serverUrl, fetch))

  if (!options.skipBuild) {
    step('Running the tests')
    show('npm', ['test'])
    step('Building and signing the installer (npm run dist:win)')
    show('npm', ['run', 'dist:win'])
  }

  if (signatureCheckIsOff(readFileSync(join(root, 'electron-builder.yml'), 'utf8'))) {
    console.log(
      '\nNote: shops will NOT check that this installer carries our Windows signature\n' +
        '(verifyUpdateCodeSignature is false in electron-builder.yml). Turn it on once the\n' +
        'certificate exists: see docs/windows-signing.md, "Turning on the update signature check".'
    )
  }

  step('Checking what the build made')
  await checkArtifacts(dist, version)

  if (options.minimum) {
    step(`Shops older than ${options.minimum} will be asked to update first`)
    addMinimumVersion(join(dist, names.feed), version, options.minimum)
  }

  step('Signing latest.yml with the update key')
  const feedBytes = readFileSync(join(dist, names.feed))
  const signature = signFeed(feedBytes, signingKey)
  if (!verifyFeed(feedBytes, signature, publicKeyOf(signingKey)))
    throw new Error('The signature did not verify.')
  writeFileSync(join(dist, names.signature), `${signature}\n`)

  if (options.dryRun) {
    console.log(`\nDry run finished. These are ready in dist/: ${Object.values(names).join(', ')}`)
    return
  }
  step('Uploading')
  await uploadRelease({
    serverUrl,
    adminToken,
    version,
    notes: options.notes,
    dir: dist,
    send: fetch
  })
  console.log(
    options.rollout < 100
      ? `\nStorePro ${version} is live for ${options.rollout}% of shops. Raise it in /admin (App updates) when it looks good.`
      : `\nStorePro ${version} is live. Shops will be offered it.`
  )
}

main().catch((failure: unknown) => {
  console.error(
    `\nRelease stopped: ${failure instanceof Error ? failure.message : String(failure)}`
  )
  process.exit(1)
})
