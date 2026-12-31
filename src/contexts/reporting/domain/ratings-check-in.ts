// The Ratings check-in's pure rules: which Property-local days make one bar of
// "new reviews", how a day's star counts become a star mix, and the instants a
// window of whole local days stands for. No I/O, no clock.
import { addLocalDays, localMidnight } from '#/shared/domain/local-days'
import type { LocalDateWindow } from '#/shared/domain/period/period-plan'
import type { StarMix } from '#/shared/domain/period/period-change'

/** A window of 7 days or fewer is drawn a day at a time; longer ones a week at a time. */
const DAILY_BARS_MAX_DAYS = 7

/** US Properties start the week on Sunday, as Staff results do; everywhere else on Monday. */
export function weekStartsOnOf(countryCode: string | null): 0 | 1 {
  return countryCode === 'US' ? 0 : 1
}

/** One star rating on one Property-local day, as the serving read returns it. */
export type StarDayCount = Readonly<{ date: string; stars: number; count: number }>

/** One bar: a run of Property-local days, both ends included. */
export type RatingsBucket = Readonly<{
  startLocalDate: string
  endLocalDate: string
  unit: 'day' | 'week'
}>

const NO_STARS: StarMix = [0, 0, 0, 0, 0]

function weekdayOf(localDate: string): number {
  return new Date(`${localDate}T00:00:00Z`).getUTCDay()
}

/** Days from `localDate` to the last day of its calendar week: 0 on that last day. */
function daysToWeekEnd(localDate: string, weekStartsOn: 0 | 1): number {
  return (
    (weekStartsOn +
      DAILY_BARS_MAX_DAYS -
      1 -
      weekdayOf(localDate) +
      DAILY_BARS_MAX_DAYS) %
    DAILY_BARS_MAX_DAYS
  )
}

/**
 * The bars of a window. A preset is whole weeks counted from its first day, so
 * every bar is 7 days; a month is drawn in calendar weeks that begin on the
 * week start, the first and the last clipped to the month. A window of 7 days
 * or fewer is a bar a day.
 */
export function ratingsBuckets(
  window: LocalDateWindow,
  kind: 'preset' | 'month',
  weekStartsOn: 0 | 1,
): readonly RatingsBucket[] {
  const { startLocalDate: start, endLocalDate: end, dayCount } = window
  if (dayCount <= DAILY_BARS_MAX_DAYS) {
    return Array.from({ length: dayCount }, (_, offset) => {
      const day = addLocalDays(start, offset)
      return { startLocalDate: day, endLocalDate: day, unit: 'day' as const }
    })
  }
  const buckets: RatingsBucket[] = []
  let bucketStart = start
  while (bucketStart <= end) {
    const naturalEnd = addLocalDays(
      bucketStart,
      kind === 'preset'
        ? DAILY_BARS_MAX_DAYS - 1
        : daysToWeekEnd(bucketStart, weekStartsOn),
    )
    const bucketEnd = naturalEnd < end ? naturalEnd : end
    buckets.push({ startLocalDate: bucketStart, endLocalDate: bucketEnd, unit: 'week' })
    bucketStart = addLocalDays(bucketEnd, 1)
  }
  return buckets
}

/** The star mix of some day counts: how many gave 1, 2, 3, 4 and 5 stars. */
export function starMixOf(rows: readonly StarDayCount[]): StarMix {
  const mix = [...NO_STARS]
  for (const { stars, count } of rows) {
    if (Number.isInteger(stars) && stars >= 1 && stars <= 5) {
      mix[stars - 1] = (mix[stars - 1] ?? 0) + count
    }
  }
  return [mix[0] ?? 0, mix[1] ?? 0, mix[2] ?? 0, mix[3] ?? 0, mix[4] ?? 0]
}

/** The star mix of every bar, in order. */
export function bucketStarMixes(
  rows: readonly StarDayCount[],
  buckets: readonly RatingsBucket[],
): readonly Readonly<{ bucket: RatingsBucket; stars: StarMix }>[] {
  return buckets.map((bucket) => ({
    bucket,
    stars: starMixOf(
      rows.filter(
        (row) => row.date >= bucket.startLocalDate && row.date <= bucket.endLocalDate,
      ),
    ),
  }))
}

/** The days that had reviews, oldest first, each with its reviews' stars highest first. */
export function reviewDaysOf(
  rows: readonly StarDayCount[],
): readonly Readonly<{ localDate: string; stars: readonly number[] }>[] {
  const dates = [...new Set(rows.map((row) => row.date))].sort()
  return dates.map((localDate) => ({
    localDate,
    stars: starsListOf(starMixOf(rows.filter((row) => row.date === localDate))),
  }))
}

/** Each review's stars, highest first: "5★, 4★" for the days a sentence names them. */
export function starsListOf(mix: StarMix): readonly number[] {
  return [5, 4, 3, 2, 1].flatMap((stars) =>
    Array.from({ length: mix[stars - 1] ?? 0 }, () => stars),
  )
}

export const reviewCountOf = (mix: StarMix): number =>
  mix.reduce((total, count) => total + count, 0)

/**
 * The instants a window of whole Property-local days stands for: its first
 * midnight, and the midnight after its last day (half-open).
 */
export function localWindowInstants(
  window: LocalDateWindow,
  timezone: string,
): Readonly<{ from: Date; to: Date }> {
  return {
    from: midnightOf(window.startLocalDate, timezone),
    to: midnightOf(addLocalDays(window.endLocalDate, 1), timezone),
  }
}

function midnightOf(localDate: string, timezone: string): Date {
  const [year = 0, month = 1, day = 1] = localDate.split('-').map(Number)
  return localMidnight(year, month, day, timezone)
}

/** One whole Property-local day, for the "today so far" line. */
export function singleDayWindow(localDate: string): LocalDateWindow {
  return { startLocalDate: localDate, endLocalDate: localDate, dayCount: 1 }
}

/** The rows that fall on days of the window, for one read that covers several windows. */
export function rowsWithin<T extends StarDayCount>(
  rows: readonly T[],
  window: LocalDateWindow,
): readonly T[] {
  return rows.filter(
    (row) => row.date >= window.startLocalDate && row.date <= window.endLocalDate,
  )
}
