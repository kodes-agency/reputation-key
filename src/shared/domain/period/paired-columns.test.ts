import { describe, expect, it } from 'vitest'
import {
  pairColumns,
  pairRows,
  pairsFit,
  rowValuesAtEnd,
  underAxisValues,
} from './paired-columns'

describe('pairColumns', () => {
  it('scales both sides on one zero-based scale with 8% headroom', () => {
    const { columns, scaleMax } = pairColumns([
      { shown: 100, compared: 50 },
      { shown: 40, compared: 80 },
    ])

    expect(scaleMax).toBeCloseTo(108)
    expect(columns[0]?.shownHeight).toBeCloseTo(100 / 108)
    expect(columns[1]?.comparedHeight).toBeCloseTo(80 / 108)
  })

  it('marks a side that was not counted, and the matched pairs between', () => {
    const result = pairColumns([
      { shown: 10, compared: null },
      { shown: 12, compared: 9 },
      { shown: 11, compared: 8 },
    ])

    expect(result.columns[0]?.notCounted).toBe(true)
    expect(result.columns[0]?.comparedHeight).toBeNull()
    expect(result.matched).toEqual({ from: 1, to: 2 })
  })

  it('has no matched band when nothing was counted on both sides', () => {
    expect(pairColumns([{ shown: 1, compared: null }]).matched).toBeNull()
  })

  it('carries a column still counting', () => {
    expect(
      pairColumns([{ shown: 3, compared: 4, stillCounting: true }]).columns[0]?.soFar,
    ).toBe(true)
  })

  it('prints values above up to 8 pairs and under the axis beyond', () => {
    const pairs = (n: number) =>
      Array.from({ length: n }, () => ({ shown: 1, compared: 1 }))
    expect(pairColumns(pairs(8)).valuesAt).toBe('above')
    expect(pairColumns(pairs(9)).valuesAt).toBe('under_axis')
  })

  it('survives an empty plot', () => {
    expect(pairColumns([]).matched).toBeNull()
  })
})

describe('underAxisValues', () => {
  it('prints shown first, compared second', () => {
    expect(underAxisValues(108, 86)).toBe('108 · 86')
    expect(underAxisValues(1200, null)).toBe('1,200')
    expect(underAxisValues(null, 4)).toBe('– · 4')
  })
})

describe('pairsFit', () => {
  it('needs 16 px a pair and 6 px a bar', () => {
    expect(pairsFit(13, 208)).toBe(true)
    expect(pairsFit(13, 200)).toBe(false)
    expect(pairsFit(0, 300)).toBe(false)
  })
})

describe('pairRows', () => {
  it('shares one scale across rows and leaves a missing compared value null', () => {
    const rows = pairRows([
      { shown: 50, compared: 100 },
      { shown: 25, compared: null },
    ])

    expect(rows[0]).toEqual({ shownShare: 0.5, comparedShare: 1 })
    expect(rows[1]).toEqual({ shownShare: 0.25, comparedShare: null })
  })

  it('moves the value to the text line on a short track', () => {
    expect(rowValuesAtEnd(200)).toBe(true)
    expect(rowValuesAtEnd(80)).toBe(false)
  })
})
