import { describe, expect, it } from 'vitest'
import { createLicenceApp } from '../../../licence-server/src/app.ts'
import { UpdateService } from './updateService'

const jsonFetch =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    new Response(JSON.stringify(body), { status })

const service = (fetchFn: typeof fetch, appVersion = '1.2.2'): UpdateService =>
  new UpdateService({ serverUrl: 'https://licence.example.com', appVersion, fetch: fetchFn })

describe('Check for updates', () => {
  it('says the shop is up to date when the versions match', async () => {
    const result = await service(
      jsonFetch({ version: '1.2.2', downloadUrl: 'https://x.test/a.exe' })
    ).check()
    expect(result).toMatchObject({ state: 'up_to_date', latestVersion: '1.2.2', downloadUrl: null })
  })

  it('offers the download when a newer version exists', async () => {
    const result = await service(
      jsonFetch({ version: '1.3.0', downloadUrl: 'https://x.test/StorePro-Setup-1.3.0-x64.exe' })
    ).check()
    expect(result).toMatchObject({
      state: 'update_available',
      currentVersion: '1.2.2',
      latestVersion: '1.3.0',
      downloadUrl: 'https://x.test/StorePro-Setup-1.3.0-x64.exe'
    })
  })

  it('does not pass on a link that is not https', async () => {
    for (const downloadUrl of [
      'http://x.test/a.exe',
      'javascript:alert(1)',
      'file:///c:/a.exe',
      '',
      5
    ]) {
      const result = await service(jsonFetch({ version: '1.3.0', downloadUrl })).check()
      expect(result.state).toBe('update_available')
      expect(result.downloadUrl).toBeNull()
    }
  })

  it('never calls an older server version an update', async () => {
    const result = await service(jsonFetch({ version: '1.1.0' })).check()
    expect(result.state).toBe('up_to_date')
  })

  it('says it could not check when offline, on a server error, or on a bad answer', async () => {
    const offline: typeof fetch = async () => {
      throw new TypeError('network down')
    }
    expect((await service(offline).check()).state).toBe('unavailable')
    expect((await service(jsonFetch({}, 500)).check()).state).toBe('unavailable')
    expect((await service(jsonFetch({ version: '' })).check()).state).toBe('unavailable')
    expect((await service(jsonFetch({ version: 'soon' })).check()).state).toBe('unavailable')
  })

  it('works against the real licence server and sends nothing about the shop', async () => {
    const app = createLicenceApp({
      databasePath: ':memory:',
      privateKeyPem: '',
      adminToken: '',
      version: '1.4.0',
      downloadUrl: 'https://example.com/StorePro-Setup-1.4.0-x64.exe'
    })
    const seen: Array<{ url: string; init: RequestInit | undefined }> = []
    const viaServer: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), init })
      const reply = app.handle({
        method: 'GET',
        path: new URL(String(input)).pathname,
        body: {},
        ip: '1.1.1.1'
      })
      return new Response(JSON.stringify(reply.body), { status: reply.status })
    }
    const result = await service(viaServer).check()
    app.close()
    expect(result.state).toBe('update_available')
    expect(result.latestVersion).toBe('1.4.0')
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe('https://licence.example.com/api/config')
    expect(seen[0]?.init?.method).toBe('GET')
    expect(seen[0]?.init?.body).toBeUndefined()
  })
})
