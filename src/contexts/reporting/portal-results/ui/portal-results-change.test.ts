import { describe, expect, it } from 'vitest'
import {
  changeBasis,
  comparisonLabel,
  matchedWindows,
  countDelta,
  starMixOf,
  starsChange,
} from './portal-results-change'
import {
  RESULTS_COMPARE_OFF,
  RESULTS_HEALTHY,
  RESULTS_MATCHED,
  RESULTS_MATCHED_MONTH,
  RESULTS_NOTHING_EARLIER,
  RESULTS_THIN,
  resultsCount,
} from './portal-results-stories-data'

describe('changeBasis', () => {
  it('reads the whole periods when the earlier one is whole', () => {
    expect(changeBasis(RESULTS_HEALTHY)).toMatchObject({ matchedDays: null })
    expect(changeBasis(RESULTS_HEALTHY)?.kpis).toBe(RESULTS_HEALTHY.kpis)
  })

  it('reads the days both periods have when counting began part-way', () => {
    const basis = changeBasis(RESULTS_MATCHED)
    expect(basis?.matchedDays).toBe(14)
    expect(basis?.kpis.scans.value).toBe(214)
  })

  it('has no basis while comparing is off or nothing earlier exists', () => {
    expect(changeBasis(RESULTS_COMPARE_OFF)).toBeNull()
    expect(changeBasis(RESULTS_NOTHING_EARLIER)).toBeNull()
  })
})

describe('starMixOf', () => {
  it('counts the ratings of each star and ignores a bucket outside 1 to 5', () => {
    expect(
      starMixOf([
        { stars: 5, count: 3 },
        { stars: 1, count: 2 },
        { stars: 7, count: 9 },
      ]),
    ).toEqual([2, 0, 0, 0, 3])
  })
})

describe('countDelta', () => {
  it('is null while either period has no figure', () => {
    expect(countDelta(resultsCount(3, null))).toBeNull()
    expect(countDelta({ ...resultsCount(3, 2), value: null })).toBeNull()
  })

  it('always gives the change, with no percent against zero', () => {
    expect(countDelta(resultsCount(5, 0))).toMatchObject({ diff: 5, percent: null })
    expect(countDelta(resultsCount(0, 4))).toMatchObject({ diff: -4, percent: -100 })
  })
})

describe('starsChange', () => {
  it('gives the change in stars from the star mix of both periods', () => {
    const basis = changeBasis(RESULTS_HEALTHY)!
    expect(starsChange(basis)).toMatchObject({
      status: 'change',
      change: { current: 4.4, comparison: 4.3, diff: 0.1 },
    })
  })

  it('gives the counts only below 5 ratings in a period', () => {
    const basis = changeBasis(RESULTS_THIN)!
    expect(starsChange(basis)).toEqual({ status: 'counts_only', now: 2, before: 1 })
  })
})

describe('comparisonLabel', () => {
  it('names the dates of the earlier period', () => {
    expect(comparisonLabel(RESULTS_HEALTHY)).toBe('vs Aug 6 – Sep 2')
  })

  it('names the days both periods have when counting began part-way', () => {
    expect(comparisonLabel(RESULTS_MATCHED)).toBe('vs Aug 20 – Sep 2')
  })
})

describe('matchedWindows', () => {
  it('names the shown days that line up against the compared days counted', () => {
    expect(matchedWindows(RESULTS_MATCHED)).toEqual({
      shown: 'Sep 17 – 30',
      compared: 'Aug 20 – Sep 2',
    })
  })

  it('names the matched days of a month picked against another, whatever the order', () => {
    expect(matchedWindows(RESULTS_MATCHED_MONTH)).toEqual({
      shown: 'Nov 14 – 30',
      compared: 'Jul 14 – 30',
    })
    expect(comparisonLabel(RESULTS_MATCHED_MONTH)).toBe('vs Jul 14 – 30')
    // Counting began inside the shown month: the shown side is the short one.
    const later = {
      ...RESULTS_MATCHED_MONTH,
      periodView: {
        ...RESULTS_MATCHED_MONTH.periodView,
        matched: RESULTS_MATCHED_MONTH.periodView.matched && {
          ...RESULTS_MATCHED_MONTH.periodView.matched,
          shown: { start: '2026-08-14', end: '2026-08-30' },
          compared: { start: '2026-11-14', end: '2026-11-30' },
        },
      },
    }
    expect(matchedWindows(later)).toEqual({
      shown: 'Aug 14 – 30',
      compared: 'Nov 14 – 30',
    })
  })

  it('is null when the whole periods are compared', () => {
    expect(matchedWindows(RESULTS_HEALTHY)).toBeNull()
  })
})
