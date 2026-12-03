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
    expect(googlePerformanceShownDates(shown)).toBe('Nov 2 – 29')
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
    ).toBe('Still showing Nov 2 – 29 while October loads')
    expect(
      googlePerformanceLoadingWords({ period: '91d', compare: 'previous' }, shown),
    ).toBe('Still showing Nov 2 – 29 while the last 3 months loads')
  })

  it('names the month so far for the month in progress', () => {
    expect(
      googlePerformanceLoadingWords(
        { period: '2026-11', compare: 'month_before' },
        shown,
      ),
    ).toContain('while November so far loads')
  })

  it('says fresh figures when only a refresh is under way', () => {
    expect(
      googlePerformanceLoadingWords({ period: '28d', compare: 'previous' }, shown),
    ).toBe('Still showing Nov 2 – 29 while fresh figures load')
  })

  it('says what a comparison change loads', () => {
    expect(
      googlePerformanceLoadingWords({ period: '28d', compare: 'last_year' }, shown),
    ).toContain('while the same weekdays last year loads')
    const month = googlePerformanceReportFixture({
      period: '2026-10',
      compare: 'month_before',
    })
    expect(
      googlePerformanceLoadingWords({ period: '2026-10', compare: 'last_year' }, month),
    ).toContain('while October 2025 loads')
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
