import { describe, expect, it } from 'vitest'
import { staffNothingToSetAgainst, staffPairs } from './staff-results-columns'
import type { StaffResults } from './types'

type Series = NonNullable<StaffResults['series']>
type Against = NonNullable<StaffResults['comparison']>

const NOVEMBER: Series = {
  unit: 'week',
  columns: [
    { start: '2026-11-01', scans: 14, open: false },
    { start: '2026-11-02', scans: 19, open: false },
    { start: '2026-11-09', scans: 5, open: true },
  ],
}
const OCTOBER: Series = {
  unit: 'week',
  columns: [
    { start: '2026-10-01', scans: 6, open: false },
    { start: '2026-10-02', scans: 11, open: false },
    { start: '2026-10-09', scans: 4, open: false },
  ],
}
const AGAINST: Against = {
  scans: 21,
  series: OCTOBER,
  days: {
    start: '2026-11-01',
    end: '2026-11-11',
    compareStart: '2026-10-01',
    compareEnd: '2026-10-11',
  },
}

describe('staffPairs', () => {
  it('draws the period alone while the Compare switch is off', () => {
    const pairs = staffPairs(NOVEMBER, null)
    expect(pairs.map((pair) => pair.shown)).toEqual([14, 19, 5])
    expect(pairs[0]?.line).toBe('Week of Nov 1 (1 day): 14 scans')
    expect(pairs[1]?.line).toBe('Week of Nov 2: 19 scans')
  })

  it('says how many days a part week has, and hatches only the week still counting', () => {
    const pairs = staffPairs(NOVEMBER, AGAINST)
    expect(pairs.map((pair) => pair.sublabel)).toEqual(['1 day', null, '3 days'])
    expect(pairs.map((pair) => pair.stillCounting)).toEqual([false, false, true])
  })

  it('stands the same days of the compared window beside each column of the period', () => {
    const pairs = staffPairs(NOVEMBER, AGAINST)
    expect(pairs.map((pair) => pair.compared)).toEqual([6, 11, 4])
    expect(pairs[1]?.line).toBe(
      'Week of Nov 2: 19 scans · against 11 in the week of Oct 2',
    )
  })

  it('names a compared part week by its own days', () => {
    expect(staffPairs(NOVEMBER, AGAINST)[0]?.line).toBe(
      'Week of Nov 1 (1 day): 14 scans · against 6 in the week of Oct 1 (1 day)',
    )
  })

  it('leaves a column without a compared one empty, not zero', () => {
    const shorter: Against = { ...AGAINST, series: { unit: 'week', columns: [] } }
    expect(staffPairs(NOVEMBER, shorter).map((pair) => pair.compared)).toEqual([
      null,
      null,
      null,
    ])
    expect(staffNothingToSetAgainst(shorter)).toBe('No matching week in Oct 1 – 11')
  })

  it('reads each day of a week against the same day of the one before', () => {
    const week: Series = {
      unit: 'day',
      columns: [
        { start: '2026-11-16', scans: 4, open: false },
        { start: '2026-11-17', scans: 7, open: true },
      ],
    }
    const before: Against = {
      scans: 9,
      series: {
        unit: 'day',
        columns: [
          { start: '2026-11-09', scans: 3, open: false },
          { start: '2026-11-10', scans: 6, open: false },
        ],
      },
      days: {
        start: '2026-11-16',
        end: '2026-11-17',
        compareStart: '2026-11-09',
        compareEnd: '2026-11-10',
      },
    }
    const pairs = staffPairs(week, before)
    expect(pairs[1]).toMatchObject({ shown: 7, compared: 6, sublabel: null })
    expect(pairs[1]?.line).toBe('Nov 17: 7 scans · against 6 in Nov 10')
  })
})
