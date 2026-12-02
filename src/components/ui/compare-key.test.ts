import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CompareKey } from './compare-key'

const render = (props: Parameters<typeof CompareKey>[0]) =>
  renderToStaticMarkup(createElement(CompareKey, props))

describe('CompareKey', () => {
  it('lists the shown period first and the compared one second, each with its dates', () => {
    const html = render({
      shown: 'Aug 1 – 31 · 31 days',
      compared: 'Nov 1 – 30 · 30 days',
    })

    expect(html.indexOf('Aug 1')).toBeLessThan(html.indexOf('Nov 1'))
    expect(html).toContain('data-period="shown"')
    expect(html).toContain('data-period="compared"')
  })

  it('wraps instead of truncating', () => {
    const html = render({ shown: 'a', compared: 'b' })

    expect(html).toContain('flex-wrap')
    expect(html).not.toContain('truncate')
  })

  it('draws a dashed grey swatch for a compared line and an outlined one for bars', () => {
    expect(render({ shown: 'a', compared: 'b', shape: 'line' })).toContain(
      'dashed var(--chart-compared)',
    )
    const bar = render({ shown: 'a', compared: 'b', shape: 'bar' })
    expect(bar).toContain('var(--chart-compared-fill)')
    expect(bar).toContain('var(--chart-compared)')
  })

  it('draws the shown chip as a run of category hues, never the picked violet', () => {
    const html = render({
      shown: 'October',
      compared: 'September',
      shape: 'category',
      categoryInks: ['var(--chart-2)', 'var(--chart-3)'],
    })

    expect(html).toContain('var(--chart-2)')
    expect(html).not.toContain('var(--chart-1)')
  })

  it('omits the compared chip when only the shown period is drawn', () => {
    expect(render({ shown: 'Aug 1 – 31' })).not.toContain('data-period="compared"')
  })

  it('never uses the category grey of chart-5 or the muted ink for the compared mark', () => {
    const html = render({ shown: 'a', compared: 'b', shape: 'bar' })
    expect(html).not.toContain('--chart-5')
  })
})
