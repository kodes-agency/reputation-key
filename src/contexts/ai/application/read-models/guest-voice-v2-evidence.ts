// The way into a review on the interactive Guest voice views: a direct Inbox link with
// the review's day and stars, never its words.
//
// This release has no reliable check that a whole review names nobody, so Guest voice
// shows no review text at all (decisions 2 and 17 still hold for any future verified
// quote). What is left of the guests' own words is a link: the manager opens the review
// in the Inbox, under the Inbox's own access rules.
//
// The read model here chooses, without any I/O or text, which current members of one
// exact target to try and in what order (`ExamplePlan`). The resolver beside the read
// context (`guest-voice-v2-resolve.server.ts`) then asks the Inbox which of them this
// reader may open and Review whether each is still the source that was counted, and
// keeps at most three. A sample never establishes a total: the counts come from the
// read, whatever the links turn out to be.
//
// The former quote picker still runs on the current members. Its picks are tried first,
// so a link that was available keeps its place; it never picks a review whose analysis
// flagged a person's name (read from the answer as given, so a manager setting the
// mention aside does not clear it). Every other exact member of the target, a flagged or
// reason-only one included, can fill a vacant place: a link shows no words.
import {
  REVIEW_STRENGTH_RANK_V3,
  type ReviewStrengthV3,
} from '#/shared/analysis/review-analysis-v3'
import type {
  GuestVoiceExample,
  GuestVoiceRecentReview,
} from '../../guest-voice/contracts'
import type {
  GuestVoiceMention,
  GuestVoiceReview,
  Sense,
} from '../../guest-voice/guest-voice-v2-facts.contracts'
import { senseOf, type StarValue } from '../../guest-voice/guest-voice-v2-facts.contracts'

/** At most this many direct links are shown for one target, or as recent rows. */
export const GUEST_VOICE_EXAMPLE_LIMIT = 3

/** At most this many reviews the former picker reserves for one target. */
const EVIDENCE_CANDIDATES_PER_CARD = 3

/** One exact current member of a target that may become a direct link. Never its words. */
export type ExampleCandidate = Readonly<{
  reviewId: string
  /** The Review revision and analysis sequence the member was counted at. */
  sourceRevision: number
  analysisSequence: number
  /** The Property's local day the review was left. */
  localDate: string
  rating: StarValue
  /** Its place in the target's display order, 0 first. */
  displayRank: number
}>

/**
 * The members to try for one target: the former picker's picks first, then every other
 * exact member in display order. Each review once; not capped (the resolver is).
 */
export type ExamplePlan = Readonly<{ candidates: readonly ExampleCandidate[] }>

/**
 * Where a plan's members were read: the reader's authorised source epoch and the
 * Property's calendar timezone, both from the read's scope. Server-only.
 */
export type ExampleSource = Readonly<{ sourceEpoch: number; timezone: string }>

/**
 * What the resolver found for a plan. Losing a link never changes a count; the four
 * counts say why links are missing so a caller can tell an Inbox refusal (`deniedCount`)
 * from a source that moved since the read (`movedCount`, which asks for one fresh read).
 */
export type ResolvedExamples = Readonly<{
  /** At most three distinct, confirmed links, in display order. */
  examples: readonly GuestVoiceExample[]
  /** `failed`: Review could not confirm the sources, so no day or stars are released. */
  sourceCheck: 'checked' | 'not_needed' | 'failed'
  /** Members sent to the Inbox (at most the lookup limit). */
  checkedCount: number
  /** Of those, the ones without an item this reader may open now. */
  deniedCount: number
  /** Openable members whose source is no longer the one counted: edited, moved or expired. */
  movedCount: number
  /** Members past the lookup limit, never asked about: an empty result proves nothing of them. */
  uncheckedCount: number
}>

/** No link was looked for: a topic, a refused search or nothing to try. */
export const NO_EXAMPLES: ResolvedExamples = Object.freeze({
  examples: Object.freeze([]),
  sourceCheck: 'not_needed',
  checkedCount: 0,
  deniedCount: 0,
  movedCount: 0,
  uncheckedCount: 0,
})

/** A live population row of the selected dates, for a proved small Property's recent rows. */
export type RecentExampleRow = Readonly<{
  reviewId: string
  sourceRevision: number
  analysisSequence: number
  localDate: string
  rating: StarValue
}>

// ---------------------------------------------------------------------------------------
// The former quote picker, unchanged in what it picks: it now only reserves places on the
// current members of one target, and no sentence is read for what it picks.
// ---------------------------------------------------------------------------------------

