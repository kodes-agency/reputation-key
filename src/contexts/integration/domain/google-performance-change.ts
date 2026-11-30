// The Google page's change rule (ADR 0050 §10). It is RepKey's own rule, not a
// Google promise, and the server applies it once, in request memory; the
// browser only draws and words what it returns.
//
// - The change is always given, as a count and a percent, at any size.
// - Complete windows compare totals, even of different lengths ("31 days
//   against 30"). Otherwise only the day positions both windows have are
//   compared ("on the same 26 days").
// - A zero earlier total gives no percent ("+5, none before").
// - A change smaller than 2·√(a+b) keeps its number but is noise: neutral ink,
//   never a headline. Counts wobble by about their square root.
// - There is no change only when no day position has figures in both windows.

/** A daily series: index = day offset in its window, null = Google returned no figure. */
export type GooglePerformanceDailyValues = readonly (number | null)[]

export type GooglePerformanceChange = Readonly<{
  /** `all_days`: both windows complete, totals compared. `matching_days`: only the positions both have. */
  basis: 'all_days' | 'matching_days'
  /** Day positions with figures in both windows. */
  matchingDays: number
  /** The totals compared: whole windows for `all_days`, the matching positions otherwise. */
  current: number
  comparison: number
  diff: number
  /** Null when the earlier total is zero. */
  percent: number | null
  /** Within ordinary ups and downs: shown in neutral ink and never leads a headline. */
  noise: boolean
}>

export type GooglePerformanceTotal = Readonly<{
  /** Null when Google returned no day of the window. */
  total: number | null
  /** Days Google returned. */
  days: number
}>

export type GooglePerformanceMetricFigures = Readonly<{
  current: GooglePerformanceTotal
  comparison: GooglePerformanceTotal | null
  change: GooglePerformanceChange | null
}>

export type GooglePerformanceComparisonStatus = 'ready' | 'no_figures' | 'failed'

/** How many square roots of the two totals a change must reach to be news. */
export const NOISE_SIGMAS = 2

const isFigure = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined

const sum = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0)

export function isNoiseLevelChange(current: number, comparison: number): boolean {
  const diff = current - comparison
  return diff === 0 || Math.abs(diff) < NOISE_SIGMAS * Math.sqrt(current + comparison)
}

function changeOf(
  basis: GooglePerformanceChange['basis'],
  matchingDays: number,
  current: number,
  comparison: number,
): GooglePerformanceChange {
  const diff = current - comparison
  return Object.freeze({
    basis,
    matchingDays,
    current,
    comparison,
    diff,
    percent: comparison === 0 ? null : (diff / comparison) * 100,
    noise: isNoiseLevelChange(current, comparison),
  })
}

export function googlePerformanceChange(
  current: GooglePerformanceDailyValues,
  comparison: GooglePerformanceDailyValues,
): GooglePerformanceChange | null {
  const shared = Array.from(
    { length: Math.min(current.length, comparison.length) },
    (_, offset) => offset,
  ).filter((offset) => isFigure(current[offset]) && isFigure(comparison[offset]))
  if (shared.length === 0) return null
  const complete = current.every(isFigure) && comparison.every(isFigure)
  if (complete) {
    return changeOf('all_days', shared.length, sum(current), sum(comparison))
  }
  return changeOf(
    'matching_days',
    shared.length,
    sum(shared.map((offset) => current[offset] ?? 0)),
    sum(shared.map((offset) => comparison[offset] ?? 0)),
  )
}

export function googlePerformanceTotal(
  daily: GooglePerformanceDailyValues,
): GooglePerformanceTotal {
  const returned = daily.filter(isFigure)
  return Object.freeze({
    total: returned.length === 0 ? null : sum(returned),
    days: returned.length,
  })
}

/** One metric's totals and change; `comparison` is null when the comparison has no figures. */
export function googlePerformanceMetricFigures(
  current: GooglePerformanceDailyValues,
  comparison: GooglePerformanceDailyValues | null,
): GooglePerformanceMetricFigures {
  return Object.freeze({
    current: googlePerformanceTotal(current),
    comparison: comparison ? googlePerformanceTotal(comparison) : null,
    change: comparison ? googlePerformanceChange(current, comparison) : null,
  })
}

/** Day positions for which any of the series has a figure. */
export function googlePerformanceReturnedDays(
  series: readonly GooglePerformanceDailyValues[],
): number {
  const length = Math.max(0, ...series.map((daily) => daily.length))
  return Array.from({ length }, (_, offset) => offset).filter((offset) =>
    series.some((daily) => isFigure(daily[offset])),
  ).length
}

/**
 * `no_figures` when the comparison was not requested (it starts before the
 * look-back) or Google returned nothing for it; the page then names its dates.
 */
export function googlePerformanceComparisonStatus(
  read:
    | Readonly<{ outcome: 'returned'; returnedDays: number }>
    | Readonly<{ outcome: 'not_requested' }>
    | Readonly<{ outcome: 'failed' }>,
): GooglePerformanceComparisonStatus {
  if (read.outcome === 'failed') return 'failed'
  if (read.outcome === 'not_requested' || read.returnedDays === 0) return 'no_figures'
  return 'ready'
}
