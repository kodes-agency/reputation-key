import { describe, expect, it } from 'vitest'
import {
  PROVIDER_LATENCY_MEDIAN_MILLIS,
  createLatencySampler,
  createSeededRandom,
} from './capacity-latency.test-fixtures'

const quantile = (sorted: readonly number[], share: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] as number

describe('the fake provider latency', () => {
  it('draws the same sequence from the same seed and another from another', () => {
    const first = createLatencySampler({ seed: 7 })
    const second = createLatencySampler({ seed: 7 })
    const other = createLatencySampler({ seed: 8 })
    const draws = Array.from({ length: 20 }, first)
    expect(Array.from({ length: 20 }, second)).toEqual(draws)
    expect(Array.from({ length: 20 }, other)).not.toEqual(draws)
  })

  it('has a median near 2.8 s and a p90 near 6.7 s', () => {
    const sample = createLatencySampler({ seed: 20_261_204 })
    const draws = Array.from({ length: 40_000 }, sample).sort((a, b) => a - b)

    expect(quantile(draws, 0.5)).toBeGreaterThan(PROVIDER_LATENCY_MEDIAN_MILLIS * 0.97)
    expect(quantile(draws, 0.5)).toBeLessThan(PROVIDER_LATENCY_MEDIAN_MILLIS * 1.03)
    expect(quantile(draws, 0.9)).toBeGreaterThan(6_300)
    expect(quantile(draws, 0.9)).toBeLessThan(7_100)
    expect(draws[0]).toBeGreaterThanOrEqual(1)
  })

  it('draws uniform numbers in [0, 1) from the seeded generator', () => {
    const random = createSeededRandom(1)
    const draws = Array.from({ length: 1_000 }, random)
    expect(draws.every((value) => value >= 0 && value < 1)).toBe(true)
    expect(new Set(draws).size).toBe(1_000)
  })
})
