import { createHash, createPublicKey, verify } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync
} from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import type { DatabaseSync } from 'node:sqlite'

/** A refusal with the status the caller should send. The message is in plain words. */
export class ReleaseError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface ReleaseInfo {
  version: string
  /** Share of shops (1 to 100) that are offered this release. Lower first, then raised to 100. */
  rolloutPercent: number
  notes: string
  releasedAt: number
  paused: boolean
  /** The version the app is told about now. Only one release is live. */
  live: boolean
  files: string[]
}

interface ReleaseRow {
  version: string
  notes: string
  released_at: number
  paused: number
  live: number
  files: string
  rollout_percent: number
}

/** What StorePro needs from the `latest.yml` that electron-builder writes. */
export interface FeedFile {
  version: string
  path: string
  sha512: string
  size: number | null
}

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/
const INSTALLER = /^[A-Za-z0-9._-]{1,120}\.exe$/
const FEED_NAME = 'latest.yml'
/** Our own signature over latest.yml (Ed25519, base64). StorePro checks it before it trusts the feed. */
export const SIGNATURE_NAME = 'latest.yml.sig'
const MAX_NOTES = 2000
/** An installer is about 100 MB; this stops a mistake or an attack from filling the disk. */
const DEFAULT_MAX_BYTES = 600 * 1024 * 1024

const parts = (version: string): number[] => version.split('.').map(Number)

