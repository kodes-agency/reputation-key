import { describe, expect, it } from 'vitest'
import {
  earlierNote,
  scanDaysLine,
  throughLine,
  todaySoFarLine,
} from './portal-results-period-words'
import { RESULTS_HEALTHY } from './portal-results-stories-data'

const view = RESULTS_HEALTHY.periodView

describe('throughLine', () => {
  it('says the periods are counted through the last whole day', () => {
    expect(throughLine(view)).toBe('Counted through 30 Sep')
  })
})

describe('todaySoFarLine', () => {
  it('lists what happened today and says it is counted from tomorrow', () => {
    expect(todaySoFarLine({ scans: 3, ratings: 1, googleOpens: 1, notes: 0 })).toBe(
      'Today so far: 3 scans · 1 rating · 1 to Google · counted from tomorrow',
    )
  })

  it('says nothing on a quiet morning, and nothing while scans are not ready', () => {
    expect(todaySoFarLine({ scans: 0, ratings: 0, googleOpens: 0, notes: 0 })).toBeNull()
    expect(todaySoFarLine(null)).toBeNull()
  })
})

describe('scanDaysLine', () => {
  it('names the days a handful of scans fell on', () => {
    expect(scanDaysLine(['2026-10-03'])).toBe(
      'Scanned on 3 Oct: too few for a weekly pattern.',
    )
    expect(scanDaysLine(['2026-10-03', '2026-10-09'])).toBe(
      'Scanned on 3 Oct and 9 Oct: too few for a weekly pattern.',
    )
    expect(scanDaysLine(['2026-10-03', '2026-10-09', '2026-10-21'])).toBe(
      'Scanned on 3 Oct, 9 Oct and 21 Oct: too few for a weekly pattern.',
    )
  })
})

describe('earlierNote', () => {
  it('says nothing while comparing is off or the earlier period is whole', () => {
    expect(earlierNote(view)).toBeNull()
    expect(earlierNote({ ...view, earlierState: 'off' })).toBeNull()
  })

  it('says when counting began after the earlier period', () => {
    expect(
      earlierNote({
        ...view,
        earlierState: 'none_yet',
        dataStartLocalDate: '2026-09-10',
      }),
    ).toBe('Counting began 10 Sep: nothing earlier to compare with yet.')
    expect(
      earlierNote({ ...view, earlierState: 'none_yet', dataStartLocalDate: null }),
    ).toBe('Nothing has been counted yet, so there is nothing earlier to compare with.')
  })

  it('says the change is read over the days both periods have', () => {
    expect(
      earlierNote({
        ...view,
        earlierState: 'matched',
        dataStartLocalDate: '2026-08-20',
        matched: {
          days: 14,
          kpis: view.matched?.kpis ?? RESULTS_HEALTHY.kpis,
          ratingDistribution: [],
          priorRatingDistribution: [],
        },
      }),
    ).toBe(
      'Counting began 20 Aug, so the change is read over the same 14 days in both periods.',
    )
  })

  it('gives the reason last year is not there', () => {
    expect(
      earlierNote({
        ...view,
        compare: 'last_year',
        earlierState: 'unavailable',
        dataStartLocalDate: '2026-03-01',
      }),
    ).toBe('Last year needs a year of records: counting began 1 Mar.')
    expect(
      earlierNote({ ...view, compare: 'previous', earlierState: 'unavailable' }),
    ).toBe('That comparison reaches back further than the 24 months of readings kept.')
  })
})
