import { isNewerVersion, UPDATE_BACKUP_FAILED, type UpdateStatus } from '@shared/updates'
import { AppError } from '@shared/ipc/errors'
import type { Clock } from '../lib/clock'
import type { Logger } from '../logging/logger'
import { FeedError, fetchNotes, fetchVerifiedFeed, type VerifiedFeed } from './feedCheck'

/**
 * The part of electron-updater this service uses. A small port, so the service can be tested with a
 * fake and the real updater is connected in one place (electronUpdaterPort.ts).
 */
export interface UpdaterPort {
  /** Tells the updater about the checked update list. True when it offers a newer version. */
  check(feed: VerifiedFeed): Promise<boolean>
  /** Downloads (only the changed parts when it can) and checks the installer's checksum. */
  download(onProgress: (percent: number) => void): Promise<void>
  /** Runs the downloaded installer without questions and opens StorePro again. */
  quitAndInstall(): void
}

export interface UpdateDeps {
  /** Where the update list is kept (https). */
  feedUrl: string
  /** The licence server, for the release notes. */
  serverUrl: string
  /** Public key that must verify the update list. */
  publicKeyPem: string
  /** This install's place in a staged rollout, 0 to 99 (see rolloutBucket.ts). */
  bucket: number
  appVersion: string
  /** Why this copy cannot update itself, or null when it can. */
  unsupportedReason: string | null
  port: UpdaterPort
  clock: Clock
  fetch?: typeof fetch
  logger?: Logger
  /** Called with every change of the status (the screens listen to it). */
  onChange?: (status: UpdateStatus) => void
  /** Closes the data cleanly before the installer runs. */
  prepareForInstall?: () => Promise<void>
  /** Runs `task` a little later, so the screen gets its answer first. Tests run it at once. */
  later?: (task: () => void) => void
}

/**
 * Check for updates, download and install, for the installed StorePro. The owner decides when to
 * download and when to install. Nothing is installed unless the update list carries our signature
 * and the installer matches the checksum in it. A failure never stops the shop from working: the
 * status just says what happened.
 */
export class UpdateService {
  private current: UpdateStatus
  private checking: Promise<UpdateStatus> | null = null
  private lastPercent = -1

  constructor(private readonly deps: UpdateDeps) {
    this.current = deps.unsupportedReason
      ? this.make('unsupported', { message: deps.unsupportedReason })
      : this.make('idle')
  }

  status(): UpdateStatus {
    return this.current
  }

  /**
   * Looks for a newer version. `quiet` is for the background check: a failure then leaves the
   * status as it was instead of showing an error nobody asked for.
   */
  check(options: { quiet?: boolean } = {}): Promise<UpdateStatus> {
    const phase = this.current.phase
    if (
      phase === 'unsupported' ||
      phase === 'downloading' ||
      phase === 'ready' ||
      phase === 'installing'
    ) {
      return Promise.resolve(this.current)
    }
    this.checking ??= this.doCheck(options.quiet === true).finally(() => {
      this.checking = null
    })
    return this.checking
  }

  private async doCheck(quiet: boolean): Promise<UpdateStatus> {
    const { deps } = this
    const before = this.current
    if (!quiet) this.set('checking', { message: 'Checking for updates…' })
    try {
      const feed = await fetchVerifiedFeed({
        feedUrl: deps.feedUrl,
        publicKeyPem: deps.publicKeyPem,
        bucket: deps.bucket,
        send: deps.fetch ?? fetch
      })
      const latest = feed.info.version
      const checkedAt = deps.clock.now()
      // Required only when the signed list says so and this very update satisfies it.
      const minimum = feed.info.minimumVersion
      const required =
        minimum !== null &&
        isNewerVersion(minimum, deps.appVersion) &&
        !isNewerVersion(minimum, latest)
      if (!isNewerVersion(latest, deps.appVersion) || !(await deps.port.check(feed))) {
        return this.set('up_to_date', {
          latestVersion: latest,
          minimumVersion: minimum,
          required: false,
          notes: '',
          checkedAt,
          message: `StorePro ${deps.appVersion} is the latest version.`
        })
      }
      const notes = await fetchNotes({
        serverUrl: deps.serverUrl,
        version: latest,
        bucket: deps.bucket,
        send: deps.fetch ?? fetch
      })
      return this.set('available', {
        latestVersion: latest,
        minimumVersion: minimum,
        required,
        notes,
        checkedAt,
        message: `StorePro ${latest} is ready. You have ${deps.appVersion}.`
      })
    } catch (failure) {
      deps.logger?.warn('Update check failed', {
        kind: failure instanceof FeedError ? failure.kind : 'unknown',
        reason: failure instanceof Error ? failure.message : 'unknown'
      })
      if (failure instanceof FeedError && failure.kind === 'none') {
        // Nothing is offered to this shop (yet): that is an answer, not a failure.
        if (quiet) return this.current
        return this.set('up_to_date', {
          checkedAt: deps.clock.now(),
          message: `StorePro ${deps.appVersion} is the latest version for you.`
        })
      }
      if (quiet) {
        // Nothing asked for, so nothing is shown: keep what was known before.
        this.current = before
        return before
      }
      return this.set('error', { message: this.messageFor(failure) })
    }
  }

