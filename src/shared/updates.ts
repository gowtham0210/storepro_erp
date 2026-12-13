/**
 * Check for updates. The licence server says which StorePro version is the latest and where to
 * download it; the app compares that with the version running now. Pure and shared, so the main
 * process and the screens agree.
 */

/**
 * - `idle`: nothing checked yet.
 * - `checking`: asking the server.
 * - `up_to_date`: this is the latest version.
 * - `available`: a newer version is ready to download.
 * - `downloading`: the new version is coming down (see `percent`).
 * - `ready`: downloaded and checked; install it when the shop is ready.
 * - `installing`: StorePro is closing to run the new installer.
 * - `error`: the check or the download failed (see `message`).
 * - `unsupported`: this copy cannot update itself (see `message`).
 */
export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error'
  | 'unsupported'

export interface UpdateStatus {
  phase: UpdatePhase
  /** The version running now, for example "1.2.2". */
  currentVersion: string
  /** The newest version the server offers, once known. */
  latestVersion: string | null
  /**
   * The oldest version allowed to keep running, from the signed update list. When the running
   * version is older, `required` is true and StorePro asks for the update before anything else.
   */
  minimumVersion: string | null
  required: boolean
  /** What is new in `latestVersion`, in plain words from the developers. Empty when not known. */
  notes: string
  /** 0 to 100 while downloading, otherwise null. */
  percent: number | null
  /** Plain words for the screen. */
  message: string
  /** Epoch milliseconds of the last finished check, or null. */
  checkedAt: number | null
}

/** Text of the `details.reason` when an install stopped because the safety copy could not be made. */
export const UPDATE_BACKUP_FAILED = 'backup-failed'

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
