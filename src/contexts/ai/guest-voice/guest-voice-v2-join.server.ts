// Where the analysis and Review meet. Review says which reviews the Property has now
// (a review Google no longer shows, or whose text has expired, is not among them); the
// analysis says what each of those says. A page counts a review only when both agree on
// it: the same review, in the same revision and analysis sequence, on the same day. So an
// analysis of a review that has since gone, or changed and awaits a new analysis, is
// never counted as though it still stood.
//
// `joinPeriod` and `joinWindows` are the Monday email's join. The interactive reads use
// `joinInteractive`, which classifies every current review once (assessed, pending,
// unavailable or unknown) and then counts any period from those classifications.
import type { AiTrendPopulationReview } from '#/contexts/reputation/public-api'
import { ratingCountsOf, type RatingCounts } from '../application/aspect-review-evidence'
import {
  classifyComment,
  coverageWithin,
  unknownComment,
  type ClassifiedReview,
  type CommentClassification,
  type CoverageUnknownReason,
  type MatchingResult,
  type PeriodCoverage,
} from '../domain/guest-voice-coverage'
import type {
  GuestVoiceFactsCandidate,
  GuestVoiceFactsRead,
  GuestVoiceInteractiveFactsRead,
  GuestVoiceUnavailableReview,
} from './ai-guest-voice-facts.port.server'
import type { GuestVoiceReview } from './guest-voice-v2-facts.contracts'

/** What Review counted for the window: every review, those with only stars included. */
export type WindowPopulation = Readonly<{
  /** How many of them gave 1, 2, 3, 4 and 5 stars. */
  stars: RatingCounts
  /** Of those, the ones with text. */
  textReviews: number
}>

export type Period = Readonly<{ startLocalDate: string; endLocalDate: string }>

export type JoinedPeriod = Readonly<{
  /** Reviews of the period with a current analysis. */
  analysed: readonly GuestVoiceReview[]
  /** What Review counted in the period: its stars, and how many have text. */
  currentPopulation: readonly AiTrendPopulationReview[]
  population: WindowPopulation
  /** Reviews with text that have no analysis yet, and so make a figure provisional. */
  awaitingAnalysis: number
}>

type VersionedReview = Readonly<{
  reviewId: string
  sourceRevision: number
  analysisSequence: number
}>

/** The key Review and the analysis agree a review's current version by. */
export function reviewVersionKey(review: VersionedReview): string {
  return `${review.reviewId}:${review.sourceRevision}:${review.analysisSequence}`
}

/** Where a review settled without an analysis meets Review's count: the sequence Review issued. */
function sequenceKey(review: Readonly<{ reviewId: string; analysisSequence: number }>) {
  return `${review.reviewId}:${review.analysisSequence}`
}

type DatedUnavailableReview = Extract<
  GuestVoiceUnavailableReview,
  { sourceRevision: number }
>

function isDated(review: GuestVoiceUnavailableReview): review is DatedUnavailableReview {
  return review.sourceRevision !== null
}

function inPeriod(localDate: string, period: Period): boolean {
  return localDate >= period.startLocalDate && localDate <= period.endLocalDate
}

export function joinPeriod(
  period: Period,
  population: readonly AiTrendPopulationReview[],
  analysed: readonly GuestVoiceReview[],
  unavailable: readonly GuestVoiceUnavailableReview[],
): JoinedPeriod {
  const here = population.filter((review) => inPeriod(review.localDate, period))
  const byVersion = new Map(here.map((review) => [reviewVersionKey(review), review]))
  const counted = analysed.filter(
    (review) => byVersion.get(reviewVersionKey(review))?.localDate === review.localDate,
  )
  const settled = new Set([
    ...counted.map(reviewVersionKey),
    ...unavailable
      .filter(isDated)
      .filter(
        (review) =>
          byVersion.get(reviewVersionKey(review))?.localDate === review.localDate,
      )
      .map(reviewVersionKey),
  ])
  // A review settled without any analysis has no revision or day of its own; Review's
  // population supplies both, and the sequence it issued is what ties the two together.
  // A newer sequence of the same review is not covered by an older settlement.
  const excluded = new Set(
    unavailable.filter((review) => !isDated(review)).map(sequenceKey),
  )
  const withText = here.filter((review) => review.hasText)
  return {
    analysed: counted,
    currentPopulation: here,
    population: { stars: ratingCountsOf(here), textReviews: withText.length },
    awaitingAnalysis: withText.filter(
      (review) =>
        !settled.has(reviewVersionKey(review)) && !excluded.has(sequenceKey(review)),
    ).length,
  }
}

