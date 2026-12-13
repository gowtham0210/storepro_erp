import { createPublicKey, verify } from 'node:crypto'
import { parseVersion } from '@shared/updates'

const REQUEST_TIMEOUT_MS = 15_000
/** latest.yml is a few hundred bytes; anything much larger is not ours. */
const MAX_FEED_BYTES = 64 * 1024
const MAX_NOTES = 2000

/**
 * - `none`: the server has nothing to offer this shop yet (no release, or a staged rollout that has
 *   not reached it). Not a problem.
 * - `network`: the server could not be reached or did not answer properly (shown softly).
 * - `untrusted`: the update list is not signed by us. Never installed.
 * - `invalid`: the update list is signed but does not make sense.
 */
export type FeedFailure = 'none' | 'network' | 'untrusted' | 'invalid'

export class FeedError extends Error {
  readonly kind: FeedFailure
  constructor(kind: FeedFailure, message: string) {
    super(message)
    this.name = 'FeedError'
    this.kind = kind
  }
}

export interface FeedFile {
  url: string
  sha512: string
  size: number
}

/** What electron-updater needs to know about the new version. */
export interface FeedInfo {
  version: string
  files: FeedFile[]
  path: string
  sha512: string
  releaseDate: string
  /** Oldest version that may keep running (added by `npm run release -- --minimum`), or null. */
  minimumVersion: string | null
}

/** The exact text that was signed, and what it says. Only the text that was checked is ever used. */
export interface VerifiedFeed {
  text: string
  info: FeedInfo
}

const clean = (value: string): string => value.trim().replace(/^['"]|['"]$/g, '')

/** Reads latest.yml as electron-builder writes it. Returns null when it is not in that shape. */
export function parseFeedText(text: string): FeedInfo | null {
  const top: Record<string, string> = {}
  const files: Array<Record<string, string>> = []
  for (const line of text.split(/\r?\n/)) {
    const item = /^\s+-\s+(\w+):\s*(.*)$/.exec(line)
    if (item) {
      files.push({ [item[1] as string]: clean(item[2] ?? '') })
      continue
    }
    const nested = /^\s{2,}(\w+):\s*(.*)$/.exec(line)
    const last = files[files.length - 1]
    if (nested && last) {
      last[nested[1] as string] = clean(nested[2] ?? '')
      continue
    }
    const key = /^(\w+):\s*(.*)$/.exec(line)
    if (key) top[key[1] as string] = clean(key[2] ?? '')
  }
  const version = top['version'] ?? ''
  if (!parseVersion(version)) return null
  const list: FeedFile[] = []
  for (const file of files) {
    const size = Number(file['size'])
    // Only a plain installer name on our own server: never a path or a link to somewhere else.
    if (!/^[A-Za-z0-9._-]{1,120}\.exe$/.test(file['url'] ?? '')) return null
    if (!file['sha512'] || !Number.isFinite(size) || size <= 0) return null
    list.push({ url: file['url'] as string, sha512: file['sha512'], size })
  }
  const first = list[0]
  if (!first) return null
  return {
    version,
    files: list,
    path: top['path'] ?? first.url,
    sha512: top['sha512'] ?? first.sha512,
    releaseDate: top['releaseDate'] ?? '',
    minimumVersion: parseVersion(top['minimumVersion'] ?? '')
      ? (top['minimumVersion'] ?? null)
      : null
  }
}

async function getBytes(send: typeof fetch, url: URL, maxBytes: number): Promise<Buffer> {
  let response: Response
  try {
    response = await send(url, {
      method: 'GET',
      headers: { 'cache-control': 'no-cache' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
  } catch {
    throw new FeedError('network', 'Could not reach the update server.')
  }
  if (response.status === 404) {
    throw new FeedError('none', 'No update is offered to this shop yet.')
  }
  if (!response.ok) throw new FeedError('network', `The update server answered ${response.status}.`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length > maxBytes) throw new FeedError('invalid', 'The update list is too large.')
  return bytes
}

/**
 * Downloads latest.yml and its signature, and returns the text only when the signature is good.
 * The checked text is what the updater then uses, so the server cannot answer the updater with a
 * different list from the one that was checked.
 */
export async function fetchVerifiedFeed(input: {
  feedUrl: string
  publicKeyPem: string
  /** This shop's rollout bucket (0 to 99), so a staged release reaches it only when its turn comes. */
  bucket: number
  send: typeof fetch
}): Promise<VerifiedFeed> {
  const base = input.feedUrl.endsWith('/') ? input.feedUrl : `${input.feedUrl}/`
  if (!base.startsWith('https://') && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(base)) {
    throw new FeedError('invalid', 'The update address must start with https://.')
  }
  const at = (name: string): URL => {
    const url = new URL(name, base)
    url.searchParams.set('b', String(input.bucket))
    return url
  }
  const feed = await getBytes(input.send, at('latest.yml'), MAX_FEED_BYTES)
  const signature = await getBytes(input.send, at('latest.yml.sig'), 1024).catch(
    (failure: unknown) => {
      // An update list with no signature is never trusted, whatever the reason it is missing.
      if (failure instanceof FeedError && (failure.kind === 'network' || failure.kind === 'none')) {
        throw new FeedError('untrusted', 'The update list has no signature, so it was not used.')
      }
      throw failure
    }
  )
  const good = ((): boolean => {
    try {
      return verify(
        null,
        feed,
        createPublicKey(input.publicKeyPem),
        Buffer.from(signature.toString('utf8').trim(), 'base64')
      )
    } catch {
      return false
    }
  })()
  if (!good) {
    throw new FeedError(
      'untrusted',
      'The update list is not signed by StorePro, so it was not used.'
    )
  }
  const text = feed.toString('utf8')
  const info = parseFeedText(text)
  if (!info) throw new FeedError('invalid', 'The update list could not be read.')
  return { text, info }
}

/**
 * What is new, in plain words, from the server's own page. It is only shown (never run), and only
 * when it is for the version that was checked.
 */
export async function fetchNotes(input: {
  serverUrl: string
  version: string
  bucket: number
  send: typeof fetch
}): Promise<string> {
  try {
    const url = new URL('/api/updates/latest', input.serverUrl)
    url.searchParams.set('b', String(input.bucket))
    const bytes = await getBytes(input.send, url, 16 * 1024)
    const data = JSON.parse(bytes.toString('utf8')) as { version?: unknown; notes?: unknown }
    if (data.version !== input.version || typeof data.notes !== 'string') return ''
    return data.notes.trim().slice(0, MAX_NOTES)
  } catch {
    return ''
  }
}
