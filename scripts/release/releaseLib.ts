import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  openAsBlob,
  readFileSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { compareVersions, parseFeed, type FeedFile } from '../../licence-server/src/releases.ts'

/**
 * The steps of "npm run release" that can be tested without building an installer: reading the
 * options, checking what the build made, signing latest.yml with our own key, and uploading the
 * files to the licence server. The command itself is in release.ts.
 */

export interface ReleaseOptions {
  notes: string
  /** Shops older than this must update before they can keep using StorePro. Empty: none. */
  minimum: string
  /** Share of shops (1 to 100) offered this release first. 100 is everyone. */
  rollout: number
  /** Build and check everything, but upload nothing. */
  dryRun: boolean
  /** Use the files already in dist/ (for trying an upload again). */
  skipBuild: boolean
}

export function parseArgs(argv: string[]): ReleaseOptions {
  const options: ReleaseOptions = {
    notes: '',
    minimum: '',
    rollout: 100,
    dryRun: false,
    skipBuild: false
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--skip-build') options.skipBuild = true
    else if (arg === '--notes') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) throw new Error('--notes needs some text.')
      options.notes = value.trim()
      i += 1
    } else if (arg === '--rollout') {
      const value = Number(argv[i + 1])
      if (!Number.isInteger(value) || value < 1 || value > 100) {
        throw new Error('--rollout needs a whole number from 1 to 100, for example 10.')
      }
      options.rollout = value
      i += 1
    } else if (arg === '--minimum') {
      const value = argv[i + 1]
      if (value === undefined || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value)) {
        throw new Error('--minimum needs a version like 1.2.5.')
      }
      options.minimum = value
      i += 1
    } else {
      throw new Error(
        `Unknown option ${arg}. Use --notes "text", --minimum 1.2.5, --rollout 10, --dry-run or --skip-build.`
      )
    }
  }
  return options
}

export function artifactNames(version: string): {
  installer: string
  blockmap: string
  feed: string
  signature: string
} {
  const installer = `StorePro-Setup-${version}-x64.exe`
  return {
    installer,
    blockmap: `${installer}.blockmap`,
    feed: 'latest.yml',
    signature: 'latest.yml.sig'
  }
}

/**
 * Adds `minimumVersion` to latest.yml (before it is signed), so shops older than that are asked to
 * update first. It can never be higher than the version being released, or no shop could satisfy it.
 * Running it again replaces the line instead of adding another.
 */
export function addMinimumVersion(feedFile: string, version: string, minimum: string): void {
  if (!minimum) return
  if (compareVersions(minimum, version) > 0) {
    throw new Error(`--minimum ${minimum} is higher than the version being released (${version}).`)
  }
  const kept = readFileSync(feedFile, 'utf8')
    .split(/\r?\n/)
    .filter((line) => !line.startsWith('minimumVersion:') && line !== '')
  writeFileSync(feedFile, `${[...kept, `minimumVersion: ${minimum}`].join('\n')}\n`)
}

/** Signs the exact bytes of latest.yml. The signature is base64 text. */
export function signFeed(feedBytes: Buffer, privateKeyPem: string): string {
  return sign(null, feedBytes, createPrivateKey(privateKeyPem)).toString('base64')
}

export function verifyFeed(feedBytes: Buffer, signature: string, publicKeyPem: string): boolean {
  try {
    return verify(
      null,
      feedBytes,
      createPublicKey(publicKeyPem),
      Buffer.from(signature.trim(), 'base64')
    )
  } catch {
    return false
  }
}

/** The public half of a private key, as PEM. */
export function publicKeyOf(privateKeyPem: string): string {
  return createPublicKey(createPrivateKey(privateKeyPem)).export({
    type: 'spki',
    format: 'pem'
  }) as string
}

/** The signing key from the environment, or from the key file in the project folder. */
export function loadSigningKey(env: NodeJS.ProcessEnv, root: string): string | undefined {
  const fromEnv = env['UPDATE_SIGNING_KEY']?.replaceAll('\\n', '\n')
  if (fromEnv) return fromEnv
  const file = env['UPDATE_SIGNING_KEY_FILE'] ?? join(root, '.update-private-key.pem')
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
}

