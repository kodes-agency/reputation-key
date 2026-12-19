// v2: a change is judged against the Property's own previous 12 months with both
// shares uncertain (v1 took the baseline's observed rate as exact, and flagged an
// unchanged topic in 11% to 19% of the windows).
export const GUEST_VOICE_STATISTICS_VERSION = 'guest-voice-statistics-v2' as const
export const PERCENT_MIN_REVIEWS = 20 as const
/**
 * Analysed text reviews the 12 months before a window must hold before a change
 * is claimed against them: fewer, and the usual ups and downs of the share are not
 * known.
 */
export const CHANGE_BASELINE_MIN_REVIEWS = 20 as const
/** Analysed text reviews the window itself must hold before a change is claimed. */
export const CHANGE_WINDOW_MIN_REVIEWS = 10

type EvidenceWindow = '30d' | '90d' | '180d' | '365d'

type EvidenceWindowChoice = Readonly<{
  window: EvidenceWindow
  enough: boolean
}>

type LikelyChange = 'rising' | 'falling' | 'steady' | 'unknown'
type EvidenceLevel = 'not_enough' | 'early' | 'likely'

type StarsWhenMentionedResult = Readonly<{
  mentionedAverage: number | null
  othersAverage: number | null
  gap: number | null
  upTo: number | null
}>

const EVIDENCE_WINDOWS: ReadonlyArray<EvidenceWindow> = ['30d', '90d', '180d', '365d']

const LANCZOS_COEFFICIENTS = [
  0.9999999999998099, 676.5203681218851, -1259.1392167224028, 771.3234287776531,
  -176.6150291621406, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6,
  1.5056327351493116e-7,
] as const

const LANCZOS_G = 7

function logGamma(value: number): number {
  if (value < 0.5) {
    return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * value)) - logGamma(1 - value)
  }

  const shifted = value - 1
  let series = LANCZOS_COEFFICIENTS[0]
  for (let index = 1; index < LANCZOS_COEFFICIENTS.length; index += 1) {
    series += LANCZOS_COEFFICIENTS[index]! / (shifted + index)
  }
  const base = shifted + LANCZOS_G + 0.5

  return (
    0.5 * Math.log(2 * Math.PI) +
    (shifted + 0.5) * Math.log(base) -
    base +
    Math.log(series)
  )
}

export function chooseEvidenceWindow(
  textReviewCounts: Readonly<Record<EvidenceWindow, number>>,
  target = 60,
): EvidenceWindowChoice {
  // Window order is the policy: stop as soon as the requested evidence fits.
  const window =
    EVIDENCE_WINDOWS.find((candidate) => textReviewCounts[candidate] >= target) ?? '365d'

  return { window, enough: textReviewCounts['365d'] >= 10 }
}

export function baselineRate(baselineMentions: number, baselineReviews: number): number {
  return (baselineMentions + 0.5) / (baselineReviews + 1)
}

type ShareCounts = Readonly<{ successes: number; trials: number }>

function isShareCounts({ successes, trials }: ShareCounts): boolean {
  return (
    Number.isInteger(successes) &&
    Number.isInteger(trials) &&
    successes >= 0 &&
    successes <= trials
  )
}

/**
 * The chance that the share behind `current` is higher than the share behind
 * `baseline`, each known only from its counts.
 *
 * Each true share starts flat, Beta(1, 1), so `successes` of `trials` leaves it
 * Beta(successes + 1, trials - successes + 1). With whole-number shapes the chance
 * that one such share beats another is a finite sum (Evan Miller, "Formulas for
 * Bayesian A/B Testing"):
 *
 *   P(X > Y) = sum over i = 0 .. aX - 1 of
 *     B(aY + i, bY + bX) / ((bX + i) * B(1 + i, bX) * B(aY, bY))
 *
 * Its terms follow each other by a ratio of two fractions, so the sum is one pass.
 * The terms are kept as logarithms and added from the largest, because the first
 * one alone is smaller than a double for hundreds of reviews even where the whole
 * sum is nearly 1.
 */
export function probabilityShareHigher(
  current: ShareCounts,
  baseline: ShareCounts,
): number {
  if (!isShareCounts(current) || !isShareCounts(baseline)) {
    throw new RangeError('successes must be a whole number from 0 to trials')
  }
  const aX = current.successes + 1
  const bX = current.trials - current.successes + 1
  const aY = baseline.successes + 1
  const bY = baseline.trials - baseline.successes + 1

  let logTerm =
    logGamma(bY + bX) + logGamma(aY + bY) - logGamma(aY + bY + bX) - logGamma(bY)
  const logTerms: number[] = []
  let largest = logTerm
  for (let i = 0; i < aX; i += 1) {
    logTerms.push(logTerm)
    largest = Math.max(largest, logTerm)
    logTerm += Math.log((aY + i) / (aY + bY + bX + i)) + Math.log((bX + i) / (1 + i))
  }
  const scaledSum = logTerms.reduce((sum, term) => sum + Math.exp(term - largest), 0)

  return Math.min(1, Math.exp(largest) * scaledSum)
}

