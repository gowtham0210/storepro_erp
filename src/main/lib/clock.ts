/** Source of the current time, injectable so tests and services are deterministic. */
export interface Clock {
  /** Unix epoch milliseconds (UTC). */
  now(): number
}

export const systemClock: Clock = { now: () => Date.now() }

/**
 * A clock that can be set to an earlier moment and then keeps ticking from there. Only the sample
 * shop uses it, to date its sales, bills and payments over the last weeks so the reports look
 * lived in. Everything else sees an ordinary clock (offset zero).
 */
export class SteppedClock implements Clock {
  private offsetMs = 0

  now(): number {
    return Date.now() - this.offsetMs
  }

  /** Make "now" the given moment, but never a moment in the future. */
  travelTo(epochMs: number): void {
    this.offsetMs = Math.max(0, Date.now() - epochMs)
  }

  /** Back to the real time. */
  reset(): void {
    this.offsetMs = 0
  }
}
