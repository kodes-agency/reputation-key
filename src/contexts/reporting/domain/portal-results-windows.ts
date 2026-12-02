// Reporting domain: the windows a Portal's Results page reads for one period
// (ADR 0050 §10, owner decisions of 2026-12-01). The shared planner works out
// the dates; this adds what is specific to readings kept by RepKey itself: a
// period ends on the last whole day, the period compared with may exist only in
// part (counting began part-way through it, or through the shown month when the
// compared month is a later one), and last year waits for a year of records. Pure: Property-local dates in, Property-local dates and instants out.
import { addLocalDays, daysBetween, localMidnight } from '#/shared/domain/local-days'
import {
  firstPartyPeriodProfile,
  type PeriodProfile,
} from '#/shared/domain/period/period-profile'
import {
  LAST_YEAR_OFFSET_DAYS,
  planPeriod,
  type LocalDateWindow,
  type PeriodPlan,
} from '#/shared/domain/period/period-plan'
import type {
  Period,
  PeriodCompareChoice,
} from '#/shared/domain/period/period-vocabulary'

/** Readings are kept for 24 months (retention sweep). */
const PORTAL_RESULTS_LOOK_BACK_MONTHS = 24

export const PORTAL_RESULTS_PROFILE: PeriodProfile = firstPartyPeriodProfile(
  PORTAL_RESULTS_LOOK_BACK_MONTHS,
)

/**
 * What the period compared with is (earlier, or a later month), for the page:
 * - `off`: the Compare switch is off.
 * - `full`: both periods have records throughout.
 * - `matched`: counting began part-way into one of them; change is read over
 *   the days both periods have, lined up by day number.
 * - `none_yet`: counting began after it ended; there is nothing to compare with.
 * - `unavailable`: the comparison cannot be had (last year before a year of
 *   records, or before the look-back).
 */
export type EarlierState = 'off' | 'full' | 'matched' | 'none_yet' | 'unavailable'

export type MatchedWindows = Readonly<{
  days: number
  current: LocalDateWindow
  earlier: LocalDateWindow
}>

export type ResultsWindows = Readonly<{
  plan: PeriodPlan
  current: LocalDateWindow
  /** The window compared with, whole; null unless `earlierState` is `full` or `matched`. */
  earlier: LocalDateWindow | null
  /** Where the earlier window would fall, even when it cannot be read. Null while off. */
  earlierDates: LocalDateWindow | null
  earlierState: EarlierState
  matched: MatchedWindows | null
}>

function window(startLocalDate: string, endLocalDate: string): LocalDateWindow {
  return {
    startLocalDate,
    endLocalDate,
    dayCount: daysBetween(startLocalDate, endLocalDate) + 1,
  }
}

/**
 * The first day the control and the planner treat records as starting. A
 * comparison with the previous period stays open while counting began part-way
 * (the page shows the days both have); only last year, 364 days back, waits for
 * a full year, so a later start is lifted to just inside that year.
 */
export function comparisonDataStart(
  dataStartLocalDate: string | null,
  throughLocalDate: string,
): string {
  const yearAgo = addLocalDays(throughLocalDate, -LAST_YEAR_OFFSET_DAYS)
  return dataStartLocalDate === null || dataStartLocalDate > yearAgo
    ? yearAgo
    : dataStartLocalDate
}

/**
 * The days both periods have records for, lined up by day number: counting
 * began part-way into the compared period (the usual case, it is earlier), or
 * into the shown one (a later compared month). Null when no day is in both.
 */
function overlapOf(
  current: LocalDateWindow,
  earlier: LocalDateWindow,
  dataStartLocalDate: string,
): MatchedWindows | null {
  const lackingCurrent = Math.max(
    0,
    daysBetween(current.startLocalDate, dataStartLocalDate),
  )
  const lackingEarlier = Math.max(
    0,
    daysBetween(earlier.startLocalDate, dataStartLocalDate),
  )
  const skipped = Math.max(lackingCurrent, lackingEarlier)
  const days = Math.min(current.dayCount, earlier.dayCount) - skipped
  if (days < 1) return null
  const currentStart = addLocalDays(current.startLocalDate, skipped)
  const earlierStart = addLocalDays(earlier.startLocalDate, skipped)
  return {
    days,
    current: window(currentStart, addLocalDays(currentStart, days - 1)),
    earlier: window(earlierStart, addLocalDays(earlierStart, days - 1)),
  }
}

/** The windows of a period, or null for a month the records do not reach. */
export function resolveResultsWindows(
  input: Readonly<{
    period: Period
    compare: PeriodCompareChoice
    throughLocalDate: string
    /** The first day with a counted reading, or null while there is none (readings older than the look-back are gone). */
    dataStartLocalDate: string | null
  }>,
): ResultsWindows | null {
  const { throughLocalDate, dataStartLocalDate } = input
  const outcome = planPeriod({
    period: input.period,
    compare: input.compare,
    throughLocalDate,
    profile: PORTAL_RESULTS_PROFILE,
    dataStartLocalDate: comparisonDataStart(dataStartLocalDate, throughLocalDate),
  })
  if (outcome.status !== 'planned') return null
  const { plan } = outcome
  const base = { plan, current: plan.current, matched: null, earlier: null }
  if (plan.comparisonKind === 'off') {
    return { ...base, earlierDates: null, earlierState: 'off' }
  }
  const dates = plan.comparison
  if (plan.comparisonKind === 'none' || dates === null) {
    return { ...base, earlierDates: dates, earlierState: 'unavailable' }
  }
  const firstDay =
    plan.current.startLocalDate < dates.startLocalDate
      ? plan.current.startLocalDate
      : dates.startLocalDate
  if (dataStartLocalDate !== null && dataStartLocalDate <= firstDay) {
    return { ...base, earlier: dates, earlierDates: dates, earlierState: 'full' }
  }
  const matched =
    dataStartLocalDate === null || dataStartLocalDate > dates.endLocalDate
      ? null
      : overlapOf(plan.current, dates, dataStartLocalDate)
  if (matched === null) {
    return { ...base, earlierDates: dates, earlierState: 'none_yet' }
  }
  return {
    ...base,
    earlier: dates,
    earlierDates: dates,
    earlierState: 'matched',
    matched,
  }
}

/** A whole-day window as the half-open instants a reading is asked for. */
export function instantsOf(
  { startLocalDate, endLocalDate }: LocalDateWindow,
  timezone: string,
): Readonly<{ startAt: Date; endAt: Date }> {
  const [sy = 0, sm = 1, sd = 1] = startLocalDate.split('-').map(Number)
  const [ey = 0, em = 1, ed = 1] = endLocalDate.split('-').map(Number)
  return {
    startAt: localMidnight(sy, sm, sd, timezone),
    endAt: localMidnight(ey, em, ed + 1, timezone),
  }
}
