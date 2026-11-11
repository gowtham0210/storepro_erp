import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useBusinessToday } from './useBusinessToday'

describe('useBusinessToday', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('moves on to the next day at midnight at the store while the screen stays open', () => {
    vi.useFakeTimers()
    // 23:58 in Chennai on 2026-10-19 (18:28 UTC).
    vi.setSystemTime(Date.UTC(2026, 9, 19, 18, 28))
    const { result } = renderHook(() => useBusinessToday('Asia/Kolkata'))
    expect(result.current).toBe('2026-10-19')

    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    expect(result.current).toBe('2026-10-19')

    act(() => {
      vi.advanceTimersByTime(2 * 60_000)
    })
    expect(result.current).toBe('2026-10-20')
  })
})
