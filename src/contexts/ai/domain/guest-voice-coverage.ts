// How much of a period's feedback Guest voice has assessed, and what that proves. Every
// current comment is classified once, as assessed, pending or unavailable, from Review's
// size decision and the analysis's own record; a comment the records cannot place makes
// the breakdown unknown instead of a guess. Star-only ratings are counted beside the
// comments and never in a comment denominator. Pure: no I/O, no clock, no other area.

/** Inclusive Property-local dates (`YYYY-MM-DD`). */
export type GuestVoiceDates = Readonly<{ startLocalDate: string; endLocalDate: string }>

/** Comments in the 365 days ending on the selected day that qualify patterns. */
export const PATTERN_MIN_TEXT_REVIEWS = 10

/**
 * Why a breakdown cannot be known, in priority order: a period with several reasons
 * reports the first.
 * - `starting`: an authorised read whose Review sequence head or aggregate is still
 *   missing; the only gap worth rechecking on a timer.
 * - `check_failed`: the facts read failed, or the store could not prove a comment's state.
 * - `contradiction`: the records disagree about a comment.
 * - `size_unknown`: Review gave no size decision where only it could separate an
 *   oversized comment from work still owed.
 */
export const COVERAGE_UNKNOWN_REASONS = [
  'starting',
  'check_failed',
  'contradiction',
  'size_unknown',
] as const
export type CoverageUnknownReason = (typeof COVERAGE_UNKNOWN_REASONS)[number]

export type CommentClassification =
  | Readonly<{ kind: 'star_only' }>
  | Readonly<{ kind: 'assessed' }>
  | Readonly<{ kind: 'pending' }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'unknown'; reason: CoverageUnknownReason }>

/** A result recorded for exactly the review's current revision and analysis sequence. */
export type MatchingResult = Readonly<{
  status: 'ready' | 'unavailable'
  /** Whether the result's local day is the day Review gives the review now. */
  sameDay: boolean
}>

/**
 * What the analysis store proved about one comment's exact identity: an admitted result
 * of the active profile (`recorded`), work still owed under the current authorisation
 * (`pending`: queued, executing, a rebuild, a recoverable failure or an initial replay),
 * a final settlement without a result (`unavailable`), or nothing it could prove.
 */
export type StoreOutcome = 'recorded' | 'pending' | 'unavailable' | 'unknown'

/** Everything the rule needs about one live review. */
export type CommentEvidence = Readonly<{
  hasText: boolean
  /** Review's size decision: true within the limits, false refused, missing unknown. */
  analysisSizeEligible: boolean | null | undefined
  /** Ready v3 and final unavailable results for exactly this revision and sequence. */
  results: readonly MatchingResult[]
  /** The store's answer for this identity; null when it was not asked. */
  outcome: StoreOutcome | null
  /** Review's own rows disagree about this review. */
  conflicting: boolean
}>

const STAR_ONLY: CommentClassification = { kind: 'star_only' }
const ASSESSED: CommentClassification = { kind: 'assessed' }
const PENDING: CommentClassification = { kind: 'pending' }
const UNAVAILABLE: CommentClassification = { kind: 'unavailable' }

export function unknownComment(reason: CoverageUnknownReason): CommentClassification {
  return { kind: 'unknown', reason }
}

/**
 * Results of two kinds, a result on another day, a result the store calls final without
 * one or cannot prove, or a recorded result that is not there. Newer work owed on a
 * review whose result matches is not a contradiction: this read counts the version
 * Review held when it was read.
 */
function contradicts(evidence: CommentEvidence): boolean {
  const statuses = new Set(evidence.results.map((result) => result.status))
  const refuted = evidence.outcome === 'unavailable' || evidence.outcome === 'unknown'
  return (
    evidence.conflicting ||
    statuses.size > 1 ||
    evidence.results.some((result) => !result.sameDay) ||
    (statuses.size > 0 && refuted) ||
    (statuses.size === 0 && evidence.outcome === 'recorded')
  )
}

function classifyOutcome(outcome: StoreOutcome | null): CommentClassification {
  if (outcome === 'pending') return PENDING
  if (outcome === 'unavailable') return UNAVAILABLE
  return unknownComment('check_failed')
}

/**
 * One comment's place in the breakdown. Contradictions first; a matching ready result is
 * assessed; without one, a proved size refusal or a final unavailable result is
 * unavailable; a missing size decision is unknown, since it alone separates an oversized
 * comment from work still owed; the rest is what the store proved: owed work is pending,
 * a final settlement unavailable, anything unproved unknown. Older revisions, sequences
 * and days never settle a comment: they are not among its matching results.
 */
