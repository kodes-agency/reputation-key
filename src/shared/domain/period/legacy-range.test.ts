import { describe, expect, it } from 'vitest'
import { legacyRangeToPeriod } from './legacy-range'

describe('legacyRangeToPeriod', () => {
  it.each([
    // Ratings and Overview: 30 days / 90 days / 6 months / All.
    ['30d', '28d'],
    ['90d', '91d'],
    ['180d', '175d'],
    ['all', '175d'],
    // Portal Results: 7 / 30 / 60 / 90 days / All.
    ['7d', '7d'],
    ['60d', '91d'],
    // Guest voice's longer ones, should an old link carry them.
    ['365d', '175d'],
  ] as const)('maps %s to %s', (range, period) => {
    expect(legacyRangeToPeriod(range)).toBe(period)
  })

  it('maps the new presets to themselves', () => {
    expect(legacyRangeToPeriod('28d')).toBe('28d')
    expect(legacyRangeToPeriod('91d')).toBe('91d')
    expect(legacyRangeToPeriod('175d')).toBe('175d')
  })

  it('sends a value between two presets to the nearer one, a tie to the longer', () => {
    expect(legacyRangeToPeriod('14d')).toBe('7d')
    expect(legacyRangeToPeriod('21d')).toBe('28d')
    // 17.5 is the midpoint of 7 and 28: whole days only, so 18 is nearer 28.
    expect(legacyRangeToPeriod('17d')).toBe('7d')
    expect(legacyRangeToPeriod('18d')).toBe('28d')
    // 133 is exactly between 91 and 175.
    expect(legacyRangeToPeriod('132d')).toBe('91d')
    expect(legacyRangeToPeriod('133d')).toBe('175d')
  })

  it('knows nothing of a value that is not a range', () => {
    expect(legacyRangeToPeriod(undefined)).toBeNull()
    expect(legacyRangeToPeriod(null)).toBeNull()
    expect(legacyRangeToPeriod(30)).toBeNull()
    expect(legacyRangeToPeriod('')).toBeNull()
    expect(legacyRangeToPeriod('0d')).toBeNull()
    expect(legacyRangeToPeriod('week')).toBeNull()
    expect(legacyRangeToPeriod('30')).toBeNull()
    expect(legacyRangeToPeriod('-30d')).toBeNull()
    expect(legacyRangeToPeriod('2026-10')).toBeNull()
    expect(legacyRangeToPeriod('ALL')).toBeNull()
  })
})
