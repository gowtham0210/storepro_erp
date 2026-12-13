import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLicenceApp } from '../../../licence-server/src/app.ts'
import { parseRange, sendFile } from '../../../licence-server/src/range.ts'
import {
  compareVersions,
  parseFeed,
  ReleaseStore,
  type ReleaseError
} from '../../../licence-server/src/releases.ts'

/** The files electron-builder writes for one release, made up for the test. */
function release(version: string, bytes = Buffer.from(`installer ${version} `.repeat(500))) {
  const installer = `StorePro-Setup-${version}-x64.exe`
  const sha512 = createHash('sha512').update(bytes).digest('base64')
  const feed = [
    `version: ${version}`,
    'files:',
    `  - url: ${installer}`,
    `    sha512: ${sha512}`,
    `    size: ${bytes.length}`,
    `path: ${installer}`,
    `sha512: ${sha512}`,
    "releaseDate: '2026-12-13T06:00:00.000Z'",
    ''
  ].join('\n')
  return { installer, bytes, feed, sha512 }
}

describe('Update feed on the licence server', () => {
  let dir: string
  let db: DatabaseSync
  let store: ReleaseStore
  let clock: number

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'storepro-feed-'))
    db = new DatabaseSync(':memory:')
    clock = Date.UTC(2026, 11, 13)
    store = new ReleaseStore(db, dir, () => clock, 100_000)
  })
  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  async function upload(
    version: string,
    over: Partial<{ feed: string; bytes: Buffer; skip: 'blockmap' | 'installer' | 'feed' }> = {}
  ): Promise<ReturnType<typeof release>> {
    const r = release(version)
    const files: Array<[string, Buffer | string]> = [
      ['latest.yml', over.feed ?? r.feed],
      [r.installer, over.bytes ?? r.bytes],
      [`${r.installer}.blockmap`, 'blockmap']
    ]
    for (const [name, content] of files) {
      if (over.skip === 'blockmap' && name.endsWith('.blockmap')) continue
      if (over.skip === 'installer' && name.endsWith('.exe')) continue
      if (over.skip === 'feed' && name === 'latest.yml') continue
      await store.stage(version, name, Readable.from([Buffer.from(content)]))
    }
    return r
  }

  describe('reading latest.yml', () => {
    it('reads the version, installer, checksum and size', () => {
      const r = release('1.3.0')
      expect(parseFeed(r.feed)).toEqual({
        version: '1.3.0',
        path: r.installer,
        sha512: r.sha512,
        size: r.bytes.length
      })
    })

    it('compares versions as numbers', () => {
      expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0)
      expect(compareVersions('1.2.2', '1.2.2')).toBe(0)
      expect(compareVersions('1.2.1', '1.2.2')).toBeLessThan(0)
    })
  })

  describe('publishing', () => {
    it('makes a checked release live and serves latest.yml exactly as built', async () => {
      const r = await upload('1.3.0')
      const published = await store.publish('1.3.0', 'Faster billing.')
      expect(published).toMatchObject({ version: '1.3.0', live: true, paused: false })
      expect(store.latest()?.notes).toBe('Faster billing.')
      expect(readFileSync(store.liveFeedPath()!, 'utf8')).toBe(r.feed)
      expect(readFileSync(store.filePath(r.installer)!).equals(r.bytes)).toBe(true)
      expect(store.filePath(`${r.installer}.blockmap`)).toBeTruthy()
    })

    it('refuses an installer that does not match the checksum, and nothing goes live', async () => {
      await upload('1.3.0', { bytes: Buffer.from('a different file of the same kind') })
      await expect(store.publish('1.3.0', '')).rejects.toThrow(/does not match/)
      expect(store.latest()).toBeUndefined()
      expect(store.liveFeedPath()).toBeUndefined()
    })

    it('refuses when a file is missing or latest.yml is for another version', async () => {
      await upload('1.3.0', { skip: 'blockmap' })
      await expect(store.publish('1.3.0', '')).rejects.toThrow(/blockmap/)
      await upload('1.4.0', { skip: 'installer' })
      await expect(store.publish('1.4.0', '')).rejects.toThrow(/installer/)
      await upload('1.5.0', { skip: 'feed' })
      await expect(store.publish('1.5.0', '')).rejects.toThrow(/latest.yml/)
      await upload('1.6.0', { feed: release('1.7.0').feed })
      await expect(store.publish('1.6.0', '')).rejects.toThrow(/not 1.6.0/)
    })

    it('refuses a version that is not higher, or already released', async () => {
      await upload('1.3.0')
      await store.publish('1.3.0', '')
      await expect(store.stage('1.3.0', 'latest.yml', Readable.from(['x']))).rejects.toMatchObject({
        status: 409
      })
      await upload('1.2.5')
      await expect(store.publish('1.2.5', '')).rejects.toThrow(/not higher/)
    })

    it('refuses wrong names, wrong versions and files that are too large', async () => {
      const bad = async (version: string, name: string, size = 10): Promise<ReleaseError> => {
        const failure = await store
          .stage(version, name, Readable.from([Buffer.alloc(size)]))
          .catch((e: unknown) => e)
        return failure as ReleaseError
      }
      expect((await bad('1.3.0', '../evil.exe')).status).toBe(400)
      expect((await bad('1.3.0', 'notes.txt')).status).toBe(400)
      expect((await bad('../1.3', 'latest.yml')).status).toBe(400)
      expect((await bad('1.3.0', 'big.exe', 200_000)).status).toBe(413)
      // No half-written file is left behind to be published later.
      await expect(store.publish('1.3.0', '')).rejects.toThrow(/latest.yml/)
    })

    it('does not serve latest.yml or odd names as a plain file', async () => {
      await upload('1.3.0')
      await store.publish('1.3.0', '')
      expect(store.filePath('latest.yml')).toBeUndefined()
      expect(store.filePath('../../etc/passwd')).toBeUndefined()
      expect(store.filePath('Missing.exe')).toBeUndefined()
    })
  })

  describe('pause and going back', () => {
    beforeEach(async () => {
      await upload('1.3.0')
      await store.publish('1.3.0', 'one')
      await upload('1.4.0')
      await store.publish('1.4.0', 'two')
    })

    it('offers only the newest release at first', () => {
      expect(store.list().map((r) => [r.version, r.live])).toEqual([
        ['1.4.0', true],
        ['1.3.0', false]
      ])
    })

    it('pausing the live release offers the one before it', () => {
      store.setPaused('1.4.0', true)
      expect(store.latest()?.version).toBe('1.3.0')
      store.setPaused('1.3.0', true)
      expect(store.latest()).toBeUndefined()
    })

    it('make latest goes back to an older version and clears its pause', () => {
      store.setPaused('1.3.0', true)
      store.makeLatest('1.3.0')
      expect(store.latest()).toMatchObject({ version: '1.3.0', paused: false })
      expect(() => store.makeLatest('9.9.9')).toThrow(/No release/)
    })

    it('keeps old installers downloadable for the update that needs their blockmap', () => {
      store.makeLatest('1.3.0')
      expect(store.filePath('StorePro-Setup-1.4.0-x64.exe.blockmap')).toBeTruthy()
    })
  })

  describe('staged rollout', () => {
    beforeEach(async () => {
      await upload('1.3.0')
      await store.publish('1.3.0', 'full')
      await upload('1.4.0')
      await store.publish('1.4.0', 'careful', 10)
    })
    const offered = (bucket?: number): string | undefined => store.latestFor(bucket ?? 100)?.version

    it('offers a 10% release only to the first ten buckets, the earlier one to the rest', () => {
      expect(offered(0)).toBe('1.4.0')
      expect(offered(9)).toBe('1.4.0')
      expect(offered(10)).toBe('1.3.0')
      expect(offered(99)).toBe('1.3.0')
      // A shop the server cannot place (bucket 100) is never in a partial rollout.
      expect(offered(100)).toBe('1.3.0')
    })

    it('serves the matching latest.yml and signature for each shop', () => {
      expect(store.liveFeedPath(5)).toContain('1.4.0')
      expect(store.liveFeedPath(50)).toContain('1.3.0')
      expect(store.liveFeedPath()).toContain('1.4.0')
      expect(store.liveSignaturePath(50)).toBeUndefined() // these test releases carry no signature
    })

    it('reaches everyone once the rollout is raised to 100', () => {
      store.setRollout('1.4.0', 100)
      expect(offered(99)).toBe('1.4.0')
      expect(offered(100)).toBe('1.4.0')
      expect(store.list()[0]?.rolloutPercent).toBe(100)
    })

    it('offers nothing to a shop when no earlier release includes it', async () => {
      await upload('1.5.0')
      await store.publish('1.5.0', 'tiny', 1)
      store.setRollout('1.3.0', 5)
      store.setRollout('1.4.0', 5)
      expect(offered(50)).toBeUndefined()
      expect(store.liveFeedPath(50)).toBeUndefined()
      expect(offered(0)).toBe('1.5.0')
    })

    it('skips a paused release for the shops it does not reach', () => {
      store.setPaused('1.3.0', true)
      expect(offered(50)).toBeUndefined()
      expect(offered(3)).toBe('1.4.0')
    })

    it('refuses a rollout that is not a whole number from 1 to 100', async () => {
      for (const bad of [0, 101, 2.5, Number.NaN, -1]) {
        expect(() => store.setRollout('1.4.0', bad)).toThrow(/whole number from 1 to 100/)
        await upload('1.9.0')
        await expect(store.publish('1.9.0', '', bad)).rejects.toThrow(/whole number/)
      }
      expect(() => store.setRollout('9.9.9', 50)).toThrow(/No release/)
    })

    it('adds the rollout column to a database made before staged rollout', () => {
      const old = new DatabaseSync(':memory:')
      old.exec(
        'CREATE TABLE releases (version TEXT PRIMARY KEY, notes TEXT NOT NULL, released_at INTEGER NOT NULL, paused INTEGER NOT NULL DEFAULT 0, live INTEGER NOT NULL DEFAULT 0, files TEXT NOT NULL) STRICT'
      )
      old.exec("INSERT INTO releases VALUES ('1.0.0', 'x', 1, 0, 1, '[]')")
      const migrated = new ReleaseStore(old, mkdtempSync(join(tmpdir(), 'storepro-old-')), () => 1)
      expect(migrated.list()[0]?.rolloutPercent).toBe(100)
      old.close()
    })
  })

  describe('through the licence app', () => {
    const admin = 'Bearer secret-token'
    const make = () =>
      createLicenceApp({
        databasePath: ':memory:',
        privateKeyPem: '',
        adminToken: 'secret-token',
        releasesDir: join(dir, 'app')
      })

    it('needs the admin token, and shows nothing live before a release', async () => {
      const app = make()
      const request = { method: 'GET', path: '/admin/releases', body: {}, ip: '1.1.1.1' }
      expect((await app.handleAsync(request)).status).toBe(401)
      expect((await app.handleAsync({ ...request, authorization: admin })).body).toEqual({
        releases: []
      })
      expect(app.handle({ ...request, path: '/api/updates/latest', bucket: 3 }).body).toEqual({
        version: '',
        notes: '',
        releasedAt: null
      })
      app.close()
    })

    it('publishes, tells shops the notes, pauses and returns plain-words errors', async () => {
      const app = make()
      const r = release('1.3.0')
      for (const [name, content] of [
        ['latest.yml', r.feed],
        [r.installer, r.bytes],
        [`${r.installer}.blockmap`, 'map']
      ] as const) {
        await app.releases!.stage('1.3.0', name, Readable.from([Buffer.from(content)]))
      }
      const call = (path: string, body: unknown) =>
        app.handleAsync({ method: 'POST', path, body, ip: '1.1.1.1', authorization: admin })
      const bad = await call('/admin/releases/publish', { version: '1.3.1', notes: '' })
      expect(bad.status).toBe(400)
      expect((bad.body as { error: string }).error).toMatch(/latest.yml/)

      expect(
        (await call('/admin/releases/publish', { version: '1.3.0', notes: 'New' })).status
      ).toBe(200)
      const latest = app.handle({ method: 'GET', path: '/api/updates/latest', body: {}, ip: 'x' })
      expect(latest.body).toMatchObject({ version: '1.3.0', notes: 'New' })

      await call('/admin/releases/pause', { version: '1.3.0', paused: true })
      expect(
        app.handle({ method: 'GET', path: '/api/updates/latest', body: {}, ip: 'x' }).body
      ).toMatchObject({
        version: ''
      })
      app.close()
    })

    it('says the feed is off when no folder was given', async () => {
      const app = createLicenceApp({
        databasePath: ':memory:',
        privateKeyPem: '',
        adminToken: 'secret-token'
      })
      const reply = await app.handleAsync({
        method: 'GET',
        path: '/admin/releases',
        body: {},
        ip: 'x',
        authorization: admin
      })
      expect(reply.status).toBe(404)
      app.close()
    })
  })
})

