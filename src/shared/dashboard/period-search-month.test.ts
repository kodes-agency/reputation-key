// `?compare=YYYY-MM`: a month against any other whole month (ADR 0050 §10,
// amended 2026-12-02). The address reads and canonicalises; whether a month lies
// inside the look-back is the planner's answer.
import { describe, expect, it } from 'vitest'
import { GOOGLE_PERIOD_PROFILE } from '#/shared/domain/period/period-profile'
import { googlePerformanceSearch } from './google-performance-search'
import { createPeriodSearch } from './period-search'
import { ratingsSearch } from './ratings-search'

const google = createPeriodSearch(GOOGLE_PERIOD_PROFILE)

describe('?compare= a month', () => {
  it('reads a month, earlier or later than the period, as a comparison that is on', () => {
    expect(google.parse({ period: '2026-08', compare: '2026-11' })).toEqual({
      period: '2026-08',
      compare: '2026-11',
    })
    expect(google.parse({ period: '2026-11', compare: '2025-12' })).toEqual({
      period: '2026-11',
      compare: '2025-12',
    })
  })

  it('writes the month before the period as month_before, so the link stays canonical', () => {
    expect(google.parse({ period: '2026-08', compare: '2026-07' })).toEqual({
      period: '2026-08',
      compare: 'month_before',
    })
    expect(google.parse({ period: '2026-01', compare: '2025-12' })).toEqual({
      period: '2026-01',
      compare: 'month_before',
    })
  })

  it('puts the period itself, or a month on a preset, back to the default, still on', () => {
    expect(google.parse({ period: '2026-08', compare: '2026-08' })).toEqual({
      period: '2026-08',
      compare: 'month_before',
    })
    expect(google.parse({ period: '28d', compare: '2026-08' })).toEqual({
      period: '28d',
      compare: 'previous',
    })
  })

  it('reads a malformed month as off, like any other value it cannot read', () => {
    for (const compare of ['2026-13', '2026-8', '26-08', '2026-08-01']) {
      expect(google.parse({ period: '2026-10', compare })).toEqual({
        period: '2026-10',
        compare: 'off',
      })
    }
  })

  it('leaves whether the month is inside the look-back to the planner', () => {
    expect(google.parse({ period: '2026-08', compare: '2019-01' })).toEqual({
      period: '2026-08',
      compare: '2019-01',
    })
  })

  it('is the same address on the Google and Ratings pages', () => {
    const address = { period: '2026-08', compare: '2026-11' }
    expect(googlePerformanceSearch.parse(address)).toEqual(address)
    expect(ratingsSearch.parse(address)).toEqual(address)
  })
})
