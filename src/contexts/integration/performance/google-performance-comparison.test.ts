import { describe, expect, it } from 'vitest'
import { addLocalDays, daysBetween } from '#/shared/domain/local-days'
import {
  GOOGLE_PERFORMANCE_METRIC_KEYS,
  type GooglePerformanceMetricKey,
  type PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import type {
  GooglePerformanceCompareChoice,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import type {
  GoogleDailyMetric,
  GooglePerformanceSourceReport,
} from '../provider/contracts'
import {
  composePropertyGooglePerformanceReportV2,
  GooglePerformanceReportError,
  type GooglePerformanceComparisonRead,
} from './google-performance-comparison.server'

const LEASE = Object.freeze({
  leaseRef: `l1.${'a'.repeat(43)}.v1.${'b'.repeat(43)}`,
  expiresAt: '2026-11-30T15:00:30.000Z',
  ttlSeconds: 30,
  renewAfterMs: 10_000,
})
const TIMEZONE = 'America/New_York'
/** 10:00 in New York on 30 November: confirmed local yesterday is 29 November. */
const RETRIEVED_AT = new Date('2026-11-30T15:00:00.000Z')

type Range = Readonly<{ startLocalDate: string; endLocalDate: string }>
type Values = Partial<
  Record<GoogleDailyMetric, (localDate: string) => number | undefined>
>

const MOBILE_SEARCH = 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH'
const DESKTOP_SEARCH = 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH'
const MOBILE_MAPS = 'BUSINESS_IMPRESSIONS_MOBILE_MAPS'
const DESKTOP_MAPS = 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS'

function datesOf(range: Range): string[] {
  return Array.from(
    { length: daysBetween(range.startLocalDate, range.endLocalDate) + 1 },
    (_, offset) => addLocalDays(range.startLocalDate, offset),
  )
}

function source(range: Range, values: Values): GooglePerformanceSourceReport {
  return {
    requestedRange: range,
    series: Object.entries(values).map(([metric, valueOf]) => ({
      metric: metric as GoogleDailyMetric,
      points: datesOf(range).flatMap((localDate) => {
        const value = valueOf(localDate)
        return value === undefined ? [] : [{ localDate, value }]
      }),
    })),
  }
}

/** A value before `split` and another from it on. */
const step =
  (split: string, before: number | undefined, after: number | undefined) =>
  (localDate: string): number | undefined =>
    localDate < split ? before : after

function compose(
  input: Readonly<{
    period: GooglePerformancePeriod
    compare: GooglePerformanceCompareChoice
    primary: GooglePerformanceSourceReport
    secondary?: GooglePerformanceComparisonRead | null
    retrievedAt?: Date
  }>,
): PropertyGooglePerformanceReportV2 {
  return composePropertyGooglePerformanceReportV2({
    period: input.period,
    compare: input.compare,
    timezone: TIMEZONE,
    retrievedAt: input.retrievedAt ?? RETRIEVED_AT,
    contentExpiresAt: new Date(RETRIEVED_AT.getTime() + 15 * 60_000),
    authorizationLease: LEASE,
    primary: input.primary,
    secondary: input.secondary ?? null,
  })
}

function metric(
  report: PropertyGooglePerformanceReportV2,
  key: GooglePerformanceMetricKey,
) {
  const found = report.metrics.find((entry) => entry.key === key)
  if (!found) throw new Error(`no ${key}`)
  return found
}

function daily(
  report: PropertyGooglePerformanceReportV2,
  key: GooglePerformanceMetricKey,
) {
  const found = report.daily.find((entry) => entry.key === key)
  if (!found) throw new Error(`no ${key}`)
  return found
}

// 28 days through 29 November against the 28 days before.
const CURRENT_28 = { startLocalDate: '2026-11-02', endLocalDate: '2026-11-29' }
const PREVIOUS_28 = { startLocalDate: '2026-10-05', endLocalDate: '2026-11-01' }
const PRIMARY_28 = { startLocalDate: '2026-10-05', endLocalDate: '2026-11-29' }

function busy28(overrides: Values = {}): GooglePerformanceSourceReport {
  const split = CURRENT_28.startLocalDate
  return source(PRIMARY_28, {
    [MOBILE_SEARCH]: step(split, 8, 10),
    [DESKTOP_SEARCH]: step(split, 2, 3),
    [MOBILE_MAPS]: step(split, 5, 5),
    [DESKTOP_MAPS]: step(split, 1, 1),
    WEBSITE_CLICKS: step(split, 1, 2),
    CALL_CLICKS: step(split, 3, 3),
    BUSINESS_DIRECTION_REQUESTS: step(split, 4, 2),
    MESSAGING_CLICKS: step(split, 0, 0),
    ...overrides,
  })
}

describe('Google Performance V2 report', () => {
  it('compares 28 days with the 28 before from one read, every metric in key order', () => {
    const report = compose({ period: '28d', compare: 'previous', primary: busy28() })

    expect(report).toMatchObject({
      contractVersion: 2,
      sourceLabel: 'Google Business Profile',
      retrievedAt: '2026-11-30T15:00:00.000Z',
      contentExpiresAt: '2026-11-30T15:15:00.000Z',
      contentTtlSeconds: 900,
      authorizationLease: LEASE,
      period: {
        key: '28d',
        kind: 'preset',
        compare: 'previous',
        monthInProgress: false,
        timezone: TIMEZONE,
        confirmedThroughLocalDate: '2026-11-29',
        lookBackStartLocalDate: '2025-05-01',
        current: { ...CURRENT_28, dayCount: 28 },
        comparison: { ...PREVIOUS_28, dayCount: 28 },
      },
      comparison: { kind: 'previous', status: 'ready', returnedDays: 28, failure: null },
      sourceHealth: {
        state: 'ready',
        providerCheckedThroughLocalDate: '2026-11-29',
        latestReturnedDataLocalDate: '2026-11-29',
        latestCompleteCoreLocalDate: '2026-11-29',
        dataLagDays: 0,
      },
    })
    expect(report.metrics.map((entry) => entry.key)).toEqual(
      GOOGLE_PERFORMANCE_METRIC_KEYS,
    )
    expect(report.daily.map((entry) => entry.key)).toEqual(GOOGLE_PERFORMANCE_METRIC_KEYS)
    expect(metric(report, 'views')).toEqual({
      key: 'views',
      returned: true,
      current: { total: 19 * 28, days: 28 },
      comparison: { total: 16 * 28, days: 28 },
      change: {
        basis: 'all_days',
        matchingDays: 28,
        current: 532,
        comparison: 448,
        diff: 84,
        percent: 18.75,
        noise: false,
      },
    })
    expect(daily(report, 'views').current).toEqual(Array(28).fill(19))
    expect(daily(report, 'views').comparison).toEqual(Array(28).fill(16))
  })

  it('reports the current window alone, with no comparison fields, when comparing is off', () => {
    const report = compose({
      period: '28d',
      compare: 'off',
      primary: source(CURRENT_28, {
        [MOBILE_SEARCH]: () => 10,
        [DESKTOP_SEARCH]: () => 3,
        [MOBILE_MAPS]: () => 5,
        [DESKTOP_MAPS]: () => 1,
        CALL_CLICKS: () => 2,
      }),
    })

    expect(report.period.compare).toBe('off')
    expect(report.period.comparison).toBeNull()
    expect(report.comparison).toEqual({
      kind: 'off',
      status: 'off',
      returnedDays: 0,
      failure: null,
    })
    expect(metric(report, 'views').current).toEqual({ total: 19 * 28, days: 28 })
    for (const entry of report.metrics) {
      expect(entry.comparison).toBeNull()
      expect(entry.change).toBeNull()
    }
    expect(report.daily.every((entry) => entry.comparison === null)).toBe(true)
  })

  it('refuses a read whose window is not the single current one when comparing is off', () => {
    expect(() => compose({ period: '28d', compare: 'off', primary: busy28() })).toThrow(
      GooglePerformanceReportError,
    )
  })

  it('derives the Search, Maps, phone and computer splits from the four counters', () => {
    const report = compose({ period: '28d', compare: 'previous', primary: busy28() })

    const totals = Object.fromEntries(
      report.metrics.map((entry) => [
        entry.key,
        [entry.current.total, entry.comparison?.total ?? null],
      ]),
    )
    expect(totals).toMatchObject({
      views_search: [13 * 28, 10 * 28],
      views_maps: [6 * 28, 6 * 28],
      views_phone: [15 * 28, 13 * 28],
      views_computer: [4 * 28, 3 * 28],
      search_phone: [10 * 28, 8 * 28],
      search_computer: [3 * 28, 2 * 28],
      maps_phone: [5 * 28, 5 * 28],
      maps_computer: [1 * 28, 1 * 28],
      website: [2 * 28, 1 * 28],
      calls: [3 * 28, 3 * 28],
      directions: [2 * 28, 4 * 28],
      messages: [0, 0],
    })
  })

  it('marks a series Google did not send as not returned, with no figures', () => {
    const report = compose({ period: '28d', compare: 'previous', primary: busy28() })

    for (const key of ['bookings', 'menu'] as const) {
      expect(metric(report, key)).toEqual({
        key,
        returned: false,
        current: { total: null, days: 0 },
        comparison: { total: null, days: 0 },
        change: null,
      })
      expect(daily(report, key).current).toEqual(Array(28).fill(null))
    }
  })

  it('needs every constituent for a derived day and compares only the days both have', () => {
    // Google is three days late, and lost computer Maps on 10 November.
    const late = (value: number) => (localDate: string) =>
      localDate > '2026-11-26' ? undefined : value
    const report = compose({
      period: '28d',
      compare: 'previous',
      primary: busy28({
        [MOBILE_SEARCH]: late(10),
        [DESKTOP_SEARCH]: late(3),
        [MOBILE_MAPS]: late(5),
        [DESKTOP_MAPS]: (localDate) =>
          localDate === '2026-11-10' ? undefined : late(1)(localDate),
      }),
    })

    const lostOffset = daysBetween(CURRENT_28.startLocalDate, '2026-11-10')
    expect(daily(report, 'views').current[lostOffset]).toBeNull()
    expect(daily(report, 'views_maps').current[lostOffset]).toBeNull()
    expect(daily(report, 'views_computer').current[lostOffset]).toBeNull()
    expect(daily(report, 'views_phone').current[lostOffset]).toBe(15)
    expect(daily(report, 'views').current.slice(-3)).toEqual([null, null, null])
    expect(metric(report, 'views').current).toEqual({ total: 24 * 19, days: 24 })
    expect(metric(report, 'views').change).toEqual({
      basis: 'matching_days',
      matchingDays: 24,
      current: 24 * 19,
      comparison: 24 * 19,
      diff: 0,
      percent: 0,
      noise: true,
    })
    expect(metric(report, 'views_phone').change).toMatchObject({
      basis: 'matching_days',
      matchingDays: 25,
    })
    expect(report.sourceHealth).toMatchObject({
      state: 'partial',
      latestCompleteCoreLocalDate: '2026-11-26',
    })
  })

  it('compares whole months of different lengths by their totals', () => {
    const report = compose({
      period: '2026-10',
      compare: 'month_before',
      primary: source(
        { startLocalDate: '2026-09-01', endLocalDate: '2026-10-31' },
        { CALL_CLICKS: () => 1 },
      ),
    })

    expect(report.period).toMatchObject({
      key: '2026-10',
      kind: 'month',
      compare: 'month_before',
      monthInProgress: false,
      current: { startLocalDate: '2026-10-01', endLocalDate: '2026-10-31', dayCount: 31 },
      comparison: {
        startLocalDate: '2026-09-01',
        endLocalDate: '2026-09-30',
        dayCount: 30,
      },
    })
    expect(metric(report, 'calls').change).toEqual({
      basis: 'all_days',
      matchingDays: 30,
      current: 31,
      comparison: 30,
      diff: 1,
      percent: (1 / 30) * 100,
      noise: true,
    })
    expect(daily(report, 'calls').current).toHaveLength(31)
    expect(daily(report, 'calls').comparison).toHaveLength(30)
  })

  it('compares a month so far with the same days of the month before', () => {
    const report = compose({
      period: '2026-11',
      compare: 'month_before',
      primary: source(
        { startLocalDate: '2026-10-01', endLocalDate: '2026-11-29' },
        { WEBSITE_CLICKS: () => 2 },
      ),
    })

    expect(report.period).toMatchObject({
      monthInProgress: true,
      current: { startLocalDate: '2026-11-01', endLocalDate: '2026-11-29', dayCount: 29 },
      comparison: {
        startLocalDate: '2026-10-01',
        endLocalDate: '2026-10-29',
        dayCount: 29,
      },
    })
    expect(metric(report, 'website').change).toMatchObject({
      basis: 'all_days',
      current: 58,
      comparison: 58,
      diff: 0,
    })
  })

  it('gives the change but no percent when the earlier total was zero', () => {
    const report = compose({
      period: '28d',
      compare: 'previous',
      primary: busy28({
        MESSAGING_CLICKS: (localDate) => (localDate === '2026-11-20' ? 5 : 0),
      }),
    })

    expect(metric(report, 'messages').change).toEqual({
      basis: 'all_days',
      matchingDays: 28,
      current: 5,
      comparison: 0,
      diff: 5,
      percent: null,
      noise: false,
    })
  })

  it('reports no figures when Google sent nothing for the earlier dates', () => {
    const report = compose({
      period: '28d',
      compare: 'previous',
      primary: source(PRIMARY_28, {
        [MOBILE_SEARCH]: step(CURRENT_28.startLocalDate, undefined, 10),
        CALL_CLICKS: step(CURRENT_28.startLocalDate, undefined, 1),
      }),
    })

    expect(report.comparison).toEqual({
      kind: 'previous',
      status: 'no_figures',
      returnedDays: 0,
      failure: null,
    })
    expect(metric(report, 'calls')).toEqual({
      key: 'calls',
      returned: true,
      current: { total: 28, days: 28 },
      comparison: null,
      change: null,
    })
    expect(report.daily.every((entry) => entry.comparison === null)).toBe(true)
    expect(report.period.comparison).toEqual({ ...PREVIOUS_28, dayCount: 28 })
  })

  describe('zeros before Google history', () => {
    // Google returns dates older than its history (and before a young
    // profile's first day) with every value zero, so they are not real zeros.
    const historyStarts = (first: string, value: number) => (localDate: string) =>
      localDate < first ? 0 : value

    it('treats leading days with every metric zero as a gap and compares the days both have', () => {
      const first = '2026-10-15'
      const report = compose({
        period: '28d',
        compare: 'previous',
        primary: source(PRIMARY_28, {
          [MOBILE_SEARCH]: historyStarts(first, 10),
          [DESKTOP_SEARCH]: historyStarts(first, 3),
          [MOBILE_MAPS]: historyStarts(first, 5),
          [DESKTOP_MAPS]: historyStarts(first, 1),
          CALL_CLICKS: historyStarts(first, 2),
          MESSAGING_CLICKS: () => 0,
        }),
      })

      const gap = daysBetween(PREVIOUS_28.startLocalDate, first)
      expect(daily(report, 'calls').comparison).toEqual([
        ...Array(gap).fill(null),
        ...Array(28 - gap).fill(2),
      ])
      expect(report.comparison).toMatchObject({ status: 'ready', returnedDays: 28 - gap })
      expect(metric(report, 'calls').comparison).toEqual({
        total: 2 * (28 - gap),
        days: 28 - gap,
      })
      expect(metric(report, 'calls').change).toMatchObject({
        basis: 'matching_days',
        matchingDays: 28 - gap,
        diff: 0,
      })
      expect(metric(report, 'messages').comparison).toEqual({
        total: 0,
        days: 28 - gap,
      })
    })

    it('keeps a zero day that follows a day with figures', () => {
      const report = compose({
        period: '28d',
        compare: 'previous',
        primary: source(PRIMARY_28, {
          CALL_CLICKS: (localDate) =>
            [PREVIOUS_28.startLocalDate, CURRENT_28.startLocalDate].includes(localDate)
              ? 1
              : 0,
          WEBSITE_CLICKS: () => 0,
        }),
      })

      expect(daily(report, 'calls').comparison).toEqual([1, ...Array(27).fill(0)])
      expect(daily(report, 'calls').current).toEqual([1, ...Array(27).fill(0)])
      expect(daily(report, 'website').comparison).toEqual(Array(28).fill(0))
      expect(metric(report, 'calls').change).toMatchObject({
        basis: 'all_days',
        current: 1,
        comparison: 1,
      })
    })

    it('keeps a leading day on which any metric has a figure', () => {
      const report = compose({
        period: '28d',
        compare: 'previous',
        primary: busy28({ CALL_CLICKS: () => 0, WEBSITE_CLICKS: () => 0 }),
      })

      expect(daily(report, 'calls').comparison).toEqual(Array(28).fill(0))
    })

    it('reads a last-year window of nothing but zeros as no figures', () => {
      const lastYear = { startLocalDate: '2025-11-03', endLocalDate: '2025-11-30' }
      const report = compose({
        period: '28d',
        compare: 'last_year',
        primary: source(CURRENT_28, { CALL_CLICKS: () => 3 }),
        secondary: {
          outcome: 'returned',
          source: source(lastYear, { CALL_CLICKS: () => 0, WEBSITE_CLICKS: () => 0 }),
        },
      })

      expect(report.comparison).toEqual({
        kind: 'last_year',
        status: 'no_figures',
        returnedDays: 0,
        failure: null,
      })
      expect(metric(report, 'calls')).toMatchObject({ comparison: null, change: null })
    })

    it('reads a current window of nothing but zeros as no data', () => {
      const report = compose({
        period: '2025-06',
        compare: 'last_year',
        primary: source(
          { startLocalDate: '2025-06-01', endLocalDate: '2025-06-30' },
          {
            [MOBILE_SEARCH]: () => 0,
            [DESKTOP_SEARCH]: () => 0,
            [MOBILE_MAPS]: () => 0,
            [DESKTOP_MAPS]: () => 0,
            CALL_CLICKS: () => 0,
          },
        ),
      })

      expect(report.sourceHealth).toMatchObject({
        state: 'no_data',
        latestReturnedDataLocalDate: null,
      })
      expect(report.comparison).toMatchObject({ kind: 'none', status: 'no_figures' })
      expect(metric(report, 'calls').current).toEqual({ total: null, days: 0 })
      expect(daily(report, 'views').current).toEqual(Array(30).fill(null))
    })
  })

  describe('last days Google has not finished', () => {
    /** The four view counters, zero from `first` on. */
    const noViewsFrom = (first: string): Values => ({
      [MOBILE_SEARCH]: step(first, 10, 0),
      [DESKTOP_SEARCH]: step(first, 3, 0),
      [MOBILE_MAPS]: step(first, 5, 0),
      [DESKTOP_MAPS]: step(first, 1, 0),
    })

    it('reads them as not in yet, keeping the actions that did happen', () => {
      const report = compose({
        period: '28d',
        compare: 'previous',
        primary: busy28(noViewsFrom('2026-11-28')),
      })

      expect(daily(report, 'views').current.slice(-3)).toEqual([19, null, null])
      expect(metric(report, 'views').current).toEqual({ total: 19 * 26, days: 26 })
      expect(daily(report, 'calls').current.slice(-2)).toEqual([3, 3])
      // A change counts only the dates that are finished, for actions too.
      expect(metric(report, 'calls').current).toEqual({ total: 3 * 28, days: 28 })
      expect(metric(report, 'calls').change).toMatchObject({
        basis: 'matching_days',
        matchingDays: 26,
        current: 3 * 26,
      })
      expect(daily(report, 'messages').current.slice(-3)).toEqual([0, null, null])
      expect(report.sourceHealth).toMatchObject({
        state: 'ready',
        latestCompleteCoreLocalDate: '2026-11-27',
      })
    })

    it('keeps a day without views as zero from the sixth day back', () => {
      const report = compose({
        period: '28d',
        compare: 'previous',
        primary: busy28(noViewsFrom('2026-11-24')),
      })

      expect(daily(report, 'views').current.slice(-6)).toEqual([
        0,
        null,
        null,
        null,
        null,
        null,
      ])
    })
  })

  it('takes last year from the second read', () => {
    const lastYear = { startLocalDate: '2025-11-03', endLocalDate: '2025-11-30' }
    const report = compose({
      period: '28d',
      compare: 'last_year',
      primary: source(CURRENT_28, { CALL_CLICKS: () => 3 }),
      secondary: {
        outcome: 'returned',
        source: source(lastYear, { CALL_CLICKS: () => 2 }),
      },
    })

    expect(report.period.comparison).toEqual({ ...lastYear, dayCount: 28 })
    expect(report.comparison).toEqual({
      kind: 'last_year',
      status: 'ready',
      returnedDays: 28,
      failure: null,
    })
    expect(metric(report, 'calls').change).toMatchObject({
      basis: 'all_days',
      current: 84,
      comparison: 56,
      diff: 28,
      percent: 50,
    })
    expect(daily(report, 'calls').comparison).toEqual(Array(28).fill(2))
  })

  it('still shows the current period when last year failed, and estimates nothing', () => {
    const failure = Object.freeze({
      errorCode: 'provider_timeout' as const,
      retryable: true,
      retryAfterSeconds: null,
    })
    const report = compose({
      period: '28d',
      compare: 'last_year',
      primary: source(CURRENT_28, { CALL_CLICKS: () => 3 }),
      secondary: { outcome: 'failed', failure },
    })

    expect(report.comparison).toEqual({
      kind: 'last_year',
      status: 'failed',
      returnedDays: 0,
      failure,
    })
    expect(metric(report, 'calls')).toEqual({
      key: 'calls',
      returned: true,
      current: { total: 84, days: 28 },
      comparison: null,
      change: null,
    })
    expect(report.daily.every((entry) => entry.comparison === null)).toBe(true)
  })

  it('does not ask for a comparison that starts before the look-back', () => {
    const report = compose({
      period: '2025-06',
      compare: 'last_year',
      primary: source(
        { startLocalDate: '2025-06-01', endLocalDate: '2025-06-30' },
        { CALL_CLICKS: () => 1 },
      ),
    })

    expect(report.comparison).toEqual({
      kind: 'none',
      status: 'no_figures',
      returnedDays: 0,
      failure: null,
    })
    expect(report.period.comparison).toMatchObject({
      startLocalDate: '2024-06-01',
      endLocalDate: '2024-06-30',
    })
    expect(metric(report, 'calls').current).toEqual({ total: 30, days: 30 })
  })

  it.each([
    ['a primary range that is not the planned one', { primary: source(CURRENT_28, {}) }],
    [
      'a second read for a comparison inside the first',
      {
        primary: source(PRIMARY_28, {}),
        secondary: {
          outcome: 'returned',
          source: source(PREVIOUS_28, {}),
        } as const,
      },
    ],
  ])('refuses %s as stale', (_name, reads) => {
    expect(() => compose({ period: '28d', compare: 'previous', ...reads })).toThrow(
      GooglePerformanceReportError,
    )
  })

  it.each([
    ['no second read', null],
    [
      'a second read of other dates',
      {
        outcome: 'returned',
        source: source({ startLocalDate: '2025-11-02', endLocalDate: '2025-11-29' }, {}),
      } as const,
    ],
  ])('refuses last year with %s as stale', (_name, secondary) => {
    expect(() =>
      compose({
        period: '28d',
        compare: 'last_year',
        primary: source(CURRENT_28, {}),
        secondary,
      }),
    ).toThrow(GooglePerformanceReportError)
  })

  it('refuses a read that crossed the local midnight as stale', () => {
    expect(() =>
      compose({
        period: '28d',
        compare: 'previous',
        primary: busy28(),
        retrievedAt: new Date('2026-12-01T05:00:01.000Z'),
      }),
    ).toThrow(GooglePerformanceReportError)
  })

  it('refuses a period Google does not reach', () => {
    expect(() =>
      compose({
        period: '2026-12',
        compare: 'month_before',
        primary: busy28(),
      }),
    ).toThrow(GooglePerformanceReportError)
  })
})
