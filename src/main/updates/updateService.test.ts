import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { UPDATE_BACKUP_FAILED, type UpdateStatus } from '@shared/updates'
import type { AppError } from '@shared/ipc/errors'
import { createLicenceApp } from '../../../licence-server/src/app.ts'
import { Readable } from 'node:stream'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchNotes, fetchVerifiedFeed, parseFeedText } from './feedCheck'
import { UpdateService, type UpdateDeps, type UpdaterPort } from './updateService'

const keys = generateKeyPairSync('ed25519')
const PUBLIC = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string
const OTHER = generateKeyPairSync('ed25519').publicKey.export({
  type: 'spki',
  format: 'pem'
}) as string
const FEED_URL = 'https://licence.example.com/updates/stable'
const SERVER = 'https://licence.example.com'

const feedText = (
  version: string,
  installer = `StorePro-Setup-${version}-x64.exe`,
  minimum = ''
): string => {
  const sha512 = createHash('sha512').update(version).digest('base64')
  return `version: ${version}\nfiles:\n  - url: ${installer}\n    sha512: ${sha512}\n    size: 1234\npath: ${installer}\nsha512: ${sha512}\nreleaseDate: '2026-12-13T00:00:00.000Z'\n${minimum ? `minimumVersion: ${minimum}\n` : ''}`
}
const signed = (text: string): string =>
  sign(null, Buffer.from(text), keys.privateKey).toString('base64')

/** A fake server: latest.yml, its signature and the notes, or a failure. */
function server(
  over: {
    text?: string
    signature?: string | null
    down?: boolean
    notes?: unknown
    missing?: boolean
  } = {}
) {
  const text = over.text ?? feedText('1.3.0')
  const calls: string[] = []
  const queries: string[] = []
  const send: typeof fetch = async (input) => {
    const url = new URL(String(input))
    calls.push(url.pathname)
    queries.push(url.search)
    if (over.missing && url.pathname.endsWith('/latest.yml'))
      return new Response('', { status: 404 })
    if (over.down) throw new TypeError('network down')
    const reply = (body: string, status = 200): Response => new Response(body, { status })
    if (url.pathname.endsWith('/latest.yml')) return reply(text)
    if (url.pathname.endsWith('/latest.yml.sig')) {
      return over.signature === null ? reply('', 404) : reply(over.signature ?? signed(text))
    }
    if (url.pathname === '/api/updates/latest') {
      return reply(JSON.stringify(over.notes ?? { version: '1.3.0', notes: 'Faster billing.' }))
    }
    return reply('', 404)
  }
  return { send, calls, queries }
}

function fakePort(over: Partial<UpdaterPort> = {}) {
  const log: string[] = []
  const port: UpdaterPort = {
    check: async (feed) => {
      log.push(`check ${feed.info.version}`)
      return true
    },
    download: async (onProgress) => {
      log.push('download')
      for (const p of [5, 5.4, 40.2, 99.9, 100]) onProgress(p)
    },
    quitAndInstall: () => log.push('install'),
    ...over
  }
  return { port, log }
}

function make(
  over: Partial<UpdateDeps> & {
    text?: string
    signature?: string | null
    down?: boolean
    missing?: boolean
  } = {}
) {
  const net = server(over)
  const fake = fakePort()
  const changes: UpdateStatus[] = []
  const service = new UpdateService({
    feedUrl: FEED_URL,
    serverUrl: SERVER,
    publicKeyPem: PUBLIC,
    appVersion: '1.2.2',
    bucket: 7,
    unsupportedReason: null,
    port: fake.port,
    clock: { now: () => 1_000 },
    fetch: net.send,
    onChange: (status) => changes.push(status),
    later: (task) => task(),
    ...over
  })
  return { service, net, fake, changes }
}

