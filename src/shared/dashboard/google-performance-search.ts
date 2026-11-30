// The Property Google page's address: which period it shows and what it is
// compared with (ADR 0050 §10). It is independent of `DashboardRange`: the
// Google page counts whole weeks and calendar months, the dashboard pages do not.
//
// This module is the authority for the period and comparison vocabulary. It is
// in first paint (the route's `validateSearch` loads eagerly), so it imports zod
// and nothing else. Integration's domain mirrors the preset list and the month
// form for its windows, tested against this file.
import { z } from 'zod/v4'

/** Whole weeks: 7 days, 28 days, 3 months (13 weeks) and 6 months (25 weeks). */
export const GOOGLE_PERFORMANCE_PRESETS = ['7d', '28d', '91d', '175d'] as const

export type GooglePerformancePreset = (typeof GOOGLE_PERFORMANCE_PRESETS)[number]

/** A calendar month, `YYYY-MM`. */
export type GooglePerformanceMonth = `${number}-${number}`

export type GooglePerformancePeriod = GooglePerformancePreset | GooglePerformanceMonth

export const GOOGLE_PERFORMANCE_PERIOD_DEFAULT: GooglePerformancePreset = '28d'

/**
 * There is no "don't compare": the difference is always shown (owner decision
 * 3, 2026-11-30).
 */
export const GOOGLE_PERFORMANCE_COMPARES = [
  'previous',
  'month_before',
  'last_year',
] as const

export type GooglePerformanceCompare = (typeof GOOGLE_PERFORMANCE_COMPARES)[number]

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
 *
 * `?probe=history` is the temporary history probe (PR #2590), removed with it.
 */
export const googlePerformanceSearch = z
  .object({
    period: googlePerformancePeriodSchema
      .catch(GOOGLE_PERFORMANCE_PERIOD_DEFAULT)
      .default(GOOGLE_PERFORMANCE_PERIOD_DEFAULT),
    compare: z.enum(GOOGLE_PERFORMANCE_COMPARES).optional().catch(undefined),
    probe: z.literal('history').optional().catch(undefined),
  })
  .transform(({ period, compare, probe }) => ({
    period,
    compare:
      compare !== undefined && googlePerformanceCompareFits(period, compare)
        ? compare
        : googlePerformanceCompareDefault(period),
    probe,
  }))

export type GooglePerformanceSearch = z.output<typeof googlePerformanceSearch>
