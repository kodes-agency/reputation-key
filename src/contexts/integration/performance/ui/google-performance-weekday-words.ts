// The busiest weekday on a Property's Google page.
import type { PropertyGooglePerformanceReportV2 } from '#/shared/google-contracts/google-performance-report-contract'
import { googlePerformanceWindowDates } from '../contracts'
import {
  dailyOf,
  earlierDatesOf,
  googlePerformanceComparisonReady,
  googlePerformanceFigures,
  googlePerformanceUsedDays,
  listWords,
} from './google-performance-words'

// ── busiest weekday ───────────────────────────────────────────────────────────

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0)

/** Monday first, the order a week reads in. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

const WEEKDAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

const DAYS_IN_WEEK = 7

const FLAT_WEEKDAY = 1.08

const TOP_WEEKDAY_TIE = 0.95

const SHORT_PERIOD_DAYS = 14

export type GooglePerformanceWeekdayColumn = Readonly<{
  weekday: number
  name: string
  short: string
  current: number | null
  comparison: number | null
}>

export type GooglePerformanceWeekdays = Readonly<{
  columns: readonly GooglePerformanceWeekdayColumn[]
  /** Weekdays that stand out, as `getUTCDay` numbers. */
  top: readonly number[]
  line: string
  /** Fewer than two weeks: the panel shows each day, not an average. */
  short: boolean
}>

const weekdayOf = (localDate: string): number =>
  new Date(`${localDate}T00:00:00Z`).getUTCDay()

function weekdayAverages(
  dates: readonly string[],
  values: readonly (number | null)[],
  keep: (offset: number) => boolean,
): ReadonlyMap<number, number> {
  const buckets = new Map<number, number[]>()
  dates.forEach((date, offset) => {
    const value = values[offset]
    if (value == null || !keep(offset)) return
    const day = weekdayOf(date)
    buckets.set(day, [...(buckets.get(day) ?? []), value])
  })
  return new Map([...buckets].map(([day, list]) => [day, sum(list) / list.length]))
}

export function googlePerformanceWeekdays(
  report: PropertyGooglePerformanceReportV2,
): GooglePerformanceWeekdays {
  const daily = dailyOf(report, 'views')
  const ready = googlePerformanceComparisonReady(report)
  const comparisonValues = ready ? (daily?.comparison ?? null) : null
  const matching =
    googlePerformanceFigures(report, 'views').change?.basis === 'matching_days'
  const currentValues = daily?.current ?? []
  const currentMean = weekdayAverages(
    googlePerformanceWindowDates(report.period.current),
    currentValues,
    (offset) => !matching || comparisonValues?.[offset] != null,
  )
  const comparisonMean = comparisonValues
    ? weekdayAverages(
        earlierDatesOf(report),
        comparisonValues,
        (offset) => !matching || currentValues[offset] != null,
      )
    : new Map<number, number>()
  const columns = WEEK_ORDER.map((weekday) => ({
    weekday,
    name: WEEKDAY_LONG[weekday] ?? '',
    short: WEEKDAY_SHORT[weekday] ?? '',
    current: currentMean.get(weekday) ?? null,
    comparison: comparisonMean.get(weekday) ?? null,
  }))
  const ranked = columns
    .filter((column) => column.current !== null)
    .sort((a, b) => (b.current ?? 0) - (a.current ?? 0))
  const used = googlePerformanceUsedDays(report).current.length
  const short = used < SHORT_PERIOD_DAYS
  const leader = ranked[0]?.current ?? 0
  const second = ranked[1]?.current ?? 0
  const topColumns =
    ranked.length > 1 && second >= leader * TOP_WEEKDAY_TIE
      ? ranked.slice(0, 2)
      : ranked.slice(0, 1)
  const mean = ranked.length
    ? sum(ranked.map((column) => column.current ?? 0)) / ranked.length
    : 0
  const flat = ranked.length > 1 && leader < mean * FLAT_WEEKDAY
  let line: string
  if (ranked.length < DAYS_IN_WEEK) line = 'Too few days for a weekday pattern'
  else if (flat) line = 'No weekday stands out'
  else if (short)
    line = `${listWords(topColumns.map((column) => column.name))} ${topColumns.length > 1 ? 'were' : 'was'} busiest`
  else line = `${listWords(topColumns.map((column) => `${column.name}s`))} are busiest`
  return {
    columns,
    top:
      flat || ranked.length < DAYS_IN_WEEK
        ? []
        : topColumns.map((column) => column.weekday),
    line,
    short,
  }
}
