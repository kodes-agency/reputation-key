// The Property Google page's periods and what each is compared with (ADR 0050
// §10): the shared period planner (`#/shared/domain/period/period-plan`) under Google's
// profile (confirmed local yesterday, 18 months back). Pure: the caller passes
// confirmed local yesterday, worked out once from its clock and the Property's
// timezone.
import {
  LAST_YEAR_OFFSET_DAYS,
  periodLookBackStart,
  periodMonths,
  periodThroughLocalDate,
  periodWindowDates,
  planPeriod,
  type LocalDateWindow,
  type PeriodPlan,
} from '#/shared/domain/period/period-plan'
import { GOOGLE_PERIOD_PROFILE } from '#/shared/domain/period/period-profile'
import {
  PERIOD_PRESET_DAYS,
  type Period,
  type PeriodCompareChoice,
  type PeriodMonth,
} from '#/shared/domain/period/period-vocabulary'

export { LAST_YEAR_OFFSET_DAYS }
export type { LocalDateWindow }

/**
 * How far back the page asks Google: the first day of the month this many
 * months before the month of confirmed local yesterday: 18 months, because
 * Google keeps about 18 months and answers older dates with zeros. The value
 * lives in the Google period profile.
 */
export const LOOK_BACK_MONTHS = GOOGLE_PERIOD_PROFILE.lookBackMonths

/** Whole weeks: 7 days, 28 days, 3 months (13 weeks), 6 months (25 weeks). */
export const GOOGLE_PERFORMANCE_PRESET_DAYS = PERIOD_PRESET_DAYS

export type GooglePerformancePeriodPlan = PeriodPlan &
  Readonly<{ confirmedThroughLocalDate: string }>

export type GooglePerformancePeriodOutcome =
  | Readonly<{ status: 'planned'; plan: GooglePerformancePeriodPlan }>
  | Readonly<{ status: 'out_of_range' }>

/** The last day Google's figures are confirmed for: the Property-local day before today. */
export function confirmedLocalYesterday(now: Date, timezone: string): string {
  return periodThroughLocalDate(now, timezone, GOOGLE_PERIOD_PROFILE)
}

export function googlePerformanceLookBackStart(
  confirmedThroughLocalDate: string,
): string {
  return periodLookBackStart(confirmedThroughLocalDate, GOOGLE_PERIOD_PROFILE)
}

/** The months a manager may pick, oldest first: whole months inside the look-back, through the current one. */
export function googlePerformanceMonths(
  confirmedThroughLocalDate: string,
): readonly PeriodMonth[] {
  return periodMonths(confirmedThroughLocalDate, GOOGLE_PERIOD_PROFILE)
}

/** A window's dates in order; the index is the day offset the daily series use. */
export const googlePerformanceWindowDates = periodWindowDates

/**
 * The windows for a period and its comparison, or `out_of_range` for a month
 * that has not started or lies before the look-back, a malformed month, or a
 * comparison the period does not offer.
 */
export function planGooglePerformancePeriod(
  input: Readonly<{
    period: Period
    compare: PeriodCompareChoice
    confirmedThroughLocalDate: string
  }>,
): GooglePerformancePeriodOutcome {
  const outcome = planPeriod({
    period: input.period,
    compare: input.compare,
    throughLocalDate: input.confirmedThroughLocalDate,
    profile: GOOGLE_PERIOD_PROFILE,
  })
  if (outcome.status === 'out_of_range') return outcome
  return Object.freeze({
    status: 'planned',
    plan: Object.freeze({
      ...outcome.plan,
      confirmedThroughLocalDate: outcome.plan.throughLocalDate,
    }),
  })
}
