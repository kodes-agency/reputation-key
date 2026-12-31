// One open detail of the interactive Guest voice views: an issue, a serious report or a
// topic, worked out from the same read as the page. The page's claims context gives the
// titles, cause rows, counts and concern labels, so a card and its detail cannot
// disagree; the period's classified windows give each month its live comments and its
// breakdown. Every field is built explicitly from allowed values: no review text, no
// review ID and no source-derived words reach the result. Links are not here: the draft
// says which members to try, and delivery resolves them for the reader
// (`guest-voice-v2-resolve.server.ts`, then `withDetailExamples`).
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceConcernDetail,
  type GuestVoiceConcernSummary,
  type GuestVoiceCoverage,
  type GuestVoiceDetailEvidence,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceInboxSearch,
  type GuestVoiceIssueDetail,
  type GuestVoiceSupportMonth,
  type GuestVoiceTopicDetail,
} from '../../guest-voice/contracts'
import type { ClassifiedHistory, ClassifiedWindow } from '../../guest-voice/period.server'
import { automaticIssueName } from '../../guest-voice/guest-voice-labels.contracts'
import type {
  GuestVoiceReview,
  Sense,
} from '../../guest-voice/guest-voice-v2-facts.contracts'
import {
  guestVoiceClaimsContext,
  type GuestVoiceBuildInput,
  type GuestVoiceClaimsContext,
} from './guest-voice-v2-build'
import {
  concernIssueName,
  concernSummary,
  type ConcernGroup,
} from './guest-voice-v2-concerns'
import {
  GUEST_VOICE_EXAMPLE_LIMIT,
  planConcernExamples,
  planIssueExamples,
  planRecentExamples,
  type ExamplePlan,
  type ExampleSource,
  type ResolvedExamples,
} from './guest-voice-v2-evidence'
import { lastMentionedLocalDate } from './guest-voice-v2-recency'
import {
  everyTopicRows,
  issueCauseRows,
  statisticsOfIssue,
  topicIssueRows,
} from './guest-voice-v2-sections'
import { issueSenseKey, tallyIssues } from './guest-voice-v2-tally'

type ReadyDetail = Extract<GuestVoiceDetailResult, { status: 'ready' }>

/** The read's interactive period; the period builder's `GuestVoiceInteractivePeriod` is one. */
export type GuestVoiceDetailPeriod = Readonly<{
  build: GuestVoiceBuildInput
  coverage: GuestVoiceCoverage
  /** The selected dates, classified: a serious report's months and members. */
  selected: ClassifiedWindow
  /** An issue's history, classified; null reads the selected window alone. */
  history: ClassifiedHistory | null
}>

export type GuestVoiceDetailBuildInput = Readonly<{
  period: GuestVoiceDetailPeriod
  target: GuestVoiceDetailTarget
  openReports?: ReadonlySet<string>
  /** The reader's Inbox search decision when the read began. */
  inboxSearch: GuestVoiceInboxSearch
  /** Where the read's members were counted, for resolving their links. */
  source: ExampleSource
}>

/** A ready detail without links yet, and the members to try for them. */
export type GuestVoiceDetailDraft = Readonly<{
  read: ReadyDetail
  /** The complete, distinct members for an Inbox read. Null for a refused reader. */
  members: ExamplePlan | null
  /** Topics have no preview rows. */
  examples: ExamplePlan | null
  source: ExampleSource
}>

type Shared = Readonly<{
  input: GuestVoiceDetailBuildInput
  context: GuestVoiceClaimsContext
  searchPermitted: boolean
}>

function mean(reviews: readonly GuestVoiceReview[]): number | null {
  return reviews.length === 0
    ? null
    : reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length
}

/** A serious-report group exactly as the page names it. */
function summaryOf(
  context: GuestVoiceClaimsContext,
  concern: ConcernGroup,
): GuestVoiceConcernSummary | null {
  const title = context.concernTitles.get(concern.item.key)
  return title === undefined
    ? null
    : concernSummary(concern, title, concernIssueName(context, concern.item))
}

/** The serious reports, in the page's order, that share a review with `reviews`. */
function linkedConcerns(
  context: GuestVoiceClaimsContext,
  reviews: readonly GuestVoiceReview[],
): readonly GuestVoiceConcernSummary[] {
  const ids = new Set(reviews.map((review) => review.reviewId))
  return context.concerns.flatMap((concern) => {
    if (!concern.reviews.some((review) => ids.has(review.reviewId))) return []
    const summary = summaryOf(context, concern)
    return summary === null ? [] : [summary]
  })
}

/**
 * Each clipped month of a classified window: its own live comments and breakdown, and
 * the distinct reviews supporting the exact target in it. Support counts only members
 * the window classified as assessed on that day, so it never exceeds the month's
 * assessed comments, and it is never taken from another window's membership.
 */
