// A month against any other whole month, earlier or later (ADR 0050 §10, amended
// 2026-12-02): the windows, the one-or-two requests, and every month that falls
// back to the period's default comparison, still on.
import { describe, expect, it } from 'vitest'
import {
  compareMonthUsable,
  MAX_REQUEST_DAYS,
  planPeriod,
  type PeriodPlan,
} from './period-plan'
import { GOOGLE_PERIOD_PROFILE, firstPartyPeriodProfile } from './period-profile'
import {
  canonicalCompare,
  periodCompareFits,
  previousPeriodMonth,
  type Period,
  type PeriodCompareChoice,
  type PeriodMonth,
} from './period-vocabulary'

/** December 2 2026: November is whole, December is the month in progress. */
const THROUGH = '2026-12-02'

function planned(
  period: Period,
  compare: PeriodCompareChoice,
  through = THROUGH,
  profile = GOOGLE_PERIOD_PROFILE,
): PeriodPlan {
  const outcome = planPeriod({ period, compare, throughLocalDate: through, profile })
  if (outcome.status !== 'planned') throw new Error('expected a plan')
  return outcome.plan
}

describe('a month against a later month', () => {
  it('compares August with November, whole against whole, in one request', () => {
    const plan = planned('2026-08', '2026-11')
    expect(plan.comparisonKind).toBe('month')
    expect(plan.compare).toBe('2026-11')
    expect(plan.compareMonth).toBe('2026-11')
    expect(plan.current).toMatchObject({
      startLocalDate: '2026-08-01',
      endLocalDate: '2026-08-31',
      dayCount: 31,
    })
    expect(plan.comparison).toMatchObject({
      startLocalDate: '2026-11-01',
      endLocalDate: '2026-11-30',
      dayCount: 30,
    })
    expect(plan.requests).toEqual({
      primary: {
        startLocalDate: '2026-08-01',
        endLocalDate: '2026-11-30',
        dayCount: 122,
      },
      secondary: null,
    })
  })

  it('compares a month with an earlier one the same way', () => {
    const plan = planned('2026-11', '2026-08')
    expect(plan.comparison).toMatchObject({
      startLocalDate: '2026-08-01',
      endLocalDate: '2026-08-31',
    })
    expect(plan.requests.primary).toMatchObject({
      startLocalDate: '2026-08-01',
      endLocalDate: '2026-11-30',
    })
  })

  it('keeps the compared month whole when it is shorter or longer than the shown one', () => {
    expect(planned('2026-03', '2026-02').comparison).toMatchObject({ dayCount: 28 })
    expect(planned('2026-02', '2026-03').comparison).toMatchObject({ dayCount: 31 })
    expect(planned('2028-03', '2028-02', '2028-12-02').comparison).toMatchObject({
      dayCount: 29,
    })
  })

  it('cuts the month in progress to its elapsed days and meets the same day numbers', () => {
    const early = planned('2026-12', '2026-08')
    expect(early.monthInProgress).toBe(true)
    expect(early.current).toMatchObject({ startLocalDate: '2026-12-01', dayCount: 2 })
    expect(early.comparison).toMatchObject({
      startLocalDate: '2026-08-01',
      endLocalDate: '2026-08-02',
    })
    const later = planned('2026-12', '2026-02', '2026-12-20')
    expect(later.current.dayCount).toBe(20)
    expect(later.comparison).toMatchObject({ endLocalDate: '2026-02-20' })
  })

  it('clips the compared side to a shorter month, never the shown side', () => {
    const plan = planned('2026-12', '2026-02', '2026-12-30')
    expect(plan.current.dayCount).toBe(30)
    expect(plan.comparison).toMatchObject({ endLocalDate: '2026-02-28', dayCount: 28 })
  })
})

