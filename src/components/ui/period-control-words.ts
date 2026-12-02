// What the period control prints: each period's name and dates, each
// comparison's name and exact dates, and the selection a pick leads to. Dates
// come from the same plan the server reads (`planPeriod`), so the control and
// the report agree on every window. Pure.
import { RANGE_PRESET_LABELS } from '#/shared/dashboard/dashboard-range'
import { windowWords } from '#/shared/domain/period/compare-window-words'
import { formatLocalDate, formatMonthName, formatMonthYear } from '#/shared/format/format'
import {
  periodMonths,
  planPeriod,
  type LocalDateWindow,
} from '#/shared/domain/period/period-plan'
import {
  defaultCompareOf,
  type PeriodProfile,
} from '#/shared/domain/period/period-profile'
import {
  PERIOD_MONTH_COMPARES,
  PERIOD_PRESETS,
  PERIOD_COMPARE_OFF,
  PERIOD_PRESET_COMPARES,
  canonicalCompare,
  isComparing,
  isPeriodMonth,
  isPeriodPreset,
  periodCompareFits,
  type Period,
  type PeriodCompareChoice,
  type PeriodComparison,
  type PeriodMonth,
  type PeriodPreset,
} from '#/shared/domain/period/period-vocabulary'

const EN_DASH = '–'

export type PeriodSelection = Readonly<{
  period: Period
  /** A comparison, or `off`: comparing is a switch, off by default. */
  compare: PeriodCompareChoice
}>

export type PeriodOption = Readonly<{
  value: PeriodPreset
  label: string
  /** "Nov 2 – Nov 29" */
  dates: string
}>

/** The last row of Compare with, for a month period: opens the month grid. */
export const PICK_A_MONTH_COMPARE = 'Pick a month…'

export type PeriodCompareOption = Readonly<{
  value: PeriodComparison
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
 * `referenceYear` (the year of the latest day the source covers), so a window a
 * year back never reads as this year's.
 */
export function formatPeriodRange(
  window: LocalDateWindow,
  referenceYear: number,
): string {
  const withYear =
    yearOf(window.startLocalDate) !== referenceYear ||
    yearOf(window.endLocalDate) !== referenceYear
  // Inside one month the end repeats nothing: "Aug 1 – 31", as the pair line says it.
  if (window.startLocalDate.slice(0, 7) === window.endLocalDate.slice(0, 7)) {
    return windowWords(window, withYear)
  }
  const day = (localDate: string) =>
    formatLocalDate(localDate, { year: withYear }) ?? localDate
  return `${day(window.startLocalDate)} ${EN_DASH} ${day(window.endLocalDate)}`
}

function monthInstant(period: string): Date {
  const [year = 0, month = 1] = period.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, 1))
}

/** "28 days", "3 months", "October 2026", "November so far". */
export function periodLabel(period: Period, monthInProgress: boolean): string {
  if (isPeriodPreset(period)) return RANGE_PRESET_LABELS[period]
  if (monthInProgress) {
    return `${formatMonthName(monthInstant(period), 'UTC') ?? period} so far`
  }
  return formatMonthYear(monthInstant(period), 'UTC') ?? period
}

export function periodCompareLabel(period: Period, compare: PeriodComparison): string {
  if (isPeriodMonth(compare)) return periodLabel(compare, false)
  const preset = isPeriodPreset(period)
  if (compare === 'previous') return 'Previous period'
  if (compare === 'month_before') return 'The month before'
  return preset ? 'Same weekdays last year' : 'Same month last year'
}

/** The four presets, each with the dates it covers up to the confirmed day. */
export function periodOptions(
  throughLocalDate: string,
  profile: PeriodProfile,
  dataStartLocalDate: string | null = null,
): readonly PeriodOption[] {
  const referenceYear = yearOf(throughLocalDate)
  return PERIOD_PRESETS.map((value) => {
    const outcome = planPeriod({
      period: value,
      compare: defaultCompareOf(value, profile.defaultCompare),
      throughLocalDate,
      profile,
      dataStartLocalDate,
    })
    return {
      value,
      label: RANGE_PRESET_LABELS[value],
      dates:
        outcome.status === 'planned'
          ? formatPeriodRange(outcome.plan.current, referenceYear)
          : '',
    }
  })
}

/** The source's data began after the comparison would start, inside the look-back. */
function startsBeforeData(
  outcome: ReturnType<typeof planPeriod>,
  dataStartLocalDate: string | null,
): boolean {
  if (outcome.status !== 'planned' || dataStartLocalDate === null) return false
  const { comparison, lookBackStartLocalDate } = outcome.plan
  if (comparison === null) return false
  return (
    comparison.startLocalDate >= lookBackStartLocalDate &&
    comparison.startLocalDate < dataStartLocalDate
  )
}

function unavailableReason(
  outcome: ReturnType<typeof planPeriod>,
  profile: PeriodProfile,
  dataStartLocalDate: string | null,
): string {
  return startsBeforeData(outcome, dataStartLocalDate)
    ? profile.words.historyTooShort
    : profile.words.comparisonUnavailable
}

