/**
 * The 15-day trial and the licence (Release 1.3). A shop activates once, over the internet, and
 * gets a signed licence that StorePro checks on the computer; after that the trial is counted
 * there without the internet. Pure and shared, so the screens and the main process agree.
 */

/** How long a trial lasts, counted from the moment it is activated. */
export const LICENCE_TRIAL_DAYS = 15

/** Who to call when a trial has ended or something is wrong with the licence. */
export const LICENCE_CONTACT = { company: 'Deep Web Studio', phone: '8883666063' } as const

/** Both the retail and the Electronics module come with the trial and with a paid licence. */
export const LICENCE_MODULES = ['retail', 'electronics'] as const

export type LicencePlan = 'trial' | 'paid'

/**
 * - `not_activated`: nothing yet; the shop must activate.
 * - `trial`: inside the 15 days.
 * - `active`: a paid licence (or a build that does not check, such as a developer's).
 * - `expired`: the trial or the paid period is over.
 * - `invalid`: the saved licence is damaged, is for another computer, or the clock was moved back.
 */
export type LicenceState = 'not_activated' | 'trial' | 'active' | 'expired' | 'invalid'

export interface LicenceStatus {
  state: LicenceState
  plan: LicencePlan | null
  businessName: string | null
  /** Epoch milliseconds. */
  startsAt: number | null
  expiresAt: number | null
  /** Whole days left, rounded up; 0 on the last day. Null when there is no licence. */
  daysLeft: number | null
  /** Plain words for the screen: why it is locked, or what the trial is. */
  message: string
  /** This computer's code, so Deep Web Studio can issue an activation code by hand. */
  machineCode: string
  contact: { company: string; phone: string }
}

/** True when the shop may use StorePro now. */
export function isUsable(state: LicenceState): boolean {
  return state === 'trial' || state === 'active'
}

const DAY_MS = 86_400_000

/** Whole days left until `expiresAt`, rounded up, never below zero. */
export function daysLeftUntil(expiresAt: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAt - now) / DAY_MS))
}

/** The words for a trial that has ended. */
export function trialEndedMessage(): string {
  return `Your ${LICENCE_TRIAL_DAYS}-day trial has ended. Please contact ${LICENCE_CONTACT.company} on ${LICENCE_CONTACT.phone}.`
}