/**
 * A window and the period before it, joined with Review's answer, and two answers about
 * whether the figures can still move:
 * - `windowProvisional`: some review with text in the shown window still waits for its
 *   analysis, so the window's own figures can still move;
 * - `comparisonProvisional`: the window is provisional, or some review with text in the
 *   period before it waits, so no claim of change can be made yet.
 * Reviews older than both periods do not count. History is analysed by age stage
 * (ADR 0058), so the window settles before the period before it, and older reviews last;
 * none of these figures reads them. The Property-wide count of reviews awaiting analysis
 * is deliberately not an input.
 */
export function joinWindows(
  input: Readonly<{
    window: Period
    /** The period before the window; null where a year before it is too much to read. */
    before: Period | null
    population: readonly AiTrendPopulationReview[]
    facts: Pick<GuestVoiceFactsRead, 'reviews' | 'unavailable'>
  }>,
): Readonly<{
  now: JoinedPeriod
  earlier: JoinedPeriod | null
  windowProvisional: boolean
  comparisonProvisional: boolean
}> {
  const { window, before, population, facts } = input
  const now = joinPeriod(window, population, facts.reviews, facts.unavailable)
  const earlier =
    before === null
      ? null
      : joinPeriod(before, population, facts.reviews, facts.unavailable)
  const windowProvisional = now.awaitingAnalysis > 0
  const comparisonProvisional = windowProvisional || (earlier?.awaitingAnalysis ?? 0) > 0
  return { now, earlier, windowProvisional, comparisonProvisional }
}

type ReadableFacts = Extract<GuestVoiceInteractiveFactsRead, { status: 'readable' }>

/** What the interactive join takes from a readable facts read. */
export type InteractiveJoinFacts = Pick<
  ReadableFacts,
  'reviews' | 'unavailable' | 'outcomes'
>

/** The analysis side of an interactive read: its facts, or why they cannot be counted. */
export type InteractiveFactsSource =
  | Readonly<{ status: 'readable'; facts: InteractiveJoinFacts }>
  | Readonly<{ status: 'unreadable'; reason: CoverageUnknownReason }>

/** One period of an interactive read, from reviews classified once. */
export type ClassifiedPeriod = Readonly<{
  coverage: PeriodCoverage
  /** Comments of the period with a matching ready v3 analysis, each once, in facts order. */
  analysed: readonly GuestVoiceReview[]
  /** Every live review of the period as Review counts it, those with only stars included. */
  currentPopulation: readonly AiTrendPopulationReview[]
  /** The same reviews, classified. */
  reviews: readonly ClassifiedReview[]
}>

export type InteractiveJoin = (period: Period) => ClassifiedPeriod

/** A review Review counts once, and whether its rows disagreed. */
type DistinctReview = Readonly<{ review: AiTrendPopulationReview; conflicting: boolean }>

function sameRow(a: AiTrendPopulationReview, b: AiTrendPopulationReview): boolean {
  return (
    reviewVersionKey(a) === reviewVersionKey(b) &&
    a.localDate === b.localDate &&
    a.hasText === b.hasText &&
    a.rating === b.rating &&
    a.analysisSizeEligible === b.analysisSizeEligible
  )
}

/** One entry per review; identical repeats collapse, differing ones are a contradiction. */
function distinctReviews(
  population: readonly AiTrendPopulationReview[],
): readonly DistinctReview[] {
  const byId = new Map<string, DistinctReview>()
  for (const review of population) {
    const seen = byId.get(review.reviewId)
    if (seen === undefined) byId.set(review.reviewId, { review, conflicting: false })
    else if (!sameRow(seen.review, review)) {
      byId.set(review.reviewId, { review: seen.review, conflicting: true })
    }
  }
  return [...byId.values()]
}

function indexByVersion<T extends VersionedReview>(
  rows: readonly T[],
): ReadonlyMap<string, readonly T[]> {
  const index = new Map<string, T[]>()
  for (const row of rows) {
    const key = reviewVersionKey(row)
    index.set(key, [...(index.get(key) ?? []), row])
  }
  return index
}

