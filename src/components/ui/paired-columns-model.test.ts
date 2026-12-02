import { describe, expect, test } from 'vitest'
import { pairedColumnsView, type PairedColumnItem } from './paired-columns-model'

const item = (
  key: string,
  shown: number | null,
  compared: number | null,
  more: Partial<PairedColumnItem> = {},
): PairedColumnItem => ({ key, label: key, shown, compared, line: key, ...more })

describe('pairedColumnsView', () => {
  test('puts both values above the columns while the pairs are few', () => {
    const view = pairedColumnsView([item('a', 108, 86), item('b', 90, 70)], true)
    expect(view.valuesAt).toBe('above')
    expect(view.views[0]?.shownFigure).toBe('108')
    expect(view.views[0]?.comparedFigure).toBe('86')
    expect(view.views[0]?.underAxis).toBeNull()
  })

  test('keeps three-digit values above up to eight pairs; the drawing stacks them when narrow', () => {
    const items = Array.from({ length: 7 }, (_, i) => item(`d${i}`, 380 + i, 400 + i))
    const view = pairedColumnsView(items, true)
    expect(view.valuesAt).toBe('above')
    expect(view.views[0]?.shownFigure).toBe('380')
    expect(view.views[0]?.comparedFigure).toBe('400')
    expect(view.views[0]?.underAxis).toBeNull()
  })

  test('a week with no compared pair draws alone: no compared figure, no hatch', () => {
    const items = [item('a', 5, 4), { ...item('b', 3, null), noComparedPair: true }]
    const view = pairedColumnsView(items, true)
    expect(view.hasUncounted).toBe(false)
    expect(view.views[1]?.comparedFigure).toBeNull()
    expect(view.views[1]?.comparedPercent).toBeNull()
  })

  test('keeps short numbers above up to eight pairs and goes under the axis beyond', () => {
    const eight = Array.from({ length: 8 }, (_, i) => item(`d${i}`, 9, 8))
    expect(pairedColumnsView(eight, true).valuesAt).toBe('above')
    const nine = Array.from({ length: 9 }, (_, i) => item(`d${i}`, 9, 8))
    expect(pairedColumnsView(nine, true).valuesAt).toBe('under_axis')
  })

  test('draws every column on one zero-based scale, compared included', () => {
    const view = pairedColumnsView([item('a', 50, 100), item('b', 25, 10)], true)
    const [first, second] = view.views
    expect(first?.comparedPercent ?? 0).toBeGreaterThan(first?.shownPercent ?? 0)
    expect((second?.shownPercent ?? 0) / (first?.comparedPercent ?? 1)).toBeCloseTo(0.25)
  })

  test('marks a side that was not counted and the pairs inside the matched days', () => {
    const view = pairedColumnsView(
      [item('a', 10, null), item('b', 12, 9), item('c', 14, 11)],
      true,
    )
    expect(view.hasUncounted).toBe(true)
    expect(view.views.map((v) => v.inMatched)).toEqual([false, true, true])
    expect(view.views[0]?.comparedPercent).toBeNull()
    expect(view.views[0]?.comparedFigure).toBeNull()
  })

  test('draws the shown columns alone when the Compare switch is off', () => {
    const view = pairedColumnsView(
      [item('a', 10, 99, { figure: '10' }), item('b', 20, 99, { figure: null })],
      false,
    )
    expect(view.valuesAt).toBe('none')
    expect(view.hasUncounted).toBe(false)
    expect(view.views.every((v) => v.comparedPercent === null)).toBe(true)
    expect(view.views.map((v) => v.shownFigure)).toEqual(['10', null])
    expect(view.views[1]?.shownPercent).toBeCloseTo(100 / 1.08)
  })

  test('a shown figure that is not ready draws no column', () => {
    const view = pairedColumnsView([item('a', null, 5)], true)
    expect(view.views[0]?.shownPercent).toBe(0)
    expect(view.views[0]?.shownFigure).toBeNull()
  })
})