/**
 * The comparisons a period offers, each with the exact dates it would read. One
 * that lies before what the source keeps is disabled with the reason, not hidden.
 * A month period that is compared with a picked month (`chosen`, not the month
 * before) lists that month as the last choice, so the control can name it.
 */
export function periodCompareOptions(
  period: Period,
  throughLocalDate: string,
  profile: PeriodProfile,
  dataStartLocalDate: string | null = null,
  chosen: PeriodCompareChoice = PERIOD_COMPARE_OFF,
): readonly PeriodCompareOption[] {
  const referenceYear = yearOf(throughLocalDate)
  const picked = canonicalCompare(period, chosen)
  const compares: readonly PeriodComparison[] = [
    ...(isPeriodPreset(period) ? PERIOD_PRESET_COMPARES : PERIOD_MONTH_COMPARES),
    ...(isPeriodMonth(picked) && periodCompareFits(period, picked) ? [picked] : []),
  ]
  return compares.map((value): PeriodCompareOption => {
    const label = periodCompareLabel(period, value)
    const outcome = planPeriod({
      period,
      compare: value,
      throughLocalDate,
      profile,
      dataStartLocalDate,
    })
    const comparison = outcome.status === 'planned' ? outcome.plan.comparison : null
    if (outcome.status !== 'planned' || outcome.plan.comparisonKind === 'none') {
      return {
        value,
        label,
        dates: null,
        disabled: true,
        reason: unavailableReason(outcome, profile, dataStartLocalDate),
      }
    }
    return {
      value,
      label,
      dates: comparison ? formatPeriodRange(comparison, referenceYear) : null,
      disabled: false,
      reason: null,
    }
  })
}

export type CompareMonthGrid = Readonly<{
  earliest: string
  latest: string
  latestInProgress: boolean
  earliestReason: string
  /** Months inside the look-back that cannot be picked, each with its reason. */
  disabledMonths: readonly Readonly<{ month: string; reason: string }>[]
  /** The month being looked at: marked "viewing" in the grid. */
  shownMonth: string
  note: string
}>

function lastDayOfMonth(month: string): string {
  const [year = 0, number = 1] = month.split('-').map(Number)
  return new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10)
}

function compareMonthReason(
  month: PeriodMonth,
  shown: Period,
  through: string,
  profile: PeriodProfile,
  dataStartLocalDate: string | null,
): string | null {
  if (month === shown) return profile.words.monthIsShown
  const lastDay = lastDayOfMonth(month)
  if (lastDay > through) return profile.words.monthInProgress
  if (dataStartLocalDate !== null && lastDay < dataStartLocalDate) {
    const began =
      formatLocalDate(dataStartLocalDate, {
        year: yearOf(dataStartLocalDate) !== yearOf(through),
      }) ?? dataStartLocalDate
    return `${profile.words.beforeCounting} ${began}`
  }
  return null
}

/**
 * The month grid under "Pick a month…" in Compare with: every month the source
 * reaches, with the ones that cannot be compared with disabled and their reason
 * (the month being looked at, a month still running, a month before counting
 * began). Months beyond the look-back and months not started are the grid's own.
 */
export function compareMonthGrid(
  period: Period,
  throughLocalDate: string,
  profile: PeriodProfile,
  dataStartLocalDate: string | null = null,
): CompareMonthGrid {
  const months = periodMonths(throughLocalDate, profile)
  const disabledMonths = months.flatMap((month) => {
    const reason = compareMonthReason(
      month,
      period,
      throughLocalDate,
      profile,
      dataStartLocalDate,
    )
    return reason === null ? [] : [{ month, reason }]
  })
  const latest = months.at(-1) ?? period
  return {
    earliest: months[0] ?? period,
    latest,
    latestInProgress: lastDayOfMonth(latest) > throughLocalDate,
    earliestReason: profile.words.monthsUnavailable,
    disabledMonths,
    shownMonth: period,
    note: profile.words.monthGridNote,
  }
}

/**
 * The selection a pick leads to. A new period keeps the switch off, and keeps a
 * comparison when it still fits it and takes that period's default when it
 * does not (a month has no "previous period"). A comparison pick leaves the
 * period alone. Turning the switch on is a pick of `defaultCompareOf`.
 */
export function periodSelectionAfter(
  current: PeriodSelection,
  pick: Partial<PeriodSelection>,
  defaults: PeriodProfile['defaultCompare'],
): PeriodSelection {
  const period = pick.period ?? current.period
  const compare = pick.compare ?? current.compare
  return {
    period,
    compare:
      !isComparing(compare) || periodCompareFits(period, compare)
        ? canonicalCompare(period, compare)
        : defaultCompareOf(period, defaults),
  }
}

/** The selection after the compare switch moves: on opens with the period's default comparison. */
export function periodSelectionWithSwitch(
  current: PeriodSelection,
  on: boolean,
  defaults: PeriodProfile['defaultCompare'],
): PeriodSelection {
  return {
    period: current.period,
    compare: on ? defaultCompareOf(current.period, defaults) : PERIOD_COMPARE_OFF,
  }
}
