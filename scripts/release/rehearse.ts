import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { app } from 'electron'
import type * as ElectronUpdater from 'electron-updater'
import { createElectronUpdaterPort } from '../../src/main/updates/electronUpdaterPort.ts'
import { UpdateService } from '../../src/main/updates/updateService.ts'
import type { UpdateStatus } from '../../src/shared/updates.ts'
import { addMinimumVersion, artifactNames, signFeed, uploadRelease } from './releaseLib.ts'

/**
 * A full rehearsal of an update, on this computer, with nothing mocked except the final step.
 * It starts the real licence server, releases signed versions to it the way `npm run release`
 * does, and runs the real StorePro update service with the real electron-updater downloader
 * against it, over real HTTP. It tries the normal path and the failures: a damaged installer, a
 * cut connection, a list that is not signed by us, a wrong key, a required update, a rollback.
 *
 * What it cannot do is run the installer: that is Windows only (docs/testing-updates.md).
 * Run it with `npm run update:rehearse` (it needs to run inside Electron).
 */
// The runner bundles this file elsewhere, so it says where the project is.
const root = process.env['STOREPRO_ROOT'] ?? resolve(import.meta.dirname, '..', '..')
const results: Array<{ name: string; ok: boolean; detail: string }> = []
const log = (text: string): void => console.log(text)

async function scenario(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run()
    results.push({ name, ok: true, detail: '' })
    log(`  PASS  ${name}`)
  } catch (failure) {
    const detail = failure instanceof Error ? failure.message : String(failure)
    results.push({ name, ok: false, detail })
    log(`  FAIL  ${name}\n        ${detail}`)
  }
}
function expect(condition: unknown, what: string): asserts condition {
  if (!condition) throw new Error(`Expected ${what}`)
}

const keys = () => {
  const pair = generateKeyPairSync('ed25519')
  return {
    privatePem: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    publicPem: pair.publicKey.export({ type: 'spki', format: 'pem' }) as string
  }
}

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
  const port = (probe.address() as AddressInfo).port
  await new Promise((done) => probe.close(done))
  return port
}

/** Sits between the updater and the server so a download can be cut half way. */
function startProxy(
  upstream: string,
  port: number
): { server: Server; cutNextInstallerAfter(bytes: number): void } {
  let cutAfter = 0
  const server = createServer((req, res) => {
    void (async () => {
      const response = await fetch(new URL(req.url ?? '/', upstream), {
        headers: req.headers.range ? { range: req.headers.range } : {}
      })
      const headers: Record<string, string> = {}
      for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
        const value = response.headers.get(name)
        if (value) headers[name] = value
      }
      res.writeHead(response.status, headers)
      const isInstaller = (req.url ?? '').endsWith('.exe')
      let sent = 0
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        if (isInstaller && cutAfter > 0 && sent + chunk.length > cutAfter) {
          // The connection drops here, as if the internet went away.
          cutAfter = 0
          res.destroy()
          return
        }
        sent += chunk.length
        res.write(chunk)
      }
      res.end()
    })().catch(() => res.destroy())
  })
  server.listen(port, '127.0.0.1')
  return {
    server,
    cutNextInstallerAfter(bytes) {
      cutAfter = bytes
    }
  }
}

let work = ''

