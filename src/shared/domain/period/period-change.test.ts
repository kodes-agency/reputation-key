import { describe, expect, it } from 'vitest'
import {
  MIN_EVENTS,
  NOISE_SIGMAS,
  averageChange,
  countChange,
  isNoiseLevelChange,
  shareChange,
  timeChange,
  type AverageChange,
  type ShareChange,
  type StarMix,
} from './period-change'

function asAverage(result: ReturnType<typeof averageChange>): AverageChange {
  if (result.status !== 'change') throw new Error('expected a change')
  return result
}

function asShare(result: ReturnType<typeof shareChange>): ShareChange {
  if (result.status !== 'change') throw new Error('expected a change')
  return result
}

describe('the stated constants', () => {
  it('reads two standard errors and a floor of 5 events', () => {
    expect(NOISE_SIGMAS).toBe(2)
    expect(MIN_EVENTS).toBe(5)
  })
})

describe('isNoiseLevelChange', () => {
  it('is noise when nothing changed', () => {
    expect(isNoiseLevelChange(10, 10)).toBe(true)
    expect(isNoiseLevelChange(0, 0)).toBe(true)
  })

  it('is noise below 2·√(a+b) and news from it', () => {
    // 2·√(40+30) = 16.7: a change of 10 is chance.
    expect(isNoiseLevelChange(40, 30)).toBe(true)
    // 2·√(100+60) = 25.3: a change of 40 is not, up or down.
    expect(isNoiseLevelChange(100, 60)).toBe(false)
    expect(isNoiseLevelChange(60, 100)).toBe(false)
  })

  it('treats a move of exactly 2·√(a+b) as news', () => {
    // 2·√4 = 4: a change of exactly 4 is news, 2 is not.
    expect(isNoiseLevelChange(16, 0)).toBe(false)
    expect(isNoiseLevelChange(4, 0)).toBe(false)
    expect(isNoiseLevelChange(2, 0)).toBe(true)
  })
})

describe('countChange', () => {
  it('gives the count and the percent, with the noise ink', () => {
    expect(countChange(150, 100)).toMatchObject({
      diff: 50,
      percent: 50,
      noise: false,
    })
    expect(countChange(95, 100)).toMatchObject({ diff: -5, percent: -5, noise: true })
  })

  it('gives no percent when the earlier total is 0 ("+5, none before")', () => {
    expect(countChange(5, 0)).toMatchObject({ diff: 5, percent: null })
  })

  it('has no floor: a count of 1 against 0 is still a change, in grey', () => {
    expect(countChange(1, 0)).toMatchObject({ diff: 1, percent: null, noise: true })
  })

  it('gives no change between equal totals', () => {
    expect(countChange(7, 7)).toMatchObject({ diff: 0, percent: 0, noise: true })
  })

  it('refuses a negative or unreadable total', () => {
    expect(() => countChange(-1, 3)).toThrow(RangeError)
    expect(() => countChange(3, Number.NaN)).toThrow(RangeError)
  })
})

