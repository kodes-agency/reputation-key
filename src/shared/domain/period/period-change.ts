// How a change between two periods is worked out and worded, for every page
// that reads one period (ADR 0050 §10; owner decisions 2026-11-30 and
// 2026-12-01). The difference is always given, as a number; it is grey, never
// a headline, when it is inside ordinary ups and downs. Three kinds of figure,
// each with its own stated noise:
//
// - Counts (reviews, calls, taps): the change as a count and a percent, the
//   percent null when the earlier total is 0. Counts wobble by about their
//   square root, so a change smaller than 2·√(a+b) is noise. A count has no
//   floor.
// - Averages (stars): the change in stars. Two period averages differ by chance
//   by about the standard error of their difference, so a change smaller than
//   2·sd·√(1/n₁+1/n₂) is noise, with the sd taken from the star mix of both
//   periods together. That sd includes the shift between the two means, so the
//   bar is a little high when the periods differ a lot: a deliberately
//   conservative normal approximation (Welch's √(s₁²/n₁+s₂²/n₂) would be
//   tighter). Decided, not an oversight.
// - Shares (replied, on time): the change in percentage points. A change
//   smaller than 2·√(p(1−p)·(1/n₁+1/n₂)) is noise, p being the pooled share of
//   both periods (the two-proportion test).
//
// MIN_EVENTS: below 5 events in either period an average or a share gives the
// counts only ("1 of 1 replied", "2 reviews (5★, 4★)"): no average, no percent,
// no change. This replaces the "10 in each period" floors, except the change of
// an average on the Portals overview strip, which keeps 10 (owner decision
// 2026-12-01).

/** How many standard errors a change must reach to be news. */
export const NOISE_SIGMAS = 2

/** Below this many events in either period an average or a share shows its counts only. */
export const MIN_EVENTS = 5

/** Counts: a change smaller than 2·√(a+b) is chance and never leads a headline. */
export function isNoiseLevelChange(current: number, comparison: number): boolean {
  const diff = current - comparison
  return diff === 0 || Math.abs(diff) < NOISE_SIGMAS * Math.sqrt(current + comparison)
}

function assertCount(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a whole number of 0 or more, got ${value}`)
  }
}

function assertTotal(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a number of 0 or more, got ${value}`)
  }
}

export type CountChange = Readonly<{
  current: number
  comparison: number
  diff: number
  /** Null when the earlier total is zero ("+5, none before"). */
  percent: number | null
  noise: boolean
}>

export function countChange(current: number, comparison: number): CountChange {
  assertTotal(current, 'current')
  assertTotal(comparison, 'comparison')
  const diff = current - comparison
  return Object.freeze({
    current,
    comparison,
    diff,
    percent: comparison === 0 ? null : (diff / comparison) * 100,
    noise: isNoiseLevelChange(current, comparison),
  })
}

/** What an average or a share gives when either period has too few events. */
export type CountsOnly = Readonly<{
  status: 'counts_only'
  currentEvents: number
  comparisonEvents: number
}>

function countsOnly(currentEvents: number, comparisonEvents: number): CountsOnly {
  return Object.freeze({ status: 'counts_only', currentEvents, comparisonEvents })
}

const hasEnough = (currentEvents: number, comparisonEvents: number): boolean =>
  currentEvents >= MIN_EVENTS && comparisonEvents >= MIN_EVENTS

/** How many ratings gave 1, 2, 3, 4 and 5 stars. */
export type StarMix = readonly [number, number, number, number, number]

type StarStats = Readonly<{ events: number; mean: number }>

function starStats(mix: StarMix): StarStats {
  mix.forEach((count, index) => assertCount(count, `${index + 1}★ count`))
  const events = mix.reduce((total, count) => total + count, 0)
  const stars = mix.reduce((total, count, index) => total + count * (index + 1), 0)
  return { events, mean: events === 0 ? 0 : stars / events }
}

/** The spread of the stars of both periods together. */
function starSd(current: StarMix, comparison: StarMix): number {
  const combined: StarMix = [
    current[0] + comparison[0],
    current[1] + comparison[1],
    current[2] + comparison[2],
    current[3] + comparison[3],
    current[4] + comparison[4],
  ]
  const { events, mean } = starStats(combined)
  const squares = combined.reduce(
    (total, count, index) => total + count * (index + 1 - mean) ** 2,
    0,
  )
  return Math.sqrt(squares / events)
}

const toTenth = (value: number): number => Math.round(value * 10) / 10

export type AverageChange = Readonly<{
  status: 'change'
  /** Stars, to one decimal: what is shown. */
  current: number
  comparison: number
  currentEvents: number
  comparisonEvents: number
  /** Stars, the difference of the two shown averages (+0.2). */
  diff: number
  /** Inside ordinary ups and downs: shown in grey. */
  noise: boolean
}>

