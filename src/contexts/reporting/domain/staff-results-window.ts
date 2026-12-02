import {
  propertyWallClockAt,
  shiftPropertyLocalDays,
} from '#/shared/domain/property-calendar'
import {
  addLocalDays,
  daysBetween,
  localDateOf,
  localMidnight,
} from '#/shared/domain/local-days'

export type StaffPeriod = 'today' | 'week' | 'month' | 'last_month'

export function staffResultsWindow(
  now: Date,
  timezone: string,
  countryCode: string | null,
  period: StaffPeriod,
) {
  const wall = propertyWallClockAt(now, timezone)
  const midnight = localMidnight(wall.year, wall.month, wall.day, timezone)
  if (period === 'last_month') {
    const endAt = localMidnight(wall.year, wall.month, 1, timezone)
    const startAt = localMidnight(wall.year, wall.month - 1, 1, timezone)
    return { startAt, endAt, ratingsCutoff: midnight }
  }
  const weekday = new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay()
  const days =
    period === 'month'
      ? wall.day - 1
      : period === 'week'
        ? (weekday + (countryCode === 'US' ? 0 : 6)) % 7
        : 0
  return {
    startAt: shiftPropertyLocalDays(midnight, -days, timezone),
    endAt: now,
    ratingsCutoff: midnight,
  }
}

export type StaffResultsSeries = Readonly<{
  unit: 'day' | 'week'
  /** `start` is a Property day, YYYY-MM-DD. `open` is still counting. */
  columns: readonly Readonly<{ start: string; scans: number; open: boolean }>[]
}>

/** Whole Property days, first to last, counted on the calendar so a clock change cannot skip one. */
function localDaysFromTo(first: string, last: string) {
  const days: string[] = []
  for (let day = first; day <= last; day = addLocalDays(day, 1)) days.push(day)
  return days
}

/**
 * The bars under a person's scans: each day of this week, each week of a month
 * (Monday to Sunday, Sunday to Saturday in the US, as the week above). Today has
 * none: one number says it.
 */
export function staffResultsSeries(
  now: Date,
  timezone: string,
  countryCode: string | null,
  period: StaffPeriod,
  scansByDay: ReadonlyMap<string, number>,
): StaffResultsSeries | null {
  if (period === 'today') return null
  const { startAt, endAt } = staffResultsWindow(now, timezone, countryCode, period)
  const lastAt = period === 'last_month' ? new Date(endAt.getTime() - 1) : now
  const days = localDaysFromTo(
    localDateOf(startAt, timezone),
    localDateOf(lastAt, timezone),
  )
  const scansOn = (day: string) => scansByDay.get(day) ?? 0
  if (period === 'week')
    return {
      unit: 'day',
      columns: days.map((start, index) => ({
        start,
        scans: scansOn(start),
        open: index === days.length - 1,
      })),
    }
  const weekStartsOn = countryCode === 'US' ? 0 : 1
  const weeks = days.reduce<readonly (readonly string[])[]>((groups, day, index) => {
    const startsWeek = new Date(`${day}T00:00:00Z`).getUTCDay() === weekStartsOn
    return index === 0 || startsWeek
      ? [...groups, [day]]
      : [...groups.slice(0, -1), [...(groups.at(-1) ?? []), day]]
  }, [])
  return {
    unit: 'week',
    columns: weeks.map((week, index) => ({
      start: week[0] ?? '',
      scans: week.reduce((sum, day) => sum + scansOn(day), 0),
      open: period === 'month' && index === weeks.length - 1,
    })),
  }
}

export type StaffWindow = Readonly<{
  startAt: Date
  endAt: Date
  /** Ratings count up to this instant; later corrections are not yet known. */
  ratingsCutoff: Date
}>

const WEEK_DAYS = 7

/**
 * The window a Compare switch sets a period against (owner decision
 * 2026-12-01): the same elapsed days of the one before, so a part-way period is
 * never set against a whole one. Today against the same weekday last week up
 * to the same time of day; this week so far against last week's same days; this
 * month so far against the same days of last month (the whole of it when last
 * month was shorter); last month against the month before.
 */
export function priorStaffWindow(
  period: StaffPeriod,
  window: StaffWindow,
  timezone: string,
): StaffWindow {
  if (period === 'today' || period === 'week') {
    return {
      startAt: shiftPropertyLocalDays(window.startAt, -WEEK_DAYS, timezone),
      endAt: shiftPropertyLocalDays(window.endAt, -WEEK_DAYS, timezone),
      ratingsCutoff: shiftPropertyLocalDays(window.ratingsCutoff, -WEEK_DAYS, timezone),
    }
  }
  const opens = propertyWallClockAt(window.startAt, timezone)
  const startAt = localMidnight(opens.year, opens.month - 1, 1, timezone)
  if (period === 'last_month') {
    return { startAt, endAt: window.startAt, ratingsCutoff: window.ratingsCutoff }
  }
  const today = propertyWallClockAt(window.endAt, timezone)
  const todayMidnight = localMidnight(today.year, today.month, today.day, timezone)
  const sameDay = localMidnight(opens.year, opens.month - 1, today.day, timezone)
  const elapsed = window.endAt.getTime() - todayMidnight.getTime()
  return {
    startAt,
    endAt: new Date(Math.min(sameDay.getTime() + elapsed, window.startAt.getTime())),
    ratingsCutoff: new Date(Math.min(sameDay.getTime(), window.startAt.getTime())),
  }
}

/** Property days, `count` of them from `first`. */
const daysFrom = (first: string, count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => addLocalDays(first, index))

/**
 * The window a period is compared with, cut into the bars the period itself has.
 * Bar i holds the same days of the compared window as bar i holds of the period
 * (day 2 to 8 of the month against day 2 to 8 of the month before, Monday to
 * Wednesday against Monday to Wednesday last week), so a part week stands
 * beside as many days. Days the compared window does not reach (a shorter
 * month) are left out, and a bar it does not reach at all is dropped. Today has
 * none. `lastDay` is the period's last Property day.
 */
export function staffComparedSeries(
  series: StaffResultsSeries | null,
  lastDay: string,
  prior: Readonly<{ startAt: Date; endAt: Date }>,
  timezone: string,
  scansByDay: ReadonlyMap<string, number>,
): StaffResultsSeries | null {
  const first = series?.columns[0]
  if (series === null || first === undefined) return null
  const priorFirst = localDateOf(prior.startAt, timezone)
  const priorLast = localDateOf(new Date(prior.endAt.getTime() - 1), timezone)
  const columns = series.columns.flatMap((column, index) => {
    const next = series.columns[index + 1]?.start ?? addLocalDays(lastDay, 1)
    const start = addLocalDays(priorFirst, daysBetween(first.start, column.start))
    const days = daysFrom(start, daysBetween(column.start, next)).filter(
      (day) => day <= priorLast,
    )
    return days.length === 0
      ? []
      : [
          {
            start,
            scans: days.reduce((sum, day) => sum + (scansByDay.get(day) ?? 0), 0),
            open: false,
          },
        ]
  })
  return { unit: series.unit, columns }
}
