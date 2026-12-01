// Portal results series — the weekly view behind the Results tab's chart.
import { describe, expect, it } from 'vitest'
import {
  buildPortalResultsSeries,
  localDayRange,
  placeVersionMarker,
  windowLocalDays,
  type SeriesReadingRow,
} from './portal-results-series'

const SOFIA = 'Europe/Sofia'
// "Last 30 days" on 30 Sep: 1-30 Sep, opening at Sofia midnight.
const START = new Date('2026-08-31T21:00:00.000Z')
const END = new Date('2026-09-30T11:23:00.000Z')
const PRIOR_START = new Date('2026-08-01T21:00:00.000Z')

const scans = (bucket: number, total: number): SeriesReadingRow => ({
  bucket,
  metricKey: 'portal.qualified_scan',
  total,
  count: total,
})
const ratings = (bucket: number, total: number, count: number): SeriesReadingRow => ({
  bucket,
  metricKey: 'portal.rating',
  total,
  count,
})

const READY = { scans: true, ratings: true, priorScans: true } as const
const FLOOR = 5

function build(
  current: readonly SeriesReadingRow[],
  prior: readonly SeriesReadingRow[] | null,
  ready: { scans: boolean; ratings: boolean; priorScans: boolean } = READY,
  priorCountedFrom: string | null = null,
) {
  return buildPortalResultsSeries({
    timezone: SOFIA,
    current: { startDate: START, endDate: END, rows: current },
    prior: prior && { startDate: PRIOR_START, endDate: START, rows: prior },
    ready,
    averageMinSample: FLOOR,
    priorCountedFrom,
  })
}

describe('local dates', () => {
  it('counts the local days of a window whose end is exclusive', () => {
    expect(windowLocalDays(START, END, SOFIA)).toBe(30)
    // The prior window ends at the next window's midnight: 2-31 Aug is 30 days.
    expect(windowLocalDays(PRIOR_START, START, SOFIA)).toBe(30)
  })
})

describe('localDayRange', () => {
  it('names the first and last local day of a half-open window', () => {
    expect(localDayRange(START, END, SOFIA)).toEqual({
      start: '2026-09-01',
      end: '2026-09-30',
    })
  })

  it('does not count the day that opens at the exclusive end', () => {
    // The prior window ends at the next window's midnight: 2-31 Aug.
    expect(localDayRange(PRIOR_START, START, SOFIA)).toEqual({
      start: '2026-08-02',
      end: '2026-08-31',
    })
  })
})

