// The Property Google page's period and comparison vocabulary, defined once.
// Pure and dependency-free: the page's address (`#/shared/dashboard/google-
// performance-search`, in first paint) and integration's domain both read it.

/** Whole weeks: 7 days, 28 days, 3 months (13 weeks) and 6 months (25 weeks). */
export const GOOGLE_PERFORMANCE_PRESETS = ['7d', '28d', '91d', '175d'] as const

export type GooglePerformancePreset = (typeof GOOGLE_PERFORMANCE_PRESETS)[number]

/** A calendar month, `YYYY-MM`. */
export type GooglePerformanceMonth = `${number}-${number}`

export type GooglePerformancePeriod = GooglePerformancePreset | GooglePerformanceMonth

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