async function main(): Promise<void> {
  await app.whenReady()
  work = mkdtempSync(join(tmpdir(), 'storepro-rehearsal-'))
  const update = keys()
  const licence = keys()
  const serverPort = await freePort()
  const proxyPort = await freePort()
  const direct = `http://127.0.0.1:${serverPort}`
  const releasesDir = join(work, 'server-releases')
  log(`Rehearsal folder: ${work}\n`)

  // The real licence server, as a separate program, exactly as it runs in production.
  const server: ChildProcess = spawn(
    process.execPath.includes('Electron') ? 'node' : process.execPath,
    ['--disable-warning=ExperimentalWarning', join(root, 'licence-server/src/server.ts')],
    {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '',
        PORT: String(serverPort),
        ADMIN_TOKEN: 'rehearsal-token',
        LICENCE_PRIVATE_KEY: licence.privatePem,
        DATABASE_PATH: join(work, 'licences.db'),
        RELEASES_DIR: releasesDir,
        UPDATE_PUBLIC_KEY: update.publicPem
      },
      stdio: ['ignore', 'ignore', 'inherit']
    }
  )
  const proxy = startProxy(direct, proxyPort)
  const cleanup = (): void => {
    server.kill()
    proxy.server.close()
  }
  try {
    for (let i = 0; i < 50; i += 1) {
      const up = await fetch(`${direct}/api/health`).then(
        (r) => r.ok,
        () => false
      )
      if (up) break
      await new Promise((done) => setTimeout(done, 100))
      if (i === 49) throw new Error('The licence server did not start.')
    }

    /** Builds a version like electron-builder does, signs it like `npm run release`, uploads it. */
    const release = async (
      version: string,
      options: { minimum?: string; notes?: string; bytes?: Buffer; rollout?: number } = {}
    ): Promise<void> => {
      const names = artifactNames(version)
      const dist = join(work, `dist-${version}`)
      mkdirSync(dist, { recursive: true })
      const bytes = options.bytes ?? randomBytes(3 * 1024 * 1024)
      const sha512 = createHash('sha512').update(bytes).digest('base64')
      writeFileSync(join(dist, names.installer), bytes)
      writeFileSync(join(dist, names.blockmap), 'not a real blockmap')
      writeFileSync(
        join(dist, names.feed),
        `version: ${version}\nfiles:\n  - url: ${names.installer}\n    sha512: ${sha512}\n    size: ${bytes.length}\npath: ${names.installer}\nsha512: ${sha512}\nreleaseDate: '2026-12-13T00:00:00.000Z'\n`
      )
      if (options.minimum) addMinimumVersion(join(dist, names.feed), version, options.minimum)
      writeFileSync(
        join(dist, names.signature),
        `${signFeed(readFileSync(join(dist, names.feed)), update.privatePem)}\n`
      )
      await uploadRelease({
        serverUrl: direct,
        adminToken: 'rehearsal-token',
        version,
        notes: options.notes ?? `Notes for ${version}`,
        rolloutPercent: options.rollout ?? 100,
        dir: dist,
        send: fetch
      })
    }
    const admin = async (path: string, body: unknown): Promise<void> => {
      const reply = await fetch(`${direct}${path}`, {
        method: 'POST',
        headers: { authorization: 'Bearer rehearsal-token', 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
      expect(reply.ok, `${path} to work`)
    }

    /** A fresh StorePro 1.2.2 with its own cache, using the real downloader. */
    const shop = (publicKeyPem = update.publicPem, bucket = 0) => {
      const dir = mkdtempSync(join(work, 'shop-'))
      const config = join(dir, 'app-update.yml')
      writeFileSync(
        config,
        `provider: generic\nurl: http://127.0.0.1:${proxyPort}/updates/stable\nupdaterCacheDirName: storepro-updater\n`
      )
      const { NsisUpdater } = createRequire(import.meta.url)(
        'electron-updater'
      ) as typeof ElectronUpdater
      const updater = new NsisUpdater(undefined, {
        version: '1.2.2',
        name: 'StorePro',
        isPackaged: true,
        appUpdateConfigPath: config,
        userDataPath: dir,
        baseCachePath: join(dir, 'cache'),
        whenReady: () => Promise.resolve(),
        quit: () => undefined,
        relaunch: () => undefined,
        onQuit: () => undefined
      })
      // The updater only makes its own HTTP engine when it also makes its own app adapter.
      const { ElectronHttpExecutor } = createRequire(import.meta.url)(
        'electron-updater/out/electronHttpExecutor'
      ) as { ElectronHttpExecutor: new (login: () => void) => unknown }
      ;(updater as unknown as { httpExecutor: unknown }).httpExecutor = new ElectronHttpExecutor(
        () => undefined
      )
      // Nothing here is signed with a Windows certificate, so that check is left out of the test.
      updater.verifyUpdateCodeSignature = async () => null
      // REHEARSE_VERBOSE=1 shows what the updater says, to find out why something failed.
      const say = (level: string) => (text: unknown) => {
        if (process.env['REHEARSE_VERBOSE']) console.log(`        [${level}] ${String(text)}`)
      }
      const logger = {
        info: say('info'),
        warn: say('warn'),
        error: say('error'),
        debug: say('debug'),
        child: () => logger
      }
      const changes: UpdateStatus[] = []
      const installed: string[] = []
      const port = createElectronUpdaterPort(
        `http://127.0.0.1:${proxyPort}/updates/stable`,
        logger as never,
        updater
      )
      const service = new UpdateService({
        feedUrl: `http://127.0.0.1:${proxyPort}/updates/stable`,
        serverUrl: direct,
        publicKeyPem,
        bucket,
        appVersion: '1.2.2',
        unsupportedReason: null,
        port: { ...port, quitAndInstall: () => void installed.push('installer started') },
        clock: { now: () => Date.now() },
        fetch,
        onChange: (status) => changes.push(status),
        later: (task) => task()
      })
      const cached = (): string[] => {
        const found: string[] = []
        const walk = (folder: string): void => {
          if (!existsSync(folder)) return
          for (const entry of readdirSync(folder, { withFileTypes: true })) {
            const path = join(folder, entry.name)
            if (entry.isDirectory()) walk(path)
            else if (entry.name.endsWith('.exe')) found.push(path)
          }
        }
        walk(join(dir, 'cache'))
        return found
      }
      return { service, changes, installed, cached }
    }

    log('Rehearsal: updating StorePro 1.2.2 against a real licence server\n')

    await scenario(
      'Before any release: nothing to offer is a normal answer, not an error',
      async () => {
        const { service } = shop()
        const status = await service.check()
        expect(status.phase === 'up_to_date', `up_to_date, got ${status.phase}`)
        expect(
          /latest version for you/.test(status.message),
          `the plain message, got "${status.message}"`
        )
      }
    )

    await scenario('Release 1.2.2 (same as installed): up to date', async () => {
      await release('1.2.2')
      const { service } = shop()
      expect((await service.check()).phase === 'up_to_date', 'up_to_date')
    })

    await scenario(
      'Release 1.2.3: found with notes, downloaded with progress, checksum verified',
      async () => {
        await release('1.2.3', { notes: 'Faster billing.' })
        const { service, changes, cached } = shop()
        const found = await service.check()
        expect(
          found.phase === 'available' && found.latestVersion === '1.2.3',
          'update 1.2.3 available'
        )
        expect(found.notes === 'Faster billing.', 'the release notes')
        const done = await service.download()
        expect(done.phase === 'ready', `ready, got ${done.phase}: ${done.message}`)
        const percents = changes.filter((c) => c.phase === 'downloading').map((c) => c.percent ?? 0)
        expect(
          percents.length >= 2 && percents.at(-1) === 100,
          `progress up to 100, got ${percents.join(',')}`
        )
        expect(
          percents.every((p, i) => i === 0 || (percents[i - 1] ?? 0) <= p),
          'progress never going back'
        )
        const file = cached().find((f) => f.includes('1.2.3'))
        expect(file, 'the downloaded installer in the cache')
        const onDisk = createHash('sha512').update(readFileSync(file)).digest('base64')
        const wanted = /sha512: (\S+)/.exec(
          readFileSync(join(releasesDir, 'stable', '1.2.3', 'latest.yml'), 'utf8')
        )?.[1]
        expect(onDisk === wanted, 'the cached installer to match the SHA-512 in latest.yml')
      }
    )

    await scenario(
      'Installing: safety copy first, then data closed, then the installer starts',
      async () => {
        const { service, installed } = shop()
        await service.check()
        await service.download()
        const order: string[] = []
        service.install({ withoutBackup: false }, () => order.push('safety copy'))
        await new Promise((done) => setTimeout(done, 50))
        expect(
          order[0] === 'safety copy' && installed[0] === 'installer started',
          'copy, then installer'
        )
      }
    )

    await scenario(
      'Release 1.2.4 whose installer is damaged on the server: refused, nothing kept',
      async () => {
        await release('1.2.4')
        // The server's copy is changed after release (a bad disk, or someone with access).
        const file = join(releasesDir, 'stable', '1.2.4', artifactNames('1.2.4').installer)
        const bytes = readFileSync(file)
        bytes[1000] = (bytes[1000] ?? 0) ^ 0xff
        writeFileSync(file, bytes)
        const { service, cached } = shop()
        expect((await service.check()).phase === 'available', 'available (the list itself is fine)')
        const failed = await service.download()
        expect(failed.phase === 'error', `error, got ${failed.phase}`)
        expect(
          cached().filter((f) => f.includes('1.2.4')).length === 0,
          'no 1.2.4 installer kept in the cache'
        )
        expect(/did not pass its check/.test(failed.message), 'the plain-words message')
      }
    )

    await scenario(
      'Release 1.2.5, connection cut half way: error, then a retry works',
      async () => {
        await release('1.2.5')
        const { service, cached } = shop()
        await service.check()
        proxy.cutNextInstallerAfter(1024 * 1024)
        const failed = await service.download()
        expect(failed.phase === 'error', `error after the cut, got ${failed.phase}`)
        expect((await service.check()).phase === 'available', 'available again after checking')
        const done = await service.download()
        expect(done.phase === 'ready', `ready on retry, got ${done.phase}: ${done.message}`)
        expect(
          cached().some((f) => f.includes('1.2.5')),
          'the installer in the cache'
        )
      }
    )

    await scenario(
      'A list changed after it was signed: never used, nothing downloaded',
      async () => {
        const feed = join(releasesDir, 'stable', '1.2.5', 'latest.yml')
        const original = readFileSync(feed, 'utf8')
        writeFileSync(feed, original.replaceAll('1.2.5', '9.9.9'))
        try {
          const { service, cached } = shop()
          const status = await service.check()
          expect(
            status.phase === 'error' && /could not be trusted/.test(status.message),
            `not trusted, got "${status.message}"`
          )
          expect(cached().length === 0, 'nothing downloaded')
        } finally {
          writeFileSync(feed, original)
        }
      }
    )

    await scenario('A client with a different key does not trust the list', async () => {
      const { service } = shop(keys().publicPem)
      const status = await service.check()
      expect(status.phase === 'error' && /could not be trusted/.test(status.message), 'not trusted')
    })

    await scenario(
      'A server that accepts only our key refuses a release signed with another',
      async () => {
        const dist = join(work, 'dist-bad')
        mkdirSync(dist, { recursive: true })
        const names = artifactNames('1.2.6')
        const bytes = randomBytes(1000)
        const sha = createHash('sha512').update(bytes).digest('base64')
        writeFileSync(join(dist, names.installer), bytes)
        writeFileSync(join(dist, names.blockmap), 'x')
        writeFileSync(
          join(dist, names.feed),
          `version: 1.2.6\nfiles:\n  - url: ${names.installer}\n    sha512: ${sha}\n    size: ${bytes.length}\npath: ${names.installer}\nsha512: ${sha}\n`
        )
        writeFileSync(
          join(dist, names.signature),
          signFeed(readFileSync(join(dist, names.feed)), keys().privatePem)
        )
        let refused = ''
        await uploadRelease({
          serverUrl: direct,
          adminToken: 'rehearsal-token',
          version: '1.2.6',
          notes: '',
          dir: dist,
          send: fetch
        }).catch((e: Error) => (refused = e.message))
        expect(/signature of latest.yml is not valid/.test(refused), `a refusal, got "${refused}"`)
      }
    )

    await scenario('A wrong admin token is refused', async () => {
      const dist = join(work, 'dist-1.2.5')
      let refused = ''
      await uploadRelease({
        serverUrl: direct,
        adminToken: 'wrong',
        version: '1.2.7',
        notes: '',
        dir: dist,
        send: fetch
      }).catch((e: Error) => (refused = e.message))
      expect(refused.length > 0, 'a refusal')
    })

    await scenario(
      'Release 1.3.0 with --minimum 1.2.5: older shops are required to update',
      async () => {
        await release('1.3.0', { minimum: '1.2.5' })
        const { service } = shop()
        const status = await service.check()
        expect(status.required && status.minimumVersion === '1.2.5', 'a required update')
      }
    )

    await scenario('Pausing a bad release offers the one before it', async () => {
      await admin('/admin/releases/pause', { version: '1.3.0', paused: true })
      const { service } = shop()
      const status = await service.check()
      expect(
        status.latestVersion === '1.2.5' && !status.required,
        `1.2.5 and not required, got ${status.latestVersion}`
      )
    })

    await scenario(
      'Release 1.4.0 to 10% of shops: the rest keep being offered the earlier version',
      async () => {
        await release('1.4.0', { rollout: 10 })
        const early = await shop(update.publicPem, 5).service.check()
        expect(
          early.latestVersion === '1.4.0',
          `bucket 5 offered 1.4.0, got ${early.latestVersion}`
        )
        const late = await shop(update.publicPem, 50).service.check()
        expect(late.latestVersion === '1.2.5', `bucket 50 offered 1.2.5, got ${late.latestVersion}`)
      }
    )

    await scenario('Raising the rollout to 100% reaches every shop', async () => {
      await admin('/admin/releases/rollout', { version: '1.4.0', percent: 100 })
      const late = await shop(update.publicPem, 99).service.check()
      expect(
        late.latestVersion === '1.4.0',
        `bucket 99 now offered 1.4.0, got ${late.latestVersion}`
      )
    })
  } finally {
    cleanup()
  }

  const failed = results.filter((r) => !r.ok)
  log(`\n${results.length - failed.length} of ${results.length} passed.`)
  log('Not covered here (Windows only): running the installer, and the differential download.')
  log('See docs/testing-updates.md for those steps.')
  if (!process.env['REHEARSE_KEEP']) rmSync(work, { recursive: true, force: true })
  app.exit(failed.length === 0 ? 0 : 1)
}

main().catch((failure: unknown) => {
  console.error('Rehearsal stopped:', failure)
  app.exit(2)
})
