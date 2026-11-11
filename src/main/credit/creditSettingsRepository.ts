import type { CreditSettings } from '@shared/ipc/contract'
import { creditSettingsSchema, DEFAULT_OVERDUE_DAYS } from '@shared/schemas/credit'
import { Repository } from '../db/repository'

const CREDIT_SETTINGS_KEY = 'creditsettings'

/** Until the owner sets them: no default limit, and 30 days before money counts as overdue. */
export const DEFAULT_CREDIT_SETTINGS: CreditSettings = {
  defaultLimitMinor: null,
  overdueDays: DEFAULT_OVERDUE_DAYS
}

/** The store-wide credit settings (M17-05), kept in `app_settings`. */
export class CreditSettingsRepository extends Repository {
  get(): CreditSettings {
    const row = this.db.get<{ setting_value: string }>(
      'SELECT setting_value FROM app_settings WHERE setting_key = ?',
      [CREDIT_SETTINGS_KEY]
    )
    if (!row) return { ...DEFAULT_CREDIT_SETTINGS }
    try {
      const parsed = creditSettingsSchema.safeParse(JSON.parse(row.setting_value))
      return parsed.success ? parsed.data : { ...DEFAULT_CREDIT_SETTINGS }
    } catch {
      return { ...DEFAULT_CREDIT_SETTINGS }
    }
  }

  set(settings: CreditSettings): CreditSettings {
    const clean = creditSettingsSchema.parse(settings)
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [CREDIT_SETTINGS_KEY, JSON.stringify(clean), this.now()]
    )
    return clean
  }
}
