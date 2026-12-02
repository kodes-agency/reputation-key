import { expect, it } from 'vitest'
import { trendModel } from './portal-results-trend-model'
import { RESULTS_HEALTHY, RESULTS_WEEKS } from './portal-results-stories-data'
const series = { bucketDays: 7 as const, buckets: RESULTS_WEEKS }
const compare = { comparedStart: '2026-08-06' }
it('keeps dates and page updates outside the values and prints the tallest count', () => {
  const model = trendModel(series, RESULTS_HEALTHY.versionMarkers)!
  expect(model.items[3]).toMatchObject({ shown: 116, figure: '116' })
  expect(model.items[0]).toMatchObject({ label: 'Sep 3', shown: 108, figure: '108' })
  expect(model.items[2]?.mark).toBe(true)
  expect(model.updates).toBe('Page updated Sep 22')
  expect(model.partialCaption).toBeNull()
  expect(model.notCountedWords).toBeNull()
  expect(model.items[2]?.line).toBe('Sep 17 – Sep 23 · 88 scans · page updated')
})
it('sets each week against the compared week, named by its dates', () => {
  const model = trendModel(series, [], compare)!
  expect(model.items[0]).toMatchObject({ shown: 108, compared: 86 })
  expect(model.items[0]?.line).toBe(
    'Sep 3 – Sep 9 · 108 scans · against 86 in Aug 6 – 12',
  )
  expect(model.items[3]?.line).toBe(
    'Sep 24 – Sep 30 · 116 scans · against 114 in Aug 27 – Sep 2',
  )
  expect(model.notCountedWords).toBeNull()
})
it('says which compared days were not counted when counting began part-way', () => {
  const model = trendModel(
    {
      ...series,
      buckets: RESULTS_WEEKS.map((week, index) => ({
        ...week,
        priorScans: index < 2 ? null : week.priorScans,
      })),
    },
    [],
    compare,
  )!
  expect(model.items.map((item) => item.compared)).toEqual([null, null, 89, 114])
  expect(model.items[0]?.line).toContain('not counted in Aug 6 – 12')
  expect(model.notCountedWords).toBe('Not counted in Aug 6 – 19')
})
it('hatches a shorter last column and says how many days it covers', () => {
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
  expect(model.partialCaption).toBe('The hatched column covers 2 days.')
  expect(model.items[3]?.stillCounting).toBe(true)
  expect(model.items[2]?.stillCounting).toBe(false)
})
it.each([0, null])('does not draw when scans are %s', (scans) =>
  expect(
    trendModel(
      { ...series, buckets: RESULTS_WEEKS.map((bucket) => ({ ...bucket, scans })) },
      [],
    ),
  ).toBeNull(),
)
it('labels only the first tallest column over seven columns', () => {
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
    model.items.filter((item) => item.figure !== null).map((item) => item.key),
  ).toEqual(['1'])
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
          priorScans: 2,
        },
      ],
    },
    [],
    { comparedStart: '2026-10-20' },
  )!
  expect(model.items[0]).toMatchObject({
    label: 'Tue',
    sublabel: '27',
    line: 'Tue Oct 27 · 1 scan · against 2 in Oct 20',
    stillCounting: false,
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