function supportMonths(
  window: ClassifiedWindow,
  members: readonly GuestVoiceReview[],
): readonly GuestVoiceSupportMonth[] {
  const assessed = new Set(
    window.reviews.flatMap((review) =>
      review.classification.kind === 'assessed'
        ? [`${review.reviewId}@${review.localDate}`]
        : [],
    ),
  )
  const supporting = [
    ...new Map(members.map((review) => [review.reviewId, review])).values(),
  ].filter((review) => assessed.has(`${review.reviewId}@${review.localDate}`))
  return window.months.map((month) => ({
    month: month.month,
    startLocalDate: month.startLocalDate,
    endLocalDate: month.endLocalDate,
    partialStart: month.partialStart,
    partialEnd: month.partialEnd,
    reviewCount: supporting.filter(
      (review) =>
        review.localDate >= month.startLocalDate &&
        review.localDate <= month.endLocalDate,
    ).length,
    coverage: month.coverage,
  }))
}

/** The broader Inbox search for the selected dates, ready for links; or nothing at all. */
function evidenceOf(
  shared: Shared,
  issueId: string | null,
  sense: Sense | null,
): GuestVoiceDetailEvidence {
  if (!shared.searchPermitted) return { access: 'refused' }
  const { build } = shared.input.period
  return {
    access: 'permitted',
    examples: [],
    search: {
      startLocalDate: build.startLocalDate,
      endLocalDate: build.endLocalDate,
      issueId,
      sense,
    },
  }
}

function readyDraft(
  shared: Shared,
  drawer: ReadyDetail['drawer'],
  examples: ExamplePlan | null,
  members = examples,
): GuestVoiceDetailDraft {
  return {
    read: { contract: GUEST_VOICE_CONTRACT, status: 'ready', drawer },
    examples: shared.searchPermitted ? examples : null,
    members: shared.searchPermitted ? members : null,
    source: shared.input.source,
  }
}

/** An issue's history: its window when read, the selected window alone otherwise. */
function issueHistory(period: GuestVoiceDetailPeriod): Readonly<{
  window: ClassifiedWindow
  span: GuestVoiceIssueDetail['historyCoverage']
}> {
  return period.history === null
    ? { window: period.selected, span: 'window_only' }
    : { window: period.history, span: period.history.span }
}

function buildIssueDetail(
  shared: Shared,
  target: Extract<GuestVoiceDetailTarget, { kind: 'issue' }>,
): GuestVoiceDetailDraft | null {
  const { input, context } = shared
  const { build, coverage } = input.period
  const key = issueSenseKey(target.issueId, target.sense)
  const group = build.groups.get(target.issueId)
  const tally = context.counted.issues.get(key)
  const label = context.issueLabels.get(key)
  if (group === undefined || tally === undefined || label === undefined) return null
  const members = new Set(tally.reviews.map((review) => review.reviewId))
  const others = build.current.filter((review) => !members.has(review.reviewId))
  const history = issueHistory(input.period)
  const drawer: GuestVoiceIssueDetail = {
    kind: 'issue',
    issueId: group.id,
    sense: target.sense,
    topic: group.topic,
    title: { text: label.title.text, source: label.title.source },
    definition: automaticIssueName(group.topic, group.canonicalThing),
    hidden: group.hidden,
    coverage,
    lastMentionedLocalDate: lastMentionedLocalDate(tally.reviews) ?? build.endLocalDate,
    statistics: statisticsOfIssue(context.sections, context.counted, tally),
    commentComparison: {
      population: 'current_analysed_comments',
      mentionedCount: tally.reviews.length,
      otherCount: others.length,
      mentionedAverage: mean(tally.reviews),
      othersAverage: mean(others),
    },
    // Every row, so the card's first rows are this list's first rows.
    causeRows: issueCauseRows(context, group.id, target.sense, group.topic, Infinity),
    linkedConcerns: linkedConcerns(context, tally.reviews),
    historyCoverage: history.span,
    // The history's own members under the page's counting rule, month by month.
    twelveMonthSeries: supportMonths(
      history.window,
      tallyIssues(history.window.analysed).get(key)?.reviews ?? [],
    ),
    evidence: evidenceOf(shared, group.id, target.sense),
    liveEvidence: [],
  }
  return readyDraft(
    shared,
    drawer,
    planIssueExamples(tally.reviews, group.id, target.sense),
  )
}

