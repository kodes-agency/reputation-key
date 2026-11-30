import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  GooglePerformanceComparisonNote,
  GooglePerformanceReadNote,
} from './google-performance-notices'
import { googlePerformanceReportFixture } from './google-performance-report-fixtures'

const render = (options: Parameters<typeof googlePerformanceReportFixture>[0]) =>
  renderToStaticMarkup(
    createElement(GooglePerformanceComparisonNote, {
      report: googlePerformanceReportFixture(options),
      isRetrying: false,
      onChoose: () => undefined,
      onRetry: () => undefined,
    }),
  )

describe('GooglePerformanceComparisonNote', () => {
  it('says nothing when the comparison is ready', () => {
    expect(render({})).toBe('')
  })

  it('names the earlier dates Google has no figures for and offers the previous period', () => {
    const html = render({ compare: 'last_year', comparison: 'no_figures' })
    expect(html).toContain('Google has no figures for')
    expect(html).toContain('2025')
    expect(html).toContain('Previous period')
  })

  it('says last year did not load, with a retry and the previous period', () => {
    const html = render({ compare: 'last_year', comparison: 'failed' })
    expect(html).toContain('Last year didn’t load.')
    expect(html).toContain('Try again')
    expect(html).toContain('Previous period')
  })

  it('offers the month before for a month', () => {
    const html = render({
      period: '2026-10',
      compare: 'last_year',
      comparison: 'no_figures',
    })
    expect(html).toContain('The month before')
  })
})

describe('GooglePerformanceReadNote', () => {
  it('counts down a rate limit and keeps the figures promise', () => {
    const html = renderToStaticMarkup(
      createElement(GooglePerformanceReadNote, {
        code: 'rate_limited',
        retryAfterSeconds: 24,
        retainedDates: 'Nov 2 – Nov 29',
      }),
    )
    expect(html).toContain('Google asked us to slow down.')
    expect(html).toContain('Try again in 24 s.')
    expect(html).toContain('still the ones for Nov 2 – Nov 29')
  })

  it('leaves out the promise when nothing is on screen', () => {
    const html = renderToStaticMarkup(
      createElement(GooglePerformanceReadNote, {
        code: 'provider_timeout',
        retryAfterSeconds: 0,
        retainedDates: null,
      }),
    )
    expect(html).not.toContain('still the ones')
  })
})
