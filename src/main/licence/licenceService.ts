import {
  daysLeftUntil,
  LICENCE_CONTACT,
  trialEndedMessage,
  type LicenceState,
  type LicenceStatus
} from '@shared/licence'
import { AppError } from '@shared/ipc/errors'
import type { Clock } from '../lib/clock'
import type { Logger } from '../logging/logger'
import { readLicence, type LicencePayload } from './licenceToken'
import type { LicenceRepository } from './licenceRepository'

/** The clock may differ a little between a computer and the server, or change with the time zone. */
const CLOCK_TOLERANCE_MS = 12 * 60 * 60 * 1000
/** Ask the server for a fresh licence about this often, when it can be reached. */
const REFRESH_EVERY_MS = 6 * 60 * 60 * 1000
const REQUEST_TIMEOUT_MS = 15_000

export interface LicenceDeps {
  repo: LicenceRepository
  clock: Clock
  /** The key that checks a licence's signature. */
  publicKeyPem: string
  serverUrl: string
  /** This computer's code (see machineCode.ts). */
  machineCode: () => string
  appVersion: string
  /**
   * False in a developer's own run, so working on StorePro is never locked. A packaged build
   * always checks.
   */
  enforced: boolean
  fetch?: typeof fetch
  logger?: Logger
}

export interface ActivationInput {
  businessName: string
  phone: string
  email: string
}

/**
 * The licence and the 15-day trial. The licence is checked here, in the main process, and every
 * request except a few (about the app and the licence itself) is refused while it is not usable,
 * so a changed screen cannot get around it. Business data is never sent to the licence server:
 * only the shop's name, phone and email, this computer's code and the version.
 */
export class LicenceService {
  constructor(private readonly deps: LicenceDeps) {}

  /** True when StorePro may be used now. Cheap enough to ask before every request. */
  isUsable(): boolean {
    const state = this.status().state
    return state === 'trial' || state === 'active'
  }

  status(): LicenceStatus {
    const { repo, clock, deps } = this.parts()
    const machineCode = deps.machineCode()
    const base = {
      machineCode,
      contact: { ...LICENCE_CONTACT }
    }
    const make = (
      state: LicenceState,
      message: string,
      payload: LicencePayload | null = null
    ): LicenceStatus => ({
      state,
      plan: payload?.plan ?? null,
      businessName: payload?.businessName ?? null,
      startsAt: payload?.startsAt ?? null,
      expiresAt: payload?.expiresAt ?? null,
      daysLeft: payload ? daysLeftUntil(payload.expiresAt, clock.now()) : null,
      message,
      ...base
    })

    if (!deps.enforced) return make('active', 'This copy is not checked for a licence.')

    const token = repo.getToken()
    if (token === null) {
      return make(
        'not_activated',
        'Start your free trial to use StorePro. It takes a minute and needs the internet once.'
      )
    }
    const payload = readLicence(token, deps.publicKeyPem)
    if (!payload) {
      return make(
        'invalid',
        `The saved licence is damaged. Please contact ${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone}.`
      )
    }
    if (payload.machineId !== machineCode) {
      return make(
        'invalid',
        `This licence is for another computer. Please contact ${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone}.`,
        payload
      )
    }

    const now = clock.now()
    const lastSeen = repo.getLastSeen()
    if (
      (lastSeen !== null && now < lastSeen - CLOCK_TOLERANCE_MS) ||
      now < payload.startsAt - CLOCK_TOLERANCE_MS
    ) {
      return make(
        'invalid',
        `This computer's date looks wrong. Set the correct date and time, then open StorePro again. Or contact ${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone}.`,
        payload
      )
    }
    if (lastSeen === null || now - lastSeen > 60_000) repo.setLastSeen(Math.max(now, lastSeen ?? 0))

    if (now > payload.expiresAt) {
      return make(
        'expired',
        payload.plan === 'trial'
          ? trialEndedMessage()
          : `Your licence has ended. Please contact ${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone}.`,
        payload
      )
    }
    if (payload.plan === 'trial') {
      const days = daysLeftUntil(payload.expiresAt, now)
      return make(
        'trial',
        days <= 1 ? 'Your free trial ends today.' : `Your free trial has ${days} days left.`,
        payload
      )
    }
    return make('active', 'Licensed.', payload)
  }

