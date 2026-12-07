import { describe, expect, it } from 'vitest'
import {
  checkIdentifiers,
  cleanIdentifier,
  isImeiShaped,
  luhnValid,
  placeholderSerial,
  warrantyEndDate
} from './serials'

describe('cleanIdentifier', () => {
  it('trims and makes upper-case', () => {
    expect(cleanIdentifier('  sn-123/ab  ')).toEqual({ ok: true, value: 'SN-123/AB' })
  })

  it('stores an IMEI typed with spaces or hyphens as 15 digits', () => {
    expect(cleanIdentifier('35 6938 0356 43809')).toEqual({ ok: true, value: '356938035643809' })
    expect(cleanIdentifier('35-693803-564380-9')).toEqual({ ok: true, value: '356938035643809' })
  })

  it('refuses a space inside any other value', () => {
    expect(cleanIdentifier('SN 123')).toMatchObject({ ok: false })
  })

  it('refuses blank, too short, too long and odd characters', () => {
    expect(cleanIdentifier('   ')).toMatchObject({ ok: false })
    expect(cleanIdentifier('AB')).toMatchObject({ ok: false })
    expect(cleanIdentifier('A'.repeat(65))).toMatchObject({ ok: false })
    expect(cleanIdentifier('A'.repeat(64))).toMatchObject({ ok: true })
    expect(cleanIdentifier('SN#12')).toMatchObject({ ok: false })
  })

  it('refuses the placeholder prefix', () => {
    expect(cleanIdentifier('pending-serial-7')).toMatchObject({ ok: false })
  })

  it('keeps a 14 or 16 digit number as typed (not IMEI-shaped)', () => {
    expect(cleanIdentifier('35693803564380')).toEqual({ ok: true, value: '35693803564380' })
    expect(isImeiShaped('35693803564380')).toBe(false)
  })
})

describe('luhnValid', () => {
  it('accepts real check digits and refuses wrong ones', () => {
    expect(luhnValid('356938035643809')).toBe(true)
    expect(luhnValid('490154203237518')).toBe(true)
    expect(luhnValid('356938035643808')).toBe(false)
    expect(luhnValid('')).toBe(false)
    expect(luhnValid('12AB')).toBe(false)
  })
})

describe('checkIdentifiers', () => {
  it('passes a plain serial with no warning', () => {
    expect(checkIdentifiers('abc-123')).toEqual({
      ok: true,
      serialPrimary: 'ABC-123',
      serialSecondary: null,
      warnings: []
    })
  })

  it('warns, and does not refuse, an IMEI that fails the check digit', () => {
    const result = checkIdentifiers('356938035643808')
    expect(result).toMatchObject({ ok: true, serialPrimary: '356938035643808' })
    expect(result.ok && result.warnings).toHaveLength(1)
  })

  it('takes a Dual-SIM phone as two IMEI numbers', () => {
    expect(checkIdentifiers('356938035643809', '490154203237518')).toEqual({
      ok: true,
      serialPrimary: '356938035643809',
      serialSecondary: '490154203237518',
      warnings: []
    })
  })

  it('treats a blank second identifier as none', () => {
    expect(checkIdentifiers('356938035643809', '  ')).toMatchObject({
      ok: true,
      serialSecondary: null
    })
  })

  it('refuses a second identifier that follows the rules badly', () => {
    expect(checkIdentifiers('SN-1', '490154203237518')).toMatchObject({
      ok: false,
      field: 'serialSecondary'
    })
    expect(checkIdentifiers('356938035643809', 'SN-1')).toMatchObject({ ok: false })
    expect(checkIdentifiers('356938035643809', '356 938 035 643 809')).toMatchObject({ ok: false })
  })

  it('names the field that is wrong', () => {
    expect(checkIdentifiers('')).toMatchObject({ ok: false, field: 'serialPrimary' })
  })
})

it('makes the placeholder text for a device id', () => {
  expect(placeholderSerial(42)).toBe('PENDING-SERIAL-42')
})

describe('warranty end date (M25-08)', () => {
  const soldOn = (isoUtc: string): number => Date.parse(isoUtc)

  it('is the same date, that many months later', () => {
    expect(warrantyEndDate(soldOn('2026-12-07T06:00:00Z'), 12, 'Asia/Kolkata')).toBe('2027-12-07')
    expect(warrantyEndDate(soldOn('2026-12-07T06:00:00Z'), 1, 'Asia/Kolkata')).toBe('2027-01-07')
  })

  it('uses the last day of a shorter month', () => {
    expect(warrantyEndDate(soldOn('2026-01-31T06:00:00Z'), 1, 'Asia/Kolkata')).toBe('2026-02-28')
    expect(warrantyEndDate(soldOn('2027-08-31T06:00:00Z'), 6, 'Asia/Kolkata')).toBe('2028-02-29')
  })

  it('reads the sale date on the store calendar, not in UTC', () => {
    // 20:00 UTC on 6 Dec is already 7 Dec in Kolkata.
    expect(warrantyEndDate(soldOn('2026-12-06T20:00:00Z'), 12, 'Asia/Kolkata')).toBe('2027-12-07')
    expect(warrantyEndDate(soldOn('2026-12-06T20:00:00Z'), 12, 'UTC')).toBe('2027-12-06')
  })

  it('gives nothing when there is no warranty', () => {
    expect(warrantyEndDate(soldOn('2026-12-07T06:00:00Z'), 0, 'Asia/Kolkata')).toBeNull()
  })
})
