import { describe, expect, it } from 'vitest'
import { trendComparison } from './portal-results-trend-key'
import {
  RESULTS_COMPARE_OFF,
  RESULTS_HEALTHY,
  RESULTS_MATCHED,
  RESULTS_NOTHING_EARLIER,
} from './portal-results-stories-data'

describe('trendComparison', () => {
  it('names both whole windows by their dates, the shown one first', () => {
    const result = trendComparison(RESULTS_HEALTHY, 2026)
    expect(result?.key).toMatchObject({
      shown: 'Sep 3 – 30',
      compared: 'Aug 6 – Sep 2',
      lengthsDiffer: false,
    })
    expect(result?.compare).toEqual({ comparedStart: '2026-08-06' })
  })

  it('adds the year to both chips when the windows are not this year', () => {
    expect(trendComparison(RESULTS_HEALTHY, 2027)?.key.shown).toBe('Sep 3 – 30, 2026')
  })

  it('carries the matched days on both chips when counting began part-way', () => {
    const result = trendComparison(RESULTS_MATCHED, 2026)
    // Counting began Aug 20, day 15 of the compared window: day 15 of the shown one is Sep 17.
    expect(result?.key).toMatchObject({
      shown: 'Sep 17 – 30',
      compared: 'Aug 20 – Sep 2',
    })
  })

  it('has nothing to draw while the Compare switch is off or nothing earlier exists', () => {
    expect(trendComparison(RESULTS_COMPARE_OFF, 2026)).toBeNull()
    expect(trendComparison(RESULTS_NOTHING_EARLIER, 2026)).toBeNull()
  })
})
