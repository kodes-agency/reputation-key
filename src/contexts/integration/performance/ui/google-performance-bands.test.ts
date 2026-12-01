// The three bands drawn from V2 reports: what a reader and a screen reader get.
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GooglePerformanceActionsBand } from './google-performance-actions-band'
import { GooglePerformanceDiscoveryBand } from './google-performance-discovery-band'
import { googlePerformanceReportFixture } from './google-performance-report-fixtures'
import { GooglePerformanceViewsBand } from './google-performance-views-band'

const html = (element: ReactElement): string => renderToStaticMarkup(element)
const report = googlePerformanceReportFixture()

describe('GooglePerformanceViewsBand', () => {
  it('asks its question, answers it, and leaves a slot for the chart', () => {
    const markup = html(
      createElement(GooglePerformanceViewsBand, {
        report,
        chart: createElement('div', { 'data-testid': 'chart-slot' }),
      }),
    )
    expect(markup).toContain('Is your profile being seen more?')
    expect(markup).toContain('Much like the 28 days before')
    expect(markup).toContain('data-testid="chart-slot"')
    expect(markup).toContain('Saturdays are busiest')
    expect(markup).toContain('By weekday')
  })

  it('reads the change as a count then a percent in the totals readout', () => {
    const markup = html(createElement(GooglePerformanceViewsBand, { report }))
    expect(markup).toMatch(/data-slot="google-performance-change"/)
    expect(markup).toContain('Within ordinary ups and downs: ')
  })

  it('says Google sent nothing for a period with no day', () => {
    const empty = googlePerformanceReportFixture({ lateDays: 28 })
    expect(html(createElement(GooglePerformanceViewsBand, { report: empty }))).toContain(
      'Google sent nothing',
    )
  })

  it('shows no last-year button unless the page can switch', () => {
    expect(html(createElement(GooglePerformanceViewsBand, { report }))).not.toContain(
      'Compare with last year',
    )
  })
})

describe('the bands with comparing off', () => {
  const off = googlePerformanceReportFixture({ compare: 'off' })

  it('asks a neutral question and answers with a plain count', () => {
    const markup = html(createElement(GooglePerformanceViewsBand, { report: off }))
    expect(markup).toContain('How many saw your profile?')
    expect(markup).not.toContain('Is your profile being seen more?')
    expect(markup).toMatch(/[\d,]+ profile views/)
    expect(markup).not.toContain('data-slot="google-performance-change"')
    expect(markup).not.toContain('Compared with')
  })

  it('lists the actions as counts with no change and no earlier bars', () => {
    const markup = html(createElement(GooglePerformanceActionsBand, { report: off }))
    expect(markup).toContain('What did they do?')
    expect(markup).not.toContain('data-slot="google-performance-change"')
    expect(markup).not.toContain('Earlier day')
  })

  it('shows the shares without before marks', () => {
    const markup = html(createElement(GooglePerformanceDiscoveryBand, { report: off }))
    expect(markup).toContain('How do they find you?')
    expect(markup).not.toContain('Before:')
  })
})

describe('GooglePerformanceActionsBand', () => {
  it('lists the actions Google returned and none it did not', () => {
    const markup = html(createElement(GooglePerformanceActionsBand, { report }))
    expect(markup).toContain('What did they do?')
    expect(markup).toContain('Website visits')
    expect(markup).toContain('Taps on Call, not answered calls')
    expect(markup).not.toContain('Booked through Google')
  })

  it('opens every row onto its days, closed until asked', () => {
    const markup = html(createElement(GooglePerformanceActionsBand, { report }))
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('Show its days.')
    expect(markup).not.toContain('by day, scrollable')
  })
})

describe('GooglePerformanceDiscoveryBand', () => {
  it('draws both splits as labelled images with the share before', () => {
    const markup = html(createElement(GooglePerformanceDiscoveryBand, { report }))
    expect(markup).toContain('How do they find you?')
    expect(markup).toContain('Where they saw you')
    expect(markup).toContain('What they used')
    expect(markup).toMatch(/aria-label="Maps \d+%, Search \d+%; before, Maps \d+%"/)
    expect(markup).toMatch(/aria-label="Phone \d+%, Computer \d+%; before, Phone \d+%"/)
  })

  it('draws no mark for a before it does not have', () => {
    const none = googlePerformanceReportFixture({ comparison: 'no_figures' })
    const markup = html(createElement(GooglePerformanceDiscoveryBand, { report: none }))
    expect(markup).not.toContain('before, Maps')
  })
})
