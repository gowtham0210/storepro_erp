import type { ReturnPolicy } from '@shared/ipc/contract'
import { DEFAULT_RETURN_WINDOW_DAYS, returnPolicySchema } from '@shared/schemas/returns'
import { Repository } from '../db/repository'

const RETURN_POLICY_KEY = 'returnpolicy'

/** Until the owner changes it: a 7 day window that a manager may override, and no returns without an invoice (docs/returns.md §9). */
export const DEFAULT_RETURN_POLICY: ReturnPolicy = {
  windowDays: DEFAULT_RETURN_WINDOW_DAYS,
  managerCanOverride: true,
  // Returns without an invoice stay off until the owner sets a limit.
  noInvoiceLimitMinor: null
}

/** The store's return policy (M16-08), kept in `app_settings`. */
export class ReturnPolicyRepository extends Repository {
  get(): ReturnPolicy {
    const row = this.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [RETURN_POLICY_KEY]
    )
    if (!row) return { ...DEFAULT_RETURN_POLICY }
    try {
      const parsed = returnPolicySchema.safeParse(JSON.parse(row.setting_value))
      return parsed.success ? parsed.data : { ...DEFAULT_RETURN_POLICY }
    } catch {
      return { ...DEFAULT_RETURN_POLICY }
    }
  }

  set(policy: ReturnPolicy): ReturnPolicy {
    const clean = returnPolicySchema.parse(policy)
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [RETURN_POLICY_KEY, JSON.stringify(clean), this.now()]
    )
    return clean
  }
}
