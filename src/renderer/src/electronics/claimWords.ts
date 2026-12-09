import type {
  WarrantyClaimStatus,
  WarrantyClaimStep,
  WarrantyClaimStepType
} from '@shared/ipc/contract'
import type { Tone } from '../components/ui'

/** M25-15: a claim's status on a badge. */
export function claimStatusLabel(status: WarrantyClaimStatus): { text: string; tone: Tone } {
  switch (status) {
    case 'OPEN':
      return { text: 'Open', tone: 'warning' }
    case 'SENT':
      return { text: 'With the service centre', tone: 'info' }
    case 'REPAIRED':
      return { text: 'Repaired, to hand back', tone: 'success' }
    case 'REPLACED':
      return { text: 'Replaced, to hand back', tone: 'success' }
    case 'REJECTED':
      return { text: 'Rejected, to hand back', tone: 'danger' }
    case 'HANDED_BACK':
      return { text: 'Handed back', tone: 'neutral' }
    case 'CANCELLED':
      return { text: 'Cancelled', tone: 'neutral' }
  }
}

const STEP_WORDS: Record<WarrantyClaimStepType, string> = {
  SENT: 'Sent to the service centre',
  REPAIRED: 'Repaired',
  REPLACED: 'Replaced with a new device',
  REJECTED: 'Rejected',
  HANDED_BACK: 'Handed back to the customer',
  CANCELLED: 'Cancelled'
}

/** One step of a claim in plain words. */
export function stepText(step: WarrantyClaimStep): string {
  const parts = [STEP_WORDS[step.type]]
  if (step.serviceCentre) parts.push(`(${step.serviceCentre})`)
  if (step.replacementSerial) parts.push(step.replacementSerial)
  return parts.join(' ')
}

/** The claim statuses a person can filter the list by, in the order of a claim's life. */
export const CLAIM_FILTERS = [
  ['unfinished', 'Not finished'],
  ['OPEN', 'Open'],
  ['SENT', 'With the service centre'],
  ['REPAIRED', 'Repaired'],
  ['REPLACED', 'Replaced'],
  ['REJECTED', 'Rejected'],
  ['HANDED_BACK', 'Handed back'],
  ['CANCELLED', 'Cancelled'],
  ['all', 'All claims']
] as const

export type ClaimFilter = (typeof CLAIM_FILTERS)[number][0]

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Whole days a claim has been open: up to now while it is not finished, up to the step that
 * finished it otherwise. Counted in elapsed days, so it does not depend on the time zone.
 */
export function daysOpen(
  claim: { status: WarrantyClaimStatus; openedAt: number; statusAt: number },
  now: number
): number {
  const finished = claim.status === 'HANDED_BACK' || claim.status === 'CANCELLED'
  const end = finished ? claim.statusAt : now
  return Math.max(0, Math.floor((end - claim.openedAt) / DAY_MS))
}

export function daysText(days: number): string {
  return days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`
}
