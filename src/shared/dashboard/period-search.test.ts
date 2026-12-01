import { describe, expect, it } from 'vitest'
import {
  firstPartyPeriodProfile,
  GOOGLE_PERIOD_PROFILE,
} from '#/shared/domain/period/period-profile'
import { createPeriodSearch } from './period-search'

const google = createPeriodSearch(GOOGLE_PERIOD_PROFILE)

describe('createPeriodSearch', () => {
  it('opens the profile default period with comparing off when the address names nothing', () => {
    expect(google.parse({})).toEqual({ period: '28d', compare: 'off' })
  })

  it('reads ?compare=off, and a comparison it cannot read, as off', () => {
    expect(google.parse({ compare: 'off' })).toEqual({ period: '28d', compare: 'off' })
    expect(google.parse({ period: '7d', compare: 'nonsense' })).toEqual({
      period: '7d',
      compare: 'off',
    })
  })

  it('opens legacy ?compare= links with comparing on', () => {
    for (const compare of ['previous', 'last_year'] as const) {
      expect(google.parse({ period: '28d', compare })).toEqual({
        period: '28d',
        compare,
      })
    }
    expect(google.parse({ period: '2026-10', compare: 'month_before' })).toEqual({
      period: '2026-10',
      compare: 'month_before',
    })
  })

  it('reads a preset, a month and a comparison that fits', () => {
    expect(google.parse({ period: '91d', compare: 'last_year' })).toEqual({
      period: '91d',
      compare: 'last_year',
    })
    expect(google.parse({ period: '2026-10', compare: 'month_before' })).toEqual({
      period: '2026-10',
      compare: 'month_before',
    })
  })

  it('puts an unreadable period back to the default instead of throwing', () => {
    expect(google.parse({ period: '30d' })).toEqual({ period: '28d', compare: 'off' })
    expect(google.parse({ period: '2026-13' })).toEqual({ period: '28d', compare: 'off' })
    expect(google.parse({ period: 28 })).toEqual({ period: '28d', compare: 'off' })
  })

  it('gives a period its own default when the comparison does not fit it', () => {
    expect(google.parse({ period: '2026-10', compare: 'previous' })).toEqual({
      period: '2026-10',
      compare: 'month_before',
    })
    expect(google.parse({ period: '7d', compare: 'month_before' })).toEqual({
      period: '7d',
      compare: 'previous',
    })
  })

  it('does not read the old ?range=', () => {
    expect(google.parse({ range: '90d' })).toEqual({ period: '28d', compare: 'off' })
  })

  it('takes its defaults from the profile', () => {
    const search = createPeriodSearch({
      ...firstPartyPeriodProfile(24),
      defaultPeriod: '91d',
      defaultCompare: { preset: 'last_year', month: 'last_year' },
    })
    expect(search.parse({})).toEqual({ period: '91d', compare: 'off' })
    expect(search.parse({ period: '2026-10', compare: 'previous' })).toEqual({
      period: '2026-10',
      compare: 'last_year',
    })
  })
})
