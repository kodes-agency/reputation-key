import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PairedBars } from './paired-bars'

const render = (props: Parameters<typeof PairedBars>[0]) =>
  renderToStaticMarkup(createElement(PairedBars, props))

describe('PairedBars', () => {
  it('draws the shown bar first and the compared one below it, each with its value', () => {
    const html = render({
      shown: { share: 1, text: '344' },
      compared: { share: 0.5, text: '306' },
    })

    expect(html.indexOf('344')).toBeLessThan(html.indexOf('306'))
    expect(html.indexOf('h-3')).toBeLessThan(html.indexOf('h-1.5'))
  })

  it('draws the compared bar grey and outlined, never in a hue', () => {
    const html = render({
      shown: { share: 1, text: '2' },
      compared: { share: 0.4, text: '1' },
    })

    expect(html).toContain('border-chart-compared')
    expect(html).toContain('bg-chart-compared-fill')
    expect(html).not.toContain('chart-5')
  })

  it('wears the ink it is given for the shown bar and defaults to the picked violet', () => {
    expect(render({ shown: { share: 1, text: '2' }, compared: null })).toContain(
      'bg-chart-1',
    )
    expect(
      render({ shown: { share: 1, text: '2' }, compared: null, shownInk: 'bg-chart-4' }),
    ).toContain('bg-chart-4')
  })

  it('draws the shown bar alone when there is nothing to compare with', () => {
    expect(render({ shown: { share: 1, text: '2' }, compared: null })).not.toContain(
      'h-1.5',
    )
  })

  it('keeps a mark for a count that is nearly nothing', () => {
    expect(render({ shown: { share: 0, text: '0' }, compared: null })).toContain(
      'width:0.4%',
    )
  })
})