/** Checks that the build made the three files and that latest.yml tells the truth about the installer. */
export async function checkArtifacts(dir: string, version: string): Promise<FeedFile> {
  const names = artifactNames(version)
  for (const name of [names.feed, names.installer, names.blockmap]) {
    if (!existsSync(join(dir, name))) {
      throw new Error(
        `${name} was not made in ${dir}. Did the build finish? Is the version ${version}?`
      )
    }
  }
  const feed = parseFeed(readFileSync(join(dir, names.feed), 'utf8'))
  if (feed.version !== version) {
    throw new Error(
      `latest.yml is for version ${feed.version || '(none)'}, but package.json says ${version}.`
    )
  }
  if (feed.path !== names.installer) {
    throw new Error(`latest.yml names ${feed.path}, but the installer is ${names.installer}.`)
  }
  const installer = join(dir, names.installer)
  if (feed.size !== null && statSync(installer).size !== feed.size) {
    throw new Error('The installer size does not match latest.yml.')
  }
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(installer)) hash.update(chunk as Buffer)
  if (hash.digest('base64') !== feed.sha512) {
    throw new Error('The installer does not match the checksum in latest.yml.')
  }
  return feed
}

/** The version shops are offered now, or '' when none. Asks the licence server. */
export async function liveVersion(serverUrl: string, send: typeof fetch): Promise<string> {
  let response: Response
  try {
    response = await send(new URL('/api/updates/latest', serverUrl))
  } catch {
    throw new Error(`Could not reach ${serverUrl}. Check the internet connection.`)
  }
  if (!response.ok)
    throw new Error(`${serverUrl} answered ${response.status} to the version check.`)
  const data = (await response.json()) as { version?: unknown }
  return typeof data.version === 'string' ? data.version : ''
}

/** The release must be higher than what is live, so a shop never moves backwards by mistake. */
export function ensureNewer(version: string, live: string): void {
  if (live && compareVersions(version, live) <= 0) {
    throw new Error(
      `Version ${version} is not higher than ${live}, which is live. Raise "version" in package.json first.`
    )
  }
}

export interface UploadInput {
  serverUrl: string
  adminToken: string
  version: string
  notes: string
  /** Share of shops offered this release first (1 to 100). */
  rolloutPercent?: number
  dir: string
  send: typeof fetch
}

/** Uploads the four files, then asks the server to check them and make the version live. */
export async function uploadRelease(input: UploadInput): Promise<void> {
  const { serverUrl, adminToken, version, dir, send } = input
  const names = artifactNames(version)
  const auth = { authorization: `Bearer ${adminToken}` }
  for (const name of [names.feed, names.signature, names.installer, names.blockmap]) {
    const file = join(dir, name)
    if (!existsSync(file))
      throw new Error(`${name} is missing from ${dir}. Build the release again.`)
    // A file on disk, read as it is sent. (A stream body fails on Node 24 over https: "expected
    // non-null body source". A file body is also safe to send again if the connection restarts.)
    const response = await send(
      new URL(`/admin/releases/${version}/files/${encodeURIComponent(name)}`, serverUrl),
      {
        method: 'PUT',
        headers: auth,
        body: await openAsBlob(file)
      }
    )
    if (!response.ok) throw new Error(await failure(response, `Uploading ${name}`))
  }
  const published = await send(new URL('/admin/releases/publish', serverUrl), {
    method: 'POST',
    headers: { ...auth, 'content-type': 'application/json' },
    body: JSON.stringify({
      version,
      notes: input.notes,
      rolloutPercent: input.rolloutPercent ?? 100
    })
  })
  if (!published.ok) throw new Error(await failure(published, 'Releasing'))
}

async function failure(response: Response, what: string): Promise<string> {
  let message = `status ${response.status}`
  try {
    const data = (await response.json()) as { error?: unknown }
    if (typeof data.error === 'string') message = data.error
  } catch {
    // Not JSON: keep the status.
  }
  return `${what} failed: ${message}`
}

/**
 * True when electron-builder.yml turns off the check that an update is signed by us (Windows
 * certificate). That is right until the certificate exists, and wrong afterwards, so the release
 * command says so every time.
 */
export function signatureCheckIsOff(builderYml: string): boolean {
  return /^\s*verifyUpdateCodeSignature:\s*false\s*$/m.test(builderYml)
}

/** True when a publisher name is set (the certificate's name that shops' StorePro will require). */
export function hasPublisherName(builderYml: string): boolean {
  return /^\s*publisherName:/m.test(builderYml)
}