describe('one request or two', () => {
  it('reads two windows that fit in 360 days with one request', () => {
    const plan = planned('2026-01', '2026-11')
    expect(plan.requests.primary.dayCount).toBe(334)
    expect(plan.requests.secondary).toBeNull()
  })

  it('reads two windows farther apart with two requests, the shown window first', () => {
    const plan = planned('2026-11', '2025-11')
    expect(plan.requests.primary).toEqual(plan.current)
    expect(plan.requests.secondary).toEqual(plan.comparison)
  })

  it('says how many days one request may span', () => {
    expect(MAX_REQUEST_DAYS).toBe(360)
    const nearest = planned('2026-10', '2025-10')
    expect(nearest.requests.secondary).not.toBeNull()
  })
})

describe('a month that cannot be compared with', () => {
  it.each([
    ['the month itself', '2026-08', '2026-08'],
    ['a month still in progress', '2026-08', '2026-12'],
    ['a month that has not started', '2026-08', '2027-01'],
    ['a month before the look-back', '2026-08', '2025-04'],
  ] as const)(
    'opens %s as the default comparison, still on',
    (_name, period, compare) => {
      const plan = planned(period, compare)
      expect(plan.compare).toBe('month_before')
      expect(plan.comparisonKind).toBe('month_before')
      expect(plan.compareMonth).toBeNull()
      expect(plan.comparison).toMatchObject({ startLocalDate: '2026-07-01' })
    },
  )

  it('opens a preset on its own default when it is given a month', () => {
    const plan = planned('28d', '2026-08')
    expect(plan.compare).toBe('previous')
    expect(plan.comparisonKind).toBe('previous')
  })

  it('plans the month before as month_before, so the link stays canonical', () => {
    const plan = planned('2026-08', '2026-07')
    expect(plan.compare).toBe('month_before')
    expect(plan.comparisonKind).toBe('month_before')
    expect(plan.compareMonth).toBeNull()
  })

  it('answers whether a month can be compared with', () => {
    const profile = GOOGLE_PERIOD_PROFILE
    expect(compareMonthUsable('2026-08', '2026-11', THROUGH, profile)).toBe(true)
    expect(compareMonthUsable('2026-08', '2026-12', THROUGH, profile)).toBe(false)
    expect(compareMonthUsable('28d', '2026-11', THROUGH, profile)).toBe(false)
    expect(compareMonthUsable('2026-08', '2025-07', THROUGH, profile)).toBe(true)
    expect(compareMonthUsable('2026-08', '2025-06', THROUGH, profile)).toBe(false)
  })

  it('stays on the first-party look-back too', () => {
    const profile = firstPartyPeriodProfile(6)
    expect(planned('2026-11', '2026-07', THROUGH, profile).comparisonKind).toBe('month')
    expect(planned('2026-11', '2026-06', THROUGH, profile).comparisonKind).toBe(
      'month_before',
    )
  })
})

describe('comparing off', () => {
  it('ignores the month: one window, no comparison', () => {
    const plan = planned('2026-08', 'off')
    expect(plan.comparison).toBeNull()
    expect(plan.compareMonth).toBeNull()
  })
})

describe('the month vocabulary', () => {
  it('steps back a month across a year', () => {
    expect(previousPeriodMonth('2026-01')).toBe('2025-12')
    expect(previousPeriodMonth('2026-03')).toBe('2026-02')
  })

  it('offers a month to a month period, any month but itself', () => {
    expect(periodCompareFits('2026-08', '2026-11')).toBe(true)
    expect(periodCompareFits('2026-08', '2026-08')).toBe(false)
    expect(periodCompareFits('28d', '2026-08')).toBe(false)
  })

  it('writes the month before the period as month_before', () => {
    const month: PeriodMonth = '2026-07'
    expect(canonicalCompare('2026-08', month)).toBe('month_before')
    expect(canonicalCompare('2026-08', '2026-06')).toBe('2026-06')
    expect(canonicalCompare('28d', 'previous')).toBe('previous')
  })
})
