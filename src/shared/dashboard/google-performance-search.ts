// The Property Google page's address: which period it shows and what it is
// compared with (ADR 0050 §10). It is the shared period address
// (`#/shared/dashboard/period-search`) under Google's profile, in Google's names.
// It is independent of `DashboardRange`: the Google page counts whole weeks and
// calendar months, the dashboard pages do not.
//
// In first paint (the route's `validateSearch` loads eagerly): it imports the
// pure shared period modules and nothing else.
import {
  GOOGLE_PERIOD_PROFILE,
  defaultCompareOf,
} from '#/shared/domain/period/period-profile'
import {
  createPeriodSearch,
  periodCompareChoiceSchema,
  periodSchema,
} from '#/shared/dashboard/period-search'
import {
  PERIOD_COMPARES,
  PERIOD_COMPARE_OFF,
  PERIOD_MONTH_COMPARES,
  PERIOD_PRESETS,
  PERIOD_PRESET_COMPARES,
  isPeriod,
  isPeriodMonth,
  isPeriodPreset,
  periodCompareFits,
  type Period,
  type PeriodCompare,
  type PeriodCompareChoice,
  type PeriodMonth,
  type PeriodPreset,
} from '#/shared/domain/period/period-vocabulary'

export const GOOGLE_PERFORMANCE_PRESETS = PERIOD_PRESETS
export const GOOGLE_PERFORMANCE_COMPARES = PERIOD_COMPARES
export const GOOGLE_PERFORMANCE_COMPARE_OFF = PERIOD_COMPARE_OFF
export const GOOGLE_PERFORMANCE_PRESET_COMPARES = PERIOD_PRESET_COMPARES
export const GOOGLE_PERFORMANCE_MONTH_COMPARES = PERIOD_MONTH_COMPARES
export type GooglePerformancePreset = PeriodPreset
export type GooglePerformanceMonth = PeriodMonth
export type GooglePerformancePeriod = Period
export type GooglePerformanceCompare = PeriodCompare
/** A comparison, or `off`: comparing is a switch, off by default (2026-12-01). */
export type GooglePerformanceCompareChoice = PeriodCompareChoice

export const GOOGLE_PERFORMANCE_PERIOD_DEFAULT: GooglePerformancePreset =
  GOOGLE_PERIOD_PROFILE.defaultPeriod

export const isGooglePerformancePreset = isPeriodPreset
export const isGooglePerformanceMonth = isPeriodMonth
export const isGooglePerformancePeriod = isPeriod
export const googlePerformanceCompareFits = periodCompareFits
export const googlePerformancePeriodSchema = periodSchema
/** What a request may carry for `compare`: a comparison word, a month, or `off`. */
export const googlePerformanceCompareChoiceSchema = periodCompareChoiceSchema

export function googlePerformanceCompareDefault(
  period: GooglePerformancePeriod,
): GooglePerformanceCompare {
  return defaultCompareOf(period, GOOGLE_PERIOD_PROFILE.defaultCompare)
}

/** `?period=` and `?compare=` under Google's defaults (comparing off unless asked for); `?range=` is not read. */
export const googlePerformanceSearch = createPeriodSearch(GOOGLE_PERIOD_PROFILE)

export type GooglePerformanceSearch = Readonly<{
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompareChoice
}>
