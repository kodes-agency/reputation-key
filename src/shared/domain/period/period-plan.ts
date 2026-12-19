// The windows of a period and what each is compared with (ADR 0050 §10), for
// every source that reads one period. Pure: the caller passes the last day the
// source has (`periodThroughLocalDate`), worked out once from its clock and the
// Property's timezone, and a `PeriodProfile` that says how the source differs.
import { addLocalDays, daysBetween, localDateOf } from '#/shared/domain/local-days'
import { defaultCompareOf, type PeriodProfile } from './period-profile'
import {
  PERIOD_COMPARE_OFF,
  PERIOD_PRESET_DAYS,
  canonicalCompare,
  isComparing,
  isPeriodMonth,
  isPeriodPreset,
  type Period,
  type PeriodCompare,
  type PeriodCompareChoice,
  type PeriodComparison,
  type PeriodMonth,
  type PeriodPreset,
} from './period-vocabulary'

/** "Same weekdays last year": 52 whole weeks back, so Mondays meet Mondays. */
export const LAST_YEAR_OFFSET_DAYS = 364

/**
 * The most days one request to a source may span (Google's Performance API
 * allows 360). Two windows that together span no more go in one request, else
 * in two sent together.
 */
export const MAX_REQUEST_DAYS = 360

/** Property-local dates, both ends included. */
export type LocalDateWindow = Readonly<{
  startLocalDate: string
  endLocalDate: string
  dayCount: number
}>

export type PeriodPlan = Readonly<{
  key: Period
  kind: 'preset' | 'month'
  compare: PeriodCompareChoice
  /** A month that holds the last day runs through it ("so far"). */
  monthInProgress: boolean
  /** The last day of the current window: yesterday or today, by the profile. */
  throughLocalDate: string
  lookBackStartLocalDate: string
  current: LocalDateWindow
  /**
   * Worked out whenever comparing is on, so the page can name its dates even
   * when it is not requested; null when the switch is off.
   */
  comparison: LocalDateWindow | null
  /**
   * `off`: the compare switch is off, no comparison window. `none`: the
   * comparison starts before the look-back or before the source's data began,
   * or the profile never offers last year, so the source is not asked for it.
   */
  comparisonKind: PeriodCompare | 'month' | 'none' | typeof PERIOD_COMPARE_OFF
  /** The month compared with when `comparisonKind` is `month`; null otherwise. */
  compareMonth: PeriodMonth | null
  /**
   * What to ask the source for. `primary` covers the current window and, when
   * both windows span `MAX_REQUEST_DAYS` or less (`previous`, `month_before`,
   * a picked month), the comparison too (one request). `secondary` is the
   * comparison's own window, a second request (last year, or a month too far
   * away); null when there is none.
   */
  requests: Readonly<{ primary: LocalDateWindow; secondary: LocalDateWindow | null }>
}>

export type PeriodOutcome =
  | Readonly<{ status: 'planned'; plan: PeriodPlan }>
  | Readonly<{ status: 'out_of_range' }>

type CalendarMonth = Readonly<{ year: number; month: number }>

type Windows = Readonly<{
  kind: 'preset' | 'month'
  monthInProgress: boolean
  current: LocalDateWindow
  comparison: LocalDateWindow
}>

/** The comparison used to find the current window when the switch is off; never shown. */
const WINDOWS_ONLY_COMPARE = Object.freeze({
  preset: 'previous',
  month: 'month_before',
} as const)

const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/u

const OUT_OF_RANGE: PeriodOutcome = Object.freeze({ status: 'out_of_range' })

const pad = (value: number, width: number): string => String(value).padStart(width, '0')

function windowOf(startLocalDate: string, endLocalDate: string): LocalDateWindow {
  return Object.freeze({
    startLocalDate,
    endLocalDate,
    dayCount: daysBetween(startLocalDate, endLocalDate) + 1,
  })
}

function shiftMonth({ year, month }: CalendarMonth, months: number): CalendarMonth {
  const index = year * 12 + (month - 1) + months
  return { year: Math.floor(index / 12), month: (index % 12) + 1 }
}

function monthOfDate(localDate: string): CalendarMonth {
  const [year = 0, month = 1] = localDate.split('-').map(Number)
  return { year, month }
}