function buildConcernDetail(
  shared: Shared,
  target: Extract<GuestVoiceDetailTarget, { kind: 'concern' }>,
): GuestVoiceDetailDraft | null {
  const { input, context } = shared
  // Every group of the period opens, the eleventh and a reason without an issue as much
  // as the first; its own members alone give the dates, counts and months.
  const concern = context.concerns.find(
    (group) =>
      group.item.issueId === target.issueId && group.item.urgentReason === target.reason,
  )
  const summary = concern === undefined ? null : summaryOf(context, concern)
  if (concern === undefined || summary === null) return null
  const reviews = target.openOnly
    ? concern.reviews.filter((r) => input.openReports?.has(r.reviewId))
    : concern.reviews
  if (reviews.length === 0) return null
  const drawer: GuestVoiceConcernDetail = {
    kind: 'concern',
    target,
    title: summary.title,
    issueName: summary.issueName,
    topic: summary.topic,
    reviewCount: reviews.length,
    lastReportedLocalDate:
      lastMentionedLocalDate(reviews) ?? summary.lastReportedLocalDate,
    coverage: input.period.coverage,
    monthlySeries: supportMonths(input.period.selected, reviews),
    evidence: evidenceOf(
      shared,
      target.issueId,
      target.issueId === null ? null : 'complaint',
    ),
    liveEvidence: [],
  }
  return readyDraft(shared, drawer, planConcernExamples(reviews, target.issueId))
}

function buildTopicDetail(
  shared: Shared,
  target: Extract<GuestVoiceDetailTarget, { kind: 'topic' }>,
): GuestVoiceDetailDraft | null {
  const { input, context } = shared
  const row = everyTopicRows(context.sections).find(
    (entry) => entry.topic === target.topic,
  )
  if (row === undefined) return null
  const mentioning = input.period.build.current.filter((review) =>
    review.mentions.some((mention) => mention.topic === target.topic),
  )
  const { assessment } = row
  const drawer: GuestVoiceTopicDetail = {
    kind: 'topic',
    topic: target.topic,
    assessment: {
      status: assessment.status,
      mentionedReviewCount: assessment.mentionedReviewCount,
      happyReviewCount: assessment.happyReviewCount,
      mixedReviewCount: assessment.mixedReviewCount,
      unhappyReviewCount: assessment.unhappyReviewCount,
      neutralOnlyReviewCount: assessment.neutralOnlyReviewCount,
      happyShare: assessment.happyShare,
    },
    coverage: input.period.coverage,
    likedCauses: topicIssueRows(context, target.topic, 'praise'),
    dislikedCauses: topicIssueRows(context, target.topic, 'complaint'),
    linkedConcerns: linkedConcerns(context, mentioning),
  }
  return readyDraft(shared, drawer, null, planRecentExamples(mentioning))
}

/**
 * Whether the page draws patterns for this coverage: comments assessed in a known
 * breakdown, and a year that qualifies. An issue or topic opens only then.
 */
function showsPatterns(coverage: GuestVoiceCoverage): boolean {
  const { breakdown } = coverage.selected
  return (
    coverage.annual.status === 'qualified' &&
    breakdown.status === 'known' &&
    breakdown.analysedTextReviewCount > 0
  )
}

/**
 * The detail of one exact target, or null when the target is not in this read. An issue
 * or topic bookmark follows the page's own decision to show patterns (the same annual
 * rule); a serious report opens at any volume, by its exact reason and its issue or none.
 * Content-free: links come at delivery.
 */
export function buildGuestVoiceDetail(
  input: GuestVoiceDetailBuildInput,
): GuestVoiceDetailDraft | null {
  const { target } = input
  if (target.kind !== 'concern' && !showsPatterns(input.period.coverage)) return null
  const shared: Shared = {
    input,
    context: guestVoiceClaimsContext(input.period),
    searchPermitted: input.inboxSearch === 'permitted',
  }
  switch (target.kind) {
    case 'topic':
      return buildTopicDetail(shared, target)
    case 'concern':
      return buildConcernDetail(shared, target)
    case 'issue':
      return buildIssueDetail(shared, target)
  }
}

/**
 * The detail with its links: at most three confirmed examples beside the broader search,
 * or neither when the reader's Inbox search is refused now or was when the draft was
 * made. A topic has no links. No count depends on what was found.
 */
export function withDetailExamples(
  draft: GuestVoiceDetailDraft,
  resolved: ResolvedExamples,
  inboxSearch: GuestVoiceInboxSearch,
): ReadyDetail {
  const { drawer } = draft.read
  if (drawer.kind === 'topic') return draft.read
  const evidence: GuestVoiceDetailEvidence =
    drawer.evidence.access === 'refused' || inboxSearch !== 'permitted'
      ? { access: 'refused' }
      : {
          access: 'permitted',
          examples: resolved.examples
            .slice(0, GUEST_VOICE_EXAMPLE_LIMIT)
            .map((example) => ({
              inboxItemId: example.inboxItemId,
              localDate: example.localDate,
              rating: example.rating,
            })),
          search: drawer.evidence.search,
        }
  return {
    contract: GUEST_VOICE_CONTRACT,
    status: 'ready',
    drawer: { ...drawer, evidence },
  }
}