export function classifyComment(evidence: CommentEvidence): CommentClassification {
  if (!evidence.hasText) return STAR_ONLY
  if (contradicts(evidence)) return unknownComment('contradiction')
  if (evidence.results.some((result) => result.status === 'ready')) return ASSESSED
  if (evidence.analysisSizeEligible === false) return UNAVAILABLE
  if (evidence.results.length > 0) return UNAVAILABLE
  if (evidence.analysisSizeEligible !== true) return unknownComment('size_unknown')
  return classifyOutcome(evidence.outcome)
}

export type KnownBreakdown = Readonly<{
  status: 'known'
  analysedTextReviewCount: number
  pendingTextReviewCount: number
  unavailableTextReviewCount: number
}>
export type CoverageBreakdown =
  | KnownBreakdown
  | Readonly<{ status: 'unknown'; reason: CoverageUnknownReason }>

/** A period's feedback. A known breakdown always sums to `textReviewCount`. */
export type PeriodCoverage = GuestVoiceDates &
  Readonly<{
    /** Every live review in the dates: comments and star-only ratings. */
    liveReviewCount: number
    /** Live reviews with a comment, the only denominator of the breakdown. */
    textReviewCount: number
    starOnlyCount: number
    breakdown: CoverageBreakdown
  }>

/** One live review as a period or a month counts it. */
export type ClassifiedReview = Readonly<{
  reviewId: string
  localDate: string
  classification: CommentClassification
}>

function within(localDate: string, dates: GuestVoiceDates): boolean {
  return localDate >= dates.startLocalDate && localDate <= dates.endLocalDate
}

type Tally = Readonly<{
  live: number
  starOnly: number
  assessed: number
  pending: number
  unavailable: number
  unknown: ReadonlySet<CoverageUnknownReason>
}>

function tally(classifications: readonly CommentClassification[]): Tally {
  const count = (kind: CommentClassification['kind']) =>
    classifications.filter((classification) => classification.kind === kind).length
  return {
    live: classifications.length,
    starOnly: count('star_only'),
    assessed: count('assessed'),
    pending: count('pending'),
    unavailable: count('unavailable'),
    unknown: new Set(
      classifications.flatMap((classification) =>
        classification.kind === 'unknown' ? [classification.reason] : [],
      ),
    ),
  }
}

function breakdownOf(counts: Tally): CoverageBreakdown {
  const reason = COVERAGE_UNKNOWN_REASONS.find((candidate) =>
    counts.unknown.has(candidate),
  )
  if (reason !== undefined) return { status: 'unknown', reason }
  return {
    status: 'known',
    analysedTextReviewCount: counts.assessed,
    pendingTextReviewCount: counts.pending,
    unavailableTextReviewCount: counts.unavailable,
  }
}

function coverageOf(
  dates: GuestVoiceDates,
  classifications: readonly CommentClassification[],
): PeriodCoverage {
  const counts = tally(classifications)
  return {
    startLocalDate: dates.startLocalDate,
    endLocalDate: dates.endLocalDate,
    liveReviewCount: counts.live,
    textReviewCount: counts.live - counts.starOnly,
    starOnlyCount: counts.starOnly,
    breakdown: breakdownOf(counts),
  }
}

/** The coverage of the classified reviews whose day falls in `dates`. */
export function coverageWithin(
  reviews: readonly ClassifiedReview[],
  dates: GuestVoiceDates,
): PeriodCoverage {
  return coverageOf(
    dates,
    reviews
      .filter((review) => within(review.localDate, dates))
      .map((review) => review.classification),
  )
}

/** The same, once for each (already clipped) month, in the order given. */
export function coverageByMonth<Month extends GuestVoiceDates>(
  reviews: readonly ClassifiedReview[],
  months: readonly Month[],
): readonly (Month & Readonly<{ coverage: PeriodCoverage }>)[] {
  return months.map((month) => ({ ...month, coverage: coverageWithin(reviews, month) }))
}

/**
 * Proved counts while the analysis cannot be read: every comment is unknown for the
 * same reason. A period without comments still has a known, empty breakdown.
 */
export function countsOnlyCoverage(
  reviews: readonly Readonly<{ localDate: string; hasText: boolean }>[],
  dates: GuestVoiceDates,
  reason: CoverageUnknownReason,
): PeriodCoverage {
  return coverageOf(
    dates,
    reviews
      .filter((review) => within(review.localDate, dates))
      .map((review) => (review.hasText ? unknownComment(reason) : STAR_ONLY)),
  )
}

