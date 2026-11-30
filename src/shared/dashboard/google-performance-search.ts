// The Property Google page's address: which period it shows and what it is
// compared with (ADR 0050 §10). It is independent of `DashboardRange`: the
// Google page counts whole weeks and calendar months, the dashboard pages do not.
//
// This module is the page's address; the vocabulary itself lives in
// `#/shared/domain/google-performance-vocabulary`. It is
// in first paint (the route's `validateSearch` loads eagerly), so it imports zod
// and nothing else.
import { z } from 'zod/v4'
import {
  GOOGLE_PERFORMANCE_COMPARES,
  GOOGLE_PERFORMANCE_PRESETS,
  type GooglePerformanceCompare,
  type GooglePerformanceMonth,
  type GooglePerformancePeriod,
  type GooglePerformancePreset,
} from '#/shared/domain/google-performance-vocabulary'

export {
  GOOGLE_PERFORMANCE_COMPARES,
  GOOGLE_PERFORMANCE_PRESETS,
  type GooglePerformanceCompare,
  type GooglePerformanceMonth,
  type GooglePerformancePeriod,
  type GooglePerformancePreset,
}

export const GOOGLE_PERFORMANCE_PERIOD_DEFAULT: GooglePerformancePreset = '28d'

/** A preset compares with the equal range before it, or 364 days back. */
export const GOOGLE_PERFORMANCE_PRESET_COMPARES = ['previous', 'last_year'] as const

/** A month compares with the month before, or the same month a year back. */
export const GOOGLE_PERFORMANCE_MONTH_COMPARES = ['month_before', 'last_year'] as const

const MONTH_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])$/u

export function isGooglePerformancePreset(
  value: unknown,
): value is GooglePerformancePreset {
  return (GOOGLE_PERFORMANCE_PRESETS as readonly unknown[]).includes(value)
}

export function isGooglePerformanceMonth(
  value: unknown,
): value is GooglePerformanceMonth {
  return typeof value === 'string' && MONTH_PATTERN.test(value)
}

export function isGooglePerformancePeriod(
  value: unknown,
): value is GooglePerformancePeriod {
  return isGooglePerformancePreset(value) || isGooglePerformanceMonth(value)
}

export function googlePerformanceCompareDefault(
  period: GooglePerformancePeriod,
): 'previous' | 'month_before' {
  return isGooglePerformanceMonth(period) ? 'month_before' : 'previous'
}

/** Whether the period offers this comparison: `month_before` is a month's, `previous` a preset's. */
export function googlePerformanceCompareFits(
  period: GooglePerformancePeriod,
  compare: GooglePerformanceCompare,
): boolean {
  const offered: readonly GooglePerformanceCompare[] = isGooglePerformanceMonth(period)
    ? GOOGLE_PERFORMANCE_MONTH_COMPARES
    : GOOGLE_PERFORMANCE_PRESET_COMPARES
  return offered.includes(compare)
}

/** A preset or a `YYYY-MM` month; the server says whether Google reaches it. */
export const googlePerformancePeriodSchema = z.custom<GooglePerformancePeriod>(
  isGooglePerformancePeriod,
)

/**
 * `?period=` and `?compare=`. A hand-edited, retired or mismatched value loads
 * the page at its default rather than throwing a search-validation error: an
 * unreadable period opens 28 days, and a comparison the period does not offer
 * becomes that period's default. `?range=` is no longer read.
 */
export const googlePerformanceSearch = z
  .object({
    period: googlePerformancePeriodSchema
      .catch(GOOGLE_PERFORMANCE_PERIOD_DEFAULT)
      .default(GOOGLE_PERFORMANCE_PERIOD_DEFAULT),
    compare: z.enum(GOOGLE_PERFORMANCE_COMPARES).optional().catch(undefined),
  })
  .transform(({ period, compare }) => ({
    period,
    compare:
      compare !== undefined && googlePerformanceCompareFits(period, compare)
        ? compare
        : googlePerformanceCompareDefault(period),
  }))

export type GooglePerformanceSearch = z.output<typeof googlePerformanceSearch>