describe('reading and checking the update list', () => {
  it('reads latest.yml as electron-builder writes it', () => {
    const info = parseFeedText(feedText('1.3.0'))
    expect(info).toMatchObject({ version: '1.3.0', path: 'StorePro-Setup-1.3.0-x64.exe' })
    expect(info?.files).toEqual([
      { url: 'StorePro-Setup-1.3.0-x64.exe', sha512: expect.any(String), size: 1234 }
    ])
  })

  it('refuses a list that points anywhere but a plain installer name, or has no files', () => {
    expect(parseFeedText(feedText('1.3.0', '../evil.exe'))).toBeNull()
    expect(parseFeedText(feedText('1.3.0', 'https://evil.example/a.exe'))).toBeNull()
    expect(parseFeedText(feedText('1.3.0', 'setup.msi'))).toBeNull()
    expect(parseFeedText('version: 1.3.0\n')).toBeNull()
    expect(parseFeedText(feedText('soon'))).toBeNull()
  })

  it('returns the text only when the signature is ours, and never uses an unsigned list', async () => {
    const good = server()
    const feed = await fetchVerifiedFeed({
      feedUrl: FEED_URL,
      publicKeyPem: PUBLIC,
      bucket: 7,
      send: good.send
    })
    expect(feed.text).toBe(feedText('1.3.0'))
    expect(good.calls).toEqual(['/updates/stable/latest.yml', '/updates/stable/latest.yml.sig'])

    const kinds = async (over: Parameters<typeof server>[0], key = PUBLIC): Promise<string> =>
      fetchVerifiedFeed({
        feedUrl: FEED_URL,
        publicKeyPem: key,
        bucket: 7,
        send: server(over).send
      }).then(
        () => 'accepted',
        (e: { kind: string }) => e.kind
      )
    expect(await kinds({}, OTHER)).toBe('untrusted')
    expect(await kinds({ signature: null })).toBe('untrusted')
    expect(await kinds({ signature: 'garbage' })).toBe('untrusted')
    // A list that was changed after it was signed.
    expect(await kinds({ signature: signed(feedText('1.2.9')) })).toBe('untrusted')
    expect(await kinds({ text: 'nonsense', signature: signed('nonsense') })).toBe('invalid')
    expect(await kinds({ down: true })).toBe('network')
  })

  it('only talks to an https address (or this computer, for testing)', async () => {
    const { send } = server()
    for (const feedUrl of ['http://evil.example/updates', 'ftp://x/y']) {
      await expect(
        fetchVerifiedFeed({ feedUrl, publicKeyPem: PUBLIC, bucket: 7, send })
      ).rejects.toMatchObject({
        kind: 'invalid'
      })
    }
    await expect(
      fetchVerifiedFeed({
        feedUrl: 'http://127.0.0.1:8080/updates/stable',
        publicKeyPem: PUBLIC,
        bucket: 7,
        send
      })
    ).resolves.toBeTruthy()
  })

  it('shows notes only for the version that was checked, as plain text', async () => {
    const ask = (notes: unknown) =>
      fetchNotes({ serverUrl: SERVER, version: '1.3.0', bucket: 7, send: server({ notes }).send })
    expect(await ask({ version: '1.3.0', notes: ' Faster billing. ' })).toBe('Faster billing.')
    expect(await ask({ version: '1.4.0', notes: 'Another version' })).toBe('')
    expect(await ask({ version: '1.3.0', notes: 5 })).toBe('')
    expect((await ask({ version: '1.3.0', notes: 'x'.repeat(5000) })).length).toBe(2000)
    expect(
      await fetchNotes({
        serverUrl: SERVER,
        version: '1.3.0',
        bucket: 7,
        send: server({ down: true }).send
      })
    ).toBe('')
  })
})

describe('Staged rollout', () => {
  it('sends only its bucket (0 to 99) with the update list, the signature and the notes', async () => {
    const { service, net } = make({ bucket: 42 })
    await service.check()
    expect(net.queries).toEqual(['?b=42', '?b=42', '?b=42'])
    expect(net.calls).toEqual([
      '/updates/stable/latest.yml',
      '/updates/stable/latest.yml.sig',
      '/api/updates/latest'
    ])
  })

  it('treats "nothing offered to this shop yet" as an answer, not a failure', async () => {
    const manual = make({ missing: true })
    expect(await manual.service.check()).toMatchObject({
      phase: 'up_to_date',
      message: expect.stringContaining('latest version for you')
    })
    const background = make({ missing: true })
    expect((await background.service.check({ quiet: true })).phase).toBe('idle')
    expect(background.changes).toEqual([])
  })

  it('still never trusts a list whose signature is missing', async () => {
    expect(await make({ signature: null }).service.check()).toMatchObject({ phase: 'error' })
  })
})