/**
 * Pattern eligibility over the 365 days ending on the selected day. A total appears only
 * when those days were read whole; an unread year is never a count.
 */
export type AnnualEligibility =
  | Readonly<{ status: 'qualified'; textReviewCount: number | null }>
  | Readonly<{ status: 'below_ten'; textReviewCount: number }>
  | Readonly<{ status: 'unknown' }>

/**
 * `commentsRead` comments in the days read; `coversYear` when those days include the
 * whole eligibility year. Ten comments in fewer days already qualify.
 */
export function annualEligibility(
  input: Readonly<{ commentsRead: number; coversYear: boolean }>,
): AnnualEligibility {
  const qualifies = input.commentsRead >= PATTERN_MIN_TEXT_REVIEWS
  if (input.coversYear) {
    return qualifies
      ? { status: 'qualified', textReviewCount: input.commentsRead }
      : { status: 'below_ten', textReviewCount: input.commentsRead }
  }
  return qualifies
    ? { status: 'qualified', textReviewCount: null }
    : { status: 'unknown' }
}

/** The 365 days before the selection, as far as they were read. */
export type ComparisonCoverage =
  | Readonly<{ status: 'covered'; coverage: PeriodCoverage }>
  | Readonly<{ status: 'not_covered' }>

export type ComparisonWithheldReason =
  | 'not_covered'
  | 'selected_incomplete'
  | 'selected_empty'
  | 'comparison_incomplete'
  | 'comparison_empty'

export type ComparisonSupport =
  | Readonly<{ status: 'supported' }>
  | Readonly<{ status: 'withheld'; reason: ComparisonWithheldReason }>

/** What one interactive read knows: the page, its details and its copy say the same. */
export type GuestVoiceCoverage = Readonly<{
  selected: PeriodCoverage
  comparison: ComparisonCoverage
  comparisonSupport: ComparisonSupport
  annual: AnnualEligibility
}>

function knownBreakdown(coverage: PeriodCoverage): KnownBreakdown | null {
  return coverage.breakdown.status === 'known' ? coverage.breakdown : null
}

/** No work left: a known breakdown with nothing pending (an empty period is settled). */
export function isSettled(coverage: PeriodCoverage): boolean {
  return knownBreakdown(coverage)?.pendingTextReviewCount === 0
}

/** A known breakdown with work still owed, the only state a period timer waits on. */
export function hasPendingWork(coverage: PeriodCoverage): boolean {
  return (knownBreakdown(coverage)?.pendingTextReviewCount ?? 0) > 0
}

/** At least one comment, and every comment assessed. */
export function isFullyAssessed(coverage: PeriodCoverage): boolean {
  const breakdown = knownBreakdown(coverage)
  return (
    breakdown !== null &&
    coverage.textReviewCount > 0 &&
    breakdown.analysedTextReviewCount === coverage.textReviewCount
  )
}

/** "Nothing serious" only when there is none and every selected comment was assessed. */
export function permitsAllClear(
  selected: PeriodCoverage,
  seriousReviewCount: number,
): boolean {
  return seriousReviewCount === 0 && isFullyAssessed(selected)
}

function sideGap(
  coverage: PeriodCoverage,
  side: 'selected' | 'comparison',
): ComparisonWithheldReason | null {
  if (isFullyAssessed(coverage)) return null
  return coverage.textReviewCount === 0 ? `${side}_empty` : `${side}_incomplete`
}

/**
 * A change needs both periods read whole, fully assessed and with assessed comments on
 * each side. A missing or empty baseline is never a zero to compare against.
 */
export function comparisonSupport(
  selected: PeriodCoverage,
  comparison: ComparisonCoverage,
): ComparisonSupport {
  const reason =
    comparison.status === 'not_covered'
      ? 'not_covered'
      : (sideGap(selected, 'selected') ?? sideGap(comparison.coverage, 'comparison'))
  return reason === null ? { status: 'supported' } : { status: 'withheld', reason }
}

export function guestVoiceCoverage(
  input: Readonly<{
    selected: PeriodCoverage
    comparison: PeriodCoverage | null
    annual: AnnualEligibility
  }>,
): GuestVoiceCoverage {
  const comparison: ComparisonCoverage =
    input.comparison === null
      ? { status: 'not_covered' }
      : { status: 'covered', coverage: input.comparison }
  return {
    selected: input.selected,
    comparison,
    comparisonSupport: comparisonSupport(input.selected, comparison),
    annual: input.annual,
  }
}