/**
 * The change in a star average, from the star mix of each period. The average,
 * the change and its noise ink need 5 ratings in each period; below that,
 * counts only.
 */
export function averageChange(
  current: StarMix,
  comparison: StarMix,
): AverageChange | CountsOnly {
  const now = starStats(current)
  const before = starStats(comparison)
  if (!hasEnough(now.events, before.events)) return countsOnly(now.events, before.events)
  const diff = toTenth(toTenth(now.mean) - toTenth(before.mean))
  const standardError =
    starSd(current, comparison) * Math.sqrt(1 / now.events + 1 / before.events)
  return Object.freeze({
    status: 'change',
    current: toTenth(now.mean),
    comparison: toTenth(before.mean),
    currentEvents: now.events,
    comparisonEvents: before.events,
    diff,
    noise: diff === 0 || Math.abs(now.mean - before.mean) < NOISE_SIGMAS * standardError,
  })
}

/** Events that happened, out of the events there were: 3 replied of 4 reviews. */
export type Share = Readonly<{ count: number; total: number }>

function assertShare({ count, total }: Share, name: string): void {
  assertCount(count, `${name} count`)
  assertCount(total, `${name} total`)
  if (count > total) throw new RangeError(`${name} count ${count} exceeds total ${total}`)
}

export type ShareChange = Readonly<{
  status: 'change'
  /** Whole percent: what is shown. */
  currentPercent: number
  comparisonPercent: number
  currentEvents: number
  comparisonEvents: number
  /** Percentage points, the difference of the two shown percents (+9). */
  diffPoints: number
  noise: boolean
}>

/**
 * The change in a share, in percentage points. The share, the change and its
 * noise ink need 5 events (the share's total) in each period; below that,
 * counts only.
 */
export function shareChange(current: Share, comparison: Share): ShareChange | CountsOnly {
  assertShare(current, 'current')
  assertShare(comparison, 'comparison')
  if (!hasEnough(current.total, comparison.total)) {
    return countsOnly(current.total, comparison.total)
  }
  const now = current.count / current.total
  const before = comparison.count / comparison.total
  const currentPercent = Math.round(now * 100)
  const comparisonPercent = Math.round(before * 100)
  const diffPoints = currentPercent - comparisonPercent
  const pooled = (current.count + comparison.count) / (current.total + comparison.total)
  const standardError = Math.sqrt(
    pooled * (1 - pooled) * (1 / current.total + 1 / comparison.total),
  )
  return Object.freeze({
    status: 'change',
    currentPercent,
    comparisonPercent,
    currentEvents: current.total,
    comparisonEvents: comparison.total,
    diffPoints,
    noise: diffPoints === 0 || Math.abs(now - before) < NOISE_SIGMAS * standardError,
  })
}

/** A typical (median) time in hours, and how many timed events it is the median of. */
export type TimeFigure = Readonly<{ hours: number | null; events: number }>

/**
 * The spread of reply times on the log scale. A stated figure, not a measured
 * one: it keeps a median's change grey unless the move is large, until the
 * spread is measured on real replies.
 */
const REPLY_TIME_LOG_SPREAD = 1.25

/** Reply times under half an hour are read as half an hour on the log scale. */
const MIN_LOG_HOURS = 0.5

export type TimeChange = Readonly<{
  status: 'change'
  currentEvents: number
  comparisonEvents: number
  /** Hours, the difference of the two rounded medians; negative is faster. */
  diffHours: number
  /** Inside ordinary ups and downs: shown in grey. */
  noise: boolean
}>

/**
 * The change in a typical (median) time. Needs 5 timed events in each period
 * and a time on both sides; below that, counts only. Times are compared on the
 * log scale, since 10 hours instead of 5 matters more than 105 instead of 100.
 * A fall (faster) is the good direction.
 */
export function timeChange(
  current: TimeFigure,
  comparison: TimeFigure,
): TimeChange | CountsOnly {
  if (
    current.hours === null ||
    comparison.hours === null ||
    !hasEnough(current.events, comparison.events)
  ) {
    return countsOnly(current.events, comparison.events)
  }
  const diffHours = Math.round(current.hours) - Math.round(comparison.hours)
  const logMove = Math.abs(
    Math.log(
      Math.max(current.hours, MIN_LOG_HOURS) / Math.max(comparison.hours, MIN_LOG_HOURS),
    ),
  )
  const bar =
    NOISE_SIGMAS *
    REPLY_TIME_LOG_SPREAD *
    Math.sqrt(1 / current.events + 1 / comparison.events)
  return Object.freeze({
    status: 'change',
    currentEvents: current.events,
    comparisonEvents: comparison.events,
    diffHours,
    noise: diffHours === 0 || logMove < bar,
  })
}
