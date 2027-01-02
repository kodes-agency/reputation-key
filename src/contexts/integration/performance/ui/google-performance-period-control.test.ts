// The Google page's period control: what it names, which comparisons it offers
// with their dates, and where it shows that a newly chosen period is loading
// while it keeps naming the one on screen.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  GooglePerformancePeriodControl,
  type GooglePerformancePeriodControlProps,
} from './google-performance-period-control'

const THROUGH = '2026-11-29'

const render = (props: Partial<GooglePerformancePeriodControlProps> = {}) =>
  renderToStaticMarkup(
    createElement(GooglePerformancePeriodControl, {
      period: '28d',
      compare: 'previous',
      confirmedThroughLocalDate: THROUGH,
      onChange: () => undefined,
      ...props,
    }),
  )

const picker = (html: string, name: 'Time range' | 'Compare with') => {
  const start = html.indexOf(`aria-label="${name}:`)
  const end = html.indexOf('</button>', start)
  return html.slice(start, end)
}

describe('GooglePerformancePeriodControl', () => {
  it('is a region named "Period"', () => {
    expect(render()).toContain('aria-label="Period"')
  })

  it('is one "Time range" button that names 28 days', () => {
    const html = render()

    expect(html.match(/aria-label="Time range: 28 days\. Change"/g)).toHaveLength(1)
    expect(html).not.toContain('role="radiogroup"')
  })

  it('names the chosen comparison with its exact dates in the compare select', () => {
    const html = render()

    expect(html).toContain('aria-label="Compare with"')
    expect(html).toContain('Previous period')
    expect(html).toContain('Oct 5 – Nov 1')
  })

  it('shows the phone picker with the comparison and its dates', () => {
    const html = render()

    expect(picker(html, 'Compare with')).toContain(
      'Compare with: Previous period. Change',
    )
    expect(picker(html, 'Compare with')).toContain('Oct 5 – Nov 1')
  })

  it('names a month and its default comparison with the month before', () => {
    const html = render({ period: '2026-10', compare: 'month_before' })

    expect(html).toContain('October 2026')
    expect(picker(html, 'Compare with')).toContain('The month before')
    expect(picker(html, 'Compare with')).toContain('Sep 1 – 30')
  })

  it('names a month in progress "so far"', () => {
    const html = render({
      period: '2026-11',
      compare: 'month_before',
      confirmedThroughLocalDate: '2026-11-27',
    })

    expect(html).toContain('November so far')
    expect(picker(html, 'Compare with')).toContain('Oct 1 – 27')
  })

  it('shows nothing loading when nothing is pending', () => {
    const html = render()

    expect(html).not.toContain('Loading…')
    expect(html).not.toContain('animate-spin')
    expect(html).not.toContain('aria-busy=')
  })

  it('keeps naming the shown period and spins on the range button when a range was picked', () => {
    const html = render({ pending: { period: '2026-10', compare: 'month_before' } })

    expect(picker(html, 'Time range')).toContain('Time range: 28 days. Change')
    expect(picker(html, 'Time range')).toContain('animate-spin')
    expect(picker(html, 'Time range')).not.toContain('Loading…')
    expect(picker(html, 'Time range')).not.toContain('lucide-calendar-days')
    expect(picker(html, 'Compare with')).not.toContain('Loading…')
    expect(picker(html, 'Compare with')).toContain('Previous period')
    expect(html).toContain('aria-busy="true"')
  })

  it('spins on the compare control when only the comparison was picked', () => {
    const html = render({ pending: { period: '28d', compare: 'last_year' } })

    expect(picker(html, 'Compare with')).toContain('Loading…')
    expect(picker(html, 'Compare with')).toContain('Compare with: Previous period')
    expect(picker(html, 'Time range')).not.toContain('animate-spin')
  })
})

describe('GooglePerformancePeriodControl with comparing off', () => {
  it('shows the Compare switch off and no dates', () => {
    const html = render({ compare: 'off' })

    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/)
    expect(html).toContain('Compare')
    expect(html).not.toContain('Compare with')
    expect(html).not.toContain('Previous period')
    expect(html).not.toContain('Nov 2 – 29')
    expect(html).not.toContain('Oct 5 – Nov 1')
  })

  it('shows the switch on, with the comparison and its dates, once comparing', () => {
    const html = render({ compare: 'previous' })

    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/)
    expect(picker(html, 'Compare with')).toContain('Oct 5 – Nov 1')
  })

  it('spins by the switch while it is being turned on or off', () => {
    const turningOn = render({
      compare: 'off',
      pending: { period: '28d', compare: 'previous' },
    })
    expect(turningOn).toContain('animate-spin')
    expect(turningOn).toContain('aria-busy="true"')
  })
})
