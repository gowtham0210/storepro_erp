import type { CustomerCreditStatus } from '@shared/ipc/contract'
import type { CustomerRepository } from '../customers/customerRepository'
import type { CreditSettingsRepository } from './creditSettingsRepository'
import type { CustomerLedgerRepository } from './customerLedgerRepository'

/**
 * M17-08: what a customer owes against what they may owe. Shared by checkout
 * (which enforces the limit) and the billing screen (which shows it), so the
 * two can never work it out differently.
 */
export class CreditLimits {
  constructor(
    private readonly deps: {
      customers: CustomerRepository
      settings: CreditSettingsRepository
      ledger: CustomerLedgerRepository
    }
  ) {}

  /** Null when the customer does not exist. */
  status(customerId: number): CustomerCreditStatus | null {
    const customer = this.deps.customers.find(customerId)
    if (!customer) return null
    const limitMinor = customer.creditLimitMinor ?? this.deps.settings.get().defaultLimitMinor
    const balanceMinor = this.deps.ledger.balance(customerId)
    return {
      customerId,
      allowCredit: customer.allowCredit,
      limitMinor,
      usesDefaultLimit: customer.creditLimitMinor === null,
      balanceMinor,
      availableMinor: limitMinor === null ? null : Math.max(0, limitMinor - balanceMinor)
    }
  }
}
