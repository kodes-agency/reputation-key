// The shared planner under profiles other than Google's: where a window ends,
// how far back a source reaches, and whether last year is ever offered. The
// Google profile's own windows are pinned by
// `integration/domain/google-performance-period.test.ts`.
import { describe, expect, it } from 'vitest'
import {
  LAST_YEAR_OFFSET_DAYS,
  periodLookBackStart,
  periodMonths,
  periodThroughLocalDate,
  periodWindowDates,
  planPeriod,
  type PeriodPlan,
} from './period-plan'
import {
  GOOGLE_PERIOD_PROFILE,
  defaultCompareOf,
  firstPartyPeriodProfile,
  type PeriodProfile,
} from './period-profile'
import type { Period, PeriodCompareChoice } from './period-vocabulary'

const THROUGH = '2026-11-29'

function planned(
  period: Period,
  compare: PeriodCompareChoice,
  profile: PeriodProfile,
  through = THROUGH,
): PeriodPlan {
  const outcome = planPeriod({ period, compare, throughLocalDate: through, profile })
  if (outcome.status !== 'planned') throw new Error('expected a plan')
  return outcome.plan
}

describe('periodThroughLocalDate', () => {
  const noon = new Date('2026-11-30T12:00:00Z')

  it('is the local day before today when windows end yesterday', () => {
    expect(periodThroughLocalDate(noon, 'Europe/Sofia', { windowEnd: 'yesterday' })).toBe(
      '2026-11-29',
    )
  })

  it('is today when windows include today', () => {
    expect(periodThroughLocalDate(noon, 'Europe/Sofia', { windowEnd: 'today' })).toBe(
      '2026-11-30',
    )
  })

  it('follows the Property timezone across midnight', () => {
    const lateUtc = new Date('2026-11-30T23:30:00Z')
    expect(
      periodThroughLocalDate(lateUtc, 'Europe/Sofia', { windowEnd: 'yesterday' }),
    ).toBe('2026-11-30')
    expect(
      periodThroughLocalDate(lateUtc, 'America/New_York', { windowEnd: 'yesterday' }),
    ).toBe('2026-11-29')
  })
})

describe('a source that ends today', () => {
  const profile = { ...firstPartyPeriodProfile(24), windowEnd: 'today' } as const

  it('plans the 28 days through the day it is given, and the 28 before', () => {
    const plan = planned('28d', 'previous', profile, '2026-11-30')
    expect(plan.current).toMatchObject({
      startLocalDate: '2026-11-03',
      endLocalDate: '2026-11-30',
      dayCount: 28,
    })
    expect(plan.comparison?.endLocalDate).toBe('2026-11-02')
    expect(plan.throughLocalDate).toBe('2026-11-30')
  })

  it('runs the month holding today "so far", through today', () => {
    const plan = planned('2026-11', 'month_before', profile, '2026-11-30')
    expect(plan.monthInProgress).toBe(false)
    const early = planned('2026-11', 'month_before', profile, '2026-11-12')
    expect(early.monthInProgress).toBe(true)
    expect(early.current.endLocalDate).toBe('2026-11-12')
    expect(early.comparison).toMatchObject({
      startLocalDate: '2026-10-01',
      endLocalDate: '2026-10-12',
    })
  })
})

describe('look-back months', () => {
  it('start the look-back on the first of the month that many months back', () => {
    expect(periodLookBackStart(THROUGH, { lookBackMonths: 18 })).toBe('2025-05-01')
    expect(periodLookBackStart(THROUGH, { lookBackMonths: 24 })).toBe('2024-11-01')
    expect(periodLookBackStart(THROUGH, { lookBackMonths: 3 })).toBe('2026-08-01')
  })

  it('offer only whole months inside it, through the current one', () => {
    const months = periodMonths(THROUGH, { lookBackMonths: 3 })
    expect(months).toEqual(['2026-09', '2026-10', '2026-11'])
  })

  it('offer one more month the longer the source reaches back', () => {
    const short = periodMonths(THROUGH, { lookBackMonths: 12 })
    const long = periodMonths(THROUGH, { lookBackMonths: 24 })
    expect(long.length - short.length).toBe(12)
    expect(long[0]).toBe('2024-12')
  })

  it('refuse a month before the look-back', () => {
    const outcome = planPeriod({
      period: '2026-05',
      compare: 'month_before',
      throughLocalDate: THROUGH,
      profile: { ...GOOGLE_PERIOD_PROFILE, lookBackMonths: 3 },
    })
    expect(outcome).toEqual({ status: 'out_of_range' })
  })

  it('disable last year, with no request for it, until a year of history exists', () => {
    const short = planned('28d', 'last_year', firstPartyPeriodProfile(6))
    expect(short.comparisonKind).toBe('none')
    expect(short.requests.secondary).toBeNull()
    const long = planned('28d', 'last_year', firstPartyPeriodProfile(24))
    expect(long.comparisonKind).toBe('last_year')
    expect(long.requests.secondary).toEqual(long.comparison)
  })
})

