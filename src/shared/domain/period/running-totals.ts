// "Added up" lines and the ahead / behind strip (VISUAL-SYSTEM §7; owner
// decision 2, 2026-12-02). A month against a month, 3 and 6 months, and any two
// windows of different lengths are drawn as running totals: both climb from 0
// on day 1, the shorter one simply ends earlier (never padded with zeros), and
// a strip under them draws shown minus compared. A day with no figure yet (Google
// is late) is null: the total stands still there and no point is drawn.

/** A day's count, or null when the day is not in yet. */
export type DaySeries = readonly (number | null)[]

/** Running totals from 0 on day 1. A null day stays null; the total carries on after it. */
export function runningTotal(series: DaySeries): (number | null)[] {
  let total = 0
  return series.map((value) => {
    if (value === null) return null
    total += value
    return total
  })
}

/** The index of the last day that has a figure, or -1. */
export function lastKnownIndex(series: readonly (number | null)[]): number {
  for (let index = series.length - 1; index >= 0; index -= 1) {
    if (series[index] !== null) return index
  }
  return -1
}

export type AheadBehind = Readonly<{
  /** Shown minus compared, per shown day; null where the shown day has no figure. */
  gap: (number | null)[]
  /** The gap on the shown period's last known day. */
  final: number
  finalIndex: number
  direction: 'ahead' | 'behind' | 'level'
  /** The shown period ends before the compared one: the strip says "after N days". */
  shownIsShorter: boolean
  /** Days the shown period has figures for. */
  shownDays: number
}>

/**
 * The gap strip. `shown` and `compared` are running totals (see `runningTotal`).
 * Against a shorter compared period the compared total holds at its last value
 * for the strip, so "ahead" keeps meaning "more so far than the whole of it".
 */
export function aheadBehind(
  shown: readonly (number | null)[],
  compared: readonly (number | null)[],
): AheadBehind | null {
  const shownLast = lastKnownIndex(shown)
  const comparedLast = lastKnownIndex(compared)
  if (shownLast < 0 || comparedLast < 0) return null
  const gap = shown.map((value, index) => {
    if (value === null) return null
    const other = compared[Math.min(index, comparedLast)]
    return other === null || other === undefined ? null : value - other
  })
  const final = gap[shownLast] ?? 0
  return Object.freeze({
    gap,
    final,
    finalIndex: shownLast,
    direction: final === 0 ? 'level' : final > 0 ? 'ahead' : 'behind',
    shownIsShorter: shown.length < compared.length,
    shownDays: shownLast + 1,
  })
}

/**
 * The strip's words: "Ahead by 917 on Oct 31", "Behind by 12 after 28 days",
 * "Level". `dateLabel` names the shown period's last day ("Oct 31").
 */
export function aheadBehindWords(result: AheadBehind, dateLabel: string): string {
  if (result.direction === 'level') return 'Level'
  const lead = result.direction === 'ahead' ? 'Ahead by' : 'Behind by'
  const size = Math.abs(result.final).toLocaleString('en-US')
  return result.shownIsShorter
    ? `${lead} ${size} after ${result.shownDays} days`
    : `${lead} ${size} on ${dateLabel}`
}

/**
 * The strip's own vertical range: it runs from the lowest to the highest gap,
 * always including zero, with 12% of room beyond a real extreme and 10% of the
 * span beyond zero when the gap never leaves one side.
 */
export function gapDomain(
  gap: readonly (number | null)[],
): Readonly<{ low: number; high: number }> {
  const known = gap.filter((value): value is number => value !== null)
  const lo = Math.min(0, ...known)
  const hi = Math.max(0, ...known)
  const span = Math.max(hi - lo, 1)
  return Object.freeze({
    low: lo < 0 ? lo - 0.12 * span : -0.1 * span,
    high: hi > 0 ? hi + 0.12 * span : 0.1 * span,
  })
}
