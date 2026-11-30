// The Property Google page's periods and what each is compared with (ADR 0050
// §10). Pure: the caller passes confirmed local yesterday, worked out once from
// its clock and the Property's timezone.
//
// The preset list and the month form mirror the address vocabulary in
// `#/shared/dashboard/google-performance-search`, which a domain module cannot
// import; `google-performance-period.test.ts` holds the two together.
import { addLocalDays, daysBetween, localDateOf } from '#/shared/domain/local-days'

/**
 * How far back the page asks Google: the first day of the month this many
 * months before the month of confirmed local yesterday. The history probe
 * (PR #2590) sets the real value before release 1 merges. The one place it is
 * set.
 */
export const LOOK_BACK_MONTHS = 18

/** "Same weekdays last year": 52 whole weeks back, so Mondays meet Mondays. */
export const LAST_YEAR_OFFSET_DAYS = 364

/** Whole weeks: 7 days, 28 days, 3 months (13 weeks), 6 months (25 weeks). */
export const GOOGLE_PERFORMANCE_PRESET_DAYS = Object.freeze({
  '7d': 7,
  '28d': 28,
  '91d': 91,
  '175d': 175,
} as const)

export type GooglePerformancePreset = keyof typeof GOOGLE_PERFORMANCE_PRESET_DAYS

/** A calendar month, `YYYY-MM`. */
export type GooglePerformanceMonth = `${number}-${number}`

export type GooglePerformancePeriod = GooglePerformancePreset | GooglePerformanceMonth

export type GooglePerformanceCompare = 'previous' | 'month_before' | 'last_year'

/** Property-local dates, both ends included. */
export type LocalDateWindow = Readonly<{
  startLocalDate: string
  endLocalDate: string
  dayCount: number
}>

export type GooglePerformancePeriodPlan = Readonly<{
  key: GooglePerformancePeriod
  kind: 'preset' | 'month'
  compare: GooglePerformanceCompare
  /** A month that holds confirmed local yesterday runs through it ("so far"). */
  monthInProgress: boolean
  confirmedThroughLocalDate: string
  lookBackStartLocalDate: string
  current: LocalDateWindow
  /** Always worked out, so the page can name its dates even when it is not requested. */
  comparison: LocalDateWindow
  /** `none`: the comparison starts before the look-back, so Google is not asked for it. */
  comparisonKind: GooglePerformanceCompare | 'none'
  /**
   * What to ask Google for. `primary` covers the current window and, for
   * `previous` and `month_before`, the comparison too (one request). `secondary`
   * is last year's window, a second request; null when there is none.
   */
  requests: Readonly<{ primary: LocalDateWindow; secondary: LocalDateWindow | null }>
}>

export type GooglePerformancePeriodOutcome =
  | Readonly<{ status: 'planned'; plan: GooglePerformancePeriodPlan }>
  | Readonly<{ status: 'out_of_range' }>

type CalendarMonth = Readonly<{ year: number; month: number }>

type Windows = Readonly<{
  kind: 'preset' | 'month'
  monthInProgress: boolean
  current: LocalDateWindow
  comparison: LocalDateWindow
}>

const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/u

const OUT_OF_RANGE: GooglePerformancePeriodOutcome = Object.freeze({
  status: 'out_of_range',
})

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

function monthKey({ year, month }: CalendarMonth): GooglePerformanceMonth {
  return `${pad(year, 4)}-${pad(month, 2)}` as GooglePerformanceMonth
}

function parseMonth(key: string): CalendarMonth | null {
  const match = MONTH_KEY.exec(key)
  return match ? { year: Number(match[1]), month: Number(match[2]) } : null
}

function isPreset(period: string): period is GooglePerformancePreset {
  return Object.hasOwn(GOOGLE_PERFORMANCE_PRESET_DAYS, period)
}

/** The last day Google's figures are confirmed for: the Property-local day before today. */
export function confirmedLocalYesterday(now: Date, timezone: string): string {
  return addLocalDays(localDateOf(now, timezone), -1)
}

export function googlePerformanceLookBackStart(
  confirmedThroughLocalDate: string,
): string {
  return dateIn(shiftMonth(monthOfDate(confirmedThroughLocalDate), -LOOK_BACK_MONTHS), 1)
}

/**
 * The first day of the oldest month that lies wholly inside Google's history:
 * the first of a month on or after the day after confirmed yesterday, 18
 * months back.
 */
