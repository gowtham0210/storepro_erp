import { isNewerVersion, parseVersion, type UpdateCheck } from '@shared/updates'
import type { Logger } from '../logging/logger'

const REQUEST_TIMEOUT_MS = 10_000

export interface UpdateDeps {
  /** The licence server, which also says which version is the latest (GET /api/config). */
  serverUrl: string
  /** The version running now. */
  appVersion: string
  fetch?: typeof fetch
  logger?: Logger
}

/**
 * "Check for updates". It only asks the server for the latest version number and a download link;
 * nothing about the shop is sent. StorePro never downloads or installs anything by itself: the
 * shop opens the link and runs the new installer, and its data stays where it is.
 */
export class UpdateService {
  constructor(private readonly deps: UpdateDeps) {}

  async check(): Promise<UpdateCheck> {
    const { appVersion, serverUrl, logger } = this.deps
    const send = this.deps.fetch ?? fetch
    const unavailable = (message: string): UpdateCheck => ({
      state: 'unavailable',
      currentVersion: appVersion,
      latestVersion: null,
      downloadUrl: null,
      message
    })

    let config: { version?: unknown; downloadUrl?: unknown }
    try {
      const response = await send(new URL('/api/config', serverUrl), {
        method: 'GET',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      })
      if (!response.ok) throw new Error(`The server answered ${response.status}`)
      config = (await response.json()) as typeof config
    } catch (failure) {
      logger?.info('Update check failed', {
        reason: failure instanceof Error ? failure.message : 'unknown'
      })
      return unavailable(
        'Could not check for updates. Check the internet connection and try again.'
      )
    }

    const latest = typeof config.version === 'string' ? config.version.trim() : ''
    if (!parseVersion(latest)) {
      return unavailable('The latest version is not known yet. Please try again later.')
    }
    if (!isNewerVersion(latest, appVersion)) {
      return {
        state: 'up_to_date',
        currentVersion: appVersion,
        latestVersion: latest,
        downloadUrl: null,
        message: `StorePro ${appVersion} is the latest version.`
      }
    }
    return {
      state: 'update_available',
      currentVersion: appVersion,
      latestVersion: latest,
      downloadUrl: safeDownloadUrl(config.downloadUrl),
      message: `StorePro ${latest} is ready. You have ${appVersion}.`
    }
  }
}

/** Only an https link is passed on to the screen. */
function safeDownloadUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}
