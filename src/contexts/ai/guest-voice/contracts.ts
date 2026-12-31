// Transient Guest voice display contracts; recorded analysis versions remain independent.
// The weekly (Monday) reader keeps the `GuestVoiceV2*` read below; the interactive views
// (Overview, Guest Voice and its details) speak only the `coverage-v1` contract at the end.
import type {
  ReviewUrgentReasonV3,
  ReviewUrgentReasonV3 as UrgentReasonV3,
} from '#/shared/analysis/review-analysis-v3'
import type { ReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'
import { aiKeys } from '#/shared/queries/query-keys'
import type { GuestVoiceTopicStatus } from '../domain/guest-voice-topic-status'
import type { GUEST_VOICE_STATISTICS_VERSION } from '../domain/guest-voice-statistics'
import type {
  AnnualEligibility,
  ComparisonCoverage,
  CoverageBreakdown,
  CoverageUnknownReason,
  GuestVoiceDates,
  GuestVoiceCoverage,
  PeriodCoverage,
} from '../domain/guest-voice-coverage'
import type { GuestVoiceDisplayLabel } from './guest-voice-labels.contracts'
import type { StarValue } from './guest-voice-v2-facts.contracts'
export type { GuestVoiceTopicStatus } from '../domain/guest-voice-topic-status'
export type { GuestVoiceDisplayLabel } from './guest-voice-labels.contracts'
export type {
  AnnualEligibility,
  ComparisonCoverage,
  ComparisonSupport,
  ComparisonWithheldReason,
  CoverageBreakdown,
  CoverageUnknownReason,
  GuestVoiceDates,
  GuestVoiceCoverage,
  PeriodCoverage,
} from '../domain/guest-voice-coverage'

/** The windows the statistics engine chooses between. */
export type Window = '30d' | '90d' | '180d' | '365d'
export type Change = 'rising' | 'falling' | 'steady' | 'unknown'
export type EvidenceLevel = 'not_enough' | 'early' | 'likely'

/** What is known of one issue (or one topic) over the window, worked out by the engine. */
export type IssueStatistics = Readonly<{
  /** Reviews with text that name it. */
  reviewCount: number
  /** Reviews with text in the window: the "of 128" in "19 of 128". */
  textReviewCount: number
  /** Every review in the window, those with only stars included. */
  allReviewCount: number
  /** "19 of 128" (`shareText`). */
  shareText: string
  /** Null under 20 reviews with text: counts first, percentages only above that. */
  sharePercent: number | null
  /** Average stars of the reviews that name it, and of every other review. */
  mentionedAverage: number | null
  othersAverage: number | null
  gap: number | null
  /** "Worth up to": share of every review x the gap, to the nearest 0.05 stars. */
  upTo: number | null
  change: Change
  evidenceLevel: EvidenceLevel
}>

/**
 * One quote, read live: the text and where, in it, the cited sentences are. A review whose
 * original analysis names a person anywhere is never one: the read leaves it out, so
 * nothing here can be asked to hide a name.
 */
export type LiveEvidence = Readonly<{
  inboxItemId: string
  /** A day (`2026-10-18`) or an instant; the page prints the day. */
  reviewedAt: string
  rating: 1 | 2 | 3 | 4 | 5
  text: string
  /** Character offsets into `text`, one range per cited sentence. */
  sentenceRanges: readonly Readonly<{ start: number; end: number }>[]
}> // response-only; never persisted in AI storage

export type GuestVoiceBasis = Readonly<{
  textReviewCount: number
  starOnlyCount: number
  analysedTextReviewCount: number
}>
export type GuestVoiceWindowContext = Readonly<{
  window: Window
  startLocalDate: string
  endLocalDate: string
  dataThroughLocalDate: string
  windowProvisional: boolean
  comparisonProvisional: boolean
  basis: GuestVoiceBasis
}>
export type UrgentConcernItem = Readonly<{
  key: string
  issueId: string | null
  topic: ReviewTopicV3 | null
  title: string
  urgentReason: ReviewUrgentReasonV3
  reviewCount: number
  lastReportedLocalDate: string
}>
export type GuestVoiceSeriousConcerns = Readonly<{
  items: readonly UrgentConcernItem[]
  groupCount: number
  reviewCount: number
  remainingGroupCount: number
  remainingReviewCount: number
  coverage: 'complete' | 'provisional'
}>
export type RatingTrendPeriod = Readonly<{
  startLocalDate: string
  endLocalDate: string
  reviewCount: number
  averageStars: number | null
  happyReviewCount: number
}>
export type GuestVoiceRatingMonth = RatingTrendPeriod &
  Readonly<{
    month: string
    partialStart: boolean
    partialEnd: boolean
  }>
export type GuestVoiceRatingTrend = Readonly<{
  methodVersion: 'guest-voice-rating-trend-v1'
  population: 'current_reviews_with_text'
  months: readonly GuestVoiceRatingMonth[]
  before: RatingTrendPeriod
  recent: RatingTrendPeriod
  verdict: 'improving' | 'steady' | 'slipping' | 'not_enough'
  reason: 'assessed' | 'too_few_reviews' | 'analysis_incomplete'
}>
export type GuestVoiceTopicAssessment = Readonly<{
  status: GuestVoiceTopicStatus
  mentionedReviewCount: number
  happyReviewCount: number
  mixedReviewCount: number
  unhappyReviewCount: number
  neutralOnlyReviewCount: number
  happyShare: number | null
}>
export type GuestVoiceDetailTarget =
  | Readonly<{ kind: 'issue'; issueId: string; sense: 'complaint' | 'praise' }>
  | Readonly<{
      kind: 'concern'
      issueId: string | null
      reason: ReviewUrgentReasonV3
      openOnly?: true
    }>
  | Readonly<{ kind: 'topic'; topic: ReviewTopicV3 }>

/** Scope for the existing issue/polarity/day or urgent Inbox search. No review-id filter. */
export type GuestVoiceMatchingReviewScope = Readonly<{
  startLocalDate: string
  endLocalDate: string
  issueId: string | null
  sense: 'complaint' | 'praise' | null
}>
export type GuestVoiceHistoryMonth = Readonly<{
  month: string
  reviewCount: number
  textReviews: number
  startLocalDate: string
  endLocalDate: string
  partialStart: boolean
  partialEnd: boolean
}>
export type GuestVoiceCauseRow = Readonly<{
  issueId: string | null
  cause: string | null
  title: string
  reviewCount: number
}>
export type GuestVoiceConcernDrawer = Readonly<{
  kind: 'concern'
  target: Extract<GuestVoiceDetailTarget, { kind: 'concern' }>
  title: string
  reason: ReviewUrgentReasonV3
  reviewCount: number
  lastReportedLocalDate: string
  context: GuestVoiceWindowContext
  liveEvidence: readonly LiveEvidence[]
  monthlySeries: readonly GuestVoiceHistoryMonth[]
  matchingReviews: GuestVoiceMatchingReviewScope
}>
export type GuestVoiceTopicDrawer = Readonly<{
  kind: 'topic'
  topic: ReviewTopicV3
  assessment: GuestVoiceTopicAssessment
  context: GuestVoiceWindowContext
  likedCauses: readonly GuestVoiceCauseRow[]
  dislikedCauses: readonly GuestVoiceCauseRow[]
  linkedConcerns: readonly UrgentConcernItem[]
}>
export type GuestVoiceDetailRead =
  | Readonly<{
      status: 'ready'
      drawer: IssueDrawer | GuestVoiceConcernDrawer | GuestVoiceTopicDrawer
    }>
  | Readonly<{ status: 'not_found' | 'disabled' | 'preparing' | 'refresh_required' }>

export type IssueDrawer = Readonly<{
  kind: 'issue'
  sense: 'complaint' | 'praise'
  context: GuestVoiceWindowContext
  lastMentionedLocalDate: string
  commentComparison: Readonly<{
    population: 'current_analysed_comments'
    mentionedCount: number
    otherCount: number
    mentionedAverage: number | null
    othersAverage: number | null
  }>
  linkedConcerns: readonly UrgentConcernItem[]
  matchingReviews: GuestVoiceMatchingReviewScope
  historyCoverage: 'twelve_months' | 'window_only'
  issueId: string
  title: string
  topic: ReviewTopicV3
  definition: string
  hidden: boolean
  statistics: IssueStatistics
  /** Available history, oldest first; window-only when a bounded read cannot cover twelve months. */
  twelveMonthSeries: readonly (GuestVoiceHistoryMonth &
    Readonly<{ complaintReviews: number }>)[]
  causes: readonly Readonly<{ cause: string; reviewCount: number }>[]
  liveEvidence: readonly LiveEvidence[]
}>

export type InShortLine = Readonly<{
  kind: 'fix_first' | 'protect' | 'change'
  text: string
  issueId: string | null
  topic: ReviewTopicV3
}>

export type FixFirstItem = Readonly<{
  answerName: string
  lastMentionedLocalDate: string
  issueId: string
  title: string
  topic: ReviewTopicV3
  causes: readonly string[]
  urgentReason: UrgentReasonV3 | null
  statistics: IssueStatistics
  /**
   * One live quote, the evidence underlined, for the card. The contract keeps
   * the page content-free and reads quotes only for the drawer; the agreed design puts
   * one on each card ("in guests' own words"). Null or absent: the card has none, as
   * for a review that names a person or whose text has gone.
   */
  quote?: LiveEvidence | null
}>

export type GuestsLoveItem = Readonly<{
  answerName: string
  lastMentionedLocalDate: string
  issueId: string
  title: string
  topic: ReviewTopicV3
  statistics: IssueStatistics
  /** As `FixFirstItem.quote`. */
  quote?: LiveEvidence | null
}>

export type StaffPraiseLine = Readonly<{
  reviewCount: number
  inboxHref: string
}> | null

export type WatchItem = Readonly<{
  answerName: string
  lastMentionedLocalDate: string
  issueId: string
  title: string
  topic: ReviewTopicV3
  reviewCount: 1 | 2
}>

export type ChangedItem = Readonly<{
  answerName: string
  lastMentionedLocalDate: string
  issueId: string
  title: string
  topic: ReviewTopicV3
  change: Exclude<Change, 'steady' | 'unknown'>
  evidenceLevel: 'likely'
  statistics: IssueStatistics
  /**
   * Whether the reviews that moved praise it or complain about it: a rise is
   * good news for praise and bad news for a complaint, and the page says which.
   */
  polarity: 'complaint' | 'praise'
}>

export type TopicRow = Readonly<{
  assessment: GuestVoiceTopicAssessment
  topic: ReviewTopicV3
  praiseReviews: number
  complaintReviews: number
  neutralReviews: number
  statistics: IssueStatistics
}>

export type GuestVoiceV2Ready = Readonly<{
  status: 'ready'
  readModelVersion: 'guest-voice-read-v2'
  checkInVersion: 'guest-voice-check-in-v1'
  /** The engine that worked the figures out (`GUEST_VOICE_STATISTICS_VERSION`). */
  statisticsVersion: typeof GUEST_VOICE_STATISTICS_VERSION
  window: Window
  startLocalDate: string
  endLocalDate: string
  dataThroughLocalDate: string
  windowProvisional: boolean
  comparisonProvisional: boolean
  /**
   * What the window holds, so the page can name it: "Last 90 days, chosen because
   * it holds 128 reviews with text". The statistics carry these per issue, and a page with
   * no issue at all still has to say them.
   */
  basis: GuestVoiceBasis
  ratingTrend: GuestVoiceRatingTrend
  seriousConcerns: GuestVoiceSeriousConcerns
  sectionTotals: Readonly<{ fixFirst: number; guestsLove: number; watch: number }>
  remainingCounts: Readonly<{ fixFirst: number; guestsLove: number; watch: number }>
  inShort: readonly InShortLine[]
  urgent: readonly FixFirstItem[]
  /**
   * Urgent reviews in the window that no card above stands for: the analysis
   * found the risk but no problem to put under an issue, or there are more than the page
   * has room for. They are on the page as a count and in the Inbox, never dropped;
   * absent when there are none.
   */
  urgentOtherCount?: number
  fixFirst: readonly FixFirstItem[]
  guestsLove: readonly GuestsLoveItem[]
  staffPraise: StaffPraiseLine
  watch: readonly WatchItem[]
  whatChanged: readonly ChangedItem[]
  everyTopic: readonly TopicRow[]
}>

/**
 * A recent review, for a property too young to show patterns. `text` is null when
 * the review names a person or has changed or gone: the row then has its stars, its day
 * and the way to the Inbox.
 */
export type LatestReview = Readonly<{
  inboxItemId: string
  reviewedAt: string
  rating: 1 | 2 | 3 | 4 | 5
  text: string | null
}>

/**
 * Under about 10 reviews with text in 12 months there are no patterns to spot:
 * the page says so and shows the latest reviews (decision Q7).
 */
export type GuestVoiceV2NotEnough = Readonly<{
  status: 'not_enough_reviews'
  context: GuestVoiceWindowContext
  seriousConcerns: GuestVoiceSeriousConcerns
  allReviewCount: number
  /** Number of previews actually accessible after live resolution, at most three. */
  latestReviewCount: number
  readModelVersion: 'guest-voice-read-v2'
  checkInVersion: 'guest-voice-check-in-v1'
  /** Reviews with text in the last 12 months. */
  textReviewCount: number
  latestReviews: readonly LatestReview[]
}>

export type GuestVoiceV2Read = GuestVoiceV2Ready | GuestVoiceV2NotEnough

export type { ReviewTopicV3 } from '#/shared/analysis/review-topic-taxonomy'
export type { Window as GuestVoiceWindow }

// ─── coverage-v1: the interactive contract ───────────────────────────────────────────
// What Overview, Guest Voice and its details are sent. Every successful answer carries
// the marker, so a reader can tell this contract from an older server's. The shapes
// hold counts, dates, fixed or manager labels and permitted Inbox item ids only: no
// review id, no guest word. `guest-voice-interactive.contracts.ts` checks every answer
// against them, on the server before delivery and in the browser before caching.

export const GUEST_VOICE_CONTRACT = 'coverage-v1' as const
export type GuestVoiceContract = typeof GUEST_VOICE_CONTRACT
type Marked = Readonly<{ contract: GuestVoiceContract }>

/** The ranges an interactive read is asked for; a historic `all` reads as `auto`. */
export type GuestVoiceReadRange = Exclude<GuestVoiceRange, 'all'>

/** Coverage is the domain's (`domain/guest-voice-coverage.ts`); these are its wire names. */
export type GuestVoicePeriod = PeriodCoverage
export type GuestVoiceBreakdown = CoverageBreakdown
export type GuestVoiceBreakdownGap = CoverageUnknownReason
export type GuestVoiceAnnualEligibility = AnnualEligibility
export type GuestVoiceComparisonBasis = ComparisonCoverage

/** The reader's current Inbox search decision (`inbox.read` and `review.read` here). */
export type GuestVoiceInboxSearch = 'permitted' | 'denied'

/** Why no population could be read: the calendar, Review's read, or an authority that moved. */
export type GuestVoiceReadFailure = 'calendar' | 'source' | 'scope_changed'

/** A permitted direct Inbox link: the item, its Property-local day and its stars. */
export type GuestVoiceExample = Readonly<{
  inboxItemId: string
  localDate: string
  rating: StarValue
}>

/** A recent review of a proved low-volume Property; its legacy `text` is always null. */
export type GuestVoiceRecentReview = Readonly<{
  inboxItemId: string
  reviewedAt: string
  rating: StarValue
  text: null
}>

/** A detail's evidence: permitted links and the broader search, or neither. */
export type GuestVoiceDetailEvidence =
  | Readonly<{
      access: 'permitted'
      examples: readonly GuestVoiceExample[]
      search: GuestVoiceMatchingReviewScope
    }>
  | Readonly<{ access: 'refused' }>

/** An approved cause literal (or "Other details") and its distinct supporting reviews. */
export type GuestVoiceCauseCount = Readonly<{ label: string; reviewCount: number }>

/**
 * How far the serious reports can be trusted to be all of them: every selected comment
 * assessed, work still pending, or settled with unavailable comments or an unknown
 * breakdown (`concernCoverageOf`).
 */
export type GuestVoiceConcernCoverage = 'complete' | 'provisional' | 'partial'

/** One reported reason with its primary issue (or none); title leads with the reason. */
export type GuestVoiceConcernSummary = Readonly<{
  key: string
  issueId: string | null
  urgentReason: ReviewUrgentReasonV3
  topic: ReviewTopicV3 | null
  title: string
  issueName: GuestVoiceDisplayLabel | null
  reviewCount: number
  lastReportedLocalDate: string
}>

/** Every serious-report group of the period: the first ten, then the rest, in order. */
export type GuestVoiceSeriousReports = Readonly<{
  items: readonly GuestVoiceConcernSummary[]
  additionalItems: readonly GuestVoiceConcernSummary[]
  groupCount: number
  reviewCount: number
  remainingGroupCount: number
  remainingReviewCount: number
  coverage: GuestVoiceConcernCoverage
}>

export type GuestVoiceIssueCard = Readonly<{
  issueId: string
  topic: ReviewTopicV3
  /** The fixed topic label (`REVIEW_TOPIC_LABELS_V3`). */
  answerName: string
  title: GuestVoiceDisplayLabel
  lastMentionedLocalDate: string
  statistics: IssueStatistics
  causeRows: readonly GuestVoiceCauseCount[]
}>
export type GuestVoiceFixFirstCard = GuestVoiceIssueCard &
  Readonly<{ urgentReason: ReviewUrgentReasonV3 | null }>
export type GuestVoiceWatchCard = Readonly<{
  issueId: string
  topic: ReviewTopicV3
  answerName: string
  title: GuestVoiceDisplayLabel
  lastMentionedLocalDate: string
  reviewCount: 1 | 2
}>
export type GuestVoiceChangedCard = Readonly<{
  issueId: string
  topic: ReviewTopicV3
  answerName: string
  title: GuestVoiceDisplayLabel
  lastMentionedLocalDate: string
  change: Exclude<Change, 'steady' | 'unknown'>
  evidenceLevel: 'likely'
  statistics: IssueStatistics
  polarity: 'complaint' | 'praise'
}>
/** A short answer: fixed template words around the issue's name. */
export type GuestVoiceInShortLine = Readonly<{
  kind: 'fix_first' | 'protect' | 'change'
  /** The issue of the card the line is about: every line is about one card. */
  issueId: string
  topic: ReviewTopicV3
  label: GuestVoiceDisplayLabel
  text: string
}>
/** Staff praise; the search destination is null unless the reader may search. */
export type GuestVoiceStaffPraise = Readonly<{
  reviewCount: number
  inboxHref: string | null
}> | null

// The open subset of one existing concern. Null means the last 14 local days
// are fully checked and have no open report. Older gaps do not change this.
export type DailyConcern =
  | Readonly<{ key: string; openCount: number; lastLocalDate: string }>
  | 'checking'
  | 'unavailable'
  | null

type GuestVoicePeriodRead = Marked &
  Readonly<{
    window: Window
    coverage: GuestVoiceCoverage
    inboxSearch: GuestVoiceInboxSearch
    dailyConcern?: DailyConcern | undefined
  }>
/** Up to three permitted recent links, only for a proved low-volume Property. */
type GuestVoiceRecentRows = Readonly<{
  /** Every live review of the dates; zero is the only empty period. */
  allReviewCount: number
  /** Permitted recent links, `latestReviews.length`. */
  latestReviewCount: number
  latestReviews: readonly GuestVoiceRecentReview[]
}>

export type GuestVoiceDisabledRead = Marked & Readonly<{ status: 'disabled' }>
export type GuestVoiceFailedRead = Marked &
  Readonly<{ status: 'failed'; reason: GuestVoiceReadFailure }>
/** Every permitted window overflowed: no total can be stated. */
export type GuestVoiceUnknownTotalRead = Marked & Readonly<{ status: 'unknown_total' }>
/** An authorised read still starting: proved counts, no breakdown (`starting`). */
export type GuestVoicePreparingRead = GuestVoicePeriodRead &
  GuestVoiceRecentRows &
  Readonly<{ status: 'preparing' }>
/**
 * Counts without findings: a known breakdown with nothing assessed (including no
 * comments), or a breakdown that cannot be known. Proved serious reports may remain in
 * the second case.
 */
export type GuestVoiceCoverageOnlyRead = GuestVoicePeriodRead &
  GuestVoiceRecentRows &
  Readonly<{
    status: 'coverage_only'
    seriousConcerns: GuestVoiceSeriousReports | null
  }>
/** Assessed comments, but the year does not prove patterns (below ten, or unknown). */
export type GuestVoiceLowVolumeRead = GuestVoicePeriodRead &
  GuestVoiceRecentRows &
  Readonly<{
    status: 'not_enough_reviews'
    seriousConcerns: GuestVoiceSeriousReports
  }>
export type GuestVoiceFullRead = GuestVoicePeriodRead &
  Readonly<{
    status: 'ready'
    ratingTrend: GuestVoiceRatingTrend
    seriousConcerns: GuestVoiceSeriousReports
    sectionTotals: Readonly<{ fixFirst: number; guestsLove: number; watch: number }>
    remainingCounts: Readonly<{ fixFirst: number; guestsLove: number; watch: number }>
    inShort: readonly GuestVoiceInShortLine[]
    fixFirst: readonly GuestVoiceFixFirstCard[]
    guestsLove: readonly GuestVoiceIssueCard[]
    staffPraise: GuestVoiceStaffPraise
    watch: readonly GuestVoiceWatchCard[]
    whatChanged: readonly GuestVoiceChangedCard[]
    everyTopic: readonly TopicRow[]
  }>

/** What `getGuestVoiceV2Fn` answers. A denied reader gets a 403, never a variant. */
export type GuestVoicePageRead =
  | GuestVoiceDisabledRead
  | GuestVoiceFailedRead
  | GuestVoiceUnknownTotalRead
  | GuestVoicePreparingRead
  | GuestVoiceCoverageOnlyRead
  | GuestVoiceLowVolumeRead
  | GuestVoiceFullRead
/** The page variants that carry a selected period. */
export type GuestVoicePeriodPageRead = Extract<GuestVoicePageRead, { coverage: unknown }>

/** One clipped month of a target's history: its support and the month's own coverage. */
export type GuestVoiceSupportMonth = Readonly<{
  month: string
  startLocalDate: string
  endLocalDate: string
  partialStart: boolean
  partialEnd: boolean
  /** Distinct reviews supporting this exact target in the month. */
  reviewCount: number
  coverage: PeriodCoverage
}>
/** An opaque change detector for the complete counted set. Never a grant. */
type ReviewSetLink = Readonly<{
  revision: string
  range: GuestVoiceReadRange
  pinned?: true
}>

export type GuestVoiceIssueDetail = Readonly<{
  reviewSet?: ReviewSetLink
  kind: 'issue'
  issueId: string
  sense: 'complaint' | 'praise'
  topic: ReviewTopicV3
  title: GuestVoiceDisplayLabel
  /** An approved object or the fixed topic, never a guest's word. */
  definition: string
  hidden: boolean
  coverage: GuestVoiceCoverage
  lastMentionedLocalDate: string
  statistics: IssueStatistics
  commentComparison: IssueDrawer['commentComparison']
  causeRows: readonly GuestVoiceCauseCount[]
  linkedConcerns: readonly GuestVoiceConcernSummary[]
  historyCoverage: 'twelve_months' | 'window_only'
  twelveMonthSeries: readonly GuestVoiceSupportMonth[]
  evidence: GuestVoiceDetailEvidence
  /** Legacy quote list, always empty. */
  liveEvidence: readonly []
}>
export type GuestVoiceConcernDetail = Readonly<{
  reviewSet?: ReviewSetLink
  kind: 'concern'
  target: Extract<GuestVoiceDetailTarget, { kind: 'concern' }>
  /** The page's label for this group: the fixed reason first. */
  title: string
  issueName: GuestVoiceDisplayLabel | null
  topic: ReviewTopicV3 | null
  reviewCount: number
  lastReportedLocalDate: string
  coverage: GuestVoiceCoverage
  monthlySeries: readonly GuestVoiceSupportMonth[]
  evidence: GuestVoiceDetailEvidence
  /** Legacy quote list, always empty. */
  liveEvidence: readonly []
}>
/** One issue of a topic in one sense: its name (never a cause) and its cause rows. */
export type GuestVoiceTopicIssueRow = Readonly<{
  issueId: string | null
  name: GuestVoiceDisplayLabel
  reviewCount: number
  causeRows: readonly GuestVoiceCauseCount[]
}>
export type GuestVoiceTopicDetail = Readonly<{
  reviewSet?: ReviewSetLink
  kind: 'topic'
  topic: ReviewTopicV3
  assessment: GuestVoiceTopicAssessment
  coverage: GuestVoiceCoverage
  likedCauses: readonly GuestVoiceTopicIssueRow[]
  dislikedCauses: readonly GuestVoiceTopicIssueRow[]
  linkedConcerns: readonly GuestVoiceConcernSummary[]
}>
export type GuestVoiceDrawer =
  | GuestVoiceIssueDetail
  | GuestVoiceConcernDetail
  | GuestVoiceTopicDetail

/**
 * A detail's refusal of the reader's Inbox search, said at the top so that a topic and an
 * answer without a drawer can carry it too. It only withdraws: a reader drops every
 * example and search action of both views on it. Its absence grants nothing.
 */
type GuestVoiceDetailSearch = Readonly<{ inboxSearch?: 'denied' }>

/** What `getGuestVoiceDetailFn` answers. A denied reader gets a 403, never a variant. */
export type GuestVoiceDetailResult = GuestVoiceDetailSearch &
  (
    | (Marked & Readonly<{ status: 'ready'; drawer: GuestVoiceDrawer }>)
    | (Marked &
        Readonly<{
          status:
            | 'not_found'
            | 'refresh_required'
            | 'disabled'
            | 'preparing'
            | 'unknown_total'
        }>)
    | (Marked & Readonly<{ status: 'failed'; reason: GuestVoiceReadFailure }>)
  )

// ─── Checks ──────────────────────────────────────────────────────────────────────────
// What `guest-voice-interactive.contracts.ts` checks an answer against, and why it
// refuses one.

/** No marker (an older server's answer), a shape or rule refused, or another key's answer. */
export type GuestVoiceCheckProblem = 'unmarked' | 'malformed' | 'mismatch'

/** What a page read was asked for: its Property and range (`all` reads as `auto`). */
export type GuestVoicePageExpectation = Readonly<{
  dates?: GuestVoiceDates
  propertyId: string
  range: GuestVoiceRange
}>

/** What a detail read was asked for: the page's dates and the exact target. */
export type GuestVoiceDetailExpectation = Readonly<{
  propertyId: string
  startLocalDate: string
  endLocalDate: string
  target: GuestVoiceDetailTarget
}>

// ─── Query keys ──────────────────────────────────────────────────────────────────────
// Both reads live under `aiKeys.guestVoiceV2Property`, so a correction's invalidation
// still reaches them, and carry the contract, the reader and the Organization, so one
// reader's or one contract's answers never answer another. Any other Guest Voice key is
// legacy and is never trusted.

/** Who reads: the browser retires everything of a scope when it changes. */
export type GuestVoiceReaderScope = Readonly<{ readerId: string; organizationId: string }>
export type GuestVoicePageKeyInput = GuestVoiceReaderScope & GuestVoicePageExpectation
export type GuestVoiceDetailKeyInput = GuestVoicePageKeyInput &
  Readonly<{
    /** The accepted page read this detail belongs to (1, 2, …). */
    readNumber: number
    startLocalDate: string
    endLocalDate: string
    target: GuestVoiceDetailTarget
  }>

const [KEY_AREA, KEY_FEATURE] = aiKeys.guestVoiceV2Property('')

/** `all` is the automatic window everywhere a read is named. */
export function guestVoiceReadRange(range: GuestVoiceRange): GuestVoiceReadRange {
  return range === 'all' ? 'auto' : range
}

export function guestVoicePageKey(input: GuestVoicePageKeyInput) {
  return [
    ...aiKeys.guestVoiceV2Property(input.propertyId),
    GUEST_VOICE_CONTRACT,
    input.readerId,
    input.organizationId,
    guestVoiceReadRange(input.range),
    'page',
    ...(input.dates ? [input.dates] : []),
  ] as const
}

export function guestVoiceDetailKey(input: GuestVoiceDetailKeyInput) {
  return [
    ...aiKeys.guestVoiceV2Property(input.propertyId),
    GUEST_VOICE_CONTRACT,
    input.readerId,
    input.organizationId,
    guestVoiceReadRange(input.range),
    'detail',
    input.readNumber,
    input.startLocalDate,
    input.endLocalDate,
    input.target,
  ] as const
}

/** Any Guest Voice entry, current or legacy: cheap enough to run before loading a check. */
export function isGuestVoiceQueryKey(queryKey: readonly unknown[]): boolean {
  return queryKey[0] === KEY_AREA && queryKey[1] === KEY_FEATURE
}
