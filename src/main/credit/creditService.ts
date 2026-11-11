import type { CreditSettings, CustomerCreditInput, CustomerSummary } from '@shared/ipc/contract'
import { AppError } from '@shared/ipc/errors'
import { formatMoney } from '@shared/money'
import type { AuditLog } from '../audit/auditLog'
import { changesBetween } from '../audit/auditLog'
import { assertCan, type Actor } from '../auth/access'
import { conflict } from '../catalog/catalogService'
import type { CustomerRepository } from '../customers/customerRepository'
import type { Database } from '../db/database'
import type { StoreRepository } from '../store/storeRepository'
import type { CreditSettingsRepository } from './creditSettingsRepository'

export interface CreditServiceDeps {
  db: Database
  customers: CustomerRepository
  settings: CreditSettingsRepository
  store: StoreRepository
  audit: AuditLog
}

/**
 * Customer credit (Release 1.1, docs/customers.md §6 and docs/ledgers.md).
 *
 * M17-05: who may buy on credit and up to what limit. A customer is allowed
 * credit one by one. Their limit is their own, or the store-wide default
 * when they have none; a customer can't be allowed credit with neither,
 * because a limit is what keeps credit in check. Changing either needs
 * `credit.override` (a cashier asks a manager to approve the one change),
 * and every change is audited with what it was before.
 */
export class CreditService {
  constructor(private readonly deps: CreditServiceDeps) {}

  getSettings(_actor: Actor): CreditSettings {
    return this.deps.settings.get()
  }

  setSettings(actor: Actor, input: CreditSettings): CreditSettings {
    assertCan(actor, 'settings.edit')
    const { db, settings, customers, audit } = this.deps
    return db.transaction(() => {
      const before = settings.get()
      if (input.defaultLimitMinor === null && before.defaultLimitMinor !== null) {
        const relying = customers.countOnDefaultLimit()
        if (relying > 0) {
          throw conflict(
            'defaultLimitMinor',
            `${relying === 1 ? '1 customer uses' : `${relying} customers use`} the default limit. Give them a limit of their own first.`
          )
        }
      }
      const saved = settings.set(input)
      const changes = changesBetween(this.readableSettings(before), this.readableSettings(saved))
      if (changes) {
        audit.change({
          action: 'credit.settings_updated',
          actor,
          entity: { type: 'business', id: 1 },
          details: { changes }
        })
      }
      return saved
    })
  }

  /** Allow or stop credit for a customer, and set their own limit. */
  setCustomerCredit(actor: Actor, input: CustomerCreditInput): CustomerSummary {
    assertCan(actor, 'customer.manage')
    assertCan(actor, 'credit.override')
    const { db, customers, settings, audit } = this.deps
    db.transaction(() => {
      const before = customers.find(input.customerId)
      if (!before) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
      if (input.allowCredit && !before.active) {
        throw new AppError(
          'CONFLICT',
          `${before.name} is archived. Restore them before allowing credit.`
        )
      }
      if (
        input.allowCredit &&
        input.creditLimitMinor === null &&
        settings.get().defaultLimitMinor === null
      ) {
        throw conflict(
          'creditLimitMinor',
          'Enter a limit, or set a default limit for the store in Settings first'
        )
      }
      const was = { allowCredit: before.allowCredit, creditLimitMinor: before.creditLimitMinor }
      const now = { allowCredit: input.allowCredit, creditLimitMinor: input.creditLimitMinor }
      if (was.allowCredit === now.allowCredit && was.creditLimitMinor === now.creditLimitMinor) {
        return
      }
      customers.setCredit(input.customerId, now)
      audit.change({
        action: 'customer.credit_limit_changed',
        actor,
        entity: { type: 'customer', id: input.customerId },
        details: {
          name: before.name,
          before: this.readableCredit(was),
          after: this.readableCredit(now)
        }
      })
    })
    const saved = customers.find(input.customerId)
    if (!saved) throw new AppError('NOT_FOUND', 'That customer no longer exists.')
    return saved
  }

  private readableCredit(credit: { allowCredit: boolean; creditLimitMinor: number | null }): {
    allowCredit: boolean
    limit?: string
  } {
    if (!credit.allowCredit) return { allowCredit: false }
    return {
      allowCredit: true,
      limit:
        credit.creditLimitMinor === null ? 'store default' : this.money(credit.creditLimitMinor)
    }
  }

  private readableSettings(settings: CreditSettings): Record<string, string> {
    return {
      defaultLimit:
        settings.defaultLimitMinor === null ? 'none' : this.money(settings.defaultLimitMinor),
      overdueDays: `${settings.overdueDays} days`
    }
  }

  private money(minor: number): string {
    const currency = this.deps.store.get()?.currency
    if (!currency) throw new AppError('SETUP_REQUIRED', 'Set up the store first')
    return formatMoney(minor, currency)
  }
}