describe('averageChange', () => {
  it('gives counts only below 5 ratings in the current period', () => {
    const result = averageChange([0, 0, 0, 2, 2], [0, 0, 5, 5, 10])
    expect(result).toEqual({
      status: 'counts_only',
      currentEvents: 4,
      comparisonEvents: 20,
    })
  })

  it('gives counts only below 5 ratings in the earlier period', () => {
    const result = averageChange([0, 0, 5, 5, 10], [0, 0, 0, 1, 1])
    expect(result).toEqual({
      status: 'counts_only',
      currentEvents: 20,
      comparisonEvents: 2,
    })
  })

  it('shows the change from exactly 5 ratings in each period', () => {
    const result = averageChange([0, 0, 0, 0, 5], [0, 0, 0, 5, 0])
    expect(result.status).toBe('change')
  })

  it('gives counts only for a period with no ratings at all', () => {
    expect(averageChange([0, 0, 0, 0, 0], [0, 0, 5, 5, 10])).toEqual({
      status: 'counts_only',
      currentEvents: 0,
      comparisonEvents: 20,
    })
  })

  it('works the averages and their difference in stars to one decimal', () => {
    const current: StarMix = [0, 0, 5, 5, 10] // (15 + 20 + 50) / 20 = 4.25
    const earlier: StarMix = [0, 2, 5, 8, 5] // (4 + 15 + 32 + 25) / 20 = 3.8
    const result = asAverage(averageChange(current, earlier))
    expect(result.current).toBe(4.3)
    expect(result.comparison).toBe(3.8)
    expect(result.diff).toBe(0.5)
    expect(result.currentEvents).toBe(20)
    expect(result.comparisonEvents).toBe(20)
  })

  it('greys the same move over few ratings and shows it over many', () => {
    // sd of both mixes together is 0.91; 0.45 stars needs 2·0.91·√(1/n+1/n) to be passed.
    const few = asAverage(averageChange([0, 0, 5, 5, 10], [0, 2, 5, 8, 5]))
    const many = asAverage(averageChange([0, 0, 10, 10, 20], [0, 4, 10, 16, 10]))
    expect(few.noise).toBe(true)
    expect(many.noise).toBe(false)
  })

  it('greys a small move: 0.2 stars over 5 ratings each is chance', () => {
    const result = asAverage(averageChange([0, 0, 1, 2, 2], [0, 0, 2, 1, 2]))
    expect(result.diff).toBeCloseTo(0.2, 10)
    expect(result.noise).toBe(true)
  })

  it('reads the spread from both periods: a tight mix makes 0.4 stars news, a wide one does not', () => {
    // Only 4s and 5s: sd 0.5, so 2·0.5·√(1/20+1/20) = 0.32 < 0.4.
    const tight = asAverage(averageChange([0, 0, 0, 6, 14], [0, 0, 0, 14, 6]))
    // 1s and 5s: sd 1.9, so the same 0.4 stars is well inside the noise.
    const wide = asAverage(averageChange([6, 0, 0, 0, 14], [8, 0, 0, 0, 12]))
    expect(tight.diff).toBeCloseTo(0.4, 10)
    expect(wide.diff).toBeCloseTo(0.4, 10)
    expect(tight.noise).toBe(false)
    expect(wide.noise).toBe(true)
  })

  it('is grey and zero when the averages are the same', () => {
    const result = asAverage(averageChange([0, 0, 0, 5, 5], [0, 0, 0, 5, 5]))
    expect(result.diff).toBe(0)
    expect(result.noise).toBe(true)
  })

  it('is grey when every rating is the same star, whatever the periods hold', () => {
    const result = asAverage(averageChange([0, 0, 0, 0, 5], [0, 0, 0, 0, 9]))
    expect(result.diff).toBe(0)
    expect(result.noise).toBe(true)
  })

  it('goes negative when the average falls', () => {
    const result = asAverage(averageChange([20, 0, 0, 0, 80], [0, 0, 0, 0, 100]))
    expect(result.current).toBe(4.2)
    expect(result.comparison).toBe(5)
    expect(result.diff).toBe(-0.8)
    expect(result.noise).toBe(false)
  })

  it('takes the difference of the shown averages, so the line adds up', () => {
    // 4.24 shows as 4.2 and 4.16 shows as 4.2: the line says no change, not +0.1.
    const result = asAverage(averageChange([0, 0, 0, 19, 6], [0, 0, 0, 21, 4]))
    expect(result.current).toBe(4.2)
    expect(result.comparison).toBe(4.2)
    expect(result.diff).toBe(0)
    expect(result.noise).toBe(true)
  })

  it('refuses a negative or fractional star count', () => {
    expect(() => averageChange([-1, 0, 0, 0, 5], [0, 0, 0, 0, 5])).toThrow(RangeError)
    expect(() => averageChange([0.5, 0, 0, 0, 5], [0, 0, 0, 0, 5])).toThrow(RangeError)
  })
})