describe('buildPortalResultsSeries', () => {
  it('anchors weekly buckets to the window start, the last one partial', () => {
    const { buckets } = build([], null)

    expect(
      buckets.map((week) => [week.startLocalDate, week.endLocalDate, week.days]),
    ).toEqual([
      ['2026-09-01', '2026-09-07', 7],
      ['2026-09-08', '2026-09-14', 7],
      ['2026-09-15', '2026-09-21', 7],
      ['2026-09-22', '2026-09-28', 7],
      ['2026-09-29', '2026-09-30', 2],
    ])
  })

  it('carries qualified scans per bucket and leaves an empty bucket at a true zero', () => {
    const { buckets } = build([scans(0, 88), scans(1, 92)], null)

    expect(buckets.map((week) => week.scans)).toEqual([88, 92, 0, 0, 0])
  })

  it('computes each average as sum over count, never a mean of daily means', () => {
    // Nine ratings worth 39 stars: 4.3. A mean of two daily means would differ.
    const { buckets } = build([ratings(1, 39, 9)], null)

    expect(buckets[1]).toMatchObject({ ratings: 9, average: 4.3 })
  })

  it('holds an average back below the floor and still says how many ratings there are', () => {
    const { buckets } = build([ratings(4, 17, 4)], null)

    expect(buckets[4]).toMatchObject({ ratings: 4, average: null })
  })

  it('shows an average at exactly the floor', () => {
    const { buckets } = build([ratings(0, 25, 5)], null)

    expect(buckets[0]?.average).toBe(5)
  })

  it('puts the prior window on the same bucket index', () => {
    const { buckets } = build([scans(0, 10)], [scans(0, 7), scans(3, 4)])

    expect(buckets.map((week) => week.priorScans)).toEqual([7, 0, 0, 4, 0])
  })

  it('leaves a dash, not a zero, for prior weeks that end before counting began', () => {
    const { buckets } = build([scans(0, 10)], [scans(3, 4)], READY, '2026-08-17')

    // 2-8 and 9-15 Aug ended before counting began; 16-22 Aug is part counted.
    expect(buckets.map((week) => week.priorScans)).toEqual([null, null, 0, 4, 0])
  })

  it('shows no prior figure when the comparison is off', () => {
    const { buckets } = build([scans(0, 10)], null)

    expect(buckets.every((week) => week.priorScans === null)).toBe(true)
  })

  it('never turns scans that are not ready into zeros', () => {
    const { buckets } = build([scans(0, 10)], [scans(0, 7)], {
      ...READY,
      scans: false,
    })

    expect(buckets.every((week) => week.scans === null)).toBe(true)
  })

  it('leaves prior scans out when the prior window predates the measure', () => {
    const { buckets } = build([scans(0, 10)], [scans(0, 7)], {
      ...READY,
      priorScans: false,
    })

    expect(buckets.map((week) => week.scans)).toEqual([10, 0, 0, 0, 0])
    expect(buckets.every((week) => week.priorScans === null)).toBe(true)
  })

  it('withholds every average while ratings are not ready, but keeps the scans', () => {
    const { buckets } = build([ratings(0, 50, 10), scans(0, 3)], null, {
      ...READY,
      ratings: false,
    })

    expect(buckets[0]).toMatchObject({ scans: 3, average: null })
  })

  it('says why an average is absent: below the floor, or ratings not ready', () => {
    const below = build([ratings(4, 17, 4)], null).buckets
    const shown = build([ratings(0, 25, 5)], null).buckets
    const unready = build([ratings(0, 200, 40)], null, {
      ...READY,
      ratings: false,
    }).buckets

    expect(below[4]?.averageWithheld).toBe('below_floor')
    expect(shown[0]?.averageWithheld).toBeNull()
    expect(unready[0]?.averageWithheld).toBe('not_ready')
  })

  it('does not count ratings while ratings are not ready, as it does not count scans', () => {
    const { buckets } = build([ratings(0, 200, 40)], null, { ...READY, ratings: false })

    expect(buckets.every((week) => week.ratings === null)).toBe(true)
  })

  it('ignores a reading that lands outside the window rather than invent a bucket', () => {
    const { buckets } = build([scans(9, 500), scans(-1, 500)], null)

    expect(buckets.map((week) => week.scans)).toEqual([0, 0, 0, 0, 0])
  })

  it('gives a 7-day window one bucket per day', () => {
    const weekStart = new Date('2026-09-23T21:00:00.000Z')
    const { buckets } = buildPortalResultsSeries({
      timezone: SOFIA,
      current: { startDate: weekStart, endDate: END, rows: [scans(0, 5)] },
      prior: null,
      ready: READY,
      averageMinSample: FLOOR,
    })

    expect(buckets).toHaveLength(7)
    expect(buckets[0]).toMatchObject({ startLocalDate: '2026-09-24', days: 1, scans: 5 })
  })
})

describe('placeVersionMarker', () => {
  it('places a publication on its local day within its bucket', () => {
    // 22 Sep, 09:00 in Sofia: the first day of the fourth bucket.
    const marker = placeVersionMarker(
      { version: 5, kind: 'publish', activatedAt: new Date('2026-09-22T06:00:00.000Z') },
      START,
      END,
      SOFIA,
    )

    expect(marker).toMatchObject({
      version: 5,
      kind: 'publish',
      localDate: '2026-09-22',
      bucket: 3,
      dayInBucket: 0,
    })
  })

  it('uses the local day, not the UTC day, near midnight', () => {
    // 23:30Z on 14 Sep is 02:30 on the 15th in Sofia: bucket 2, day 0.
    const marker = placeVersionMarker(
      { version: 3, kind: 'rollback', activatedAt: new Date('2026-09-14T23:30:00.000Z') },
      START,
      END,
      SOFIA,
    )

    expect(marker).toMatchObject({ localDate: '2026-09-15', bucket: 2, dayInBucket: 0 })
  })

  it('drops a publication outside the window', () => {
    const before = placeVersionMarker(
      { version: 1, kind: 'publish', activatedAt: new Date('2026-08-20T10:00:00.000Z') },
      START,
      END,
      SOFIA,
    )

    expect(before).toBeNull()
  })
})

it.each([1, 7, 8, 30, 90])(
  'chooses a daily or weekly bucket for %i local days',
  async (days) => {
    const { portalSeriesBucketDays } = await import('./portal-results-series')
    expect(portalSeriesBucketDays(days)).toBe(days <= 7 ? 1 : 7)
  },
)