describe('a source whose data began recently', () => {
  const profile = firstPartyPeriodProfile(24)
  const plan = (compare: PeriodCompareChoice, dataStartLocalDate: string | null) => {
    const outcome = planPeriod({
      period: '28d',
      compare,
      throughLocalDate: THROUGH,
      profile,
      dataStartLocalDate,
    })
    if (outcome.status !== 'planned') throw new Error('expected a plan')
    return outcome.plan
  }

  it('disables last year, though the look-back is long, until a year of data exists', () => {
    const recent = plan('last_year', '2026-08-29')
    expect(recent.comparisonKind).toBe('none')
    expect(recent.requests.secondary).toBeNull()
    expect(plan('last_year', '2025-10-01').comparisonKind).toBe('last_year')
  })

  it('keeps a comparison that starts on the first day of data', () => {
    expect(plan('last_year', '2025-11-03').comparisonKind).toBe('last_year')
  })

  it('disables the previous period when it starts before the data', () => {
    expect(plan('previous', '2026-10-20').comparisonKind).toBe('none')
    expect(plan('previous', '2026-10-05').comparisonKind).toBe('previous')
  })

  it('ignores a null data start', () => {
    expect(plan('last_year', null).comparisonKind).toBe('last_year')
  })
})

describe('a source with no last year', () => {
  const profile = { ...firstPartyPeriodProfile(24), lastYear: false }

  it('never offers last year, for a preset or a month', () => {
    expect(planned('28d', 'last_year', profile).comparisonKind).toBe('none')
    expect(planned('2026-10', 'last_year', profile).comparisonKind).toBe('none')
  })

  it('still offers the other comparisons', () => {
    expect(planned('28d', 'previous', profile).comparisonKind).toBe('previous')
    expect(planned('2026-10', 'month_before', profile).comparisonKind).toBe(
      'month_before',
    )
  })
})

describe('last year', () => {
  it('is 364 days back, so weekdays line up', () => {
    const plan = planned('28d', 'last_year', firstPartyPeriodProfile(24))
    expect(LAST_YEAR_OFFSET_DAYS).toBe(364)
    expect(plan.comparison).toMatchObject({
      startLocalDate: '2025-11-03',
      endLocalDate: '2025-11-30',
    })
  })
})

describe('the plan', () => {
  it('names the last day it was given', () => {
    expect(planned('7d', 'previous', GOOGLE_PERIOD_PROFILE).throughLocalDate).toBe(
      THROUGH,
    )
  })

  it('refuses a comparison the period does not offer', () => {
    const outcome = planPeriod({
      period: '28d',
      compare: 'month_before',
      throughLocalDate: THROUGH,
      profile: GOOGLE_PERIOD_PROFILE,
    })
    expect(outcome).toEqual({ status: 'out_of_range' })
  })

  it('lists a window dates in order', () => {
    const dates = periodWindowDates(
      planned('7d', 'previous', GOOGLE_PERIOD_PROFILE).current,
    )
    expect(dates).toEqual([
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
    ])
  })
})

describe('defaultCompareOf', () => {
  it('opens a preset on its default and a month on its own', () => {
    const defaults = GOOGLE_PERIOD_PROFILE.defaultCompare
    expect(defaultCompareOf('28d', defaults)).toBe('previous')
    expect(defaultCompareOf('2026-10', defaults)).toBe('month_before')
    expect(defaultCompareOf('28d', { preset: 'last_year', month: 'last_year' })).toBe(
      'last_year',
    )
  })
})

describe('comparing switched off', () => {
  it('plans the current window only, whatever the period', () => {
    const profile = firstPartyPeriodProfile(24)
    for (const period of ['7d', '28d', '175d', '2026-10', '2026-11'] as const) {
      const on = planned(
        period,
        defaultCompareOf(period, profile.defaultCompare),
        profile,
      )
      const off = planned(period, 'off', profile)
      expect(off.compare).toBe('off')
      expect(off.comparison).toBeNull()
      expect(off.comparisonKind).toBe('off')
      expect(off.current).toEqual(on.current)
      expect(off.requests).toEqual({ primary: off.current, secondary: null })
    }
  })

  it('still refuses a period outside the look-back', () => {
    const outcome = planPeriod({
      period: '2020-01',
      compare: 'off',
      throughLocalDate: THROUGH,
      profile: firstPartyPeriodProfile(6),
    })
    expect(outcome.status).toBe('out_of_range')
  })
})
