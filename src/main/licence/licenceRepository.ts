import { randomUUID } from 'node:crypto'
import { Repository } from '../db/repository'

const TOKEN = 'licence.token'
const LAST_SEEN = 'licence.lastseen'
const LAST_REFRESH = 'licence.lastrefresh'
const INSTALL_ID = 'licence.installid'

/** The licence and its small notes, kept on the computer in `app_settings` with the other device settings. */
export class LicenceRepository extends Repository {
  private read(key: string): string | null {
    return (
      this.db.get<{ setting_value: string }>(
        'SELECT setting_value FROM app_settings WHERE setting_key = ?',
        [key]
      )?.setting_value ?? null
    )
  }

  private write(key: string, value: string): void {
    this.db.run(
      `INSERT INTO app_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (setting_key) DO UPDATE SET
         setting_value = excluded.setting_value,
         updated_at = excluded.updated_at`,
      [key, value, this.now()]
    )
  }

  getToken(): string | null {
    return this.read(TOKEN)
  }

  setToken(token: string): void {
    this.write(TOKEN, token)
  }

  /** The latest moment this computer's clock has shown, to notice a clock set back. */
  getLastSeen(): number | null {
    const value = Number(this.read(LAST_SEEN))
    return Number.isFinite(value) && value > 0 ? value : null
  }

  setLastSeen(at: number): void {
    this.write(LAST_SEEN, String(at))
  }

  getLastRefresh(): number | null {
    const value = Number(this.read(LAST_REFRESH))
    return Number.isFinite(value) && value > 0 ? value : null
  }

  setLastRefresh(at: number): void {
    this.write(LAST_REFRESH, String(at))
  }

  /** A random id made on first run; used for the machine code only when the system's own id is unreadable. */
  installId(): string {
    const saved = this.read(INSTALL_ID)
    if (saved) return saved
    const made = randomUUID()
    this.write(INSTALL_ID, made)
    return made
  }
}
