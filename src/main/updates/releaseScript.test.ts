import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { createLicenceApp } from '../../../licence-server/src/app.ts'
import {
  addMinimumVersion,
  artifactNames,
  checkArtifacts,
  ensureNewer,
  liveVersion,
  loadSigningKey,
  parseArgs,
  publicKeyOf,
  signFeed,
  uploadRelease,
  verifyFeed
} from '../../../scripts/release/releaseLib.ts'

const newKeys = () => {
  const pair = generateKeyPairSync('ed25519')
  return {
    privatePem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    publicPem: pair.publicKey.export({ type: 'spki', format: 'pem' }) as string
  }
}

/** What `electron-builder --win` leaves in dist/, made up for the test. */
function writeBuild(dir: string, version: string, tamper = false): void {
  const names = artifactNames(version)
  const bytes = Buffer.from(`installer ${version} `.repeat(300))
  const sha512 = createHash('sha512').update(bytes).digest('base64')
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, names.installer),
    tamper ? Buffer.concat([bytes, Buffer.from('x')]) : bytes
  )
  writeFileSync(join(dir, names.blockmap), 'blockmap')
  writeFileSync(
    join(dir, names.feed),
    `version: ${version}\nfiles:\n  - url: ${names.installer}\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: ${names.installer}\nsha512: ${sha512}\nreleaseDate: '2026-12-13T00:00:00.000Z'\n`
  )
}