export function compareVersions(a: string, b: string): number {
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < 3; i += 1) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** Reads the few lines of `latest.yml` we check: version, path, sha512 and the installer's size. */
export function parseFeed(text: string): FeedFile {
  const top: Record<string, string> = {}
  const files: Array<Record<string, string>> = []
  const clean = (value: string): string => value.trim().replace(/^['"]|['"]$/g, '')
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
  const path = top['path'] ?? ''
  const entry = files.find((f) => f['url'] === path)
  const size = Number(entry?.['size'])
  return {
    version: top['version'] ?? '',
    path,
    sha512: top['sha512'] ?? '',
    size: Number.isFinite(size) && size > 0 ? size : null
  }
}

function assertPercent(percent: number): void {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    throw new ReleaseError(400, 'The rollout must be a whole number from 1 to 100.')
  }
}

async function sha512Of(file: string): Promise<string> {
  const hash = createHash('sha512')
  await pipeline(createReadStream(file), hash)
  return hash.digest('base64')
}

/**
 * The update feed: installers that Deep Web Studio releases and StorePro downloads. A release is
 * uploaded to an "incoming" folder first, checked, and only then moved to its own folder and made
 * live, so a half-finished upload never becomes the latest version.
 *
 *   <dir>/incoming/<version>/   uploads that are not live
 *   <dir>/stable/<version>/     latest.yml, the installer and its .blockmap
 */
export class ReleaseStore {
  private readonly db: DatabaseSync
  private readonly dir: string
  private readonly now: () => number
  private readonly maxBytes: number
  private readonly updatePublicKeyPem: string

  /**
   * `updatePublicKeyPem`: when given, a release is refused unless its latest.yml carries a good
   * signature from the matching private key, which only the developers hold.
   */
  constructor(
    db: DatabaseSync,
    dir: string,
    now: () => number,
    maxBytes = DEFAULT_MAX_BYTES,
    updatePublicKeyPem = ''
  ) {
    this.updatePublicKeyPem = updatePublicKeyPem
    this.db = db
    this.dir = dir
    this.now = now
    this.maxBytes = maxBytes
    mkdirSync(join(dir, 'incoming'), { recursive: true })
    mkdirSync(join(dir, 'stable'), { recursive: true })
    db.exec(`
      CREATE TABLE IF NOT EXISTS releases (
        version TEXT PRIMARY KEY,
        notes TEXT NOT NULL,
        released_at INTEGER NOT NULL,
        paused INTEGER NOT NULL DEFAULT 0,
        live INTEGER NOT NULL DEFAULT 0,
        files TEXT NOT NULL,
        rollout_percent INTEGER NOT NULL DEFAULT 100
      ) STRICT;
    `)
    // A database made before staged rollout has no such column.
    const columns = db.prepare('PRAGMA table_info(releases)').all() as Array<{ name: string }>
    if (!columns.some((column) => column.name === 'rollout_percent')) {
      db.exec('ALTER TABLE releases ADD COLUMN rollout_percent INTEGER NOT NULL DEFAULT 100')
    }
  }

  private rows(): ReleaseRow[] {
    return this.db.prepare('SELECT * FROM releases').all() as unknown as ReleaseRow[]
  }

  private info(row: ReleaseRow): ReleaseInfo {
    return {
      version: row.version,
      rolloutPercent: row.rollout_percent,
      notes: row.notes,
      releasedAt: row.released_at,
      paused: row.paused === 1,
      live: row.live === 1,
      files: JSON.parse(row.files) as string[]
    }
  }

  list(): ReleaseInfo[] {
    return this.rows()
      .sort((a, b) => compareVersions(b.version, a.version))
      .map((row) => this.info(row))
  }

  /** The release the app is told about, or undefined when nothing is live. */
  latest(): ReleaseInfo | undefined {
    const row = this.rows().find((r) => r.live === 1)
    return row ? this.info(row) : undefined
  }

  /**
   * The release one shop is offered. Every shop has a fixed bucket from 0 to 99 (the app works it
   * out from its own install id; an unknown shop is 100). A release below 100% reaches only the
   * buckets under its percentage; the others are still offered the newest earlier release that
   * they are included in, so a careful rollout never leaves anyone without an update.
   */
  private offered(bucket?: number): ReleaseRow | undefined {
    const rows = this.rows()
    const live = rows.find((r) => r.live === 1)
    if (!live || bucket === undefined) return live
    const included = (row: ReleaseRow): boolean =>
      row.rollout_percent >= 100 || bucket < row.rollout_percent
    if (included(live)) return live
    return rows
      .filter((r) => r.paused === 0 && compareVersions(r.version, live.version) < 0 && included(r))
      .sort((a, b) => compareVersions(b.version, a.version))[0]
  }

  /** What the app is told about for a shop in this bucket (notes, version). */
  latestFor(bucket: number): ReleaseInfo | undefined {
    const row = this.offered(bucket)
    return row ? this.info(row) : undefined
  }

  /** The `latest.yml` that a shop in this bucket is offered (the live release without a bucket). */
  liveFeedPath(bucket?: number): string | undefined {
    const row = this.offered(bucket)
    return row ? join(this.dir, 'stable', row.version, FEED_NAME) : undefined
  }

  /** The signature of that latest.yml, when it was uploaded with one. */
  liveSignaturePath(bucket?: number): string | undefined {
    const row = this.offered(bucket)
    const file = row ? join(this.dir, 'stable', row.version, SIGNATURE_NAME) : undefined
    return file && existsSync(file) ? file : undefined
  }

  /** An installer or blockmap, from any release (an update needs the old version's blockmap too). */
  filePath(name: string): string | undefined {
    if (!/^[A-Za-z0-9._-]{1,130}$/.test(name) || name === FEED_NAME || name === SIGNATURE_NAME)
      return undefined
    for (const row of this.rows()) {
      if ((JSON.parse(row.files) as string[]).includes(name)) {
        const file = join(this.dir, 'stable', row.version, name)
        return existsSync(file) ? file : undefined
      }
    }
    return undefined
  }

  /** Saves one uploaded file into the incoming folder for a version. */
  async stage(
    version: string,
    name: string,
    body: Readable
  ): Promise<{ name: string; size: number }> {
    if (!VERSION.test(version)) throw new ReleaseError(400, 'The version must look like 1.3.0.')
    const allowed =
      name === FEED_NAME ||
      name === SIGNATURE_NAME ||
      INSTALLER.test(name) ||
      INSTALLER.test(name.replace(/\.blockmap$/, ''))
    if (!allowed) {
      throw new ReleaseError(
        400,
        'Upload latest.yml, its .sig file, the .exe installer and its .exe.blockmap file.'
      )
    }
    if (this.rows().some((r) => r.version === version)) {
      throw new ReleaseError(409, `Version ${version} is already released. Use a higher version.`)
    }
    const folder = join(this.dir, 'incoming', version)
    mkdirSync(folder, { recursive: true })
    const partial = join(folder, `${name}.part`)
    let size = 0
    const limit = this.maxBytes
    body.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) body.destroy(new ReleaseError(413, 'That file is too large.'))
    })
    try {
      await pipeline(body, createWriteStream(partial))
    } catch (failure) {
      rmSync(partial, { force: true })
      if (failure instanceof ReleaseError) throw failure
      throw new ReleaseError(400, 'The upload was not finished. Please try again.')
    }
    renameSync(partial, join(folder, name))
    return { name, size }
  }

  /** Checks the uploaded files, moves them to their own folder and makes the version live. */
  async publish(version: string, notes: string, rolloutPercent = 100): Promise<ReleaseInfo> {
    if (!VERSION.test(version)) throw new ReleaseError(400, 'The version must look like 1.3.0.')
    assertPercent(rolloutPercent)
    if (notes.length > MAX_NOTES)
      throw new ReleaseError(400, `The notes are longer than ${MAX_NOTES} letters.`)
    const existing = this.rows()
    if (existing.some((r) => r.version === version)) {
      throw new ReleaseError(409, `Version ${version} is already released.`)
    }
    const newest = existing
      .map((r) => r.version)
      .sort(compareVersions)
      .pop()
    if (newest && compareVersions(version, newest) <= 0) {
      throw new ReleaseError(
        409,
        `Version ${version} is not higher than ${newest}. Use a higher version number.`
      )
    }
    const incoming = join(this.dir, 'incoming', version)
    const feedPath = join(incoming, FEED_NAME)
    if (!existsSync(feedPath)) throw new ReleaseError(400, 'latest.yml has not been uploaded.')
    const feedBytes = readFileSync(feedPath)
    if (this.updatePublicKeyPem) this.checkSignature(incoming, feedBytes)
    const feed = parseFeed(feedBytes.toString('utf8'))
    if (feed.version !== version) {
      throw new ReleaseError(
        400,
        `latest.yml is for version ${feed.version || '(none)'}, not ${version}.`
      )
    }
    if (!INSTALLER.test(feed.path))
      throw new ReleaseError(400, 'latest.yml does not name an .exe installer.')
    const installer = join(incoming, feed.path)
    const blockmap = join(incoming, `${feed.path}.blockmap`)
    if (!existsSync(installer))
      throw new ReleaseError(400, `The installer ${feed.path} has not been uploaded.`)
    if (!existsSync(blockmap))
      throw new ReleaseError(400, `${feed.path}.blockmap has not been uploaded.`)
    if (feed.size !== null && statSync(installer).size !== feed.size) {
      throw new ReleaseError(400, 'The installer size does not match latest.yml. Upload it again.')
    }
    if ((await sha512Of(installer)) !== feed.sha512) {
      throw new ReleaseError(
        400,
        'The installer does not match the checksum in latest.yml. Upload it again.'
      )
    }

    const target = join(this.dir, 'stable', version)
    rmSync(target, { recursive: true, force: true })
    renameSync(incoming, target)
    const files = [feed.path, `${feed.path}.blockmap`]
    const released = this.now()
    this.db.exec('BEGIN')
    try {
      this.db.exec('UPDATE releases SET live = 0')
      this.db
        .prepare(
          'INSERT INTO releases (version, notes, released_at, paused, live, files, rollout_percent) VALUES (?, ?, ?, 0, 1, ?, ?)'
        )
        .run(version, notes, released, JSON.stringify(files), rolloutPercent)
      this.db.exec('COMMIT')
    } catch (failure) {
      this.db.exec('ROLLBACK')
      throw failure
    }
    return {
      version,
      rolloutPercent,
      notes,
      releasedAt: released,
      paused: false,
      live: true,
      files
    }
  }

  private checkSignature(incoming: string, feedBytes: Buffer): void {
    const file = join(incoming, SIGNATURE_NAME)
    if (!existsSync(file)) {
      throw new ReleaseError(
        400,
        `${SIGNATURE_NAME} has not been uploaded. Release with npm run release.`
      )
    }
    const good = ((): boolean => {
      try {
        const signature = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64')
        return verify(null, feedBytes, createPublicKey(this.updatePublicKeyPem), signature)
      } catch {
        return false
      }
    })()
    if (!good) {
      throw new ReleaseError(
        400,
        'The signature of latest.yml is not valid for this server. Was it signed with the right key?'
      )
    }
  }

  /** Changes how many shops are offered a release (for example 10, then 50, then 100). */
  setRollout(version: string, percent: number): void {
    assertPercent(percent)
    if (!this.rows().some((r) => r.version === version)) {
      throw new ReleaseError(404, 'No release with that version.')
    }
    this.db
      .prepare('UPDATE releases SET rollout_percent = ? WHERE version = ?')
      .run(percent, version)
  }

  /** Stops offering a version. If it was live, the newest version that is not paused takes over. */
  setPaused(version: string, paused: boolean): void {
    const row = this.rows().find((r) => r.version === version)
    if (!row) throw new ReleaseError(404, 'No release with that version.')
    this.db.prepare('UPDATE releases SET paused = ? WHERE version = ?').run(paused ? 1 : 0, version)
    if (paused && row.live === 1) {
      this.db.prepare('UPDATE releases SET live = 0 WHERE version = ?').run(version)
      const next = this.rows()
        .filter((r) => r.paused === 0)
        .sort((a, b) => compareVersions(b.version, a.version))[0]
      if (next) this.db.prepare('UPDATE releases SET live = 1 WHERE version = ?').run(next.version)
    }
  }

  /** Makes an older (or any) version the one the app is told about, for going back after a bad release. */
  makeLatest(version: string): void {
    const row = this.rows().find((r) => r.version === version)
    if (!row) throw new ReleaseError(404, 'No release with that version.')
    this.db.exec('UPDATE releases SET live = 0')
    this.db.prepare('UPDATE releases SET live = 1, paused = 0 WHERE version = ?').run(version)
  }
}
