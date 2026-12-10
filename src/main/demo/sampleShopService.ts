import type { SessionUser, StoreProfileInput } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import type { AuthService } from '../auth/authService'
import type { Database } from '../db/database'
import { Repository } from '../db/repository'
import type { HandlerMap } from '../ipc/serviceHost'
import type { Clock, SteppedClock } from '../lib/clock'
import type { Logger } from '../logging/logger'
import type { StoreService } from '../store/storeService'
import { createInvoker } from './invoker'
import { fillSampleShop } from './sampleActivity'

const MARKER = 'sample.shop'

/** The sign-in of the sample shop. It is shown on the screen, so it protects nothing: it is a demo. */
export const SAMPLE_ADMINISTRATOR = {
  displayName: 'Demo Owner',
  username: 'demo',
  password: 'sample-shop-2026'
}

/** A grocery in Chennai, registered for GST. The GSTIN is the GST portal's published example. */
const SAMPLE_STORE: StoreProfileInput = {
  name: 'Sample Provision Store',
  addressLine1: '24 Gandhi Road',
  addressLine2: null,
  city: 'Chennai',
  regionCode: 'TN',
  postalCode: '600017',
  countryCode: 'IN',
  phone: '+91 44 2345 6789',
  email: null,
  taxRegistrationNumber: '33AAPFU0939F1ZV',
  currencyCode: 'INR',
  timeZone: 'Asia/Kolkata',
  businessTypeCode: 'grocery',
  pricesIncludeTax: true,
  allowNegativeStock: false,
  receiptHeader: null,
  receiptFooter: 'Sample shop. Thank you! Visit again.',
  invoicePrefix: 'INV'
}

class SampleShopRepository extends Repository {
  isSample(): boolean {
    return (
      this.db.get<{ setting_value: string }>(
        'SELECT setting_value FROM app_settings WHERE setting_key = ?',
        [MARKER]
      )?.setting_value === '1'
    )
  }

  mark(): void {
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, '1', ?)
       ON CONFLICT (setting_key) DO UPDATE SET setting_value = '1', updated_at = excluded.updated_at`,
      [MARKER, this.now()]
    )
  }
}

export interface SampleShopServiceDeps {
  db: Database
  clock: Clock
  /** The clock the other services use, stepped back while the sample shop is filled in. */
  steppedClock: SteppedClock
  store: StoreService
  auth: AuthService
  logger: Logger
  /**
   * Throws the sample data away and opens StorePro again at the first-run set-up. The licence and
   * trial are kept. Called only for a sample shop.
   */
  startRealShop: () => void
}

/**
 * The sample shop: a ready-made store a visitor can try, a marketing person can demonstrate, and a
 * tester can use, without typing a thing. It is filled in through the real handlers, so what they
 * see is what a shop's own data would look like. Nothing is added to a real shop: loading needs a
 * StorePro that has not been set up, and "Start my real shop" works only on a sample shop.
 */
export class SampleShopService {
  private readonly repository: SampleShopRepository
  private handlers: HandlerMap | null = null

  constructor(private readonly deps: SampleShopServiceDeps) {
    this.repository = new SampleShopRepository(deps.db, deps.clock)
  }

  /** Gives the service the handlers it fills the shop in through. Set once, by `createHandlers`. */
  bind(handlers: HandlerMap): void {
    this.handlers = handlers
  }

  isSample(): boolean {
    return this.repository.isSample()
  }

  /** What the banner shows: whether this is a sample shop, and the sign-in to use after signing out. */
  status(): { isSample: boolean; username: string | null; password: string | null } {
    const isSample = this.isSample()
    return {
      isSample,
      username: isSample ? SAMPLE_ADMINISTRATOR.username : null,
      password: isSample ? SAMPLE_ADMINISTRATOR.password : null
    }
  }

  /** First run only: sets the sample store up, signs the demo owner in and fills the shop. */
  async load(): Promise<SessionUser> {
    const { store, auth, logger, steppedClock } = this.deps
    if (!this.handlers) throw new Error('The sample shop has no handlers to fill the shop with')
    if (store.isConfigured()) throw new AppError('CONFLICT', 'StorePro is already set up.')

    const user = await store.completeSetup({
      store: SAMPLE_STORE,
      administrator: SAMPLE_ADMINISTRATOR
    })
    // Marked before the data goes in, so even a half-filled shop is known to be a sample.
    this.repository.mark()
    const actor = auth.authorize('signed-in', {})
    if (!actor) throw new Error('The demo owner is not signed in')
    const invoke = createInvoker(this.handlers, actor)
    try {
      const { products, steps } = await fillSampleShop(invoke, steppedClock)
      const failed = steps.filter((s) => s.startsWith('failed'))
      logger.info('Sample shop loaded', { products, failed: failed.length })
      for (const line of failed) logger.warn('Sample shop step failed', { line })
      // Made now so the reminder to save a recovery key does not show in a demo.
      await invoke('auth:create-recovery-key', { currentPassword: SAMPLE_ADMINISTRATOR.password })
    } finally {
      steppedClock.reset()
    }
    return user
  }

  /** Wipes the sample shop and starts again at set-up. Refused for a real shop. */
  startRealShop(): void {
    if (!this.isSample()) {
      throw new AppError(
        'CONFLICT',
        'This is not a sample shop. StorePro will not delete a real shop.'
      )
    }
    this.deps.startRealShop()
  }
}
