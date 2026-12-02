import { describe, expect, it } from 'vitest'
import type { StarMix } from '#/shared/domain/period/period-change'
import {
  compareDays,
  staffAverageChange,
  staffCompareLabel,
  staffCompareLine,
  staffCountChange,
  type StaffCompareDays,
} from './staff-comparison'

const WEEK: StaffCompareDays = {
  start: '2026-12-06',
  end: '2026-12-08',
  compareStart: '2026-11-29',
  compareEnd: '2026-12-01',
}
const MONTH: StaffCompareDays = {
  start: '2026-12-01',
  end: '2026-12-09',
  compareStart: '2026-11-01',
  compareEnd: '2026-11-09',
}

describe('staffCompareLine', () => {
  it('names the same elapsed days of last week', () => {
    expect(staffCompareLine('week', WEEK)).toBe(
      'This week so far, Sun–Tue, against Sun–Tue last week',
    )
  })

  it('names the weekday today is set against', () => {
    const today = {
      start: '2026-12-08',
      end: '2026-12-08',
      compareStart: '2026-12-01',
      compareEnd: '2026-12-01',
    }
    expect(staffCompareLine('today', today)).toBe(
      'Today so far, against the same time last Tuesday',
    )
  })

  it('names the same days of last month, and last month against the one before', () => {
    expect(staffCompareLine('month', MONTH)).toBe(
      'This month so far, Dec 1 – Dec 9, against Nov 1 – Nov 9',
    )
    expect(
      staffCompareLine('last_month', {
        start: '2026-11-01',
        end: '2026-11-30',
        compareStart: '2026-10-01',
        compareEnd: '2026-10-31',
      }),
    ).toBe('Last month, Nov 1 – Nov 30, against Oct 1 – Oct 31')
  })
})

describe('staffCompareLabel', () => {
  it('words the baseline per period', () => {
    expect(staffCompareLabel('week', WEEK)).toBe('vs last week')
    expect(staffCompareLabel('month', MONTH)).toBe('vs last month')
    expect(staffCompareLabel('last_month', MONTH)).toBe('vs the month before')
  })
})

describe('staffCountChange over days of different lengths', () => {
  const MARCH: StaffCompareDays = {
    start: '2026-03-01',
    end: '2026-03-31',
    compareStart: '2026-02-01',
    compareEnd: '2026-02-28',
  }
  it('adds the per-day rate when one period is more than 10% longer', () => {
    expect(staffCountChange(310, 252, MARCH)).toMatchObject({
      perDay: { shown: '10', compared: '9' },
    })
  })
  it('keeps arrow and colour for the total and the per-day change together', () => {
    // +58 passes on the totals, but per day it is 10 against 9 and inside chance.
    expect(staffCountChange(310, 252, MARCH).noise).toBe(true)
    // 400 against 252: +148 in total and 12.9 against 9 a day: both pass.
    expect(staffCountChange(400, 252, MARCH).noise).toBe(false)
  })
  it('prints no per-day rate for periods of one length', () => {
    expect(staffCountChange(40, 10, MONTH).perDay).toBeNull()
    expect(staffCountChange(40, 10, MONTH).noise).toBe(false)
  })
})

describe('staffCountChange', () => {
  it('gives the count and the percent, grey inside chance', () => {
    expect(staffCountChange(12, 10)).toMatchObject({ diff: 2, noise: true })
    expect(staffCountChange(40, 10)).toMatchObject({
      diff: 30,
      percent: 300,
      noise: false,
    })
  })

  it('has no percent when there was nothing before', () => {
    expect(staffCountChange(3, 0).percent).toBeNull()
  })
})

describe('staffAverageChange', () => {
  it('gives the change in stars from 5 ratings in each period', () => {
    const result = staffAverageChange([0, 0, 1, 2, 7], [0, 1, 2, 4, 3], 'month', MONTH)
    expect(result.status).toBe('change')
  })

  it('gives the counts only below 5 ratings in either period', () => {
    expect(staffAverageChange([0, 0, 1, 1, 1], [0, 0, 0, 1, 1], 'week', WEEK)).toEqual({
      status: 'counts_only',
      text: '3 ratings, 2 last week',
    })
  })
})

describe('staffAverageChange counts-only wording', () => {
  const NOW_FEW: StarMix = [0, 0, 1, 1, 1]
  const BEFORE_FEW: StarMix = [0, 0, 0, 1, 1]
  const LAST_MONTH: StaffCompareDays = {
    start: '2026-11-01',
    end: '2026-11-30',
    compareStart: '2026-10-01',
    compareEnd: '2026-10-31',
  }
  const textOf = (
    period: Parameters<typeof staffAverageChange>[2],
    days: StaffCompareDays,
  ) => {
    const result = staffAverageChange(NOW_FEW, BEFORE_FEW, period, days)
    return result.status === 'counts_only' ? result.text : ''
  }

  it('says "in the month before" for last month', () => {
    expect(textOf('last_month', LAST_MONTH)).toBe('3 ratings, 2 in the month before')
  })

  it('says "last month" for this month and "last <Weekday>" for today', () => {
    expect(textOf('month', MONTH)).toBe('3 ratings, 2 last month')
    expect(
      textOf('today', { ...WEEK, compareStart: '2026-12-01', compareEnd: '2026-12-01' }),
    ).toBe('3 ratings, 2 last Tuesday')
  })
})

describe('compareDays', () => {
  it('is null while there is no comparison', () => {
    expect(
      compareDays({ start: 'a', end: 'b', compareStart: null, compareEnd: null }),
    ).toBeNull()
    expect(compareDays(undefined)).toBeNull()
  })
})
