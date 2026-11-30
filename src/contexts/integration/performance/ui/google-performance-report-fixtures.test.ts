import { describe, expect, it } from 'vitest'
import { GOOGLE_PERFORMANCE_METRIC_KEYS } from '#/shared/google-contracts/google-performance-report-contract'
import {
  googlePerformanceReadyResultFixture,
  googlePerformanceReportFixture,
} from './google-performance-report-fixtures'

const metric = (
  report: ReturnType<typeof googlePerformanceReportFixture>,
  key: string,
) => {
  const found = report.metrics.find((candidate) => candidate.key === key)
  if (!found) throw new Error(`no ${key}`)
  return found
}

describe('googlePerformanceReportFixture', () => {
  it('opens on 28 days against the 28 days before, every metric in order', () => {
    const report = googlePerformanceReportFixture()
    expect(report.contractVersion).toBe(2)
    expect(report.period).toMatchObject({
      key: '28d',
      kind: 'preset',
      compare: 'previous',
      monthInProgress: false,
      confirmedThroughLocalDate: '2026-11-29',
      current: { startLocalDate: '2026-11-02', endLocalDate: '2026-11-29', dayCount: 28 },
      comparison: {
        startLocalDate: '2026-10-05',
        endLocalDate: '2026-11-01',
        dayCount: 28,
      },
    })
    expect(report.comparison).toEqual({
      kind: 'previous',
      status: 'ready',
      returnedDays: 28,
      failure: null,
    })
    expect(report.metrics.map(({ key }) => key)).toEqual([
      ...GOOGLE_PERFORMANCE_METRIC_KEYS,
    ])
    expect(report.daily.map(({ key }) => key)).toEqual([
      ...GOOGLE_PERFORMANCE_METRIC_KEYS,
    ])
    for (const daily of report.daily) {
      expect(daily.current).toHaveLength(28)
      expect(daily.comparison).toHaveLength(28)
    }
    expect(metric(report, 'views').change?.basis).toBe('all_days')
  })

  it('derives views from the four impression counters', () => {
    const report = googlePerformanceReportFixture()
    const total = (key: string) => metric(report, key).current.total ?? 0
    expect(total('views')).toBe(
      total('search_phone') +
        total('search_computer') +
        total('maps_phone') +
        total('maps_computer'),
    )
    expect(total('views_phone')).toBe(total('search_phone') + total('maps_phone'))
    expect(total('views_search')).toBe(total('search_phone') + total('search_computer'))
  })

  it('leaves bookings and menu unreturned, as Google does for most hotels', () => {
    const report = googlePerformanceReportFixture()
    expect(metric(report, 'bookings')).toEqual({
      key: 'bookings',
      returned: false,
      current: { total: null, days: 0 },
      comparison: { total: null, days: 0 },
      change: null,
    })
  })

  it('compares only matching days when Google is late with recent days', () => {
    const report = googlePerformanceReportFixture({ lateDays: 2 })
    expect(metric(report, 'views').change).toMatchObject({
      basis: 'matching_days',
      matchingDays: 26,
    })
    expect(report.sourceHealth).toMatchObject({
      state: 'ready',
      latestReturnedDataLocalDate: '2026-11-27',
      dataLagDays: 2,
    })
  })

  it('builds a month in progress against the same days of the month before', () => {
    const report = googlePerformanceReportFixture({
      period: '2026-11',
      confirmedThroughLocalDate: '2026-11-27',
    })
    expect(report.period).toMatchObject({
      kind: 'month',
      compare: 'month_before',
      monthInProgress: true,
      comparison: {
        startLocalDate: '2026-10-01',
        endLocalDate: '2026-10-27',
        dayCount: 27,
      },
    })
  })

  it('has no comparison figures when Google sent none', () => {
    const report = googlePerformanceReportFixture({ comparison: 'no_figures' })
    expect(report.comparison).toMatchObject({
      status: 'no_figures',
      returnedDays: 0,
      failure: null,
    })
    expect(
      report.metrics.every((entry) => entry.comparison === null && entry.change === null),
    ).toBe(true)
    expect(report.daily.every((entry) => entry.comparison === null)).toBe(true)
  })

  it('keeps the current period when last year failed', () => {
    const report = googlePerformanceReportFixture({
      compare: 'last_year',
      comparison: 'failed',
    })
    expect(report.comparison).toMatchObject({
      kind: 'last_year',
      status: 'failed',
      failure: { errorCode: 'provider_timeout', retryable: true },
    })
    expect(metric(report, 'views').current.total).toBeGreaterThan(0)
  })

  it('does not ask for a comparison before the look-back', () => {
    const report = googlePerformanceReportFixture({
      period: '2025-06',
      compare: 'last_year',
    })
    expect(report.comparison).toMatchObject({ kind: 'none', status: 'no_figures' })
  })

  it('makes small numbers for a quiet Property', () => {
    const report = googlePerformanceReportFixture({ period: '7d', scale: 0.02 })
    expect(metric(report, 'calls').current.total).toBeLessThan(10)
  })

  it('refuses a period out of range rather than invent one', () => {
    expect(() => googlePerformanceReportFixture({ period: '2027-01' })).toThrow(
      /out of range/u,
    )
  })

  it('wraps the report as a ready result', () => {
    expect(googlePerformanceReadyResultFixture().status).toBe('ready')
  })
})