describe('Licence server files', () => {
  it('load on plain Node, which the server runs on (no shorthand that needs a build step)', () => {
    for (const file of ['app', 'releases', 'range']) {
      const url = new URL(`../../../licence-server/src/${file}.ts`, import.meta.url).href
      expect(() =>
        execFileSync(
          process.execPath,
          [
            '--disable-warning=ExperimentalWarning',
            '--input-type=module',
            '-e',
            `await import(${JSON.stringify(url)})`
          ],
          { stdio: 'pipe' }
        )
      ).not.toThrow()
    }
  })
})

describe('Partial downloads (Range)', () => {
  it('reads the part that was asked for', () => {
    expect(parseRange(undefined, 100)).toBeUndefined()
    expect(parseRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 })
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 })
  })

  it('refuses a part outside the file, and ignores what it does not support', () => {
    expect(parseRange('bytes=100-', 100)).toBe('invalid')
    expect(parseRange('bytes=9-2', 100)).toBe('invalid')
    expect(parseRange('bytes=-0', 100)).toBe('invalid')
    expect(parseRange('bytes=0-5,10-20', 100)).toBeUndefined()
    expect(parseRange('items=0-5', 100)).toBeUndefined()
    expect(parseRange('bytes=-', 100)).toBeUndefined()
  })

  describe('sending a file', () => {
    let server: Server
    let base: string
    const content = Buffer.from('0123456789'.repeat(10))

    beforeEach(async () => {
      const dir = mkdtempSync(join(tmpdir(), 'storepro-range-'))
      const file = join(dir, 'a.bin')
      writeFileSync(file, content)
      server = createServer((req, res) =>
        sendFile(req, res, file, { 'content-type': 'application/octet-stream' })
      )
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    })
    afterEach(() => {
      server.close()
    })

    it('sends the whole file, a part, or an error for a bad part', async () => {
      const whole = await fetch(base)
      expect(whole.status).toBe(200)
      expect(whole.headers.get('accept-ranges')).toBe('bytes')
      expect(Buffer.from(await whole.arrayBuffer()).equals(content)).toBe(true)

      const part = await fetch(base, { headers: { range: 'bytes=10-19' } })
      expect(part.status).toBe(206)
      expect(part.headers.get('content-range')).toBe('bytes 10-19/100')
      expect(Buffer.from(await part.arrayBuffer()).toString()).toBe('0123456789')

      const bad = await fetch(base, { headers: { range: 'bytes=500-' } })
      expect(bad.status).toBe(416)
      expect(bad.headers.get('content-range')).toBe('bytes */100')
    })

    it('answers HEAD with the size and no body', async () => {
      const head = await fetch(base, { method: 'HEAD' })
      expect(head.status).toBe(200)
      expect(head.headers.get('content-length')).toBe('100')
      expect((await head.text()).length).toBe(0)
    })
  })
})
