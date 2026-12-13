import { randomUUID, timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { ReleaseError, ReleaseStore } from './releases.ts'
import { signLicence, type LicencePayload } from './token.ts'

const DAY_MS = 86_400_000
const MODULES = ['retail', 'electronics']
const CONTACT = 'Please contact Deep Web Studio on 8883666063.'

export interface AppOptions {
  /** Path of the SQLite file, or ':memory:'. */
  databasePath: string
  /** The Ed25519 private key (PEM) that signs licences. Keep it secret. */
  privateKeyPem: string
  /** Bearer token for the /admin routes. Empty turns the admin routes off. */
  adminToken: string
  trialDays?: number
  /** Where the installer can be downloaded (a link). Shown on the home page. */
  downloadUrl?: string
  /** Shown on the landing page next to the download button. */
  version?: string
  sizeMb?: number
  /** Folder for the update feed (installers). Left out, the feed is switched off. */
  releasesDir?: string
  /** Public key (PEM) that must verify every release's latest.yml signature. Left out, none is checked. */
  updatePublicKey?: string
  now?: () => number
  /** Requests one address may make to /api in an hour. */
  hourlyLimit?: number
}

export interface Request {
  method: string
  path: string
  body: unknown
  ip: string
  authorization?: string | undefined
  /** The shop's rollout bucket (0 to 99) from `?b=`; left out when it is not a valid one. */
  bucket?: number | undefined
}

export interface Response {
  status: number
  body: unknown
}

interface Row {
  licence_id: string
  machine_code: string
  business_name: string
  phone_key: string
  email_key: string
  phone: string
  email: string
  plan: 'trial' | 'paid'
  starts_at: number
  expires_at: number
  revoked: number
  created_at: number
  last_seen_at: number | null
  app_version: string | null
}

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max
    ? value.trim()
    : null

/**
 * The licence server: it gives a shop a 15-day trial once, signs the licence StorePro checks on the
 * computer, and lets Deep Web Studio extend, convert to paid, or block a licence. No shop's business
 * data ever reaches it; it keeps only the shop's name, phone and email, this computer's code and the
 * dates.
 */
export function createLicenceApp(options: AppOptions): {
  handle(request: Request): Response
  /** Like `handle`, and also the /admin/releases routes, which read and check large files. */
  handleAsync(request: Request): Promise<Response>
  isAdmin(authorization: string | undefined): boolean
  /** The update feed, or undefined when `releasesDir` was not given. */
  releases: ReleaseStore | undefined
  close(): void
} {
  const now = options.now ?? (() => Date.now())
  const trialDays = options.trialDays ?? 15
  const limit = options.hourlyLimit ?? 30
  const db = new DatabaseSync(options.databasePath)
  db.exec(`
    CREATE TABLE IF NOT EXISTS licences (
      licence_id TEXT PRIMARY KEY,
      machine_code TEXT NOT NULL UNIQUE,
      business_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL,
      phone_key TEXT NOT NULL,
      email_key TEXT NOT NULL,
      plan TEXT NOT NULL CHECK (plan IN ('trial', 'paid')),
      starts_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER,
      app_version TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS licences_phone ON licences (phone_key);
    CREATE INDEX IF NOT EXISTS licences_email ON licences (email_key);
  `)
  const releases = options.releasesDir
    ? new ReleaseStore(db, options.releasesDir, now, undefined, options.updatePublicKey)
    : undefined
  const hits = new Map<string, { windowStart: number; count: number }>()

  const tokenFor = (row: Row): string => {
    const ended = row.revoked === 1
    const payload: LicencePayload = {
      v: 1,
      licenceId: row.licence_id,
      machineId: row.machine_code,
      businessName: row.business_name,
      plan: row.plan,
      modules: MODULES,
      startsAt: row.starts_at,
      // A blocked licence is sent back as already ended, so the shop sees the contact message.
      expiresAt: ended ? Math.min(row.expires_at, now() - 1) : row.expires_at
    }
    return signLicence(payload, options.privateKeyPem)
  }

  const find = (id: string): Row | undefined =>
    db.prepare('SELECT * FROM licences WHERE licence_id = ?').get(id) as Row | undefined

  const tooMany = (ip: string): boolean => {
    const t = now()
    const entry = hits.get(ip)
    if (!entry || t - entry.windowStart > 3_600_000) {
      hits.set(ip, { windowStart: t, count: 1 })
      return false
    }
    entry.count += 1
    return entry.count > limit
  }

  const isAdmin = (header: string | undefined): boolean => {
    if (!options.adminToken) return false
    const given = Buffer.from((header ?? '').replace(/^Bearer\s+/i, ''))
    const wanted = Buffer.from(options.adminToken)
    return given.length === wanted.length && timingSafeEqual(given, wanted)
  }

  const asObject = (body: unknown): Record<string, unknown> =>
    typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}

  function activate(body: Record<string, unknown>): Response {
    const businessName = text(body['businessName'], 120)
    const phone = text(body['phone'], 20)
    const email = text(body['email'], 120)
    const machineCode = text(body['machineCode'], 40)
    const phoneKey = phone ? phone.replace(/\D/g, '').slice(-10) : ''
    if (
      !businessName ||
      !phone ||
      !email ||
      !machineCode ||
      phoneKey.length < 10 ||
      !email.includes('@')
    ) {
      return { status: 400, body: { error: 'Enter the shop name, a phone number and an email.' } }
    }
    const emailKey = email.toLowerCase()
    const same = db.prepare('SELECT * FROM licences WHERE machine_code = ?').get(machineCode) as
      Row | undefined
    // The same computer asking again gets the licence it already has: nothing is extended.
    if (same) return { status: 200, body: { token: tokenFor(same) } }
    const other = db
      .prepare('SELECT * FROM licences WHERE phone_key = ? OR email_key = ?')
      .get(phoneKey, emailKey) as Row | undefined
    if (other) {
      return {
        status: 409,
        body: { error: `A trial was already started for this phone number or email. ${CONTACT}` }
      }
    }
    const t = now()
    const row: Row = {
      licence_id: randomUUID(),
      machine_code: machineCode,
      business_name: businessName,
      phone,
      email,
      phone_key: phoneKey,
      email_key: emailKey,
      plan: 'trial',
      starts_at: t,
      expires_at: t + trialDays * DAY_MS,
      revoked: 0,
      created_at: t,
      last_seen_at: t,
      app_version: text(body['appVersion'], 20)
    }
    db.prepare(
      `INSERT INTO licences (licence_id, machine_code, business_name, phone, email, phone_key,
         email_key, plan, starts_at, expires_at, revoked, created_at, last_seen_at, app_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      row.licence_id,
      row.machine_code,
      row.business_name,
      row.phone,
      row.email,
      row.phone_key,
      row.email_key,
      row.plan,
      row.starts_at,
      row.expires_at,
      row.revoked,
      row.created_at,
      row.last_seen_at,
      row.app_version
    )
    return { status: 200, body: { token: tokenFor(row) } }
  }

  function refresh(body: Record<string, unknown>): Response {
    const id = text(body['licenceId'], 64)
    const machineCode = text(body['machineCode'], 40)
    const row = id ? find(id) : undefined
    if (!row || row.machine_code !== machineCode) {
      return { status: 404, body: { error: `This licence was not found. ${CONTACT}` } }
    }
    db.prepare('UPDATE licences SET last_seen_at = ?, app_version = ? WHERE licence_id = ?').run(
      now(),
      text(body['appVersion'], 20),
      row.licence_id
    )
    return { status: 200, body: { token: tokenFor(row) } }
  }

  function admin(method: string, path: string, body: Record<string, unknown>): Response {
    if (method === 'GET' && path === '/admin/licences') {
      const rows = db
        .prepare('SELECT * FROM licences ORDER BY created_at DESC')
        .all() as unknown as Row[]
      return {
        status: 200,
        body: {
          licences: rows.map((r) => ({
            licenceId: r.licence_id,
            businessName: r.business_name,
            phone: r.phone,
            email: r.email,
            machineCode: r.machine_code,
            plan: r.plan,
            startsAt: r.starts_at,
            expiresAt: r.expires_at,
            revoked: r.revoked === 1,
            lastSeenAt: r.last_seen_at,
            appVersion: r.app_version
          }))
        }
      }
    }
    if (method !== 'POST') return { status: 404, body: { error: 'Not found' } }
    const id = text(body['licenceId'], 64)
    const row = id ? find(id) : undefined
    if (path === '/admin/issue') {
      // An activation code made by hand, for a computer that cannot reach this server.
      const machineCode = text(body['machineCode'], 40)
      const businessName = text(body['businessName'], 120)
      const days = Number(body['days'])
      const plan = body['plan'] === 'paid' ? 'paid' : 'trial'
      if (!machineCode || !businessName || !Number.isFinite(days) || days < 1 || days > 3650) {
        return {
          status: 400,
          body: { error: 'Give machineCode, businessName and days (1 to 3650).' }
        }
      }
      const t = now()
      const existing = db
        .prepare('SELECT * FROM licences WHERE machine_code = ?')
        .get(machineCode) as Row | undefined
      if (existing) {
        const expiresAt = Math.max(t, existing.expires_at) + days * DAY_MS
        db.prepare(
          'UPDATE licences SET plan = ?, expires_at = ?, revoked = 0 WHERE licence_id = ?'
        ).run(plan, expiresAt, existing.licence_id)
        return {
          status: 200,
          body: { token: tokenFor({ ...existing, plan, expires_at: expiresAt, revoked: 0 }) }
        }
      }
      const created: Row = {
        licence_id: randomUUID(),
        machine_code: machineCode,
        business_name: businessName,
        phone: text(body['phone'], 20) ?? '',
        email: text(body['email'], 120) ?? '',
        phone_key: `manual-${randomUUID()}`,
        email_key: `manual-${randomUUID()}`,
        plan,
        starts_at: t,
        expires_at: t + days * DAY_MS,
        revoked: 0,
        created_at: t,
        last_seen_at: null,
        app_version: null
      }
      db.prepare(
        `INSERT INTO licences (licence_id, machine_code, business_name, phone, email, phone_key,
           email_key, plan, starts_at, expires_at, revoked, created_at, last_seen_at, app_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        created.licence_id,
        created.machine_code,
        created.business_name,
        created.phone,
        created.email,
        created.phone_key,
        created.email_key,
        created.plan,
        created.starts_at,
        created.expires_at,
        created.revoked,
        created.created_at,
        created.last_seen_at,
        created.app_version
      )
      return { status: 200, body: { token: tokenFor(created) } }
    }
    if (!row) return { status: 404, body: { error: 'No licence with that licenceId.' } }
    if (path === '/admin/extend') {
      const days = Number(body['days'])
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        return { status: 400, body: { error: 'days must be 1 to 3650.' } }
      }
      const expires = Math.max(now(), row.expires_at) + days * DAY_MS
      db.prepare('UPDATE licences SET expires_at = ? WHERE licence_id = ?').run(
        expires,
        row.licence_id
      )
      return { status: 200, body: { expiresAt: expires } }
    }
    if (path === '/admin/convert') {
      // Trial becomes paid, for this many days from now (or from its end if that is later).
      const days = Number(body['days'])
      if (!Number.isFinite(days) || days < 1 || days > 3650) {
        return { status: 400, body: { error: 'days must be 1 to 3650.' } }
      }
      const expires = Math.max(now(), row.expires_at) + days * DAY_MS
      db.prepare(
        "UPDATE licences SET plan = 'paid', expires_at = ?, revoked = 0 WHERE licence_id = ?"
      ).run(expires, row.licence_id)
      return { status: 200, body: { expiresAt: expires } }
    }
    if (path === '/admin/revoke') {
      const revoked = body['revoked'] === false ? 0 : 1
      db.prepare('UPDATE licences SET revoked = ? WHERE licence_id = ?').run(
        revoked,
        row.licence_id
      )
      return { status: 200, body: { revoked: revoked === 1 } }
    }
    return { status: 404, body: { error: 'Not found' } }
  }

  const releaseFailure = (failure: unknown): Response => {
    if (failure instanceof ReleaseError)
      return { status: failure.status, body: { error: failure.message } }
    throw failure
  }

  async function adminReleases(
    method: string,
    path: string,
    body: Record<string, unknown>
  ): Promise<Response> {
    if (!releases)
      return { status: 404, body: { error: 'The update feed is not set up on this server.' } }
    const version = typeof body['version'] === 'string' ? body['version'].trim() : ''
    try {
      if (method === 'GET' && path === '/admin/releases') {
        return { status: 200, body: { releases: releases.list() } }
      }
      if (method !== 'POST') return { status: 404, body: { error: 'Not found' } }
      if (path === '/admin/releases/publish') {
        const notes = typeof body['notes'] === 'string' ? body['notes'].trim() : ''
        const percent = body['rolloutPercent'] === undefined ? 100 : Number(body['rolloutPercent'])
        return { status: 200, body: { release: await releases.publish(version, notes, percent) } }
      }
      if (path === '/admin/releases/rollout') {
        releases.setRollout(version, Number(body['percent']))
        return { status: 200, body: { releases: releases.list() } }
      }
      if (path === '/admin/releases/pause') {
        releases.setPaused(version, body['paused'] !== false)
        return { status: 200, body: { releases: releases.list() } }
      }
      if (path === '/admin/releases/latest') {
        releases.makeLatest(version)
        return { status: 200, body: { releases: releases.list() } }
      }
      return { status: 404, body: { error: 'Not found' } }
    } catch (failure) {
      return releaseFailure(failure)
    }
  }

  const app = {
    releases,
    isAdmin,
    async handleAsync(request: Request): Promise<Response> {
      if (request.path.startsWith('/admin/releases')) {
        if (!isAdmin(request.authorization)) {
          return { status: 401, body: { error: 'Admin token required.' } }
        }
        return adminReleases(request.method, request.path, asObject(request.body))
      }
      return this.handle(request)
    },
    handle(request: Request): Response {
      const { method, path } = request
      const body = asObject(request.body)
      if (path === '/api/health') return { status: 200, body: { ok: true } }
      if (path === '/api/config' && method === 'GET') {
        return {
          status: 200,
          body: {
            downloadUrl: options.downloadUrl ?? '',
            version: options.version ?? '',
            sizeMb: options.sizeMb ?? 0,
            trialDays,
            phone: '8883666063'
          }
        }
      }
      if (path === '/api/updates/latest' && method === 'GET') {
        // What the app shows when an update is ready: the live version and its notes.
        const live = releases?.latestFor(request.bucket ?? 100)
        return {
          status: 200,
          body: live
            ? { version: live.version, notes: live.notes, releasedAt: live.releasedAt }
            : { version: '', notes: '', releasedAt: null }
        }
      }
      if (path.startsWith('/admin/')) {
        if (!isAdmin(request.authorization)) {
          return { status: 401, body: { error: 'Admin token required.' } }
        }
        return admin(method, path, body)
      }
      if (method === 'POST' && (path === '/api/activate' || path === '/api/refresh')) {
        if (tooMany(request.ip)) {
          return { status: 429, body: { error: 'Too many requests. Please try again later.' } }
        }
        return path === '/api/activate' ? activate(body) : refresh(body)
      }
      return { status: 404, body: { error: 'Not found' } }
    },
    close() {
      db.close()
    }
  }
  return app
}