describe('shareChange', () => {
  it('gives counts only below 5 events in the current period ("1 of 1 replied")', () => {
    expect(shareChange({ count: 1, total: 1 }, { count: 8, total: 10 })).toEqual({
      status: 'counts_only',
      currentEvents: 1,
      comparisonEvents: 10,
    })
  })

  it('gives counts only below 5 events in the earlier period', () => {
    expect(shareChange({ count: 8, total: 10 }, { count: 3, total: 4 })).toEqual({
      status: 'counts_only',
      currentEvents: 10,
      comparisonEvents: 4,
    })
  })

  it('gives counts only when a period has no events', () => {
    expect(shareChange({ count: 0, total: 0 }, { count: 8, total: 10 })).toMatchObject({
      status: 'counts_only',
      currentEvents: 0,
    })
  })

  it('shows the change from exactly 5 events in each period', () => {
    expect(shareChange({ count: 5, total: 5 }, { count: 0, total: 5 }).status).toBe(
      'change',
    )
  })

  it('works the shares in whole percent and the change in points', () => {
    const result = asShare(shareChange({ count: 9, total: 10 }, { count: 8, total: 10 }))
    expect(result.currentPercent).toBe(90)
    expect(result.comparisonPercent).toBe(80)
    expect(result.diffPoints).toBe(10)
  })

  it('takes the difference of the shown percents, so the line adds up', () => {
    // 2/3 -> 67%, 1/3 -> 33%: 34 points, not the raw 33.33.
    const result = asShare(shareChange({ count: 4, total: 6 }, { count: 2, total: 6 }))
    expect(result.diffPoints).toBe(result.currentPercent - result.comparisonPercent)
  })

  it('is news when the move passes two standard errors (binomial, pooled)', () => {
    // 90/100 against 70/100: se = √(0.8·0.2·0.02) = 0.0566; 0.2 > 0.113.
    expect(
      asShare(shareChange({ count: 90, total: 100 }, { count: 70, total: 100 })).noise,
    ).toBe(false)
  })

  it('greys a move inside the noise: 9 points over 20 events each', () => {
    // 15/20 against 13/20: se = √(0.7·0.3·0.1) = 0.145; 0.1 < 0.29.
    const result = asShare(
      shareChange({ count: 15, total: 20 }, { count: 13, total: 20 }),
    )
    expect(result.diffPoints).toBe(10)
    expect(result.noise).toBe(true)
  })

  it('needs a bigger move from fewer events than from more', () => {
    const few = asShare(shareChange({ count: 6, total: 10 }, { count: 4, total: 10 }))
    const many = asShare(
      shareChange({ count: 60, total: 100 }, { count: 40, total: 100 }),
    )
    expect(few.diffPoints).toBe(20)
    expect(many.diffPoints).toBe(20)
    expect(few.noise).toBe(true)
    expect(many.noise).toBe(false)
  })

  it('is grey and zero when the shares are the same', () => {
    const result = asShare(shareChange({ count: 5, total: 10 }, { count: 5, total: 10 }))
    expect(result.diffPoints).toBe(0)
    expect(result.noise).toBe(true)
  })

  it('is grey when everything or nothing was done in both periods', () => {
    expect(
      asShare(shareChange({ count: 6, total: 6 }, { count: 9, total: 9 })).noise,
    ).toBe(true)
    expect(
      asShare(shareChange({ count: 0, total: 6 }, { count: 0, total: 9 })).noise,
    ).toBe(true)
  })

  it('goes negative when the share falls', () => {
    const result = asShare(
      shareChange({ count: 40, total: 100 }, { count: 60, total: 100 }),
    )
    expect(result.diffPoints).toBe(-20)
    expect(result.noise).toBe(false)
  })

  it('refuses a count above its total, or a negative or fractional one', () => {
    expect(() => shareChange({ count: 6, total: 5 }, { count: 1, total: 5 })).toThrow(
      RangeError,
    )
    expect(() => shareChange({ count: -1, total: 5 }, { count: 1, total: 5 })).toThrow(
      RangeError,
    )
    expect(() => shareChange({ count: 1, total: 5.5 }, { count: 1, total: 5 })).toThrow(
      RangeError,
    )
  })
})

describe('timeChange', () => {
  it('gives counts only below 5 timed replies in either period', () => {
    expect(timeChange({ hours: 4, events: 4 }, { hours: 9, events: 30 })).toEqual({
      status: 'counts_only',
      currentEvents: 4,
      comparisonEvents: 30,
    })
    expect(timeChange({ hours: 4, events: 30 }, { hours: 9, events: 2 }).status).toBe(
      'counts_only',
    )
  })

  it('gives counts only when a period has no typical time', () => {
    expect(timeChange({ hours: null, events: 9 }, { hours: 9, events: 9 }).status).toBe(
      'counts_only',
    )
  })

  it('takes the difference of the rounded hours, negative when faster', () => {
    const result = timeChange({ hours: 5.4, events: 40 }, { hours: 11.6, events: 40 })
    if (result.status !== 'change') throw new Error('expected a change')
    expect(result.diffHours).toBe(-7)
    expect(result.noise).toBe(false)
  })

  it('keeps a move inside the usual spread grey on the log scale', () => {
    const result = timeChange({ hours: 10, events: 10 }, { hours: 5, events: 10 })
    if (result.status !== 'change') throw new Error('expected a change')
    expect(result.diffHours).toBe(5)
    expect(result.noise).toBe(true)
  })

  it('reads an unchanged rounded time as noise', () => {
    const result = timeChange({ hours: 5.2, events: 400 }, { hours: 4.8, events: 400 })
    if (result.status !== 'change') throw new Error('expected a change')
    expect(result.diffHours).toBe(0)
    expect(result.noise).toBe(true)
  })
})