describe('Required updates', () => {
  const check = async (minimum: string, latest = '1.3.0') =>
    make({ text: feedText(latest, undefined, minimum) }).service.check()

  it('asks for the update first when the signed list says this version is too old', async () => {
    expect(await check('1.2.5')).toMatchObject({
      phase: 'available',
      required: true,
      minimumVersion: '1.2.5'
    })
  })

  it('is not required when this version is new enough, or no minimum is given', async () => {
    expect((await check('1.2.2')).required).toBe(false)
    expect((await check('1.1.0')).required).toBe(false)
    expect(await check('')).toMatchObject({ required: false, minimumVersion: null })
  })

  it('ignores a minimum that the offered update could not satisfy, or that is not a version', async () => {
    expect((await check('2.0.0')).required).toBe(false)
    expect((await check('soon')).minimumVersion).toBeNull()
  })

  it('is part of what was signed: a changed minimum fails the signature', async () => {
    const text = feedText('1.3.0')
    const tampered = `${text}minimumVersion: 1.3.0\n`
    const { service } = make({ text: tampered, signature: signed(text) })
    expect((await service.check()).phase).toBe('error')
  })
})

describe('Check for updates, download and install', () => {
  it('starts idle, or says why this copy cannot update', () => {
    expect(make().service.status().phase).toBe('idle')
    const unsupported = make({ unsupportedReason: 'Updates work in the installed StorePro.' })
    expect(unsupported.service.status()).toMatchObject({
      phase: 'unsupported',
      message: 'Updates work in the installed StorePro.'
    })
  })

  it('does nothing at all when it cannot update itself', async () => {
    const { service, net } = make({ unsupportedReason: 'No.' })
    expect((await service.check()).phase).toBe('unsupported')
    await expect(service.download()).rejects.toThrow(/no update to download/)
    expect(net.calls).toEqual([])
  })

  it('finds a newer version and shows its notes', async () => {
    const { service, fake, changes } = make()
    const status = await service.check()
    expect(status).toMatchObject({
      phase: 'available',
      currentVersion: '1.2.2',
      latestVersion: '1.3.0',
      notes: 'Faster billing.',
      checkedAt: 1_000
    })
    expect(fake.log).toEqual(['check 1.3.0'])
    expect(changes.map((c) => c.phase)).toEqual(['checking', 'available'])
  })

  it('says up to date when the version is the same or older, without bothering the updater', async () => {
    for (const version of ['1.2.2', '1.1.0']) {
      const { service, fake } = make({ text: feedText(version) })
      expect((await service.check()).phase).toBe('up_to_date')
      expect(fake.log).toEqual([])
    }
  })

  it('says up to date when the updater itself sees nothing newer', async () => {
    const fake = fakePort({ check: async () => false })
    const { service } = make({ port: fake.port })
    expect((await service.check()).phase).toBe('up_to_date')
  })

  it('shows a plain error for a manual check, and stays quiet for the background check', async () => {
    const manual = make({ down: true })
    expect(await manual.service.check()).toMatchObject({
      phase: 'error',
      message: expect.stringContaining('internet connection')
    })
    const background = make({ down: true })
    expect((await background.service.check({ quiet: true })).phase).toBe('idle')
    expect(background.changes).toEqual([])
  })

  it('never uses a list that is not signed by us, and says so', async () => {
    const { service, fake } = make({ signature: signed('something else') })
    expect(await service.check()).toMatchObject({
      phase: 'error',
      message: expect.stringContaining('could not be trusted')
    })
    expect(fake.log).toEqual([])
    const wrongKey = make({ publicKeyPem: OTHER })
    expect((await wrongKey.service.check()).phase).toBe('error')
  })

  it('asks the server once when two checks overlap', async () => {
    const { service, net } = make()
    await Promise.all([service.check(), service.check({ quiet: true })])
    expect(net.calls.filter((p) => p.endsWith('latest.yml'))).toHaveLength(1)
  })

  it('downloads with whole-percent progress, then is ready', async () => {
    const { service, fake, changes } = make()
    await service.check()
    changes.length = 0
    const status = await service.download()
    expect(status.phase).toBe('ready')
    expect(fake.log).toContain('download')
    const percents = changes.filter((c) => c.phase === 'downloading').map((c) => c.percent)
    expect(percents).toEqual([0, 5, 40, 99, 100])
  })

  it('only downloads after the owner asks, and only an update that was found', async () => {
    const { service } = make()
    await expect(service.download()).rejects.toThrow(/no update to download/)
    await service.check()
    await service.download()
    // A second press while ready changes nothing.
    expect((await service.download()).phase).toBe('ready')
  })

  it('says so when the download fails, and lets the owner try again', async () => {
    const fake = fakePort({
      download: async () => {
        throw new Error('checksum mismatch')
      }
    })
    const { service } = make({ port: fake.port })
    await service.check()
    expect(await service.download()).toMatchObject({
      phase: 'error',
      message: expect.stringContaining('did not pass its check')
    })
    expect((await service.check()).phase).toBe('available')
  })

  it('does not interrupt a download or a downloaded update with a new check', async () => {
    const { service, net } = make()
    await service.check()
    await service.download()
    const before = net.calls.length
    expect((await service.check({ quiet: true })).phase).toBe('ready')
    expect(net.calls.length).toBe(before)
  })

  describe('installing', () => {
    it('makes the safety copy, closes the data, then installs, in that order', async () => {
      const order: string[] = []
      const fake = fakePort({ quitAndInstall: () => order.push('installer') })
      const { service } = make({
        port: fake.port,
        prepareForInstall: async () => void order.push('close data')
      })
      await service.check()
      await service.download()
      const status = service.install({ withoutBackup: false }, () => order.push('safety copy'))
      expect(status.phase).toBe('installing')
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(order).toEqual(['safety copy', 'close data', 'installer'])
    })

    it('stops and explains when the safety copy fails, then goes on only if asked', async () => {
      const order: string[] = []
      const fake = fakePort({ quitAndInstall: () => order.push('installer') })
      const { service } = make({ port: fake.port })
      await service.check()
      await service.download()
      const fail = (): void => {
        throw new Error('disk full')
      }
      const failure = (() => {
        try {
          service.install({ withoutBackup: false }, fail)
        } catch (e) {
          return e as AppError
        }
        return null
      })()
      expect(failure?.code).toBe('CONFLICT')
      expect(failure?.details).toEqual({ reason: UPDATE_BACKUP_FAILED })
      expect(service.status().phase).toBe('ready')
      expect(order).toEqual([])
      service.install({ withoutBackup: true }, fail)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(order).toEqual(['installer'])
    })

    it('refuses to install an update that is not downloaded', async () => {
      const { service } = make()
      expect(() => service.install({ withoutBackup: false }, () => undefined)).toThrow(
        /not downloaded/
      )
      await service.check()
      expect(() => service.install({ withoutBackup: false }, () => undefined)).toThrow(
        /not downloaded/
      )
    })

    it('shows an error and stays usable when the installer cannot start', async () => {
      const fake = fakePort({
        quitAndInstall: () => {
          throw new Error('no installer')
        }
      })
      const { service } = make({ port: fake.port })
      await service.check()
      await service.download()
      service.install({ withoutBackup: false }, () => undefined)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(service.status()).toMatchObject({ phase: 'error' })
    })
  })
})

