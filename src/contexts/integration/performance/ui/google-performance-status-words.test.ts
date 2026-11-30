import { describe, expect, it } from 'vitest'
import { googlePerformanceReportFixture } from './google-performance-report-fixtures'
import {
  googlePerformanceEarlierDates,
  googlePerformanceErrorWords,
  googlePerformanceLoadingWords,
  googlePerformanceShownDates,
} from './google-performance-status-words'

const shown = googlePerformanceReportFixture()

describe('googlePerformanceShownDates', () => {
  it('names the window on screen', () => {
    expect(googlePerformanceShownDates(shown)).toBe('Nov 2 – Nov 29')
  })
})

describe('googlePerformanceEarlierDates', () => {
  it('names the comparison window, with years when it is not this year', () => {
    expect(googlePerformanceEarlierDates(shown)).toBe('Oct 5 – Nov 1')
    const lastYear = googlePerformanceReportFixture({ compare: 'last_year' })
    expect(googlePerformanceEarlierDates(lastYear)).toContain('2025')
  })
})

describe('googlePerformanceLoadingWords', () => {
  it('says which period is coming and which dates are still on screen', () => {
    expect(
      googlePerformanceLoadingWords(
        { period: '2026-10', compare: 'month_before' },
        shown,
      ),
    ).toBe('Loading October 2026 from Google… still showing Nov 2 – Nov 29')
    expect(
      googlePerformanceLoadingWords({ period: '91d', compare: 'previous' }, shown),
    ).toBe('Loading the last 3 months from Google… still showing Nov 2 – Nov 29')
  })

  it('names the month so far for the month in progress', () => {
    expect(
      googlePerformanceLoadingWords(
        { period: '2026-11', compare: 'month_before' },
        shown,
      ),
    ).toContain('Loading November so far from Google')
  })

  it('says fresh figures when only a refresh is under way', () => {
    expect(
      googlePerformanceLoadingWords({ period: '28d', compare: 'previous' }, shown),
    ).toBe('Loading fresh figures from Google… still showing Nov 2 – Nov 29')
  })

  it('says what a comparison change loads', () => {
    expect(
      googlePerformanceLoadingWords({ period: '28d', compare: 'last_year' }, shown),
    ).toContain('Loading the same weekdays last year from Google')
    const month = googlePerformanceReportFixture({
      period: '2026-10',
      compare: 'month_before',
    })
    expect(
      googlePerformanceLoadingWords({ period: '2026-10', compare: 'last_year' }, month),
    ).toContain('Loading October 2025 from Google')
  })
})

describe('googlePerformanceErrorWords', () => {
  it('has words for every code the read can return', () => {
    for (const code of [
      'rate_limited',
      'provider_timeout',
      'provider_rejected',
      'malformed_provider_response',
      'stale_source',
      'authorization_stale',
      'temporarily_unavailable',
      'period_out_of_range',
    ] as const) {
      expect(googlePerformanceErrorWords(code).length).toBeGreaterThan(20)
    }
  })

  it('tells a rate limit to wait and keeps the figures promise', () => {
    expect(googlePerformanceErrorWords('rate_limited')).toContain('slow down')
  })
})