function dateIn({ year, month }: CalendarMonth, day: number): string {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

function daysIn(calendarMonth: CalendarMonth): number {
  return daysBetween(dateIn(calendarMonth, 1), dateIn(shiftMonth(calendarMonth, 1), 1))
}

function monthKey({ year, month }: CalendarMonth): PeriodMonth {
  return `${pad(year, 4)}-${pad(month, 2)}` as PeriodMonth
}

function parseMonth(key: string): CalendarMonth | null {
  const match = MONTH_KEY.exec(key)
  return match ? { year: Number(match[1]), month: Number(match[2]) } : null
}

function monthsBetween(from: CalendarMonth, to: CalendarMonth): number {
  return to.year * 12 + to.month - (from.year * 12 + from.month)
}

/**
 * The last day the source's figures cover: the Property-local day before today,
 * or today, by the profile.
 */
export function periodThroughLocalDate(
  now: Date,
  timezone: string,
  profile: Pick<PeriodProfile, 'windowEnd'>,
): string {
  const today = localDateOf(now, timezone)
  return profile.windowEnd === 'today' ? today : addLocalDays(today, -1)
}

/** The first day the source may be asked for. */
export function periodLookBackStart(
  throughLocalDate: string,
  profile: Pick<PeriodProfile, 'lookBackMonths'>,
): string {
  return dateIn(shiftMonth(monthOfDate(throughLocalDate), -profile.lookBackMonths), 1)
}

/**
 * The first day of the oldest month that lies wholly inside the history: the
 * first of a month on or after the day after the last day, the look-back back.
 */
function earliestWholeMonthStart(
  throughLocalDate: string,
  profile: Pick<PeriodProfile, 'lookBackMonths'>,
): string {
  const next = addLocalDays(throughLocalDate, 1)
  const back = shiftMonth(monthOfDate(next), -profile.lookBackMonths)
  return next.endsWith('-01') ? dateIn(back, 1) : dateIn(shiftMonth(back, 1), 1)
}

/** The months a manager may pick, oldest first: whole months inside the look-back, through the current one. */
export function periodMonths(
  throughLocalDate: string,
  profile: Pick<PeriodProfile, 'lookBackMonths'>,
): readonly PeriodMonth[] {
  const latest = monthOfDate(throughLocalDate)
  const earliest = earliestWholeMonthStart(throughLocalDate, profile)
  const count = monthsBetween(monthOfDate(earliest), latest) + 1
  return Object.freeze(
    Array.from({ length: count }, (_, index) =>
      monthKey(shiftMonth(latest, index - count + 1)),
    ),
  )
}

/** A window's dates in order; the index is the day offset the daily series use. */
export function periodWindowDates(window: LocalDateWindow): readonly string[] {
  return Object.freeze(
    Array.from({ length: window.dayCount }, (_, offset) =>
      addLocalDays(window.startLocalDate, offset),
    ),
  )
}

function presetWindows(
  preset: PeriodPreset,
  compare: PeriodComparison,
  through: string,
): Windows | null {
  const days = PERIOD_PRESET_DAYS[preset]
  const current = windowOf(addLocalDays(through, -(days - 1)), through)
  const start = current.startLocalDate
  const comparison =
    compare === 'previous'
      ? windowOf(addLocalDays(start, -days), addLocalDays(start, -1))
      : compare === 'last_year'
        ? windowOf(
            addLocalDays(start, -LAST_YEAR_OFFSET_DAYS),
            addLocalDays(through, -LAST_YEAR_OFFSET_DAYS),
          )
        : null
  return comparison && { kind: 'preset', monthInProgress: false, current, comparison }
}

function monthWindows(
  key: string,
  compare: PeriodComparison,
  through: string,
): Windows | null {
  const chosen = parseMonth(key)
  if (!chosen || dateIn(chosen, 1) > through) return null
  const lastDate = dateIn(chosen, daysIn(chosen))
  const monthInProgress = lastDate > through
  const current = windowOf(dateIn(chosen, 1), monthInProgress ? through : lastDate)
  const other = isPeriodMonth(compare)
    ? parseMonth(compare)
    : compare === 'month_before'
      ? shiftMonth(chosen, -1)
      : compare === 'last_year'
        ? shiftMonth(chosen, -12)
        : null
  if (!other) return null
  // A month so far meets the same day numbers, clipped to a shorter month; a
  // finished month meets the whole other month, whatever its length. The other
  // month is earlier or later than the shown one, and always a whole month.
  const earlier = other
  const lastDay = monthInProgress
    ? Math.min(current.dayCount, daysIn(earlier))
    : daysIn(earlier)
  const comparison = windowOf(dateIn(earlier, 1), dateIn(earlier, lastDay))
  return { kind: 'month', monthInProgress, current, comparison }
}

function requestsFor(
  windows: Windows,
  comparisonKind: PeriodPlan['comparisonKind'],
): PeriodPlan['requests'] {
  const { current, comparison } = windows
  if (comparisonKind === 'none' || comparisonKind === PERIOD_COMPARE_OFF)
    return Object.freeze({ primary: current, secondary: null })
  if (comparisonKind === 'last_year') {
    return Object.freeze({ primary: current, secondary: comparison })
  }
  const union = windowOf(
    current.startLocalDate < comparison.startLocalDate
      ? current.startLocalDate
      : comparison.startLocalDate,
    current.endLocalDate > comparison.endLocalDate
      ? current.endLocalDate
      : comparison.endLocalDate,
  )
  if (comparisonKind === 'month' && union.dayCount > MAX_REQUEST_DAYS) {
    return Object.freeze({ primary: current, secondary: comparison })
  }
  return Object.freeze({ primary: union, secondary: null })
}

function comparisonKindOf(
  windows: Windows,
  compare: PeriodComparison,
  lookBackStartLocalDate: string,
  profile: Pick<PeriodProfile, 'lastYear'>,
  dataStartLocalDate: string | null,
): PeriodPlan['comparisonKind'] {
  // A picked month was checked against the look-back already, and one that
  // began before the records did is read over the days both have.
  if (isPeriodMonth(compare)) return 'month'
  if (compare === 'last_year' && !profile.lastYear) return 'none'
  const start = windows.comparison.startLocalDate
  if (start < lookBackStartLocalDate) return 'none'
  return dataStartLocalDate !== null && start < dataStartLocalDate ? 'none' : compare
}

/**
 * Whether a month can be the one compared with: another whole month that has
 * ended, inside the look-back. A month in progress waits until it ends, so the
 * figure shown never changes with the Compare choice.
 */
export function compareMonthUsable(
  period: Period,
  month: PeriodMonth,
  throughLocalDate: string,
  profile: Pick<PeriodProfile, 'lookBackMonths'>,
): boolean {
  const parsed = parseMonth(month)
  if (!parsed || !isPeriodMonth(period) || month === period) return false
  return (
    dateIn(parsed, daysIn(parsed)) <= throughLocalDate &&
    dateIn(parsed, 1) >= earliestWholeMonthStart(throughLocalDate, profile)
  )
}

/**
 * The comparison the planner works from: a month that cannot be compared with
 * (itself, still running, not started, beyond the look-back) is the period's
 * default comparison, still on; the month before is `month_before`.
 */
function effectiveCompare(
  input: Readonly<{ period: Period; compare: PeriodCompareChoice }>,
  through: string,
  profile: Pick<PeriodProfile, 'lookBackMonths' | 'defaultCompare'>,
): PeriodCompareChoice {
  const { period, compare } = input
  if (!isPeriodMonth(compare)) return compare
  return compareMonthUsable(period, compare, through, profile)
    ? canonicalCompare(period, compare)
    : defaultCompareOf(period, profile.defaultCompare)
}

/**
 * The windows for a period and its comparison, or `out_of_range` for a month
 * that has not started or lies before the look-back, a malformed month, or a
 * comparison the period does not offer.
 */
export function planPeriod(
  input: Readonly<{
    period: Period
    compare: PeriodCompareChoice
    throughLocalDate: string
    profile: Pick<PeriodProfile, 'lookBackMonths' | 'lastYear' | 'defaultCompare'>
    /**
     * The first day the source has data (a Portal counting for 3 months), or
     * null when it has data back to the look-back. A comparison that starts
     * before it is disabled, so "last year" waits for a year of data.
     */
    dataStartLocalDate?: string | null
  }>,
): PeriodOutcome {
  const { profile, throughLocalDate: through } = input
  const compare = effectiveCompare(input, through, profile)
  const comparing = isComparing(compare)
  const windows = isPeriodPreset(input.period)
    ? presetWindows(
        input.period,
        comparing ? compare : WINDOWS_ONLY_COMPARE.preset,
        through,
      )
    : monthWindows(
        input.period,
        comparing ? compare : WINDOWS_ONLY_COMPARE.month,
        through,
      )
  const lookBackStartLocalDate = periodLookBackStart(through, profile)
  if (!windows || windows.current.startLocalDate < lookBackStartLocalDate)
    return OUT_OF_RANGE
  if (
    windows.kind === 'month' &&
    windows.current.startLocalDate < earliestWholeMonthStart(through, profile)
  )
    return OUT_OF_RANGE
  const comparisonKind = isComparing(compare)
    ? comparisonKindOf(
        windows,
        compare,
        lookBackStartLocalDate,
        profile,
        input.dataStartLocalDate ?? null,
      )
    : PERIOD_COMPARE_OFF
  return Object.freeze({
    status: 'planned',
    plan: Object.freeze({
      key: input.period,
      kind: windows.kind,
      compare,
      monthInProgress: windows.monthInProgress,
      throughLocalDate: through,
      lookBackStartLocalDate,
      current: windows.current,
      comparison: comparing ? windows.comparison : null,
      comparisonKind,
      compareMonth: comparisonKind === 'month' && isPeriodMonth(compare) ? compare : null,
      requests: requestsFor(windows, comparisonKind),
    }),
  })
}