/**
 * Whether the share of reviews that name a topic moved against the Property's own
 * previous 12 months: `mentions` of `textReviews` in the window, `baselineMentions`
 * of `baselineReviews` in the 12 months that end where it starts.
 *
 * Both shares are uncertain, so they are compared as two posteriors
 * (`probabilityShareHigher`). `threshold` is the central range of the difference
 * between the two shares that must leave zero out: at 0.95 a rise is called when
 * the chance that the share went up is at least 0.975, and a fall when the chance
 * that it went down is, so each direction has a tail of 2.5% and an unchanged
 * topic is flagged in at most about 5% of the windows. (v1 set a prior on the
 * window's share at the baseline's observed rate and took that rate as exact. It
 * flagged an unchanged topic in 11% to 19% of the windows, by exact enumeration
 * over both binomials at 20 and 60 reviews, and still 9% to 10% at 60 once the bar
 * was raised to 0.95.)
 *
 * The share must also have moved by `margin` and rest on 3 reviews, so a
 * confident but immaterial move does not become a trend. Without a baseline of
 * `CHANGE_BASELINE_MIN_REVIEWS` there is nothing to be unusual against: unknown.
 */
export function likelyChange({
  mentions,
  textReviews,
  baselineMentions,
  baselineReviews,
  margin = 0.05,
  threshold = 0.95,
}: Readonly<{
  mentions: number
  textReviews: number
  baselineMentions: number
  baselineReviews: number
  margin?: number
  threshold?: number
}>): LikelyChange {
  const current = { successes: mentions, trials: textReviews }
  const baselineCounts = { successes: baselineMentions, trials: baselineReviews }
  if (
    textReviews < CHANGE_WINDOW_MIN_REVIEWS ||
    baselineReviews < CHANGE_BASELINE_MIN_REVIEWS ||
    !isShareCounts(current) ||
    !isShareCounts(baselineCounts)
  ) {
    return 'unknown'
  }

  const baseline = baselineRate(baselineMentions, baselineReviews)
  const currentRate = mentions / textReviews
  const needed = (1 + threshold) / 2
  const higher = probabilityShareHigher(current, baselineCounts)

  if (mentions >= 3 && currentRate >= baseline + margin && higher >= needed) {
    return 'rising'
  }
  if (baselineMentions >= 3 && currentRate <= baseline - margin && 1 - higher >= needed) {
    return 'falling'
  }
  return 'steady'
}

export function evidenceLevel({
  mentions,
  textReviews,
  change,
}: Readonly<{
  mentions: number
  textReviews: number
  change: LikelyChange
}>): EvidenceLevel {
  if (mentions < 3 || textReviews < 10) return 'not_enough'
  if (
    mentions >= 4 &&
    textReviews >= 20 &&
    (change === 'rising' || change === 'falling')
  ) {
    return 'likely'
  }
  return 'early'
}

function clampRating(rating: number): number {
  return Math.min(5, Math.max(1, rating))
}

/** A sample can arrive as individual ratings or as counts at 1 through 5 stars. */
type RatingSample = readonly number[] | Readonly<{ counts: readonly number[] }>

function summariseRatings(sample: RatingSample) {
  let count = 0
  let total = 0
  if ('counts' in sample) {
    // Keep a counted window compact even when it feeds thousands of issues.
    for (const [index, frequency] of sample.counts.entries()) {
      count += frequency
      total += (index + 1) * frequency
    }
  } else {
    count = sample.length
    for (const rating of sample) total += clampRating(rating)
  }
  return { count, average: count === 0 ? null : total / count }
}

function roundToNearestFiveHundredths(value: number): number {
  return Math.round(value * 20) / 20
}

export function starsWhenMentioned({
  mentionedRatings,
  otherRatings,
  allReviewsInWindow,
}: Readonly<{
  mentionedRatings: RatingSample
  otherRatings: RatingSample
  allReviewsInWindow: number
}>): StarsWhenMentionedResult {
  const { count, average: mentionedAverage } = summariseRatings(mentionedRatings)
  const { average: othersAverage } = summariseRatings(otherRatings)
  if (mentionedAverage === null || othersAverage === null) {
    return { mentionedAverage, othersAverage, gap: null, upTo: null }
  }

  const gap = othersAverage - mentionedAverage
  if (count < 3) {
    return { mentionedAverage, othersAverage, gap, upTo: null }
  }

  // Only the positive rating gap is recoverable upside; prevalence scales it
  // back to the whole evidence window before display rounding.
  const weightedGap = (count / allReviewsInWindow) * Math.max(0, gap)
  return {
    mentionedAverage,
    othersAverage,
    gap,
    upTo: roundToNearestFiveHundredths(weightedGap),
  }
}

export function shareText(mentions: number, textReviews: number): string {
  return `${mentions} of ${textReviews}`
}
