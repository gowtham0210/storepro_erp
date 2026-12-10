import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, it, beforeEach } from 'vitest'
import { LICENCE_CONTACT, LICENCE_TRIAL_DAYS } from '@shared/licence'
import { AppError } from '@shared/ipc/errors'
import { createLicenceApp } from '../../../licence-server/src/app.ts'
import { useMigratedDb } from '../db/test/testDb'
import { createTestbed } from '../auth/test/testbed'
import { createRealIpc } from '../ipc/test/realHandlers'
import { LicenceRepository } from './licenceRepository'
import { LicenceService } from './licenceService'
import { readLicence, signLicence } from './licenceToken'
import { machineCodeFor } from './machineCode'

const DAY = 86_400_000
const keys = generateKeyPairSync('ed25519')
const PRIVATE = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
const PUBLIC = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string
const SHOP = { businessName: 'SK Gadgets', phone: '88836 66062', email: 'sk@example.com' }

/**
 * Release 1.3: the 15-day trial and the licence. The app and the real licence server run in one
 * test, joined by a fake `fetch`, so what the shop sees is what really happens.
 */
describe('Licence and 15-day trial', () => {
  const getDb = useMigratedDb()
  let bed: ReturnType<typeof createTestbed>
  let server: ReturnType<typeof createLicenceApp>
  let machine: string
  let online: boolean
  let serverCalls: string[]
  const t0 = Date.UTC(2026, 11, 10, 6, 0)

  const serverFetch: typeof fetch = async (input, init) => {
    serverCalls.push(new URL(String(input)).pathname)
    if (!online) throw new TypeError('network down')
    const url = new URL(String(input))
    const reply = server.handle({
      method: init?.method ?? 'GET',
      path: url.pathname,
      body: JSON.parse(String(init?.body ?? '{}')),
      ip: '1.2.3.4'
    })
    return new Response(JSON.stringify(reply.body), { status: reply.status })
  }

  const service = (over: { enforced?: boolean; machineCode?: string } = {}) =>
    new LicenceService({
      repo: new LicenceRepository(bed.db, bed.clock),
      clock: bed.clock,
      publicKeyPem: PUBLIC,
      serverUrl: 'https://licence.example',
      machineCode: () => over.machineCode ?? machine,
      appVersion: '1.3.0',
      enforced: over.enforced ?? true,
      fetch: serverFetch
    })

  beforeEach(() => {
    bed = createTestbed(getDb())
    bed.clock.time = t0
    server = createLicenceApp({
      databasePath: ':memory:',
      privateKeyPem: PRIVATE,
      adminToken: 'secret-admin',
      now: () => bed.clock.time
    })
    machine = machineCodeFor('install-1', () => 'machine-guid-1')
    online = true
    serverCalls = []
  })

  describe('before activating', () => {
    it('asks a shop to start the trial, and a developer run is never locked', () => {
      expect(service().status()).toMatchObject({
        state: 'not_activated',
        plan: null,
        daysLeft: null,
        contact: LICENCE_CONTACT
      })
      expect(service({ enforced: false }).status().state).toBe('active')
      expect(service().isUsable()).toBe(false)
    })
  })

  describe('starting the trial', () => {
    it('gives 15 days from the moment of activation, for both modules', async () => {
      const status = await service().activate(SHOP)
      expect(status).toMatchObject({
        state: 'trial',
        plan: 'trial',
        businessName: 'SK Gadgets',
        daysLeft: LICENCE_TRIAL_DAYS,
        startsAt: t0,
        expiresAt: t0 + LICENCE_TRIAL_DAYS * DAY
      })
      expect(status.message).toBe(`Your free trial has ${LICENCE_TRIAL_DAYS} days left.`)
      const licence = readLicence(new LicenceRepository(bed.db, bed.clock).getToken()!, PUBLIC)!
      expect(licence.modules).toEqual(['retail', 'electronics'])
    })

    it('counts the days down on the computer without the internet', async () => {
      const svc = service()
      await svc.activate(SHOP)
      online = false
      bed.clock.time = t0 + 5 * DAY + 3_600_000
      expect(svc.status()).toMatchObject({ state: 'trial', daysLeft: 10 })
      bed.clock.time = t0 + 14 * DAY + 1000
      expect(svc.status()).toMatchObject({ state: 'trial', daysLeft: 1 })
      expect(svc.status().message).toBe('Your free trial ends today.')
    })

    it('ends after 15 days with the message to contact Deep Web Studio', async () => {
      const svc = service()
      await svc.activate(SHOP)
      bed.clock.time = t0 + LICENCE_TRIAL_DAYS * DAY + 1
      const status = svc.status()
      expect(status.state).toBe('expired')
      expect(svc.isUsable()).toBe(false)
      expect(status.message).toBe(
        'Your 15-day trial has ended. Please contact Deep Web Studio on 8883666063.'
      )
    })

    it('does not give a second trial to the same phone or email, or extend it on another try', async () => {
      await service().activate(SHOP)
      // Same computer again: the same licence, nothing extended.
      bed.clock.time = t0 + 10 * DAY
      const again = await service().activate(SHOP)
      expect(again.expiresAt).toBe(t0 + 15 * DAY)
      // Another computer with the same phone or the same email.
      for (const other of [
        { ...SHOP, email: 'new@example.com' },
        { ...SHOP, phone: '+91 88836-66062' }
      ]) {
        const second = service({ machineCode: machineCodeFor('x', () => `other-${other.email}`) })
        await expect(second.activate(other)).rejects.toThrow(/already started/)
      }
    })

    it('says plainly when the server cannot be reached, and when the details are wrong', async () => {
      online = false
      await expect(service().activate(SHOP)).rejects.toThrow(
        /Could not reach the activation server/
      )
      online = true
      await expect(service().activate({ ...SHOP, email: 'bad' })).rejects.toBeInstanceOf(AppError)
    })
  })

  describe('a licence that is changed, copied or turned back', () => {
    it('refuses a licence for another computer, a damaged one, and one signed with another key', async () => {
      const svc = service()
      await svc.activate(SHOP)
      expect(
        service({ machineCode: machineCodeFor('z', () => 'someone-else') }).status().state
      ).toBe('invalid')
      const repo = new LicenceRepository(bed.db, bed.clock)
      const token = repo.getToken()!
      repo.setToken(token.slice(0, -4) + 'AAAA')
      expect(svc.status().state).toBe('invalid')
      const other = generateKeyPairSync('ed25519').privateKey.export({
        type: 'pkcs8',
        format: 'pem'
      })
      const forged = signLicence(readLicence(token, PUBLIC)!, other as string)
      repo.setToken(forged)
      expect(svc.status().state).toBe('invalid')
      expect(() => svc.applyCode(forged)).toThrow(/not valid/)
    })

    it('notices a clock set back, and a changed date in the licence', async () => {
      const svc = service()
      await svc.activate(SHOP)
      bed.clock.time = t0 + 20 * DAY
      expect(svc.status().state).toBe('expired')
      // The shop sets the date back to get more days.
      bed.clock.time = t0 + 3 * DAY
      expect(svc.status().state).toBe('invalid')
      expect(svc.status().message).toMatch(/date looks wrong/)
      // Putting it right again lets it show what it is.
      bed.clock.time = t0 + 21 * DAY
      expect(svc.status().state).toBe('expired')
    })
  })

  describe('paid licences, extensions and blocks from the server', () => {
    const adminCall = (path: string, body: unknown) =>
      server.handle({
        method: 'POST',
        path,
        body,
        ip: '9.9.9.9',
        authorization: 'Bearer secret-admin'
      })
    const licenceId = () =>
      (
        server.handle({
          method: 'GET',
          path: '/admin/licences',
          body: {},
          ip: '9.9.9.9',
          authorization: 'Bearer secret-admin'
        }).body as { licences: { licenceId: string }[] }
      ).licences[0]!.licenceId

    it('picks up an extension, then a paid licence, when the internet is there', async () => {
      const svc = service()
      await svc.activate(SHOP)
      bed.clock.time = t0 + 14 * DAY
      adminCall('/admin/extend', { licenceId: licenceId(), days: 10 })
      expect((await svc.refresh(true)).daysLeft).toBe(11)
      adminCall('/admin/convert', { licenceId: licenceId(), days: 365 })
      const paid = await svc.refresh(true)
      expect(paid).toMatchObject({ state: 'active', plan: 'paid', message: 'Licensed.' })
      expect(paid.daysLeft).toBeGreaterThan(300)
    })

    it('stops a blocked licence at the next refresh, and a refresh with no internet changes nothing', async () => {
      const svc = service()
      await svc.activate(SHOP)
      online = false
      expect((await svc.refresh(true)).state).toBe('trial')
      online = true
      adminCall('/admin/revoke', { licenceId: licenceId(), revoked: true })
      expect((await svc.refresh(true)).state).toBe('expired')
      adminCall('/admin/revoke', { licenceId: licenceId(), revoked: false })
      expect((await svc.refresh(true)).state).toBe('trial')
    })

    it('asks the server only about every six hours unless forced', async () => {
      const svc = service()
      await svc.activate(SHOP)
      serverCalls = []
      await svc.refresh()
      await svc.refresh()
      expect(serverCalls).toEqual(['/api/refresh'])
      bed.clock.time = t0 + 7 * 3_600_000
      await svc.refresh()
      expect(serverCalls).toEqual(['/api/refresh', '/api/refresh'])
    })

    it('takes an activation code made by hand for a computer with no internet, and an old trial code never undoes a paid one', async () => {
      const made = adminCall('/admin/issue', {
        machineCode: machine,
        businessName: 'SK Gadgets',
        days: 365,
        plan: 'paid'
      }).body as { token: string }
      online = false
      const svc = service()
      expect(svc.applyCode(`  ${made.token.slice(0, 30)}\n${made.token.slice(30)} `)).toMatchObject(
        {
          state: 'active',
          plan: 'paid'
        }
      )
      const oldTrial = signLicence(
        {
          v: 1,
          licenceId: 'old',
          machineId: machine,
          businessName: 'SK Gadgets',
          plan: 'trial',
          modules: ['retail'],
          startsAt: t0,
          expiresAt: t0 + 15 * DAY
        },
        PRIVATE
      )
      expect(svc.applyCode(oldTrial).plan).toBe('paid')
    })
  })

  describe('the server', () => {
    it('keeps its admin routes closed without the token, and limits how often one address asks', () => {
      const get = (authorization?: string) =>
        server.handle({ method: 'GET', path: '/admin/licences', body: {}, ip: '1', authorization })
      expect(get().status).toBe(401)
      expect(get('Bearer wrong-token').status).toBe(401)
      expect(get('Bearer secret-admin').status).toBe(200)
      const limited = createLicenceApp({
        databasePath: ':memory:',
        privateKeyPem: PRIVATE,
        adminToken: '',
        hourlyLimit: 3
      })
      const hit = () =>
        limited.handle({ method: 'POST', path: '/api/refresh', body: {}, ip: '5.5.5.5' }).status
      expect([hit(), hit(), hit(), hit()]).toEqual([404, 404, 404, 429])
      expect(
        limited.handle({ method: 'GET', path: '/admin/licences', body: {}, ip: '1' }).status
      ).toBe(401)
    })
  })

  describe('the gate in front of every request', () => {
    it('lets only the app and licence channels through until the shop is activated', async () => {
      const svc = service()
      const ipc = createRealIpc(bed, { licence: svc })
      expect((await ipc.send('app:get-info')) as { ok: boolean }).toMatchObject({ ok: true })
      expect(await ipc.send('licence:get-status')).toMatchObject({
        ok: true,
        data: { state: 'not_activated' }
      })
      for (const channel of ['auth:get-state', 'setup:get-options', 'products:list']) {
        expect(await ipc.send(channel, undefined), channel).toMatchObject({
          ok: false,
          error: { code: 'LICENCE_REQUIRED' }
        })
      }
      await ipc.invoke('licence:activate', SHOP)
      expect(await ipc.send('auth:get-state')).toMatchObject({ ok: true })
      // Trial over: locked again, but the licence screen still works.
      bed.clock.time = t0 + 16 * DAY
      expect(await ipc.send('auth:get-state')).toMatchObject({
        ok: false,
        error: { code: 'LICENCE_REQUIRED' }
      })
      expect(await ipc.send('licence:get-status')).toMatchObject({
        ok: true,
        data: { state: 'expired' }
      })
    })
  })
})

describe('the machine code', () => {
  it('is the same every time, hides the computer id, and differs between computers', () => {
    const a = machineCodeFor('x', () => 'guid-a')
    expect(a).toMatch(/^([0-9A-F]{4}-){3}[0-9A-F]{4}$/)
    expect(machineCodeFor('y', () => 'guid-a')).toBe(a)
    expect(machineCodeFor('x', () => 'guid-b')).not.toBe(a)
    expect(a).not.toContain('guid')
  })
})
