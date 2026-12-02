import { describe, expect, it } from 'vitest'
import {
  currentCoverageNote,
  earlierNote,
  scanDaysLine,
  throughLine,
  todaySoFarLine,
} from './portal-results-period-words'
import { RESULTS_HEALTHY } from './portal-results-stories-data'

const view = RESULTS_HEALTHY.periodView

describe('throughLine', () => {
  it('says the periods are counted through the last whole day', () => {
    expect(throughLine(view)).toBe('Counted through Sep 30')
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
      'Scanned on Oct 3: too few for a weekly pattern.',
    )
    expect(scanDaysLine(['2026-10-03', '2026-10-09'])).toBe(
      'Scanned on Oct 3 and Oct 9: too few for a weekly pattern.',
    )
    expect(scanDaysLine(['2026-10-03', '2026-10-09', '2026-10-21'])).toBe(
      'Scanned on Oct 3, Oct 9 and Oct 21: too few for a weekly pattern.',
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
    ).toBe('First scan or rating on Sep 10: no counted days to compare with yet.')
    expect(
      earlierNote({ ...view, earlierState: 'none_yet', dataStartLocalDate: null }),
    ).toBe('Nothing has been counted yet, so there are no counted days to compare with.')
  })

  it('says the change is read over the days both periods have', () => {
    expect(
      earlierNote({
        ...view,
        earlierState: 'matched',
        dataStartLocalDate: '2026-08-20',
        matched: {
          days: 14,
          shown: { start: '2026-09-17', end: '2026-09-30' },
          compared: { start: '2026-08-20', end: '2026-09-02' },
          kpis: view.matched?.kpis ?? RESULTS_HEALTHY.kpis,
          ratingDistribution: [],
          priorRatingDistribution: [],
        },
      }),
    ).toBe(
      'First scan or rating on Aug 20, so the change is read over the same 14 days in both periods.',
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
    ).toBe('Last year needs a year of records: first scan or rating on Mar 1.')
    expect(
      earlierNote({ ...view, compare: 'previous', earlierState: 'unavailable' }),
    ).toBe('That comparison reaches back further than the 24 months of readings kept.')
  })
})

describe('currentCoverageNote', () => {
  const off = { ...view, earlierState: 'off' as const, compare: 'off' as const }

  it('says how many days are counted when counting began inside the period', () => {
    // 28 days through 30 Sep start on 3 Sep; counting began on 14 Sep.
    expect(
      currentCoverageNote({ ...off, dataStartLocalDate: '2026-09-14' }, '2026-09-03'),
    ).toBe('First scan or rating on Sep 14: 17 of these 28 days are counted.')
  })

  it('says nothing when the whole period is counted, or no date is known', () => {
    expect(
      currentCoverageNote({ ...off, dataStartLocalDate: '2026-08-01' }, '2026-09-03'),
    ).toBeNull()
    expect(
      currentCoverageNote({ ...off, dataStartLocalDate: null }, '2026-09-03'),
    ).toBeNull()
  })

  it('leaves it to the earlier-period note while comparing', () => {
    expect(
      currentCoverageNote(
        { ...view, earlierState: 'none_yet', dataStartLocalDate: '2026-09-14' },
        '2026-09-03',
      ),
    ).toBeNull()
  })
})
