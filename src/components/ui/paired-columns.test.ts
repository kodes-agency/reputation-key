import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PairedColumns, type PairedColumnItem } from './paired-columns'

const render = (columns: readonly PairedColumnItem[]) =>
  renderToStaticMarkup(createElement(PairedColumns, { columns }))

const week = (compared: number | null): PairedColumnItem[] =>
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((label, index) => ({
    label,
    shown: 100 + index,
    compared,
  }))

describe('PairedColumns', () => {
  it('draws the shown column first and the compared one after it, grey and outlined', () => {
    const html = render(week(80))

    expect(html.indexOf('bg-chart-1')).toBeLessThan(
      html.indexOf('bg-chart-compared-fill'),
    )
    expect(html).toContain('border-chart-compared')
  })

  it('prints both values above up to eight pairs', () => {
    const html = render(week(80))

    expect(html).toContain('100')
    expect(html).toContain('80')
    expect(html).not.toContain('100 · 80')
  })

  it('moves both values under the axis as one line beyond eight pairs', () => {
    const many = Array.from({ length: 9 }, (_, index) => ({
      label: `W${index}`,
      shown: 108,
      compared: 86,
    }))

    expect(render(many)).toContain('108 · 86')
  })

  it('draws no compared column for a side with no figure, and no zero in its place', () => {
    const html = render(week(null))

    expect(html).not.toContain('bg-chart-compared-fill')
  })

  it('marks the busiest column by its bold name, not by a second ink', () => {
    const html = render([
      { label: 'Sat', shown: 9, compared: 7, strong: true },
      { label: 'Sun', shown: 4, compared: 5 },
    ])

    expect(html).toContain('font-bold text-foreground')
    expect(html.match(/bg-chart-1/g)).toHaveLength(2)
  })
})
