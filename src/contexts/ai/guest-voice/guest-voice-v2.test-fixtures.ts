// Guest voice model inputs for read-model tests. Every count is derived from versioned
// reviews: a period is incomplete only because some of its comments are genuinely still
// owed or finally excluded, never because a total says so. A total no review backs fails.
import { reviewId } from '#/shared/domain/ids'
import { ratingCountsOf } from '../application/aspect-review-evidence'
import type { GuestVoiceBuildInput } from '../application/read-models/guest-voice-v2-build'
import type { AnnualEligibility } from '../domain/guest-voice-coverage'
import type {
  GuestVoiceCandidateOutcome,
  GuestVoiceDatedUnavailableReview,
} from './ai-guest-voice-facts.port.server'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceMention,
  GuestVoiceReview,
  StarValue,
} from './guest-voice-v2-facts.contracts'
import { reviewVersionKey } from './guest-voice-v2-join.server'
import type { SelectedPopulation } from './guest-voice-v2-population.server'
import { addDays } from './local-date.contracts'
import {
  buildInteractiveGuestVoicePeriod,
  interactiveWindows,
  type GuestVoiceInteractivePeriod,
  type InteractivePeriodFacts,
} from './period.server'

export const ISSUE = 'a0000000-0000-4000-8000-000000000001'
export const OTHER = 'a0000000-0000-4000-8000-000000000002'
export const group: GuestVoiceIssueGroup = {
  id: ISSUE,
  topic: 'cleanliness',
  canonicalThing: 'room',
  displayName: null,
  hidden: false,
}
export const groups = new Map([
  [ISSUE, group],
  [OTHER, { ...group, id: OTHER }],
])
export const mention = (over: Partial<GuestVoiceMention> = {}): GuestVoiceMention => ({
  mentionOrdinal: 0,
  topic: 'cleanliness',
  polarity: 'negative',
  strength: 'clear',
  thing: 'room',
  cause: 'musty smell',
  issueGroupId: ISSUE,
  namesPerson: null,
  ...over,
})
export const review = (
  n: number,
  over: Partial<GuestVoiceReview> = {},
): GuestVoiceReview => ({
  reviewId: `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  sourceEpoch: 1,
  sourceRevision: 1,
  analysisSequence: n,
  localDate: '2026-10-15',
  rating: 2,
  urgentReason: null,
  namesAPerson: false,
  mentions: [mention()],
  ...over,
})
/** Review's rows for these reviews, as the weekly read counts them: comments. */
export function population(reviews: readonly GuestVoiceReview[]) {
  return reviews.map((r) => ({
    reviewId: reviewId(r.reviewId),
    sourceRevision: r.sourceRevision,
    analysisSequence: r.analysisSequence,
    localDate: r.localDate,
    rating: r.rating,
    hasText: true,
  }))
}

/** Fails a build input whose totals no review backs: an impossible fixture. */
function assertConsistent(build: GuestVoiceBuildInput): GuestVoiceBuildInput {
  const live = new Set(build.currentPopulation.map(reviewVersionKey))
  const missing = build.current.filter((fact) => !live.has(reviewVersionKey(fact)))
  if (missing.length > 0)
    throw new Error(`fixture: ${missing.length} assessed review(s) Review never counted`)
  const comments = build.currentPopulation.filter((row) => row.hasText).length
  if (build.population.textReviews !== comments)
    throw new Error(
      `fixture: ${build.population.textReviews} comments claimed, ${comments} counted`,
    )
  if (build.windowProvisional && comments === build.current.length)
    throw new Error('fixture: a provisional window needs a comment still owed')
  return build
}

export function input(
  current: readonly GuestVoiceReview[],
  over: Partial<GuestVoiceBuildInput> = {},
): GuestVoiceBuildInput {
  const currentPopulation = over.currentPopulation ?? population(current)
  return assertConsistent({
    propertyId: 'property',
    window: '90d',
    startLocalDate: '2026-08-02',
    endLocalDate: '2026-10-30',
    windowProvisional: false,
    comparisonProvisional: false,
    current,
    baseline: [],
    currentPopulation,
    population: {
      textReviews: currentPopulation.filter((row) => row.hasText).length,
      stars: ratingCountsOf(currentPopulation),
    },
    groups,
    ...over,
  })
}

// ─── Interactive periods: Review's population and the facts read, joined for real ────

/** The selection `input()` draws: 90 days ending 2026-10-30. */
export const SELECTED = {
  startLocalDate: '2026-08-02',
  endLocalDate: '2026-10-30',
} as const
/** The 365 days before it. */
export const COMPARISON = {
  startLocalDate: addDays(SELECTED.startLocalDate, -365),
  endLocalDate: addDays(SELECTED.startLocalDate, -1),
} as const
const YEAR_START = addDays(SELECTED.endLocalDate, -364)

/** A rating without a comment. */
export type StarOnly = Readonly<{ n: number; localDate: string; rating?: StarValue }>

export type InteractiveSpec = Readonly<{
  /** Comments with a ready v3 result (selected or comparison dates alike). */
  assessed?: readonly GuestVoiceReview[]
  /** Comments still owed under the current authorization. */
  pending?: readonly GuestVoiceReview[]
  /** Comments with a final unavailable result. */
  excluded?: readonly GuestVoiceReview[]
  /** Comments whose settlement the store cannot prove. */
  unknown?: readonly GuestVoiceReview[]
  starOnly?: readonly StarOnly[]
  /** Whether the snapshot holds the 365 days before the selection (default yes). */
  comparisonCovered?: boolean
  /** Only `unknown` may replace the annual count the rows prove. */
  annual?: Extract<AnnualEligibility, { status: 'unknown' }>
  groups?: readonly GuestVoiceIssueGroup[]
}>

/** Review's interactive rows: each with its size decision stated, within the limits. */
function sized(reviews: readonly GuestVoiceReview[]) {
  return population(reviews).map((row) => ({ ...row, analysisSizeEligible: true }))
}

function starOnlyRow(star: StarOnly) {
  return {
    ...sized([review(star.n, { localDate: star.localDate })])[0]!,
    hasText: false,
    rating: star.rating ?? (4 as StarValue),
  }
}

/** Review's snapshot of the spec: every comment and rating once, versioned. */
export function interactivePopulation(spec: InteractiveSpec = {}): SelectedPopulation {
  const comments = [
    ...(spec.assessed ?? []),
    ...(spec.pending ?? []),
    ...(spec.excluded ?? []),
    ...(spec.unknown ?? []),
  ]
  const ids = comments.map((fact) => fact.reviewId)
  if (new Set(ids).size !== ids.length)
    throw new Error('fixture: one review in two settlements')
  const reviews = [...sized(comments), ...(spec.starOnly ?? []).map(starOnlyRow)]
  const covered = spec.comparisonCovered ?? true
  const commentsInYear = reviews.filter(
    (row) => row.hasText && row.localDate >= YEAR_START,
  ).length
  return {
    status: 'selected',
    window: '90d',
    selected: SELECTED,
    eligibilityYear: { startLocalDate: YEAR_START, endLocalDate: SELECTED.endLocalDate },
    comparison: covered ? COMPARISON : null,
    annual:
      spec.annual ??
      (commentsInYear >= 10
        ? { status: 'qualified', textReviewCount: commentsInYear }
        : { status: 'below_ten', textReviewCount: commentsInYear }),
    coveredStartLocalDate: covered ? COMPARISON.startLocalDate : YEAR_START,
    reviews,
  }
}

function dated(fact: GuestVoiceReview): GuestVoiceDatedUnavailableReview {
  return {
    reviewId: fact.reviewId,
    sourceRevision: fact.sourceRevision,
    analysisSequence: fact.analysisSequence,
    localDate: fact.localDate,
  }
}

/** The locked facts read of the spec: results, exclusions and each comment's settlement. */
export function interactiveFacts(spec: InteractiveSpec = {}): InteractivePeriodFacts {
  const settled = (
    reviews: readonly GuestVoiceReview[] | undefined,
    outcome: GuestVoiceCandidateOutcome,
  ) => (reviews ?? []).map((fact) => [fact.reviewId, outcome] as const)
  return {
    status: 'readable',
    reviews: spec.assessed ?? [],
    unavailable: (spec.excluded ?? []).map(dated),
    groups: [...(spec.groups ?? [...groups.values()])],
    outcomes: new Map([
      ...settled(spec.assessed, 'recorded'),
      ...settled(spec.excluded, 'recorded'),
      ...settled(spec.pending, 'pending'),
      ...settled(spec.unknown, 'unknown'),
    ]),
  }
}

/** One interactive read of the spec, joined and counted as the server does. */
export function interactivePeriod(
  spec: InteractiveSpec = {},
  options: Readonly<{ withHistory?: boolean }> = {},
): GuestVoiceInteractivePeriod {
  const selected = interactivePopulation(spec)
  return buildInteractiveGuestVoicePeriod({
    propertyId: 'property',
    population: selected,
    windows: interactiveWindows(selected, options),
    facts: interactiveFacts(spec),
  })
}