type FactsIndex = Readonly<{
  ready: ReadonlyMap<string, readonly GuestVoiceReview[]>
  unavailable: ReadonlyMap<string, readonly Readonly<{ localDate: string }>[]>
  outcomes: InteractiveJoinFacts['outcomes']
}>

/** The distinct days the results of one exact version were recorded on. */
function resultsOn(
  status: MatchingResult['status'],
  rows: readonly Readonly<{ localDate: string }>[],
  localDate: string,
): readonly MatchingResult[] {
  return [...new Set(rows.map((row) => row.localDate))].map((day) => ({
    status,
    sameDay: day === localDate,
  }))
}

type Classified = Readonly<{
  review: AiTrendPopulationReview
  classification: CommentClassification
  /** The ready result the review is counted by, when assessed. */
  analysed: GuestVoiceReview | null
}>

function classifyAgainstFacts(entry: DistinctReview, index: FactsIndex): Classified {
  const { review } = entry
  const key = reviewVersionKey(review)
  const ready = index.ready.get(key) ?? []
  const classification = classifyComment({
    hasText: review.hasText,
    analysisSizeEligible: review.analysisSizeEligible,
    results: [
      ...resultsOn('ready', ready, review.localDate),
      ...resultsOn('unavailable', index.unavailable.get(key) ?? [], review.localDate),
    ],
    outcome: index.outcomes.get(review.reviewId) ?? null,
    conflicting: entry.conflicting,
  })
  return {
    review,
    classification,
    analysed:
      classification.kind === 'assessed'
        ? (ready.find((fact) => fact.localDate === review.localDate) ?? null)
        : null,
  }
}

function classifyAll(
  reviews: readonly DistinctReview[],
  source: InteractiveFactsSource,
): readonly Classified[] {
  if (source.status === 'unreadable') {
    return reviews.map(({ review }) => ({
      review,
      classification: review.hasText
        ? unknownComment(source.reason)
        : { kind: 'star_only' as const },
      analysed: null,
    }))
  }
  const index: FactsIndex = {
    ready: indexByVersion(source.facts.reviews),
    unavailable: indexByVersion(source.facts.unavailable),
    outcomes: source.facts.outcomes,
  }
  return reviews.map((entry) => classifyAgainstFacts(entry, index))
}

/**
 * Classify every current review once, then count any period from those classifications.
 * A result counts only for the exact review, revision and analysis sequence Review holds
 * now, on the same local day; a settlement without a result takes the live day, and only
 * the store's outcome for the exact identity decides whether it is owed or final. A
 * review with only stars is never part of a comment count.
 */
export function joinInteractive(
  population: readonly AiTrendPopulationReview[],
  source: InteractiveFactsSource,
): InteractiveJoin {
  const classified = classifyAll(distinctReviews(population), source)
  const all: readonly ClassifiedReview[] = classified.map(
    ({ review, classification }) => ({
      reviewId: review.reviewId,
      localDate: review.localDate,
      classification,
    }),
  )
  const counted = new Set(classified.flatMap(({ analysed }) => analysed ?? []))
  const facts = source.status === 'readable' ? source.facts.reviews : []
  return (period) => {
    const here = (row: Readonly<{ localDate: string }>) => inPeriod(row.localDate, period)
    return {
      coverage: coverageWithin(all, period),
      analysed: facts.filter((fact) => counted.has(fact) && here(fact)),
      currentPopulation: classified.map(({ review }) => review).filter(here),
      reviews: all.filter(here),
    }
  }
}

/**
 * The comments of every period an interactive read will join, as the facts read takes
 * them: one identity per review, with only stars left out. A review whose rows disagree is
 * left out too; it is a contradiction whatever the store says.
 */
export function interactiveFactsCandidates(
  population: readonly AiTrendPopulationReview[],
  periods: readonly Period[],
): readonly GuestVoiceFactsCandidate[] {
  return distinctReviews(population)
    .filter(
      ({ review, conflicting }) =>
        review.hasText &&
        !conflicting &&
        periods.some((period) => inPeriod(review.localDate, period)),
    )
    .map(({ review }) => ({
      reviewId: review.reviewId,
      sourceRevision: review.sourceRevision,
      analysisSequence: review.analysisSequence,
    }))
}