describe('npm run release: options and keys', () => {
  it('reads the options and refuses unknown ones', () => {
    expect(parseArgs([])).toEqual({
      notes: '',
      minimum: '',
      rollout: 100,
      dryRun: false,
      skipBuild: false
    })
    expect(parseArgs(['--notes', ' Faster billing ', '--dry-run', '--skip-build'])).toEqual({
      notes: 'Faster billing',
      minimum: '',
      rollout: 100,
      dryRun: true,
      skipBuild: true
    })
    expect(() => parseArgs(['--notes'])).toThrow(/needs some text/)
    expect(() => parseArgs(['--notes', '--dry-run'])).toThrow(/needs some text/)
    expect(parseArgs(['--minimum', '1.2.5']).minimum).toBe('1.2.5')
    expect(() => parseArgs(['--minimum'])).toThrow(/needs a version/)
    expect(() => parseArgs(['--minimum', 'soon'])).toThrow(/needs a version/)
    expect(parseArgs(['--rollout', '10']).rollout).toBe(10)
    for (const bad of ['0', '101', 'ten', '2.5']) {
      expect(() => parseArgs(['--rollout', bad])).toThrow(/whole number from 1 to 100/)
    }
    expect(() => parseArgs(['--rollout'])).toThrow(/whole number/)
    expect(() => parseArgs(['--force'])).toThrow(/Unknown option/)
  })

  it('signs latest.yml so that only the right key accepts it, and any change breaks it', () => {
    const a = newKeys()
    const b = newKeys()
    const feed = Buffer.from('version: 1.3.0\n')
    const signature = signFeed(feed, a.privatePem)
    expect(publicKeyOf(a.privatePem)).toBe(a.publicPem)
    expect(verifyFeed(feed, signature, a.publicPem)).toBe(true)
    expect(verifyFeed(feed, signature, b.publicPem)).toBe(false)
    expect(verifyFeed(Buffer.from('version: 9.9.9\n'), signature, a.publicPem)).toBe(false)
    expect(verifyFeed(feed, 'not a signature', a.publicPem)).toBe(false)
    expect(verifyFeed(feed, signature, 'not a key')).toBe(false)
  })

  it('finds the signing key in the environment or the key file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'storepro-key-'))
    try {
      expect(loadSigningKey({}, dir)).toBeUndefined()
      expect(loadSigningKey({ UPDATE_SIGNING_KEY: 'A\\nB' }, dir)).toBe('A\nB')
      writeFileSync(join(dir, '.update-private-key.pem'), 'FROM FILE')
      expect(loadSigningKey({}, dir)).toBe('FROM FILE')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('adds the minimum version to latest.yml once, never above the release, and the build still checks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'storepro-min-'))
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
    writeBuild(join(dir, 'm'), '1.3.0')
    const file = join(dir, 'm', 'latest.yml')
    addMinimumVersion(file, '1.3.0', '')
    expect(readFileSync(file, 'utf8')).not.toContain('minimumVersion')
    addMinimumVersion(file, '1.3.0', '1.2.5')
    addMinimumVersion(file, '1.3.0', '1.2.6')
    const text = readFileSync(file, 'utf8')
    expect(text.match(/minimumVersion:/g)).toHaveLength(1)
    expect(text).toContain('minimumVersion: 1.2.6\n')
    expect(() => addMinimumVersion(file, '1.3.0', '1.4.0')).toThrow(
      /higher than the version being released/
    )
    // The server and the checks still read the file as before.
    await expect(checkArtifacts(join(dir, 'm'), '1.3.0')).resolves.toMatchObject({
      version: '1.3.0'
    })
  })

  it('stops a release that is not higher than the live version', () => {
    expect(() => ensureNewer('1.3.0', '')).not.toThrow()
    expect(() => ensureNewer('1.3.1', '1.3.0')).not.toThrow()
    expect(() => ensureNewer('1.3.0', '1.3.0')).toThrow(/not higher/)
    expect(() => ensureNewer('1.2.9', '1.3.0')).toThrow(/not higher/)
  })

  it('loads on plain Node, which runs these scripts', () => {
    const url = new URL('../../../scripts/release/releaseLib.ts', import.meta.url).href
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
  })
})

describe('npm run release: checking the build and uploading', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'storepro-release-'))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('accepts a good build and refuses a damaged or wrong-version one', async () => {
    writeBuild(join(dir, 'good'), '1.3.0')
    await expect(checkArtifacts(join(dir, 'good'), '1.3.0')).resolves.toMatchObject({
      version: '1.3.0'
    })
    await expect(checkArtifacts(join(dir, 'good'), '1.4.0')).rejects.toThrow(/was not made/)
    writeBuild(join(dir, 'bad'), '1.3.0', true)
    await expect(checkArtifacts(join(dir, 'bad'), '1.3.0')).rejects.toThrow(/size does not match/)
    writeBuild(join(dir, 'other'), '1.3.0')
    writeFileSync(
      join(dir, 'other', 'latest.yml'),
      readFileSync(join(dir, 'other', 'latest.yml'), 'utf8').replace(
        'version: 1.3.0',
        'version: 1.2.0'
      )
    )
    await expect(checkArtifacts(join(dir, 'other'), '1.3.0')).rejects.toThrow(
      /package.json says 1.3.0/
    )
  })

  describe('against the real licence server', () => {
    const keys = newKeys()
    let server: ReturnType<typeof createLicenceApp>
    let send: typeof fetch

    beforeEach(() => {
      server = createLicenceApp({
        databasePath: ':memory:',
        privateKeyPem: '',
        adminToken: 'tok',
        releasesDir: join(dir, 'server'),
        updatePublicKey: keys.publicPem
      })
      // The server's own routes, reached the way the release command reaches them.
      send = async (input, init) => {
        const url = new URL(String(input))
        const headers = new Headers(init?.headers)
        const authorization = headers.get('authorization') ?? undefined
        const upload = /^\/admin\/releases\/([0-9.]+)\/files\/(.+)$/.exec(url.pathname)
        const reply = (status: number, body: unknown): Response =>
          new Response(JSON.stringify(body), { status })
        if (init?.method === 'PUT' && upload) {
          if (!server.isAdmin(authorization)) return reply(401, { error: 'Admin token required.' })
          try {
            const body = Readable.fromWeb((init.body as Blob).stream() as never)
            return reply(
              200,
              await server.releases!.stage(upload[1]!, decodeURIComponent(upload[2]!), body)
            )
          } catch (failure) {
            return reply((failure as { status?: number }).status ?? 500, {
              error: (failure as Error).message
            })
          }
        }
        const result = await server.handleAsync({
          method: init?.method ?? 'GET',
          path: url.pathname,
          body: init?.body ? JSON.parse(String(init.body)) : {},
          ip: '1.1.1.1',
          authorization
        })
        return reply(result.status, result.body)
      }
    })
    afterEach(() => server.close())

    const build = (version: string, signWith: string | null): string => {
      const out = join(dir, `dist-${version}`)
      writeBuild(out, version)
      const names = artifactNames(version)
      if (signWith) {
        writeFileSync(
          join(out, names.signature),
          `${signFeed(readFileSync(join(out, names.feed)), signWith)}\n`
        )
      }
      return out
    }
    const input = (version: string, out: string, token = 'tok') => ({
      serverUrl: 'https://licence.example.com',
      adminToken: token,
      version,
      notes: 'Faster billing',
      dir: out,
      send
    })

    it('uploads a signed release and makes it live, with the signature served', async () => {
      expect(await liveVersion('https://licence.example.com', send)).toBe('')
      await uploadRelease(input('1.3.0', build('1.3.0', keys.privatePem)))
      expect(await liveVersion('https://licence.example.com', send)).toBe('1.3.0')
      expect(server.releases?.latest()?.notes).toBe('Faster billing')
      const signature = readFileSync(server.releases!.liveSignaturePath()!, 'utf8')
      expect(
        verifyFeed(readFileSync(server.releases!.liveFeedPath()!), signature, keys.publicPem)
      ).toBe(true)
    })

    it('refuses a release signed with another key, or not signed at all', async () => {
      await expect(
        uploadRelease(input('1.3.0', build('1.3.0', newKeys().privatePem)))
      ).rejects.toThrow(/signature of latest.yml is not valid/)
      await expect(uploadRelease(input('1.4.0', build('1.4.0', null)))).rejects.toThrow(
        /ENOENT|sig/
      )
      expect(server.releases?.latest()).toBeUndefined()
    })

    it('says so plainly when the token is wrong', async () => {
      await expect(
        uploadRelease(input('1.3.0', build('1.3.0', keys.privatePem), 'nope'))
      ).rejects.toThrow(/Admin token required/)
    })
  })
})
