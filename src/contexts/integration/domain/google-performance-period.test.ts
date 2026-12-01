import { describe, expect, it } from 'vitest'
import { addLocalDays, daysBetween } from '#/shared/domain/local-days'
import * as search from '#/shared/dashboard/google-performance-search'
import type {
  GooglePerformanceCompareChoice,
  GooglePerformanceMonth,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import {
  GOOGLE_PERFORMANCE_PRESET_DAYS,
  LAST_YEAR_OFFSET_DAYS,
  LOOK_BACK_MONTHS,
  confirmedLocalYesterday,
  googlePerformanceLookBackStart,
  googlePerformanceMonths,
  googlePerformanceWindowDates,
  planGooglePerformancePeriod,
  type GooglePerformancePeriodPlan,
  type LocalDateWindow,
} from './google-performance-period'

const THROUGH = '2026-11-29'

function window(startLocalDate: string, endLocalDate: string): LocalDateWindow {
  return {
    startLocalDate,
    endLocalDate,
    dayCount: daysBetween(startLocalDate, endLocalDate) + 1,
  }
}

function plan(
  period: GooglePerformancePeriod,
  compare: GooglePerformanceCompareChoice,
  confirmedThroughLocalDate = THROUGH,
): GooglePerformancePeriodPlan {
  const outcome = planGooglePerformancePeriod({
    period,
    compare,
    confirmedThroughLocalDate,
  })
  if (outcome.status !== 'planned')
    throw new Error(`${period}/${compare} was not planned`)
  return outcome.plan
}

const weekday = (localDate: string): number =>
  new Date(`${localDate}T00:00:00Z`).getUTCDay()

describe('the period vocabulary', () => {
  it('mirrors the address vocabulary it is tested against', () => {
    expect(Object.keys(GOOGLE_PERFORMANCE_PRESET_DAYS)).toEqual([
      ...search.GOOGLE_PERFORMANCE_PRESETS,
    ])
  })

  it('reads the same months as the address does', () => {
    for (const key of [
      '2026-10',
      '2026-01',
      '2026-12',
      '2026-13',
      '2026-00',
      '2026-1',
      '26-10',
    ]) {
      const planned =
        planGooglePerformancePeriod({
          period: key as GooglePerformanceMonth,
          compare: 'month_before',
          confirmedThroughLocalDate: '2026-12-31',
        }).status === 'planned'
      expect(planned).toBe(search.isGooglePerformanceMonth(key))
    }
  })

  it('counts whole weeks and goes 52 weeks back for last year', () => {
    expect(GOOGLE_PERFORMANCE_PRESET_DAYS).toEqual({
      '7d': 7,
      '28d': 28,
      '91d': 91,
      '175d': 175,
    })
    expect(LAST_YEAR_OFFSET_DAYS).toBe(52 * 7)
    expect(LOOK_BACK_MONTHS).toBe(18)
  })
})

describe('confirmedLocalYesterday', () => {
  it('is the day before the Property-local date, not the UTC one', () => {
    const now = new Date('2026-11-30T03:00:00Z')
    expect(confirmedLocalYesterday(now, 'America/New_York')).toBe('2026-11-28')
    expect(confirmedLocalYesterday(now, 'Europe/Sofia')).toBe('2026-11-29')
  })
})

describe('googlePerformanceLookBackStart', () => {
  it('is the first of the month LOOK_BACK_MONTHS before the month of confirmed yesterday', () => {
    expect(googlePerformanceLookBackStart('2026-11-29')).toBe('2025-05-01')
    expect(googlePerformanceLookBackStart('2026-11-01')).toBe('2025-05-01')
    expect(googlePerformanceLookBackStart('2026-11-30')).toBe('2025-05-01')
    expect(googlePerformanceLookBackStart('2026-12-01')).toBe('2025-06-01')
    expect(googlePerformanceLookBackStart('2026-03-15')).toBe('2024-09-01')
    expect(googlePerformanceLookBackStart('2026-06-30')).toBe('2024-12-01')
    expect(googlePerformanceLookBackStart('2026-07-01')).toBe('2025-01-01')
  })
})

describe('googlePerformanceMonths', () => {
  it('lists whole months inside the look-back through the month of confirmed yesterday, oldest first', () => {
    const months = googlePerformanceMonths('2026-11-29')
    expect(months).toHaveLength(LOOK_BACK_MONTHS)
    expect(months[0]).toBe('2025-06')
    expect(months.at(-1)).toBe('2026-11')
    expect(months).toContain('2025-12')
    expect(months).toContain('2026-01')
  })

  it('starts at the first month wholly inside 18 months of history', () => {
    expect(googlePerformanceMonths('2026-10-31')[0]).toBe('2025-05')
    expect(googlePerformanceMonths('2026-11-30')[0]).toBe('2025-06')
    expect(googlePerformanceMonths('2026-11-01')[0]).toBe('2025-06')
  })

  it('offers no month that has not started', () => {
    expect(googlePerformanceMonths('2026-11-30').at(-1)).toBe('2026-11')
    expect(googlePerformanceMonths('2026-12-01').at(-1)).toBe('2026-12')
  })

  it('plans every month it offers, with no window before the look-back', () => {
    for (const through of ['2026-11-29', '2026-12-01', '2027-02-28', '2028-02-29']) {
      for (const month of googlePerformanceMonths(through)) {
        const outcome = planGooglePerformancePeriod({
          period: month,
          compare: 'month_before',
          confirmedThroughLocalDate: through,
        })
        expect(outcome.status).toBe('planned')
      }
    }
  })
})

describe('preset windows', () => {
  it('end at confirmed local yesterday and run their number of days', () => {
    expect(plan('7d', 'previous').current).toEqual(window('2026-11-23', THROUGH))
    expect(plan('28d', 'previous').current).toEqual(window('2026-11-02', THROUGH))
    expect(plan('91d', 'previous').current).toEqual(window('2026-08-31', THROUGH))
    expect(plan('175d', 'previous').current).toEqual(window('2026-06-08', THROUGH))
  })

  it('describe themselves as a preset, never in progress', () => {
    const planned = plan('28d', 'previous')
    expect(planned).toMatchObject({
      key: '28d',
      kind: 'preset',
      compare: 'previous',
      monthInProgress: false,
      confirmedThroughLocalDate: THROUGH,
      lookBackStartLocalDate: '2025-05-01',
    })
  })

  it('compare with the equal range just before, in one request', () => {
    const planned = plan('28d', 'previous')
    expect(planned.comparison).toEqual(window('2026-10-05', '2026-11-01'))
    expect(planned.comparisonKind).toBe('previous')
    expect(planned.requests).toEqual({
      primary: window('2026-10-05', THROUGH),
      secondary: null,
    })
    expect(plan('7d', 'previous').comparison).toEqual(window('2026-11-16', '2026-11-22'))
    expect(plan('91d', 'previous').comparison).toEqual(window('2026-06-01', '2026-08-30'))
    expect(plan('175d', 'previous').comparison).toEqual(
      window('2025-12-15', '2026-06-07'),
    )
    expect(plan('175d', 'previous').requests.primary.dayCount).toBe(350)
  })

  it('compare last year 364 days back, on the same weekdays, in a second request', () => {
    const planned = plan('28d', 'last_year')
    expect(planned.comparison).toEqual(window('2025-11-03', '2025-11-30'))
    expect(weekday(planned.comparison?.startLocalDate ?? '')).toBe(
      weekday(planned.current.startLocalDate),
    )
    expect(planned.comparisonKind).toBe('last_year')
    expect(planned.requests).toEqual({
      primary: planned.current,
      secondary: planned.comparison,
    })
    expect(plan('175d', 'last_year').comparison).toEqual(
      window('2025-06-09', '2025-11-30'),
    )
  })

  it('refuse a month comparison', () => {
    expect(
      planGooglePerformancePeriod({
        period: '28d',
        compare: 'month_before',
        confirmedThroughLocalDate: THROUGH,
      }),
    ).toEqual({ status: 'out_of_range' })
  })
})

describe('month windows', () => {
  it('run a finished month from its first to its last day', () => {
    const planned = plan('2026-10', 'month_before')
    expect(planned).toMatchObject({
      key: '2026-10',
      kind: 'month',
      monthInProgress: false,
    })
    expect(planned.current).toEqual(window('2026-10-01', '2026-10-31'))
  })

  it('compare a finished month with the whole month before, whatever its length, in one request', () => {
    const planned = plan('2026-10', 'month_before')
    expect(planned.comparison).toEqual(window('2026-09-01', '2026-09-30'))
    expect(planned.current.dayCount).toBe(31)
    expect(planned.comparison?.dayCount).toBe(30)
    expect(planned.comparisonKind).toBe('month_before')
    expect(planned.requests).toEqual({
      primary: window('2026-09-01', '2026-10-31'),
      secondary: null,
    })
  })

  it('compare January with the December before', () => {
    expect(plan('2026-01', 'month_before').comparison).toEqual(
      window('2025-12-01', '2025-12-31'),
    )
  })

  it('compare a finished month with the same whole month last year, in a second request', () => {
    const planned = plan('2026-10', 'last_year')
    expect(planned.comparison).toEqual(window('2025-10-01', '2025-10-31'))
    expect(planned.requests).toEqual({
      primary: planned.current,
      secondary: planned.comparison,
    })
  })

  it('compare a leap February with the shorter February before it', () => {
    const planned = plan('2028-02', 'last_year', '2028-03-10')
    expect(planned.current).toEqual(window('2028-02-01', '2028-02-29'))
    expect(planned.comparison).toEqual(window('2027-02-01', '2027-02-28'))
  })

  it('run a month in progress to confirmed yesterday, "so far"', () => {
    const planned = plan('2026-11', 'month_before', '2026-11-27')
    expect(planned.monthInProgress).toBe(true)
    expect(planned.current).toEqual(window('2026-11-01', '2026-11-27'))
  })

  it('compare a month in progress with the same days of the month before', () => {
    const planned = plan('2026-11', 'month_before', '2026-11-27')
    expect(planned.comparison).toEqual(window('2026-10-01', '2026-10-27'))
    expect(planned.requests).toEqual({
      primary: window('2026-10-01', '2026-11-27'),
      secondary: null,
    })
  })

  it('clip the same days to a shorter month before', () => {
    expect(plan('2027-03', 'month_before', '2027-03-30').comparison).toEqual(
      window('2027-02-01', '2027-02-28'),
    )
    expect(plan('2028-03', 'month_before', '2028-03-30').comparison).toEqual(
      window('2028-02-01', '2028-02-29'),
    )
  })

  it('compare a month in progress with the same days last year', () => {
    const planned = plan('2026-11', 'last_year', '2026-11-27')
    expect(planned.comparison).toEqual(window('2025-11-01', '2025-11-27'))
    expect(planned.requests.secondary).toEqual(planned.comparison)
  })

  it('treat the last day of a month as the month finished', () => {
    const planned = plan('2026-11', 'month_before', '2026-11-30')
    expect(planned.monthInProgress).toBe(false)
    expect(planned.current).toEqual(window('2026-11-01', '2026-11-30'))
    expect(planned.comparison).toEqual(window('2026-10-01', '2026-10-31'))
  })

  it('refuse the previous-period comparison', () => {
    expect(
      planGooglePerformancePeriod({
        period: '2026-10',
        compare: 'previous',
        confirmedThroughLocalDate: THROUGH,
      }),
    ).toEqual({ status: 'out_of_range' })
  })
})

describe('out of range', () => {
  const refused = (period: GooglePerformancePeriod, through = THROUGH) =>
    planGooglePerformancePeriod({
      period,
      compare: 'month_before',
      confirmedThroughLocalDate: through,
    })

  it('refuses a month that has not started', () => {
    expect(refused('2026-12')).toEqual({ status: 'out_of_range' })
    expect(refused('2026-12', '2026-11-30')).toEqual({ status: 'out_of_range' })
    expect(refused('2027-11')).toEqual({ status: 'out_of_range' })
  })

  it('refuses a month not wholly inside the history, and keeps the oldest whole month', () => {
    expect(refused('2025-04')).toEqual({ status: 'out_of_range' })
    expect(refused('2019-11')).toEqual({ status: 'out_of_range' })
    expect(refused('2025-05')).toEqual({ status: 'out_of_range' })
    expect(refused('2025-06').status).toBe('planned')
  })

  it('refuses a malformed month', () => {
    expect(refused('2026-13')).toEqual({ status: 'out_of_range' })
    expect(refused('2026-1' as GooglePerformanceMonth)).toEqual({
      status: 'out_of_range',
    })
  })
})

describe('a comparison before the look-back', () => {
  it('keeps the month before for the oldest whole month, inside the look-back', () => {
    const planned = plan('2025-06', 'month_before')
    expect(planned.comparison).toEqual(window('2025-05-01', '2025-05-31'))
    expect(planned.comparisonKind).toBe('month_before')
  })

  it('leaves last year out for a month under a year inside the look-back', () => {
    for (const month of ['2025-06', '2025-10', '2025-11'] as const) {
      const planned = plan(month, 'last_year')
      expect(planned.comparisonKind).toBe('none')
      expect(planned.requests).toEqual({ primary: planned.current, secondary: null })
    }
    expect(plan('2026-05', 'last_year').comparisonKind).toBe('last_year')
  })
})

describe('every plan, every day of two years', () => {
  // Through a leap February, so clipping and 29-day months are crossed too.
  const throughDates = Array.from({ length: 731 }, (_, day) =>
    addLocalDays('2027-03-01', day),
  )

  function plansOn(through: string): readonly GooglePerformancePeriodPlan[] {
    const presetPlans = search.GOOGLE_PERFORMANCE_PRESETS.flatMap((preset) =>
      search.GOOGLE_PERFORMANCE_PRESET_COMPARES.map((compare) =>
        plan(preset, compare, through),
      ),
    )
    const monthPlans = googlePerformanceMonths(through).flatMap((month) =>
      search.GOOGLE_PERFORMANCE_MONTH_COMPARES.map((compare) =>
        plan(month, compare, through),
      ),
    )
    return [...presetPlans, ...monthPlans]
  }

  function requestFaults(planned: GooglePerformancePeriodPlan): readonly string[] {
    const { primary, secondary } = planned.requests
    const requests = secondary ? [primary, secondary] : [primary]
    const faults = requests.flatMap((request) => [
      ...(request.dayCount > 360 ? ['over 360 days'] : []),
      ...(request.startLocalDate < planned.lookBackStartLocalDate
        ? ['before look-back']
        : []),
      ...(request.endLocalDate > planned.confirmedThroughLocalDate
        ? ['after yesterday']
        : []),
      ...(request.dayCount !==
      daysBetween(request.startLocalDate, request.endLocalDate) + 1
        ? ['day count']
        : []),
    ])
    const coversCurrent =
      primary.startLocalDate <= planned.current.startLocalDate &&
      primary.endLocalDate === planned.current.endLocalDate
    return coversCurrent ? faults : [...faults, 'primary misses current']
  }

  it('keeps 6 months against last year inside the look-back', () => {
    const outside = throughDates.filter(
      (through) => plan('175d', 'last_year', through).comparisonKind !== 'last_year',
    )
    expect(outside).toEqual([])
  })

  it('never requests more than 360 days, before the look-back or after yesterday', () => {
    const faults = throughDates.flatMap((through) =>
      plansOn(through).flatMap((planned) =>
        requestFaults(planned).map(
          (fault) => `${through} ${planned.key}/${planned.compare}: ${fault}`,
        ),
      ),
    )
    expect(faults).toEqual([])
  })
})

describe('googlePerformanceWindowDates', () => {
  it('lists every date of a window in order, one per day offset', () => {
    expect(googlePerformanceWindowDates(window('2026-10-30', '2026-11-02'))).toEqual([
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
      '2026-11-02',
    ])
  })
})

describe('comparing off', () => {
  it('plans no comparison window and asks Google for the current window only', () => {
    for (const period of ['7d', '28d', '91d', '175d', '2026-10', '2026-11'] as const) {
      const off = plan(period, 'off')
      expect(off.compare).toBe('off')
      expect(off.comparison).toBeNull()
      expect(off.comparisonKind).toBe('off')
      expect(off.requests).toEqual({ primary: off.current, secondary: null })
    }
  })
})
