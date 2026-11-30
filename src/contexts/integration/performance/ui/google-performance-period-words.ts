// What the Google period control prints: each period's name and dates, each
// comparison's name and exact dates, and the selection a pick leads to. Dates
// come from the same plan the server reads (`planGooglePerformancePeriod`), so
// the control and the report agree on every window. Pure.
import { RANGE_PRESET_LABELS } from '#/shared/dashboard/dashboard-range'
import {
  GOOGLE_PERFORMANCE_MONTH_COMPARES,
  GOOGLE_PERFORMANCE_PRESETS,
  GOOGLE_PERFORMANCE_PRESET_COMPARES,
  googlePerformanceCompareDefault,
  googlePerformanceCompareFits,
  isGooglePerformancePreset,
  type GooglePerformanceCompare,
  type GooglePerformancePeriod,
  type GooglePerformancePreset,
} from '#/shared/dashboard/google-performance-search'
import { formatLocalDate, formatMonthName, formatMonthYear } from '#/shared/format/format'
import {
  LOOK_BACK_MONTHS,
  planGooglePerformancePeriod,
  type LocalDateWindow,
} from '../contracts'

const EN_DASH = '–'

export type GooglePerformanceSelection = Readonly<{
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompare
}>

export type GooglePerformancePeriodOption = Readonly<{
  value: GooglePerformancePreset
  label: string
  /** "Nov 2 – Nov 29" */
  dates: string
}>

export type GooglePerformanceCompareOption = Readonly<{
  value: GooglePerformanceCompare
  label: string
  /** The comparison's exact dates, or null when it cannot be had. */
  dates: string | null
  disabled: boolean
  /** Why it cannot be had ("More than 18 months back"). */
  reason: string | null
}>

function yearOf(localDate: string): number {
  return Number(localDate.slice(0, 4))
}

/**
 * "Nov 2 – Nov 29". The years are printed when either end is not in
 * `referenceYear` (the year of the latest day Google confirmed), so a window a
 * year back never reads as this year's.
 */
export function formatGooglePerformanceRange(
  window: LocalDateWindow,
  referenceYear: number,
): string {
  const withYear =
    yearOf(window.startLocalDate) !== referenceYear ||
    yearOf(window.endLocalDate) !== referenceYear
  const day = (localDate: string) =>
    formatLocalDate(localDate, { year: withYear }) ?? localDate
  return `${day(window.startLocalDate)} ${EN_DASH} ${day(window.endLocalDate)}`
}

function monthInstant(period: string): Date {
  const [year = 0, month = 1] = period.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, 1))
}

/** "28 days", "3 months", "October 2026", "November so far". */
export function googlePerformancePeriodLabel(
  period: GooglePerformancePeriod,
  monthInProgress: boolean,
): string {
  if (isGooglePerformancePreset(period)) return RANGE_PRESET_LABELS[period]
  if (monthInProgress) {
    return `${formatMonthName(monthInstant(period), 'UTC') ?? period} so far`
  }
  return formatMonthYear(monthInstant(period), 'UTC') ?? period
}

export function googlePerformanceCompareLabel(
  period: GooglePerformancePeriod,
  compare: GooglePerformanceCompare,
): string {
  const preset = isGooglePerformancePreset(period)
  if (compare === 'previous') return 'Previous period'
  if (compare === 'month_before') return 'The month before'
  return preset ? 'Same weekdays last year' : 'Same month last year'
}

/** The four presets, each with the dates it covers up to the confirmed day. */
export function googlePerformancePeriodOptions(
  confirmedThroughLocalDate: string,
): readonly GooglePerformancePeriodOption[] {
  const referenceYear = yearOf(confirmedThroughLocalDate)
  return GOOGLE_PERFORMANCE_PRESETS.map((value) => {
    const outcome = planGooglePerformancePeriod({
      period: value,
      compare: googlePerformanceCompareDefault(value),
      confirmedThroughLocalDate,
    })
    return {
      value,
      label: RANGE_PRESET_LABELS[value],
      dates:
        outcome.status === 'planned'
          ? formatGooglePerformanceRange(outcome.plan.current, referenceYear)
          : '',
    }
  })
}

/**
 * The comparisons a period offers, each with the exact dates it would read. One
 * that lies before what Google keeps is disabled with the reason, not hidden.
 */
export function googlePerformanceCompareOptions(
  period: GooglePerformancePeriod,
  confirmedThroughLocalDate: string,
): readonly GooglePerformanceCompareOption[] {
  const referenceYear = yearOf(confirmedThroughLocalDate)
  const compares = isGooglePerformancePreset(period)
    ? GOOGLE_PERFORMANCE_PRESET_COMPARES
    : GOOGLE_PERFORMANCE_MONTH_COMPARES
  return compares.map((value): GooglePerformanceCompareOption => {
    const label = googlePerformanceCompareLabel(period, value)
    const outcome = planGooglePerformancePeriod({
      period,
      compare: value,
      confirmedThroughLocalDate,
    })
    if (outcome.status !== 'planned' || outcome.plan.comparisonKind === 'none') {
      return {
        value,
        label,
        dates: null,
        disabled: true,
        reason: `More than ${LOOK_BACK_MONTHS} months back`,
      }
    }
    return {
      value,
      label,
      dates: formatGooglePerformanceRange(outcome.plan.comparison, referenceYear),
      disabled: false,
      reason: null,
    }
  })
}

/**
 * The selection a pick leads to. A new period keeps the comparison when it
 * still fits it and takes that period's default when it does not (a month has
 * no "previous period"). A comparison pick leaves the period alone.
 */
export function googlePerformanceSelectionAfter(
  current: GooglePerformanceSelection,
  pick: Partial<GooglePerformanceSelection>,
): GooglePerformanceSelection {
  const period = pick.period ?? current.period
  const compare = pick.compare ?? current.compare
  return {
    period,
    compare: googlePerformanceCompareFits(period, compare)
      ? compare
      : googlePerformanceCompareDefault(period),
  }
}