  /** Starts the trial: asks the licence server, which decides whether this shop may have one. */
  async activate(input: ActivationInput): Promise<LicenceStatus> {
    const { deps } = this.parts()
    const reply = await this.post('/api/activate', {
      ...input,
      machineCode: deps.machineCode(),
      appVersion: deps.appVersion
    })
    this.accept(reply.token)
    return this.status()
  }

  /** A code Deep Web Studio made for this computer (for a shop that cannot reach the server). */
  applyCode(code: string): LicenceStatus {
    this.accept(code.replace(/\s+/g, ''))
    return this.status()
  }

  /**
   * Asks the server for the licence as it stands now (a paid licence, an extension or a block).
   * It is quiet: a computer with no internet keeps its licence as it is.
   */
  async refresh(force = false): Promise<LicenceStatus> {
    const { repo, clock, deps } = this.parts()
    const token = repo.getToken()
    const payload = token === null ? null : readLicence(token, deps.publicKeyPem)
    if (!deps.enforced || !payload) return this.status()
    const last = repo.getLastRefresh()
    if (!force && last !== null && clock.now() - last < REFRESH_EVERY_MS) return this.status()
    try {
      const reply = await this.post('/api/refresh', {
        licenceId: payload.licenceId,
        machineCode: deps.machineCode(),
        appVersion: deps.appVersion
      })
      repo.setLastRefresh(clock.now())
      this.accept(reply.token)
    } catch (failure) {
      deps.logger?.info('Licence refresh skipped', {
        reason: failure instanceof Error ? failure.message : 'unknown'
      })
    }
    return this.status()
  }

  private parts() {
    return { repo: this.deps.repo, clock: this.deps.clock, deps: this.deps }
  }

  /** Checks a licence and keeps it when it is good, for this computer, and not older than the one saved. */
  private accept(token: unknown): void {
    const { repo, deps } = this.parts()
    const payload = typeof token === 'string' ? readLicence(token, deps.publicKeyPem) : null
    if (!payload) {
      throw new AppError(
        'VALIDATION_FAILED',
        'That activation code is not valid. Check it and try again, or contact ' +
          `${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone}.`
      )
    }
    if (payload.machineId !== deps.machineCode()) {
      throw new AppError(
        'VALIDATION_FAILED',
        `That code is for a different computer. Please contact ${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone}.`
      )
    }
    const savedToken = repo.getToken()
    const saved = savedToken === null ? null : readLicence(savedToken, deps.publicKeyPem)
    // An old note never replaces a newer one, so an old trial code cannot undo a paid licence. The
    // exception is the same licence: a later note from the server (a block) always wins.
    if (saved && saved.licenceId !== payload.licenceId && payload.expiresAt < saved.expiresAt)
      return
    repo.setToken(token as string)
  }

  private async post(path: string, body: unknown): Promise<{ token: unknown }> {
    const { deps } = this.parts()
    const send = deps.fetch ?? fetch
    let response: Response
    try {
      response = await send(new URL(path, deps.serverUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
    } catch {
      throw new AppError(
        'CONFLICT',
        'Could not reach the activation server. Check the internet connection and try again. ' +
          `Or ask ${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone} for an activation code.`
      )
    }
    let data: { token?: unknown; error?: unknown } = {}
    try {
      data = (await response.json()) as typeof data
    } catch {
      // Not JSON: handled below.
    }
    if (!response.ok) {
      throw new AppError(
        'CONFLICT',
        typeof data.error === 'string'
          ? data.error
          : `The activation server could not do that. Please contact ${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone}.`
      )
    }
    return { token: data.token }
  }
}
