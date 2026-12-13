import { createRequire } from 'node:module'
import type * as ElectronUpdater from 'electron-updater'
import type { ResolvedUpdateFileInfo, UpdateInfo } from 'electron-updater'
import type { Logger } from '../logging/logger'
import type { VerifiedFeed } from './feedCheck'
import type { UpdaterPort } from './updateService'

/** The checked update list, handed over by the service for the updater to use. */
interface FeedSource {
  baseUrl: URL
  feed: VerifiedFeed | null
}

interface VerifiedFeedOptions {
  provider: 'custom'
  updateProvider: unknown
  source: FeedSource
}

/**
 * electron-updater normally downloads latest.yml itself. Here it is given the text we already
 * downloaded and checked the signature of, so the updater and the check always see the same list.
 */
function makeProvider(Provider: typeof ElectronUpdater.Provider) {
  return class VerifiedFeedProvider extends Provider<UpdateInfo> {
    private readonly source: FeedSource

    constructor(
      options: VerifiedFeedOptions,
      _updater: unknown,
      // The updater's own settings, passed straight to the base class (its type is not exported).
      runtimeOptions: never
    ) {
      super(runtimeOptions)
      this.source = options.source
    }

    async getLatestVersion(): Promise<UpdateInfo> {
      const feed = this.source.feed
      if (!feed) throw new Error('The update list has not been checked.')
      return feed.info as unknown as UpdateInfo
    }

    resolveFiles(info: UpdateInfo): ResolvedUpdateFileInfo[] {
      return info.files.map((file) => ({ url: new URL(file.url, this.source.baseUrl), info: file }))
    }
  }
}

/**
 * The real updater. Thin on purpose (see updateService.ts for the rules): it only connects
 * electron-updater to the service, so it is checked by trying a real update on Windows.
 */
export function createElectronUpdaterPort(
  feedUrl: string,
  logger: Logger,
  /** For the update rehearsal only (scripts/release/rehearse.ts): an updater made on purpose. */
  useUpdater?: ElectronUpdater.AppUpdater
): UpdaterPort {
  // electron-updater is a CommonJS package, so named imports do not work in StorePro's ES module
  // main process. It is loaded here, and only when updates are on.
  const loaded = createRequire(import.meta.url)('electron-updater') as typeof ElectronUpdater
  const { Provider } = loaded
  const autoUpdater = useUpdater ?? loaded.autoUpdater
  const VerifiedFeedProvider = makeProvider(Provider)
  const source: FeedSource = {
    baseUrl: new URL(feedUrl.endsWith('/') ? feedUrl : `${feedUrl}/`),
    feed: null
  }
  autoUpdater.logger = {
    info: (message) => logger.info(String(message)),
    warn: (message) => logger.warn(String(message)),
    error: (message) => logger.error(String(message)),
    debug: (message) => logger.debug(message)
  }
  // The owner decides when to download and when to install. A downloaded update is NOT installed
  // when StorePro closes: that path would skip the safety copy of the data that "Restart and
  // install" makes first. It never goes back to an older version.
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowDowngrade = false
  autoUpdater.setFeedURL({
    provider: 'custom',
    updateProvider: VerifiedFeedProvider,
    source
  } satisfies VerifiedFeedOptions as unknown as Parameters<typeof autoUpdater.setFeedURL>[0])

  return {
    async check(feed) {
      source.feed = feed
      const result = await autoUpdater.checkForUpdates()
      return result?.isUpdateAvailable ?? false
    },
    async download(onProgress) {
      const listener = (info: { percent: number }): void => onProgress(info.percent)
      autoUpdater.on('download-progress', listener)
      try {
        await autoUpdater.downloadUpdate()
      } finally {
        autoUpdater.off('download-progress', listener)
      }
    },
    quitAndInstall() {
      // Silent, and open StorePro again afterwards.
      autoUpdater.quitAndInstall(true, true)
    }
  }
}
