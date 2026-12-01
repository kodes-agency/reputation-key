import { describe, expect, it } from 'vitest'
import {
  bucketStarMixes,
  localWindowInstants,
  ratingsBuckets,
  reviewCountOf,
  reviewDaysOf,
  singleDayWindow,
  starMixOf,
  starsListOf,
  weekStartsOnOf,
} from './ratings-check-in'

const window = (startLocalDate: string, endLocalDate: string, dayCount: number) => ({
  startLocalDate,
  endLocalDate,
  dayCount,
})

describe('weekStartsOnOf', () => {
  it('starts US weeks on Sunday and every other week on Monday', () => {
    expect(weekStartsOnOf('US')).toBe(0)
    expect(weekStartsOnOf('BG')).toBe(1)
    expect(weekStartsOnOf(null)).toBe(1)
  })
})

describe('ratingsBuckets', () => {
  it('draws a window of 7 days or fewer a day at a time', () => {
    const buckets = ratingsBuckets(window('2026-11-24', '2026-11-30', 7), 'preset', 1)
    expect(buckets.map((bucket) => bucket.startLocalDate)).toEqual([
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
    ])
    expect(buckets.every((bucket) => bucket.unit === 'day')).toBe(true)
  })

  it('cuts a preset into whole weeks from its first day', () => {
    const buckets = ratingsBuckets(window('2026-11-03', '2026-11-30', 28), 'preset', 1)
    expect(buckets).toHaveLength(4)
    expect(buckets[0]).toEqual({
      startLocalDate: '2026-11-03',
      endLocalDate: '2026-11-09',
      unit: 'week',
    })
    expect(buckets[3]?.endLocalDate).toBe('2026-11-30')
  })

  it('cuts a month into calendar weeks, the first and last clipped', () => {
    // November 2026 starts on a Sunday and ends on a Monday.
    const monday = ratingsBuckets(window('2026-11-01', '2026-11-30', 30), 'month', 1)
    expect(monday.map((b) => [b.startLocalDate, b.endLocalDate])).toEqual([
      ['2026-11-01', '2026-11-01'],
      ['2026-11-02', '2026-11-08'],
      ['2026-11-09', '2026-11-15'],
      ['2026-11-16', '2026-11-22'],
      ['2026-11-23', '2026-11-29'],
      ['2026-11-30', '2026-11-30'],
    ])
    const sunday = ratingsBuckets(window('2026-11-01', '2026-11-30', 30), 'month', 0)
    expect(sunday.map((b) => [b.startLocalDate, b.endLocalDate])).toEqual([
      ['2026-11-01', '2026-11-07'],
      ['2026-11-08', '2026-11-14'],
      ['2026-11-15', '2026-11-21'],
      ['2026-11-22', '2026-11-28'],
      ['2026-11-29', '2026-11-30'],
    ])
  })

  it('stops a month in progress at its last day', () => {
    const buckets = ratingsBuckets(window('2026-12-01', '2026-12-10', 10), 'month', 1)
    expect(buckets.at(-1)?.endLocalDate).toBe('2026-12-10')
  })
})

describe('star mixes', () => {
  const rows = [
    { date: '2026-11-03', stars: 5, count: 2 },
    { date: '2026-11-04', stars: 1, count: 1 },
    { date: '2026-11-12', stars: 4, count: 3 },
  ]

  it('adds day counts into a mix of 1 to 5 stars', () => {
    expect(starMixOf(rows)).toEqual([1, 0, 0, 3, 2])
    expect(reviewCountOf(starMixOf(rows))).toBe(6)
  })

  it('ignores a rating outside 1 to 5 rather than counting it', () => {
    expect(starMixOf([{ date: '2026-11-03', stars: 0, count: 4 }])).toEqual([
      0, 0, 0, 0, 0,
    ])
  })

  it('gives each bar its own days', () => {
    const buckets = ratingsBuckets(window('2026-11-03', '2026-11-16', 14), 'preset', 1)
    expect(bucketStarMixes(rows, buckets).map((entry) => entry.stars)).toEqual([
      [1, 0, 0, 0, 2],
      [0, 0, 0, 3, 0],
    ])
  })

  it('names the days that had reviews with their stars, oldest first', () => {
    expect(reviewDaysOf(rows)).toEqual([
      { localDate: '2026-11-03', stars: [5, 5] },
      { localDate: '2026-11-04', stars: [1] },
      { localDate: '2026-11-12', stars: [4, 4, 4] },
    ])
  })

  it('lists the stars of each review, highest first', () => {
    expect(starsListOf([1, 0, 0, 1, 2])).toEqual([5, 5, 4, 1])
  })
})

describe('localWindowInstants', () => {
  it('runs from the first midnight to the midnight after the last day, in the zone', () => {
    const { from, to } = localWindowInstants(
      window('2026-11-03', '2026-11-04', 2),
      'Europe/Sofia',
    )
    expect(from.toISOString()).toBe('2026-11-02T22:00:00.000Z')
    expect(to.toISOString()).toBe('2026-11-04T22:00:00.000Z')
  })

  it('keeps a day whole across a clock change', () => {
    const { from, to } = localWindowInstants(
      singleDayWindow('2026-11-01'),
      'America/Los_Angeles',
    )
    expect(to.getTime() - from.getTime()).toBe(25 * 3_600_000)
  })
})
