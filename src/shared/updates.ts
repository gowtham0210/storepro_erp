/**
 * Check for updates. The licence server says which StorePro version is the latest and where to
 * download it; the app compares that with the version running now. Pure and shared, so the main
 * process and the screens agree.
 */

/**
 * - `up_to_date`: this is the latest version.
 * - `update_available`: a newer version can be downloaded.
 * - `unavailable`: the answer could not be found (no internet, or the server did not answer).
 */
export type UpdateState = 'up_to_date' | 'update_available' | 'unavailable'

export interface UpdateCheck {
  state: UpdateState
  /** The version running now, for example "1.2.2". */
  currentVersion: string
  /** The newest version the server knows, or null when it could not be found. */
  latestVersion: string | null
  /** An https link to the installer, only when an update is available and the link is safe. */
  downloadUrl: string | null
  /** Plain words for the screen. */
  message: string
}

/** "1.2.10" becomes [1, 2, 10]. Returns null when it is not a plain dotted number like 1.2.3. */
export function parseVersion(version: string): number[] | null {
  const parts = version.trim().replace(/^v/i, '').split('.')
  if (parts.length < 1 || parts.length > 4) return null
  const numbers = parts.map((part) => (/^\d{1,6}$/.test(part) ? Number(part) : NaN))
  return numbers.some(Number.isNaN) ? null : numbers
}

/** True only when `latest` is clearly higher than `current`. A version we cannot read is never newer. */
export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest)
  const b = parseVersion(current)
  if (!a || !b) return false
  const length = Math.max(a.length, b.length)
  for (let i = 0; i < length; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff > 0
  }
  return false
}