  private messageFor(failure: unknown): string {
    if (failure instanceof FeedError) {
      if (failure.kind === 'network') {
        return 'Could not check for updates. Check the internet connection and try again.'
      }
      if (failure.kind === 'untrusted') {
        return 'This update could not be trusted, so it was not used. Please contact Deep Web Studio on 8883666063.'
      }
    }
    return 'The update information could not be read. Please try again later.'
  }

  /** Downloads the new version. The owner asks for this; it can take a few minutes on slow internet. */
  async download(): Promise<UpdateStatus> {
    if (this.current.phase === 'downloading' || this.current.phase === 'ready') return this.current
    if (this.current.phase !== 'available') {
      throw new AppError('CONFLICT', 'There is no update to download. Check for updates first.')
    }
    this.lastPercent = -1
    this.set('downloading', { percent: 0, message: 'Downloading the update…' })
    try {
      await this.deps.port.download((percent) => this.progress(percent))
      return this.set('ready', {
        percent: null,
        message: `StorePro ${this.current.latestVersion ?? ''} is downloaded and ready to install.`
      })
    } catch (failure) {
      this.deps.logger?.warn('Update download failed', {
        reason: failure instanceof Error ? failure.message : 'unknown'
      })
      return this.set('error', {
        percent: null,
        message:
          'The update could not be downloaded or did not pass its check. Check the internet connection and try again.'
      })
    }
  }

  private progress(percent: number): void {
    const whole = Math.max(0, Math.min(100, Math.floor(percent)))
    // The updater reports many times a second; the screen only needs each whole percent.
    if (whole === this.lastPercent || this.current.phase !== 'downloading') return
    this.lastPercent = whole
    this.set('downloading', { percent: whole, message: `Downloading the update… ${whole}%` })
  }

  /**
   * Makes a safety copy of the shop's data, then closes StorePro and runs the installer. If the
   * copy cannot be made, nothing happens until the owner chooses to go on without it.
   */
  install(input: { withoutBackup: boolean }, makeBackup: () => void): UpdateStatus {
    if (this.current.phase !== 'ready') {
      throw new AppError('CONFLICT', 'The update is not downloaded yet.')
    }
    if (!input.withoutBackup) {
      try {
        makeBackup()
      } catch (failure) {
        this.deps.logger?.warn('Safety copy before update failed', {
          reason: failure instanceof Error ? failure.message : 'unknown'
        })
        throw new AppError(
          'CONFLICT',
          'A safety copy of your data could not be made before the update.',
          { reason: UPDATE_BACKUP_FAILED }
        )
      }
    }
    const status = this.set('installing', {
      message: 'StorePro is closing to install the update. It will open again by itself.'
    })
    const later = this.deps.later ?? ((task: () => void) => void setTimeout(task, 400))
    later(() => {
      void (async () => {
        try {
          await this.deps.prepareForInstall?.()
          this.deps.port.quitAndInstall()
        } catch (failure) {
          this.deps.logger?.error('Update install failed', {
            reason: failure instanceof Error ? failure.message : 'unknown'
          })
          this.set('error', { message: 'The update could not be installed. Please try again.' })
        }
      })()
    })
    return status
  }

  private make(phase: UpdateStatus['phase'], over: Partial<UpdateStatus> = {}): UpdateStatus {
    return {
      phase,
      currentVersion: this.deps.appVersion,
      latestVersion: null,
      minimumVersion: null,
      required: false,
      notes: '',
      percent: null,
      message: '',
      checkedAt: null,
      ...over
    }
  }

  private set(phase: UpdateStatus['phase'], over: Partial<UpdateStatus> = {}): UpdateStatus {
    this.current = {
      ...this.current,
      phase,
      percent: null,
      message: '',
      ...over
    }
    this.deps.onChange?.(this.current)
    return this.current
  }
}
