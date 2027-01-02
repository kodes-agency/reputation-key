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
    expect(markup).toMatch(/data-noise="true"[^>]*>.*\+132 · \+1%/)
    expect(markup).not.toContain('lucide-arrow')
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

  it('lists the rows largest first, with a weekly rate under one a day', () => {
    const none = googlePerformanceReportFixture({ comparison: 'no_figures' })
    const totals: Partial<Record<string, number>> = {
      website: 14,
      calls: 30,
      directions: 64,
      messages: 0,
    }
    const metrics = none.metrics.map((entry) => {
      const total = totals[entry.key]
      return total === undefined ? entry : { ...entry, current: { total, days: 28 } }
    })
    const markup = html(
      createElement(GooglePerformanceActionsBand, { report: { ...none, metrics } }),
    )
    expect(markup).toContain('about 4 a week')
    expect(markup).toContain('about 2.3 a day')
    expect(markup).not.toContain('>1 a day')
    const names = [...markup.matchAll(/<b [^>]*>([^<]+)<\/b>/g)].map((match) => match[1])
    expect(names).toEqual(['Directions', 'Calls', 'Website visits'])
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

  it('draws the shown bar first and the compared one thin and grey below it', () => {
    const markup = html(createElement(GooglePerformanceActionsBand, { report }))
    expect(markup).toContain('data-slot="paired-bar"')
    expect(markup.indexOf('h-3 rounded-r-sm bg-chart-1')).toBeLessThan(
      markup.indexOf('h-1.5 rounded-r-sm border border-chart-compared'),
    )
    expect(markup).not.toContain('muted-foreground/35')
  })

  it('names both windows by their dates in a key, shown first', () => {
    const markup = html(createElement(GooglePerformanceActionsBand, { report }))
    expect(markup.indexOf('Nov 2 – 29')).toBeLessThan(markup.indexOf('Oct 5 – Nov 1'))
    expect(markup).toContain('data-slot="compare-key"')
  })

  it('opens every row onto its days, closed until asked', () => {
    const markup = html(createElement(GooglePerformanceActionsBand, { report }))
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('Show its days.')
    expect(markup).not.toContain('by day, scrollable')
  })
})

describe('the views band with a chart', () => {
  it('stops printing the totals twice when a chart carries them', () => {
    const withChart = html(
      createElement(GooglePerformanceViewsBand, {
        report,
        chart: createElement('div'),
      }),
    )
    expect(withChart).not.toContain('<dl')
  })
})

describe('GooglePerformanceDiscoveryBand', () => {
  it('draws both splits as labelled images, the compared window named by its dates', () => {
    const markup = html(createElement(GooglePerformanceDiscoveryBand, { report }))
    expect(markup).toContain('How do they find you?')
    expect(markup).toContain('Where they saw you')
    expect(markup).toContain('What they used')
    expect(markup).toMatch(
      /aria-label="Maps \d+%, Search \d+%; Oct 5 – Nov 1, Maps \d+%"/,
    )
    expect(markup).toMatch(
      /aria-label="Phone \d+%, Computer \d+%; Oct 5 – Nov 1, Phone \d+%"/,
    )
  })

  it('draws the compared split as a thin grey bar under the shown one, with no tick', () => {
    const markup = html(createElement(GooglePerformanceDiscoveryBand, { report }))
    expect(markup).toContain('data-slot="compared-split"')
    expect(markup).toContain('border-chart-compared bg-chart-compared-fill')
    expect(markup).not.toContain('bg-foreground')
    expect(markup).not.toContain('Before:')
  })

  it('keeps the grey of the compared period out of the Computer hue', () => {
    const markup = html(createElement(GooglePerformanceDiscoveryBand, { report }))
    expect(markup).toContain('bg-chart-5')
    expect(markup).not.toContain('muted-foreground/35')
  })

  it('names the shown period as a run of category hues, not the picked violet swatch', () => {
    const markup = html(createElement(GooglePerformanceDiscoveryBand, { report }))
    expect(markup).toContain('a colour for each')
    expect(markup).toContain('Oct 5 – Nov 1')
  })

  it('draws no compared split for a before it does not have', () => {
    const none = googlePerformanceReportFixture({ comparison: 'no_figures' })
    const markup = html(createElement(GooglePerformanceDiscoveryBand, { report: none }))
    expect(markup).not.toContain('compared-split')
    expect(markup).not.toContain('data-period="compared"')
  })
})