/** A review the former picker put forward, and the mention it stood for. */
export type EvidenceCandidate = Readonly<{
  reviewId: string
  mentionOrdinal: number
  /** The Property's day the review was left. */
  reviewedAt: string
  rating: StarValue
  sourceEpoch: number
  sourceRevision: number
  analysisSequence: number
}>

export function reviewNamesAPerson(review: GuestVoiceReview): boolean {
  return review.namesAPerson
}

function strengthRank(strength: ReviewStrengthV3): number {
  return REVIEW_STRENGTH_RANK_V3[strength]
}

/** The mention of the issue, in the sense, that says it most strongly. */
function strongestMention(
  review: GuestVoiceReview,
  groupId: string,
  sense: Sense,
): GuestVoiceMention | null {
  let best: GuestVoiceMention | null = null
  for (const mention of review.mentions) {
    if (mention.issueGroupId !== groupId || senseOf(mention.polarity) !== sense) continue
    if (
      best === null ||
      strengthRank(mention.strength) > strengthRank(best.strength) ||
      (strengthRank(mention.strength) === strengthRank(best.strength) &&
        mention.mentionOrdinal < best.mentionOrdinal)
    ) {
      best = mention
    }
  }
  return best
}

type Weighed = Readonly<{ candidate: EvidenceCandidate; weight: number }>

function byWeightThenRecency(left: Weighed, right: Weighed): number {
  return (
    right.weight - left.weight ||
    right.candidate.reviewedAt.localeCompare(left.candidate.reviewedAt) ||
    left.candidate.reviewId.localeCompare(right.candidate.reviewId)
  )
}

function weighedCandidates(
  reviews: readonly GuestVoiceReview[],
  groupId: string,
  sense: Sense,
  weigh: (mention: GuestVoiceMention) => number,
): readonly EvidenceCandidate[] {
  const weighed: Weighed[] = []
  for (const review of reviews) {
    if (reviewNamesAPerson(review)) continue
    const mention = strongestMention(review, groupId, sense)
    if (mention === null) continue
    weighed.push({
      weight: weigh(mention),
      candidate: {
        reviewId: review.reviewId,
        mentionOrdinal: mention.mentionOrdinal,
        reviewedAt: review.localDate,
        rating: review.rating,
        sourceEpoch: review.sourceEpoch,
        sourceRevision: review.sourceRevision,
        analysisSequence: review.analysisSequence,
      },
    })
  }
  return weighed
    .sort(byWeightThenRecency)
    .slice(0, EVIDENCE_CANDIDATES_PER_CARD)
    .map(({ candidate }) => candidate)
}

/**
 * The former picker for an issue: the reviews that say it most strongly, then the most
 * recent, at most three. A review that names a person is not among them.
 */
export function pickEvidenceCandidates(
  reviews: readonly GuestVoiceReview[],
  groupId: string,
  sense: Sense,
): readonly EvidenceCandidate[] {
  return weighedCandidates(reviews, groupId, sense, (mention) =>
    strengthRank(mention.strength),
  )
}

/** The former picker for a serious report: its reviews, most recent first. */
export function pickUrgentEvidenceCandidates(
  urgentReviews: readonly GuestVoiceReview[],
  groupId: string,
): readonly EvidenceCandidate[] {
  return weighedCandidates(urgentReviews, groupId, 'complaint', () => 0)
}

// ---------------------------------------------------------------------------------------
// Plans: the former picks first, then every other exact member in display order.
// ---------------------------------------------------------------------------------------

type Member = Omit<ExampleCandidate, 'displayRank'>

/** Each review once, where it first appears: three reservations are three reviews. */
function distinctReviews(
  reviews: readonly GuestVoiceReview[],
): readonly GuestVoiceReview[] {
  const seen = new Set<string>()
  return reviews.filter((review) => {
    if (seen.has(review.reviewId)) return false
    seen.add(review.reviewId)
    return true
  })
}

function memberOf(review: GuestVoiceReview | RecentExampleRow): Member {
  return {
    reviewId: review.reviewId,
    sourceRevision: review.sourceRevision,
    analysisSequence: review.analysisSequence,
    localDate: review.localDate,
    rating: review.rating,
  }
}

/** `ordered` is the display order; `reserved` the former picks, tried first, in order. */
function planOf(ordered: readonly Member[], reserved: readonly string[]): ExamplePlan {
  const ranked = new Map<string, ExampleCandidate>()
  for (const member of ordered) {
    if (ranked.has(member.reviewId)) continue
    ranked.set(member.reviewId, { ...member, displayRank: ranked.size })
  }
  const candidates: ExampleCandidate[] = []
  const taken = new Set<string>()
  for (const reviewId of [...reserved, ...ranked.keys()]) {
    const candidate = ranked.get(reviewId)
    if (candidate === undefined || taken.has(reviewId)) continue
    taken.add(reviewId)
    candidates.push(candidate)
  }
  return { candidates }
}

