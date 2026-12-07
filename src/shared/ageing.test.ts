import { describe, expect, it } from 'vitest'
import { ageEntries, ageingBucketOf, ageingTotal, daysBetween, dueThisWeekEnd } from './ageing'

describe('ageing (M19-10, M19-11)', () => {
  it('counts whole store days and groups them 0–30, 31–60, 61–90 and over 90', () => {
    expect(daysBetween('2026-10-01', '2026-10-19')).toBe(18)
    expect(daysBetween('2026-10-19', '2026-10-19')).toBe(0)
    expect(daysBetween('2026-10-20', '2026-10-19')).toBe(0)
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1)
    expect([0, 30, 31, 60, 61, 90, 91, 400].map(ageingBucketOf)).toEqual([
      'days0to30',
      'days0to30',
      'days31to60',
      'days31to60',
      'days61to90',
      'days61to90',
      'over90',
      'over90'
    ])
  })

  it('lets credits settle the oldest charges first, and the groups add up to what is owed', () => {
    const ageing = ageEntries(
      [
        { date: '2026-10-19', amountMinor: 700_00 },
        { date: '2026-08-01', amountMinor: 2_000_00 },
        { date: '2026-10-19', amountMinor: -1_000_00 },
        { date: '2026-09-04', amountMinor: 500_00 }
      ],
      '2026-10-19'
    )
    expect(ageing).toEqual({
      days0to30: 700_00,
      days31to60: 500_00,
      days61to90: 1_000_00,
      over90: 0
    })
    expect(ageingTotal(ageing)).toBe(2_200_00)
  })

  it('has nothing to age when credits cover everything', () => {
    const ageing = ageEntries(
      [
        { date: '2026-09-01', amountMinor: 100_00 },
        { date: '2026-10-01', amountMinor: -250_00 }
      ],
      '2026-10-19'
    )
    expect(ageingTotal(ageing)).toBe(0)
  })

  it('keeps the week as today and the six days after', () => {
    expect(dueThisWeekEnd('2026-10-19')).toBe('2026-10-25')
    expect(dueThisWeekEnd('2026-12-29')).toBe('2027-01-04')
  })
})
