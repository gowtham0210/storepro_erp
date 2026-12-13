import { describe, expect, it } from 'vitest'
import { isNewerVersion, parseVersion } from './updates'

describe('versions', () => {
  it('reads plain dotted numbers, with or without a v', () => {
    expect(parseVersion('1.2.2')).toEqual([1, 2, 2])
    expect(parseVersion('v1.10.0')).toEqual([1, 10, 0])
    expect(parseVersion('1.2.2-beta')).toBeNull()
    expect(parseVersion('')).toBeNull()
    expect(parseVersion('abc')).toBeNull()
  })

  it('compares numbers, not text: 1.10 is newer than 1.9', () => {
    expect(isNewerVersion('1.10.0', '1.9.9')).toBe(true)
    expect(isNewerVersion('1.2.3', '1.2.2')).toBe(true)
    expect(isNewerVersion('2.0', '1.9.9')).toBe(true)
  })

  it('is not newer when equal, older or unreadable', () => {
    expect(isNewerVersion('1.2.2', '1.2.2')).toBe(false)
    expect(isNewerVersion('1.2', '1.2.0')).toBe(false)
    expect(isNewerVersion('1.2.1', '1.2.2')).toBe(false)
    expect(isNewerVersion('', '1.2.2')).toBe(false)
    expect(isNewerVersion('latest', '1.2.2')).toBe(false)
  })
})
