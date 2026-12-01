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

const phonePicker = (html: string, name: 'Time range' | 'Compare with') => {
  const start = html.indexOf(`aria-label="${name}:`)
  const end = html.indexOf('</button>', start)
  return html.slice(start, end)
}

describe('GooglePerformancePeriodControl', () => {
  it('is a region named "Period"', () => {
    expect(render()).toContain('aria-label="Period"')
  })

  it('offers the four whole-week periods and Pick a month, naming 28 days as chosen', () => {
    const html = render()

    expect(html).toContain('aria-label="Time range"')
    for (const label of ['7 days', '28 days', '3 months', '6 months']) {
      expect(html).toContain(`>${label}<`)
    }
    expect(html).toContain('Pick a month')
    expect(html.match(/role="radio"[^>]*aria-checked="true"/g)).toHaveLength(1)
  })

  it('names the chosen comparison with its exact dates in the compare select', () => {
    const html = render()

    expect(html).toContain('aria-label="Compare with"')
    expect(html).toContain('Previous period')
    expect(html).toContain('Oct 5 – Nov 1')
  })

  it('shows the phone pickers with the shown period, the comparison and their dates', () => {
    const html = render()

    expect(phonePicker(html, 'Time range')).toContain('Time range: 28 days. Change')
    expect(phonePicker(html, 'Time range')).toContain('Nov 2 – Nov 29')
    expect(phonePicker(html, 'Compare with')).toContain(
      'Compare with: Previous period. Change',
    )
    expect(phonePicker(html, 'Compare with')).toContain('Oct 5 – Nov 1')
  })

  it('names a month and its default comparison with the month before', () => {
    const html = render({ period: '2026-10', compare: 'month_before' })

    expect(html).toContain('October 2026')
    expect(phonePicker(html, 'Compare with')).toContain('The month before')
    expect(phonePicker(html, 'Compare with')).toContain('Sep 1 – Sep 30')
    expect(html.match(/role="radio"[^>]*aria-checked="true"/g) ?? []).toHaveLength(0)
  })

  it('names a month in progress "so far"', () => {
    const html = render({
      period: '2026-11',
      compare: 'month_before',
      confirmedThroughLocalDate: '2026-11-27',
    })

    expect(html).toContain('November so far')
    expect(phonePicker(html, 'Compare with')).toContain('Oct 1 – Oct 27')
  })

  it('shows nothing loading when nothing is pending', () => {
    const html = render()

    expect(html).not.toContain('Loading…')
    expect(html).not.toContain('animate-spin')
    expect(html).not.toContain('aria-busy=')
  })

  it('keeps naming the shown period and spins on the range control when a range was picked', () => {
    const html = render({ pending: { period: '2026-10', compare: 'month_before' } })

    expect(phonePicker(html, 'Time range')).toContain('Time range: 28 days. Change')
    expect(phonePicker(html, 'Time range')).toContain('Loading…')
    expect(phonePicker(html, 'Time range')).toContain('animate-spin')
    expect(phonePicker(html, 'Compare with')).not.toContain('Loading…')
    expect(phonePicker(html, 'Compare with')).toContain('Previous period')
    expect(html).toContain('aria-busy="true"')
  })

  it('spins on the compare control when only the comparison was picked', () => {
    const html = render({ pending: { period: '28d', compare: 'last_year' } })

    expect(phonePicker(html, 'Compare with')).toContain('Loading…')
    expect(phonePicker(html, 'Compare with')).toContain('Compare with: Previous period')
    expect(phonePicker(html, 'Time range')).not.toContain('Loading…')
  })
})

describe('GooglePerformancePeriodControl with comparing off', () => {
  it('shows the Compare switch off and only the period dates', () => {
    const html = render({ compare: 'off' })

    expect(html).toMatch(/role="switch"[^>]*aria-checked="false"/)
    expect(html).toContain('Compare')
    expect(html).not.toContain('Compare with')
    expect(html).not.toContain('Previous period')
    expect(html).toContain('Nov 2 – Nov 29')
    expect(html).not.toContain('Oct 5 – Nov 1')
  })

  it('shows the switch on, with the comparison and its dates, once comparing', () => {
    const html = render({ compare: 'previous' })

    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/)
    expect(phonePicker(html, 'Compare with')).toContain('Oct 5 – Nov 1')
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