describe('with the real licence server', () => {
  it('finds a release that was uploaded and signed the way npm run release does it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'storepro-e2e-'))
    const app = createLicenceApp({
      databasePath: ':memory:',
      privateKeyPem: '',
      adminToken: 't',
      releasesDir: dir,
      updatePublicKey: PUBLIC
    })
    const bytes = Buffer.from('installer'.repeat(50))
    const sha512 = createHash('sha512').update(bytes).digest('base64')
    const installer = 'StorePro-Setup-1.3.0-x64.exe'
    const text = `version: 1.3.0\nfiles:\n  - url: ${installer}\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: ${installer}\nsha512: ${sha512}\nreleaseDate: '2026-12-13T00:00:00.000Z'\n`
    for (const [name, body] of [
      ['latest.yml', text],
      ['latest.yml.sig', signed(text)],
      [installer, bytes],
      [`${installer}.blockmap`, 'map']
    ] as const) {
      await app.releases!.stage('1.3.0', name, Readable.from([Buffer.from(body)]))
    }
    await app.releases!.publish('1.3.0', 'Faster billing.')
    const { readFileSync } = await import('node:fs')
    const send: typeof fetch = async (input) => {
      const url = new URL(String(input))
      const file = url.pathname.endsWith('/latest.yml')
        ? app.releases!.liveFeedPath()
        : url.pathname.endsWith('/latest.yml.sig')
          ? app.releases!.liveSignaturePath()
          : undefined
      if (file) return new Response(readFileSync(file))
      const reply = app.handle({ method: 'GET', path: url.pathname, body: {}, ip: 'x' })
      return new Response(JSON.stringify(reply.body), { status: reply.status })
    }
    const fake = fakePort()
    const service = new UpdateService({
      feedUrl: FEED_URL,
      serverUrl: SERVER,
      publicKeyPem: PUBLIC,
      bucket: 7,
      appVersion: '1.2.2',
      unsupportedReason: null,
      port: fake.port,
      clock: { now: () => 1 },
      fetch: send
    })
    expect(await service.check()).toMatchObject({
      phase: 'available',
      latestVersion: '1.3.0',
      notes: 'Faster billing.'
    })
    app.close()
  })
})
