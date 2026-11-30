import { describe, expect, it } from 'vitest'
import {
  NOISE_SIGMAS,
  googlePerformanceChange,
  googlePerformanceComparisonStatus,
  googlePerformanceMetricFigures,
  googlePerformanceReturnedDays,
  googlePerformanceTotal,
  isNoiseLevelChange,
} from './google-performance-change'

const days = (count: number, value: number): readonly number[] =>
  Array.from({ length: count }, () => value)

describe('googlePerformanceChange', () => {
  it('compares totals when both windows are complete', () => {
    expect(googlePerformanceChange([1, 2, 3], [1, 1, 1])).toEqual({
      basis: 'all_days',
      matchingDays: 3,
      current: 6,
      comparison: 3,
      diff: 3,
      percent: 100,
      noise: true,
    })
  })

  it('compares totals of complete windows of different lengths: 31 days against 30', () => {
    const change = googlePerformanceChange(days(31, 10), days(30, 10))
    expect(change).toMatchObject({
      basis: 'all_days',
      matchingDays: 30,
      current: 310,
      comparison: 300,
      diff: 10,
    })
    expect(change?.percent).toBeCloseTo(3.333, 3)
  })

  it('shows a small change in full: 3 against 6 is −3, −50%', () => {
    expect(googlePerformanceChange([3], [6])).toEqual({
      basis: 'all_days',
      matchingDays: 1,
      current: 3,
      comparison: 6,
      diff: -3,
      percent: -50,
      noise: true,
    })
  })

  it('compares only the days both have when Google is late with recent days', () => {
    expect(googlePerformanceChange([5, 5, 5, null, null], days(5, 4))).toEqual({
      basis: 'matching_days',
      matchingDays: 3,
      current: 15,
      comparison: 12,
      diff: 3,
      percent: 25,
      noise: true,
    })
  })

  it('matches day positions, not dates, when the earlier window misses its first days', () => {
    expect(googlePerformanceChange([1, 1, 1, 1], [null, null, 2, 2])).toMatchObject({
      basis: 'matching_days',
      matchingDays: 2,
      current: 2,
      comparison: 4,
    })
  })

  it('matches positions inside the shorter window when either misses days', () => {
    const current = [...days(26, 2), null]
    expect(googlePerformanceChange(current, days(30, 1))).toMatchObject({
      basis: 'matching_days',
      matchingDays: 26,
      current: 52,
      comparison: 26,
    })
  })

  it('gives no percent when the earlier total is zero: "+5, none before"', () => {
    expect(googlePerformanceChange([2, 3], [0, 0])).toEqual({
      basis: 'all_days',
      matchingDays: 2,
      current: 5,
      comparison: 0,
      diff: 5,
      percent: null,
      noise: false,
    })
  })

  it('keeps nothing against nothing neutral', () => {
    expect(googlePerformanceChange([0, 0], [0, 0])).toEqual({
      basis: 'all_days',
      matchingDays: 2,
      current: 0,
      comparison: 0,
      diff: 0,
      percent: null,
      noise: true,
    })
  })

  it('reports a fall as a negative percent', () => {
    expect(googlePerformanceChange([50], [100])).toMatchObject({
      diff: -50,
      percent: -50,
      noise: false,
    })
  })

  it('has no change when no day position has figures in both windows', () => {
    expect(googlePerformanceChange([1, null], [null, 1])).toBeNull()
    expect(googlePerformanceChange([1, 2], [null, null])).toBeNull()
    expect(googlePerformanceChange([null, null], [1, 2])).toBeNull()
    expect(googlePerformanceChange([], [])).toBeNull()
  })
})

describe('the noise rule', () => {
  it('is two square roots of the two totals together', () => {
    expect(NOISE_SIGMAS).toBe(2)
  })

  it('calls a gap exactly at 2·√(a+b) real and one just inside it noise', () => {
    // 12 against 4: |8| is not below 2·√16 = 8.
    expect(isNoiseLevelChange(12, 4)).toBe(false)
    expect(isNoiseLevelChange(4, 12)).toBe(false)
    // 11 against 4: |7| is below 2·√15 ≈ 7.75.
    expect(isNoiseLevelChange(11, 4)).toBe(true)
    expect(isNoiseLevelChange(4, 11)).toBe(true)
  })

  it('calls no difference noise, even at zero', () => {
    expect(isNoiseLevelChange(0, 0)).toBe(true)
    expect(isNoiseLevelChange(40, 40)).toBe(true)
  })

  it('lets a large move on large numbers through', () => {
    expect(isNoiseLevelChange(1_100, 1_000)).toBe(false)
    expect(isNoiseLevelChange(1_050, 1_000)).toBe(true)
  })
})

describe('googlePerformanceTotal', () => {
  it('sums the returned days and counts them', () => {
    expect(googlePerformanceTotal([1, null, 0, 4])).toEqual({ total: 5, days: 3 })
  })

  it('has no total when no day returned', () => {
    expect(googlePerformanceTotal([null, null])).toEqual({ total: null, days: 0 })
    expect(googlePerformanceTotal([])).toEqual({ total: null, days: 0 })
  })
})

describe('googlePerformanceMetricFigures', () => {
  it('totals each window and works out the change', () => {
    expect(googlePerformanceMetricFigures([2, 2, null], [1, 1, 1])).toEqual({
      current: { total: 4, days: 2 },
      comparison: { total: 3, days: 3 },
      change: {
        basis: 'matching_days',
        matchingDays: 2,
        current: 4,
        comparison: 2,
        diff: 2,
        percent: 100,
        noise: true,
      },
    })
  })

  it('has no comparison and no change without comparison figures', () => {
    expect(googlePerformanceMetricFigures([2, 2], null)).toEqual({
      current: { total: 4, days: 2 },
      comparison: null,
      change: null,
    })
  })
})

describe('googlePerformanceReturnedDays', () => {
  it('counts the day positions any metric returned', () => {
    expect(
      googlePerformanceReturnedDays([
        [1, null, null, null],
        [null, 0, null, null],
        [1, null, null, null],
      ]),
    ).toBe(2)
    expect(googlePerformanceReturnedDays([[null, null]])).toBe(0)
    expect(googlePerformanceReturnedDays([])).toBe(0)
  })
})

describe('googlePerformanceComparisonStatus', () => {
  it('is ready when Google returned figures for any earlier day', () => {
    expect(
      googlePerformanceComparisonStatus({ outcome: 'returned', returnedDays: 1 }),
    ).toBe('ready')
  })

  it('has no figures when Google returned none, or was not asked', () => {
    expect(
      googlePerformanceComparisonStatus({ outcome: 'returned', returnedDays: 0 }),
    ).toBe('no_figures')
    expect(googlePerformanceComparisonStatus({ outcome: 'not_requested' })).toBe(
      'no_figures',
    )
  })

  it('failed when the comparison read failed', () => {
    expect(googlePerformanceComparisonStatus({ outcome: 'failed' })).toBe('failed')
  })
})
