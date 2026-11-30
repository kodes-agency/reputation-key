// What the Google period control prints, in Google's names: the shared words
// (`#/components/ui/period-control-words`) under Google's profile, so the
// control and the report agree on every window (`planGooglePerformancePeriod`).
// Pure.
import {
  formatPeriodRange,
  periodCompareLabel,
  periodCompareOptions,
  periodLabel,
  periodOptions,
  periodSelectionAfter,
  type PeriodCompareOption,
  type PeriodOption,
  type PeriodSelection,
} from '#/components/ui/period-control-words'
import { GOOGLE_PERIOD_PROFILE } from '#/shared/domain/period/period-profile'
import type { Period } from '#/shared/domain/period/period-vocabulary'

export type GooglePerformanceSelection = PeriodSelection
export type GooglePerformancePeriodOption = PeriodOption
export type GooglePerformanceCompareOption = PeriodCompareOption

export const formatGooglePerformanceRange = formatPeriodRange
export const googlePerformancePeriodLabel = periodLabel
export const googlePerformanceCompareLabel = periodCompareLabel

/** The four presets, each with the dates it covers up to the confirmed day. */
export function googlePerformancePeriodOptions(
  confirmedThroughLocalDate: string,
): readonly GooglePerformancePeriodOption[] {
  return periodOptions(confirmedThroughLocalDate, GOOGLE_PERIOD_PROFILE)
}

export function googlePerformanceCompareOptions(
  period: Period,
  confirmedThroughLocalDate: string,
): readonly GooglePerformanceCompareOption[] {
  return periodCompareOptions(period, confirmedThroughLocalDate, GOOGLE_PERIOD_PROFILE)
}

export function googlePerformanceSelectionAfter(
  current: GooglePerformanceSelection,
  pick: Partial<GooglePerformanceSelection>,
): GooglePerformanceSelection {
  return periodSelectionAfter(current, pick, GOOGLE_PERIOD_PROFILE.defaultCompare)
}
