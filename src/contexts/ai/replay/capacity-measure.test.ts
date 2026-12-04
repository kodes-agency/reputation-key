import { describe, expect, it } from 'vitest'
import { peakInAMinute, sustainedPerMinute } from './capacity-measure.test-fixtures'

const STEP = 200 // ms: 300 settlements a minute

describe('capacity measurement', () => {
  it('reports no rate when there are too few settlements to say', () => {
    expect(sustainedPerMinute([1, 2, 3]).perMinute).toBe(0)
  })

  it('measures the steady middle, not the ramp or the tail', () => {
    // A slow first tenth and a slow last tenth around a steady 300 a minute.
    const ramp = Array.from({ length: 100 }, (_, index) => index * 2_000)
    const steadyStart = 100 * 2_000
    const steady = Array.from({ length: 800 }, (_, index) => steadyStart + index * STEP)
    const tailStart = steadyStart + 800 * STEP
    const tail = Array.from({ length: 100 }, (_, index) => tailStart + index * 2_000)
    const result = sustainedPerMinute([...ramp, ...steady, ...tail])
    expect(result.total).toBe(1_000)
    expect(result.perMinute).toBeGreaterThan(290)
    expect(result.perMinute).toBeLessThan(310)
  })

  it('finds the busiest 60 s window', () => {
    const burst = Array.from({ length: 40 }, (_, index) => 10_000 + index * 100)
    const idle = Array.from({ length: 5 }, (_, index) => 200_000 + index * 20_000)
    expect(peakInAMinute([...burst, ...idle])).toBe(40)
  })

  it('counts a window as 60 s exclusive of its far edge', () => {
    expect(peakInAMinute([0, 30_000, 60_000])).toBe(2)
  })
})
