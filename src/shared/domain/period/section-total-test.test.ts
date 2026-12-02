import { describe, expect, it } from 'vitest'
import { sectionTotalTest } from './section-total-test'

describe('sectionTotalTest', () => {
  it('finds a section that moved together though each row is ordinary alone', () => {
    // Every row up 12 to 23%, each inside 2·√(a+b); together 962 against 847.
    const result = sectionTotalTest([
      { current: 400, comparison: 350 },
      { current: 300, comparison: 262 },
      { current: 262, comparison: 235 },
    ])

    expect(result.total.current).toBe(962)
    expect(result.total.diff).toBe(115)
    expect(result.total.noise).toBe(false)
    expect(result.commonDirection).toBe('up')
    expect(result.verdict).toBe('together')
  })

  it('leaves the verdict to the rows when one of them matters', () => {
    const result = sectionTotalTest([
      { current: 500, comparison: 200 },
      { current: 100, comparison: 98 },
    ])
    expect(result.verdict).toBe('rows_matter')
  })

  it('is ordinary when the total is inside ordinary ups and downs', () => {
    expect(
      sectionTotalTest([
        { current: 100, comparison: 95 },
        { current: 50, comparison: 52 },
      ]).verdict,
    ).toBe('ordinary')
  })

  it('names a total that matters while the rows disagree', () => {
    const result = sectionTotalTest([
      { current: 600, comparison: 500 },
      { current: 590, comparison: 600 },
      { current: 700, comparison: 400 },
    ])
    expect(result.verdict).toBe('rows_matter')
    const mixed = sectionTotalTest([
      { current: 140, comparison: 100 },
      { current: 100, comparison: 118 },
      { current: 120, comparison: 60 },
      { current: 10, comparison: 12 },
    ])
    expect(mixed.commonDirection).toBeNull()
  })

  it('has no common direction with fewer than two moving rows', () => {
    expect(
      sectionTotalTest([
        { current: 5, comparison: 5 },
        { current: 9, comparison: 4 },
      ]).commonDirection,
    ).toBeNull()
  })
})
