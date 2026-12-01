// The period and comparison vocabulary every page that reads one period shares,
// defined once. Pure and dependency-free: the page address
// (`#/shared/dashboard/period-search`, in first paint) and every planner read it.

/** Whole weeks: 7 days, 28 days, 3 months (13 weeks) and 6 months (25 weeks). */
export const PERIOD_PRESETS = ['7d', '28d', '91d', '175d'] as const

export type PeriodPreset = (typeof PERIOD_PRESETS)[number]

/** Days in each preset: always whole weeks, so weekdays line up. */
export const PERIOD_PRESET_DAYS: Readonly<Record<PeriodPreset, number>> = Object.freeze({
  '7d': 7,
  '28d': 28,
  '91d': 91,
  '175d': 175,
})

/** A calendar month, `YYYY-MM`. */
export type PeriodMonth = `${number}-${number}`

export type Period = PeriodPreset | PeriodMonth

/**
 * What a period can be compared with. Comparing is a switch, off by default
 * (owner decision, 2026-12-01); when it is on the difference is always shown
 * (owner decision 3, 2026-11-30). The switch's off state is `PERIOD_COMPARE_OFF`.
 */
export const PERIOD_COMPARES = ['previous', 'month_before', 'last_year'] as const

export type PeriodCompare = (typeof PERIOD_COMPARES)[number]

/** The compare switch is off: one window, no comparison. */
export const PERIOD_COMPARE_OFF = 'off'

/** What the page address and the control carry: a comparison, or `off`. */
export type PeriodCompareChoice = PeriodCompare | typeof PERIOD_COMPARE_OFF

/** A preset compares with the equal range before it, or 364 days back. */
export const PERIOD_PRESET_COMPARES = ['previous', 'last_year'] as const

/** A month compares with the month before, or the same month a year back. */
export const PERIOD_MONTH_COMPARES = ['month_before', 'last_year'] as const

const MONTH_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])$/u

export function isPeriodPreset(value: unknown): value is PeriodPreset {
  return (PERIOD_PRESETS as readonly unknown[]).includes(value)
}

export function isPeriodMonth(value: unknown): value is PeriodMonth {
  return typeof value === 'string' && MONTH_PATTERN.test(value)
}

export function isPeriod(value: unknown): value is Period {
  return isPeriodPreset(value) || isPeriodMonth(value)
}

/** Whether the period offers this comparison: `month_before` is a month's, `previous` a preset's. */
export function periodCompareFits(period: Period, compare: PeriodCompare): boolean {
  const offered: readonly PeriodCompare[] = isPeriodMonth(period)
    ? PERIOD_MONTH_COMPARES
    : PERIOD_PRESET_COMPARES
  return offered.includes(compare)
}

/** Whether comparing is on: the choice is a comparison, not `off`. */
export function isComparing(choice: PeriodCompareChoice): choice is PeriodCompare {
  return choice !== PERIOD_COMPARE_OFF
}
