import { expect, it } from 'vitest'
import { trendModel } from './portal-results-trend-model'
import { RESULTS_HEALTHY, RESULTS_WEEKS } from './portal-results-stories-data'
const series = { bucketDays: 7 as const, buckets: RESULTS_WEEKS }
it('uses one scale and keeps dates and page updates outside the values', () => {
  const model = trendModel(series, RESULTS_HEALTHY.versionMarkers)!
  // The last week is the tallest: it sets the scale, the others sit against it.
  expect(model.columns[3]).toMatchObject({ height: 100, countLabel: '116' })
  expect(model.columns[0]?.height).toBeCloseTo((108 / 116) * 100)
  expect(model.columns[0]).toMatchObject({ dateLabel: 'Sep 3' })
  expect(model.updates).toBe('Page updated Sep 22')
  expect(model.partialCaption).toBeNull()
  expect(model.columns[2]?.valueLine).toBe('Sep 17 – Sep 23 · 88 scans · page updated')
})
it('draws a shorter last bar dashed and says how many days it covers', () => {
  const model = trendModel(
    {
      bucketDays: 7,
      buckets: RESULTS_WEEKS.map((bucket, index) =>
        index === 3
          ? { ...bucket, days: 2, endLocalDate: '2026-09-25', scans: 25 }
          : bucket,
      ),
    },
    [],
  )!
  expect(model.partialCaption).toBe('The dashed bar covers 2 days.')
})
it.each([0, null])('does not draw when scans are %s', (scans) =>
  expect(
    trendModel(
      { ...series, buckets: RESULTS_WEEKS.map((bucket) => ({ ...bucket, scans })) },
      [],
    ),
  ).toBeNull(),
)
it('labels only the first tallest bar over seven columns', () => {
  const model = trendModel(
    {
      bucketDays: 7,
      buckets: Array.from({ length: 13 }, (_, index) => ({
        ...RESULTS_WEEKS[0]!,
        index,
        scans: index === 1 || index === 2 ? 1234 : 1,
      })),
    },
    [],
  )!
  expect(
    model.columns
      .filter((column) => column.countLabel !== null)
      .map((column) => column.index),
  ).toEqual([1])
})
it('daily buckets have a weekday and day number and a singular scan', () => {
  const model = trendModel(
    {
      bucketDays: 1,
      buckets: [
        {
          ...RESULTS_WEEKS[0]!,
          startLocalDate: '2026-10-27',
          endLocalDate: '2026-10-27',
          days: 1,
          scans: 1,
        },
      ],
    },
    [],
  )!
  expect(model.columns[0]).toMatchObject({
    dateLabel: 'Tue',
    dayLabel: '27',
    valueLine: 'Tue Oct 27 · 1 scan',
    partial: false,
  })
})
it('summarises unique update days and keeps three dates at most', () => {
  const markers = [1, 2, 3, 4, 5, 5].map((day) => ({
    ...RESULTS_HEALTHY.versionMarkers[0]!,
    localDate: `2026-09-0${day}`,
  }))
  expect(trendModel(series, markers)?.updates).toBe(
    'Page updated Sep 1, Sep 2, Sep 3 and 2 more',
  )
})
