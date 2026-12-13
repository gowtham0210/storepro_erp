import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { rolloutBucket } from './rolloutBucket'

describe('rollout bucket', () => {
  it('is a whole number from 0 to 99 that never changes for the same install', () => {
    const id = randomUUID()
    const bucket = rolloutBucket(id)
    expect(Number.isInteger(bucket) && bucket >= 0 && bucket <= 99).toBe(true)
    expect(rolloutBucket(id)).toBe(bucket)
  })

  it('spreads shops evenly enough for a 10% rollout to reach about 10% of them', () => {
    const counts = new Array<number>(100).fill(0)
    for (let i = 0; i < 20_000; i += 1) {
      const bucket = rolloutBucket(randomUUID())
      counts[bucket] = (counts[bucket] ?? 0) + 1
    }
    const firstTen = counts.slice(0, 10).reduce((a, b) => a + b, 0)
    expect(firstTen / 20_000).toBeGreaterThan(0.09)
    expect(firstTen / 20_000).toBeLessThan(0.11)
    expect(counts.every((n) => n > 100)).toBe(true)
  })
})