type IssueMember = Readonly<{
  review: GuestVoiceReview
  strength: number
  /** Praise of the issue from a review that also criticises the same issue. */
  mixed: boolean
}>

function criticisesIssue(review: GuestVoiceReview, issueId: string): boolean {
  return review.mentions.some(
    (mention) =>
      mention.issueGroupId === issueId && senseOf(mention.polarity) === 'complaint',
  )
}

/**
 * Strongest mention first, then the latest local day; when both tie for praise, a review
 * that praises the issue without also criticising it; then the former picker's ID rule.
 */
function byIssueDisplayOrder(left: IssueMember, right: IssueMember): number {
  return (
    right.strength - left.strength ||
    right.review.localDate.localeCompare(left.review.localDate) ||
    Number(left.mixed) - Number(right.mixed) ||
    left.review.reviewId.localeCompare(right.review.reviewId)
  )
}

/**
 * The links to try for an issue detail. `members` are the effective reviews of exactly
 * this issue and sense, after corrections, flagged ones included; criticism of another
 * issue changes nothing. The preference only orders vacant places and the display: a
 * still-available former pick keeps its place, and no count, rank or Monday decision moves.
 */
export function planIssueExamples(
  members: readonly GuestVoiceReview[],
  issueId: string,
  sense: Sense,
): ExamplePlan {
  const reviews = distinctReviews(members)
  const ranked: IssueMember[] = []
  for (const review of reviews) {
    const mention = strongestMention(review, issueId, sense)
    if (mention === null) continue
    ranked.push({
      review,
      strength: strengthRank(mention.strength),
      mixed: sense === 'praise' && criticisesIssue(review, issueId),
    })
  }
  return planOf(
    ranked.sort(byIssueDisplayOrder).map(({ review }) => memberOf(review)),
    pickEvidenceCandidates(reviews, issueId, sense).map(({ reviewId }) => reviewId),
  )
}

/**
 * The links to try for a serious report: the reviews of exactly this reason and primary
 * issue, most recent report first, then ascending ID. A reason without an issue uses its
 * own members, which the former picker never reached.
 */
export function planConcernExamples(
  members: readonly GuestVoiceReview[],
  issueId: string | null,
): ExamplePlan {
  const reviews = distinctReviews(members)
  const ordered = [...reviews].sort(
    (left, right) =>
      right.localDate.localeCompare(left.localDate) ||
      left.reviewId.localeCompare(right.reviewId),
  )
  return planOf(
    ordered.map(memberOf),
    issueId === null
      ? []
      : pickUrgentEvidenceCandidates(reviews, issueId).map(({ reviewId }) => reviewId),
  )
}

/**
 * The recent rows of a proved small Property: latest local day first, then descending
 * review ID. Ratings without a comment and reviews still waiting count as much as any:
 * a row is a link, not a quote.
 */
export function planRecentExamples(rows: readonly RecentExampleRow[]): ExamplePlan {
  const ordered = [...rows].sort(
    (left, right) =>
      right.localDate.localeCompare(left.localDate) ||
      right.reviewId.localeCompare(left.reviewId),
  )
  return planOf(ordered.map(memberOf), [])
}

/**
 * The places shown from a plan's validated members, given in plan order: the first three,
 * so a still-available former pick keeps its place and a vacancy goes to the best
 * remaining member, then in display order. A full set of three reserved links wins over
 * any newer tie; a member that was not validated takes no place.
 */
export function shownExamples<Member extends Readonly<{ displayRank: number }>>(
  validatedInPlanOrder: readonly Member[],
): readonly Member[] {
  return validatedInPlanOrder
    .slice(0, GUEST_VOICE_EXAMPLE_LIMIT)
    .sort((left, right) => left.displayRank - right.displayRank)
}

/** A small Property's recent rows: the permitted links found, with the legacy text null. */
export function recentReviewsOf(resolved: ResolvedExamples): Readonly<{
  latestReviews: readonly GuestVoiceRecentReview[]
  latestReviewCount: number
}> {
  const latestReviews = resolved.examples
    .slice(0, GUEST_VOICE_EXAMPLE_LIMIT)
    .map((example) => ({
      inboxItemId: example.inboxItemId,
      reviewedAt: example.localDate,
      rating: example.rating,
      text: null,
    }))
  return { latestReviews, latestReviewCount: latestReviews.length }
}