function earliestWholeMonthStart(confirmedThroughLocalDate: string): string {
  const next = addLocalDays(confirmedThroughLocalDate, 1)
  const back = shiftMonth(monthOfDate(next), -LOOK_BACK_MONTHS)
  return next.endsWith('-01') ? dateIn(back, 1) : dateIn(shiftMonth(back, 1), 1)
}

/** The months a manager may pick, oldest first: whole months inside the look-back, through the current one. */
export function googlePerformanceMonths(
  confirmedThroughLocalDate: string,
): readonly GooglePerformanceMonth[] {
  const latest = monthOfDate(confirmedThroughLocalDate)
  const earliest = earliestWholeMonthStart(confirmedThroughLocalDate)
  const count = monthsBetween(monthOfDate(earliest), latest) + 1
  return Object.freeze(
    Array.from({ length: count }, (_, index) =>
      monthKey(shiftMonth(latest, index - count + 1)),
    ),
  )
}

function monthsBetween(from: CalendarMonth, to: CalendarMonth): number {
  return to.year * 12 + to.month - (from.year * 12 + from.month)
}

/** A window's dates in order; the index is the day offset the daily series use. */
export function googlePerformanceWindowDates(window: LocalDateWindow): readonly string[] {
  return Object.freeze(
    Array.from({ length: window.dayCount }, (_, offset) =>
      addLocalDays(window.startLocalDate, offset),
    ),
  )
}

function presetWindows(
  preset: GooglePerformancePreset,
  compare: GooglePerformanceCompare,
  through: string,
): Windows | null {
  const days = GOOGLE_PERFORMANCE_PRESET_DAYS[preset]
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
  compare: GooglePerformanceCompare,
  through: string,
): Windows | null {
  const chosen = parseMonth(key)
  if (!chosen || dateIn(chosen, 1) > through) return null
  const lastDate = dateIn(chosen, daysIn(chosen))
  const monthInProgress = lastDate > through
  const current = windowOf(dateIn(chosen, 1), monthInProgress ? through : lastDate)
  const earlier =
    compare === 'month_before'
      ? shiftMonth(chosen, -1)
      : compare === 'last_year'
        ? shiftMonth(chosen, -12)
        : null
  if (!earlier) return null
  // A month so far meets the same day numbers, clipped to a shorter month; a
  // finished month meets the whole earlier month, whatever its length.
  const lastDay = monthInProgress
    ? Math.min(current.dayCount, daysIn(earlier))
    : daysIn(earlier)
  const comparison = windowOf(dateIn(earlier, 1), dateIn(earlier, lastDay))
  return { kind: 'month', monthInProgress, current, comparison }
}

function requestsFor(
  windows: Windows,
  comparisonKind: GooglePerformancePeriodPlan['comparisonKind'],
): GooglePerformancePeriodPlan['requests'] {
  const { current, comparison } = windows
  if (comparisonKind === 'none')
    return Object.freeze({ primary: current, secondary: null })
  if (comparisonKind === 'last_year') {
    return Object.freeze({ primary: current, secondary: comparison })
  }
  return Object.freeze({
    primary: windowOf(comparison.startLocalDate, current.endLocalDate),
    secondary: null,
  })
}

/**
 * The windows for a period and its comparison, or `out_of_range` for a month
 * that has not started or lies before the look-back, a malformed month, or a
 * comparison the period does not offer.
 */
export function planGooglePerformancePeriod(
  input: Readonly<{
    period: GooglePerformancePeriod
    compare: GooglePerformanceCompare
    confirmedThroughLocalDate: string
  }>,
): GooglePerformancePeriodOutcome {
  const through = input.confirmedThroughLocalDate
  const windows = isPreset(input.period)
    ? presetWindows(input.period, input.compare, through)
    : monthWindows(input.period, input.compare, through)
  const lookBackStartLocalDate = googlePerformanceLookBackStart(through)
  if (!windows || windows.current.startLocalDate < lookBackStartLocalDate)
    return OUT_OF_RANGE
  if (
    windows.kind === 'month' &&
    windows.current.startLocalDate < earliestWholeMonthStart(through)
  )
    return OUT_OF_RANGE
  const comparisonKind =
    windows.comparison.startLocalDate < lookBackStartLocalDate ? 'none' : input.compare
  return Object.freeze({
    status: 'planned',
    plan: Object.freeze({
      key: input.period,
      kind: windows.kind,
      compare: input.compare,
      monthInProgress: windows.monthInProgress,
      confirmedThroughLocalDate: through,
      lookBackStartLocalDate,
      current: windows.current,
      comparison: windows.comparison,
      comparisonKind,
      requests: requestsFor(windows, comparisonKind),
    }),
  })
}
