// Every sentence the three bands on a Property's Google page say, as pure
// functions of one V2 report. The server has already worked every change out
// (`google-performance-change.ts`); these files only word them. This one holds
// what they share: dates, figures and the days a report's figures rest on. The
// baseline, busiest weekday, actions and discovery sentences are in
// `-baseline-words`, `-weekday-words`, `-actions-words` and `-discovery-words`.
//
// Rules the sentences keep:
// - The change is always shown, as a count and then a percent. Whether it is
//   news is a separate matter: only a move past ordinary ups and downs
//   (`change.noise` false) leads a headline, and a noise-level move keeps its
//   number in neutral ink.
// - Views are never "people": one person can count once a day on Search and
//   once on Maps.
// - Dates and numbers come from `#/shared/format`.
import type {
  GooglePerformanceChangeV2,
  GooglePerformanceMetricKey,
  PropertyGooglePerformanceReportV2,
} from '#/shared/google-contracts/google-performance-report-contract'
import { formatLocalDate, formatNumber } from '#/shared/format/format'
import { monthKeyLabel, monthKeyName } from '#/shared/format/month-names'
import { googlePerformanceWindowDates } from '../contracts'

const DASH = ' – '

export const number = (value: number): string => formatNumber(Math.round(value))

/**
 * How often, in the unit that reads as a whole thing: a day from one a day, else
 * a week, which a few days cannot say.
 */
export function googlePerformanceRateWords(total: number, days: number): string | null {
  if (total === 0) return null
  const daily = total / Math.max(1, days)
  if (daily >= 1)
    return `about ${formatNumber(daily, { maximumFractionDigits: daily < 10 ? 1 : 0 })} a day`
  if (days < 7) return null
  const weekly = daily * 7
  return weekly >= 1 ? `about ${number(weekly)} a week` : 'under 1 a week'
}

export function listWords(items: readonly string[]): string {
  if (items.length < 2) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

// ── dates ─────────────────────────────────────────────────────────────────────

function dayWords(localDate: string, withYear: boolean): string {
  return formatLocalDate(localDate, { year: withYear }) ?? localDate
}

/** "Nov 2 – 29", "Oct 5 – Nov 1", or each end with its year when the years differ. */
export function googlePerformanceRangeWords(
  startLocalDate: string,
  endLocalDate: string,
  withYear = false,
): string {
  if (startLocalDate === endLocalDate) return dayWords(startLocalDate, withYear)
  const startYear = startLocalDate.slice(0, 4)
  if (startYear !== endLocalDate.slice(0, 4))
    return `${dayWords(startLocalDate, true)}${DASH}${dayWords(endLocalDate, true)}`
  const tail = withYear ? `, ${startYear}` : ''
  if (startLocalDate.slice(0, 7) === endLocalDate.slice(0, 7))
    return `${dayWords(startLocalDate, false)}${DASH}${Number(endLocalDate.slice(8))}${tail}`
  return `${dayWords(startLocalDate, false)}${DASH}${dayWords(endLocalDate, false)}${tail}`
}

export function monthWords(localDate: string, withYear: boolean): string {
  const month = localDate.slice(0, 7)
  return withYear ? monthKeyLabel(month) : monthKeyName(month)
}

// ── what a report holds ───────────────────────────────────────────────────────

export type GooglePerformanceFigures = Readonly<{
  /** The figure compared: the matching days when the windows do not line up. */
  current: number | null
  comparison: number | null
  change: GooglePerformanceChangeV2 | null
  /** Days Google returned for the current window. */
  days: number
  returned: boolean
}>

export function googlePerformanceFigures(
  report: PropertyGooglePerformanceReportV2,
  key: GooglePerformanceMetricKey,
): GooglePerformanceFigures {
  const metric = report.metrics.find((candidate) => candidate.key === key)
  if (!metric)
    return { current: null, comparison: null, change: null, days: 0, returned: false }
  const { change } = metric
  return {
    current: change ? change.current : metric.current.total,
    comparison: change ? change.comparison : null,
    change,
    days: metric.current.days,
    returned: metric.returned,
  }
}

export function dailyOf(
  report: PropertyGooglePerformanceReportV2,
  key: GooglePerformanceMetricKey,
) {
  return report.daily.find((candidate) => candidate.key === key)
}

/** The page has a comparison to word: Google returned earlier days that line up. */
export function googlePerformanceComparisonReady(
  report: PropertyGooglePerformanceReportV2,
): boolean {
  return (
    report.comparison.status === 'ready' &&
    googlePerformanceFigures(report, 'views').change !== null
  )
}

/** The dates of the earlier window; none while comparing is off. */
export function earlierDatesOf(
  report: PropertyGooglePerformanceReportV2,
): readonly string[] {
  return report.period.comparison
    ? googlePerformanceWindowDates(report.period.comparison)
    : []
}

export type GooglePerformanceUsedDays = Readonly<{
  current: readonly string[]
  comparison: readonly string[]
}>

/** The dates each side's figures rest on (views are the reference series). */
export function googlePerformanceUsedDays(
  report: PropertyGooglePerformanceReportV2,
): GooglePerformanceUsedDays {
  const daily = dailyOf(report, 'views')
  const currentDates = googlePerformanceWindowDates(report.period.current)
  const comparisonDates = earlierDatesOf(report)
  const comparisonDaily = googlePerformanceComparisonReady(report)
    ? (daily?.comparison ?? null)
    : null
  const matching = report.metrics.find((m) => m.key === 'views')?.change?.basis
  if (matching !== 'matching_days') {
    // Each side keeps every day it has: a longer compared month is named whole.
    return {
      current: currentDates.filter((_, offset) => daily?.current[offset] != null),
      comparison: comparisonDaily
        ? comparisonDates.filter((_, offset) => comparisonDaily[offset] != null)
        : [],
    }
  }
  const offsets = currentDates
    .map((_, offset) => offset)
    .filter(
      (offset) => daily?.current[offset] != null && comparisonDaily?.[offset] != null,
    )
  return {
    current: offsets.flatMap((offset) => currentDates[offset] ?? []),
    comparison: comparisonDaily
      ? offsets.flatMap((offset) => comparisonDates[offset] ?? [])
      : [],
  }
}

const firstAndLast = (dates: readonly string[]) =>
  [dates[0], dates[dates.length - 1]] as const

/** "Nov 2 – 29", the days a side's figures rest on. */
export function googlePerformanceUsedRange(
  dates: readonly string[],
  withYear = false,
): string {
  const [first, last] = firstAndLast(dates)
  return first && last ? googlePerformanceRangeWords(first, last, withYear) : ''
}

const crossesYear = (a: readonly string[], b: readonly string[]): boolean =>
  (a[0] ?? '').slice(0, 4) !== (b[0] ?? '').slice(0, 4)

/** Whether the comparison range names its year: another year than the current days. */
export function googlePerformanceComparisonYearShown(
  used: GooglePerformanceUsedDays,
): boolean {
  return crossesYear(used.current, used.comparison)
}
