// A period-over-period change is drawn one way everywhere: a direction arrow, the
// size of the change, the baseline it is measured against, and the direction in
// words for a reader who cannot see the colour or the arrow.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MetricDelta, metricDeltaDirection } from './metric-delta'

const BASELINE = 'vs the previous 90 days'

const render = (props: Parameters<typeof MetricDelta>[0]) =>
  renderToStaticMarkup(createElement(MetricDelta, props))

describe('metricDeltaDirection', () => {
  it('reads the sign of the change', () => {
    expect(metricDeltaDirection(0.2)).toBe('up')
    expect(metricDeltaDirection(-12.5)).toBe('down')
    expect(metricDeltaDirection(0)).toBe('flat')
  })

  it('calls a change flat when it rounds away at the digits shown', () => {
    expect(metricDeltaDirection(0.04, 1)).toBe('flat')
    expect(metricDeltaDirection(-0.04, 1)).toBe('flat')
    expect(metricDeltaDirection(0.04, 2)).toBe('up')
  })
})

describe('MetricDelta', () => {
  it('draws a rise with the positive ink, an arrow, the size and the baseline', () => {
    const html = render({ value: 0.2, comparisonLabel: BASELINE })

    expect(html).toContain('data-slot="metric-delta"')
    expect(html).toContain('data-direction="up"')
    expect(html).toContain('text-positive')
    expect(html).toContain('0.2')
    expect(html).toContain(BASELINE)
  })

  it('draws a fall with the negative ink, never the fill-grade destructive one', () => {
    const html = render({ value: -3.14, comparisonLabel: BASELINE })

    expect(html).toContain('data-direction="down"')
    expect(html).toContain('text-negative')
    expect(html).not.toContain('text-destructive')
    expect(html).toContain('3.1')
  })

  it('says the direction in words and hides the arrow from assistive technology', () => {
    const up = render({ value: 5, comparisonLabel: BASELINE })
    const down = render({ value: -5, comparisonLabel: BASELINE })

    expect(up).toContain('<span class="sr-only">Up </span>')
    expect(down).toContain('<span class="sr-only">Down </span>')
    expect(up).toMatch(/<svg[^>]*aria-hidden="true"/)
    expect(down).toMatch(/<svg[^>]*aria-hidden="true"/)
  })

  it('draws a change inside ordinary ups and downs in neutral ink, whatever the unit', () => {
    const stars = render({ value: 0.1, noise: true, comparisonLabel: BASELINE })

    expect(stars).toContain('data-noise="true"')
    expect(stars).toContain('text-muted-foreground')
    expect(stars).not.toContain('text-positive')
    expect(stars).toContain('0.1')
  })

  it('gives the change of a share in whole percentage points', () => {
    const html = render({ value: 9.4, unit: 'share', comparisonLabel: BASELINE })

    expect(html).toContain('9 pts vs')
    expect(html).toContain('text-positive')
    expect(render({ value: -4, unit: 'share', comparisonLabel: BASELINE })).toContain(
      '4 pts vs',
    )
    expect(render({ value: 0.3, unit: 'share', comparisonLabel: BASELINE })).toContain(
      'No change',
    )
  })

  it('prints a percent sign for a percent change and none for a point change', () => {
    expect(render({ value: 12.5, unit: 'percent', comparisonLabel: BASELINE })).toContain(
      '12.5%',
    )
    expect(render({ value: 12.5, comparisonLabel: BASELINE })).not.toContain('%')
  })

  it('keeps the decimal of a rating change, as the figure beside it does', () => {
    expect(render({ value: 1, comparisonLabel: BASELINE })).toContain('1.0 vs')
    expect(render({ value: -2, comparisonLabel: BASELINE })).toContain('2.0 vs')
    expect(render({ value: 0.2, comparisonLabel: BASELINE })).toContain('0.2 vs')
    expect(render({ value: 1, fractionDigits: 0, comparisonLabel: BASELINE })).toContain(
      '1 vs',
    )
  })

  it('keeps as many digits as it is told to and drops trailing zeros of a percent', () => {
    expect(render({ value: 12, unit: 'percent', comparisonLabel: BASELINE })).toContain(
      '12%',
    )
    expect(
      render({ value: 12.349, unit: 'percent', fractionDigits: 0, comparisonLabel: 'x' }),
    ).toContain('12%')
  })

  it('groups thousands in a large change', () => {
    expect(render({ value: 1234, unit: 'percent', comparisonLabel: BASELINE })).toContain(
      '1,234%',
    )
  })

  it('says "No change" without a tone or an arrow when nothing moved', () => {
    const html = render({ value: 0, comparisonLabel: BASELINE })

    expect(html).toContain('data-direction="flat"')
    expect(html).toContain(`No change ${BASELINE}`)
    expect(html).not.toContain('text-positive')
    expect(html).not.toContain('text-negative')
    expect(html).not.toContain('<svg')
  })

  it('says "No change" for a move too small to show', () => {
    const html = render({ value: 0.04, comparisonLabel: BASELINE })

    expect(html).toContain(`No change ${BASELINE}`)
  })

  it('takes a class from the caller for placement', () => {
    expect(
      render({ value: 1, comparisonLabel: BASELINE, className: 'text-xs' }),
    ).toContain('text-xs')
  })
})

describe('MetricDelta count variant', () => {
  const COUNT = 'vs the 28 days before'
  const count = (props: Partial<Parameters<typeof MetricDelta>[0]>) =>
    render({ unit: 'count', value: 0, comparisonLabel: COUNT, ...props })
  /** The words of the markup: what sits outside its tags. */
  const text = (html: string) =>
    html
      .split('<')
      .map((chunk, index) => (index === 0 ? chunk : chunk.slice(chunk.indexOf('>') + 1)))
      .join('')
      .replaceAll('&#x27;', "'")

  it('prints the count and the percent together, with a true minus', () => {
    const html = count({ value: -3, percent: -50 })

    expect(text(html)).toBe(`Down −3 · −50% ${COUNT}`)
    expect(html).toContain('data-direction="down"')
    expect(html).toContain('text-negative')
  })

  it('prints a rise with a plus sign and the positive ink', () => {
    const html = count({ value: 12, percent: 4 })

    expect(text(html)).toBe(`Up +12 · +4% ${COUNT}`)
    expect(html).toContain('text-positive')
  })

  it('says "none before" when the earlier period had nothing to take a percent of', () => {
    expect(text(count({ value: 5, percent: null }))).toBe(`Up +5 · none before ${COUNT}`)
  })

  it('says "No change" for no difference, whatever else is passed', () => {
    const html = count({ value: 0, percent: 0 })

    expect(text(html)).toBe(`No change ${COUNT}`)
    expect(html).toContain('data-direction="flat"')
  })

  it('keeps a noise-level move in neutral ink with its number and its arrow', () => {
    const html = count({ value: -3, percent: -50, noise: true })

    expect(text(html)).toBe(`Down −3 · −50% ${COUNT}`)
    expect(html).toContain('data-noise="true"')
    expect(html).toContain('text-muted-foreground')
    expect(html).not.toContain('text-negative')
    expect(html).not.toContain('text-positive')
  })

  it('groups thousands and keeps one decimal on a small percent', () => {
    expect(text(count({ value: 1234, percent: 2.46 }))).toBe(`Up +1,234 · +2.5% ${COUNT}`)
    expect(text(count({ value: 90, percent: 12.4 }))).toBe(`Up +90 · +12% ${COUNT}`)
  })
})
