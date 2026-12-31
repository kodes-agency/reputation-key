// The `coverage-v1` wire, field by field: a strict schema for every page and detail
// variant and for the query keys that ask for them, with the rules a value keeps on its
// own (counts that balance, approved labels, titles that lead with their reason). The
// rules an answer keeps across its fields, and with the key that asked, live in the
// rules modules beside this one; `guest-voice-interactive.contracts.ts` runs both.
//
// Browser-safe and pure: zod, the wire types, the fixed labels and the domain coverage.
import { z } from 'zod/v4'
import type { ReviewUrgentReasonV3 } from '#/shared/analysis/review-analysis-v3'
import { REVIEW_TOPICS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import { GUEST_VOICE_RANGES } from '#/shared/dashboard/dashboard-range'
import {
  COVERAGE_UNKNOWN_REASONS,
  PATTERN_MIN_TEXT_REVIEWS,
  type PeriodCoverage,
} from '../domain/guest-voice-coverage'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceConcernSummary,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceDisplayLabel,
  type GuestVoicePageRead,
  type GuestVoiceSeriousReports,
  type GuestVoiceWindow,
} from './contracts'
import {
  GUEST_VOICE_REASON_LABELS,
  isApprovedAutomaticLabel,
} from './guest-voice-labels.contracts'

// ─── Limits the design states for the wire ───────────────────────────────────────────
const EXAMPLE_LIMIT = 3
const RECENT_LIMIT = 3
const FIRST_SERIOUS_GROUPS = 10
/** A card prints the first rows of its issue's cause list; its detail prints them all. */
export const CARD_CAUSE_ROWS = 4
const IN_SHORT_LINES = 3
/** A manager's issue name as the database admits it: 1–80 characters, trimmed. */
const MANAGER_NAME_MAX = 80
export const WINDOW_DAYS: Readonly<Record<GuestVoiceWindow, number>> = {
  '30d': 30,
  '90d': 90,
  '180d': 180,
  '365d': 365,
}
export const WINDOWS = Object.keys(WINDOW_DAYS) as [
  GuestVoiceWindow,
  ...GuestVoiceWindow[],
]
// The reason table is complete by its type; its keys spare this chunk the analysis schema.
const URGENT_REASONS = Object.keys(GUEST_VOICE_REASON_LABELS) as [
  ReviewUrgentReasonV3,
  ...ReviewUrgentReasonV3[],
]

/** No value twice. Shared with the rules modules. */
export function distinct(values: readonly unknown[]): boolean {
  return new Set(values).size === values.length
}

// ─── Values ──────────────────────────────────────────────────────────────────────────
const count = z.int().min(0)
const positiveCount = z.int().min(1)
const itemId = z.guid()
const localDate = z.iso.date()
const monthLabel = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u)
const stars = z.literal([1, 2, 3, 4, 5])
const average = z.number().min(1).max(5).nullable()
const marker = z.literal(GUEST_VOICE_CONTRACT)
const topicSchema = z.enum(REVIEW_TOPICS_V3)
const reasonSchema = z.enum(URGENT_REASONS)
const senseSchema = z.enum(['complaint', 'praise'])
const windowSchema = z.enum(WINDOWS)
const failureSchema = z.enum(['calendar', 'source', 'scope_changed'])
const inboxSearchSchema = z.enum(['permitted', 'denied'])

function isManagerName(text: string): boolean {
  const length = [...text].length
  return length >= 1 && length <= MANAGER_NAME_MAX && text.trim() === text
}

/** An approved automatic label, or a manager's own issue name marked as theirs. */
function isShownLabel(label: GuestVoiceDisplayLabel): boolean {
  return label.source === 'manager'
    ? isManagerName(label.text)
    : isApprovedAutomaticLabel(label.text)
}

const labelSchema = z
  .strictObject({ text: z.string(), source: z.enum(['automatic', 'manager']) })
  .refine(isShownLabel)

const statisticsSchema = z
  .strictObject({
    reviewCount: count,
    textReviewCount: count,
    allReviewCount: count,
    shareText: z.string(),
    sharePercent: z.int().min(0).max(100).nullable(),
    mentionedAverage: average,
    othersAverage: average,
    gap: z.number().min(-4).max(4).nullable(),
    upTo: z.number().min(0).max(4).nullable(),
    change: z.enum(['rising', 'falling', 'steady', 'unknown']),
    evidenceLevel: z.enum(['not_enough', 'early', 'likely']),
  })
  .refine(
    (s) =>
      s.reviewCount <= s.textReviewCount &&
      s.textReviewCount <= s.allReviewCount &&
      s.shareText === `${s.reviewCount} of ${s.textReviewCount}`,
  )

const assessmentSchema = z
  .strictObject({
    status: z.enum(['needs_attention', 'mixed', 'doing_well', 'great', 'unjudged']),
    mentionedReviewCount: count,
    happyReviewCount: count,
    mixedReviewCount: count,
    unhappyReviewCount: count,
    neutralOnlyReviewCount: count,
    happyShare: z.number().min(0).max(1).nullable(),
  })
  .refine(
    (a) =>
      a.happyReviewCount +
        a.mixedReviewCount +
        a.unhappyReviewCount +
        a.neutralOnlyReviewCount ===
        a.mentionedReviewCount && (a.happyShare === null) === (a.status === 'unjudged'),
  )

const topicRowSchema = z.strictObject({
  assessment: assessmentSchema,
  topic: topicSchema,
  praiseReviews: count,
  complaintReviews: count,
  neutralReviews: count,
  statistics: statisticsSchema,
})

const ratingPeriodFields = {
  startLocalDate: localDate,
  endLocalDate: localDate,
  reviewCount: count,
  averageStars: average,
  happyReviewCount: count,
}
const ratingTrendSchema = z.strictObject({
  methodVersion: z.literal('guest-voice-rating-trend-v1'),
  population: z.literal('current_reviews_with_text'),
  months: z.array(
    z.strictObject({
      ...ratingPeriodFields,
      month: monthLabel,
      partialStart: z.boolean(),
      partialEnd: z.boolean(),
    }),
  ),
  before: z.strictObject(ratingPeriodFields),
  recent: z.strictObject(ratingPeriodFields),
  verdict: z.enum(['improving', 'steady', 'slipping', 'not_enough']),
  reason: z.enum(['assessed', 'too_few_reviews', 'analysis_incomplete']),
})

function isBalancedPeriod(period: PeriodCoverage): boolean {
  const { breakdown } = period
  return (
    period.startLocalDate <= period.endLocalDate &&
    period.liveReviewCount === period.textReviewCount + period.starOnlyCount &&
    (breakdown.status === 'unknown' ||
      breakdown.analysedTextReviewCount +
        breakdown.pendingTextReviewCount +
        breakdown.unavailableTextReviewCount ===
        period.textReviewCount)
  )
}

const periodSchema = z
  .strictObject({
    startLocalDate: localDate,
    endLocalDate: localDate,
    liveReviewCount: count,
    textReviewCount: count,
    starOnlyCount: count,
    breakdown: z.discriminatedUnion('status', [
      z.strictObject({
        status: z.literal('known'),
        analysedTextReviewCount: count,
        pendingTextReviewCount: count,
        unavailableTextReviewCount: count,
      }),
      z.strictObject({
        status: z.literal('unknown'),
        reason: z.enum(COVERAGE_UNKNOWN_REASONS),
      }),
    ]),
  })
  .refine(isBalancedPeriod)

const coverageSchema = z.strictObject({
  selected: periodSchema,
  comparison: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('covered'), coverage: periodSchema }),
    z.strictObject({ status: z.literal('not_covered') }),
  ]),
  comparisonSupport: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('supported') }),
    z.strictObject({
      status: z.literal('withheld'),
      reason: z.enum([
        'not_covered',
        'selected_incomplete',
        'selected_empty',
        'comparison_incomplete',
        'comparison_empty',
      ]),
    }),
  ]),
  annual: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('qualified'),
      textReviewCount: z.int().min(PATTERN_MIN_TEXT_REVIEWS).nullable(),
    }),
    z.strictObject({
      status: z.literal('below_ten'),
      textReviewCount: z
        .int()
        .min(0)
        .max(PATTERN_MIN_TEXT_REVIEWS - 1),
    }),
    z.strictObject({ status: z.literal('unknown') }),
  ]),
})

const evidenceSchema = z.discriminatedUnion('access', [
  z.strictObject({
    access: z.literal('permitted'),
    examples: z
      .array(z.strictObject({ inboxItemId: itemId, localDate, rating: stars }))
      .max(EXAMPLE_LIMIT),
    search: z.strictObject({
      startLocalDate: localDate,
      endLocalDate: localDate,
      issueId: itemId.nullable(),
      sense: senseSchema.nullable(),
    }),
  }),
  z.strictObject({ access: z.literal('refused') }),
])

const causeRowSchema = z.strictObject({ label: z.string(), reviewCount: positiveCount })

// ─── Serious reports ─────────────────────────────────────────────────────────────────
/** `issue:<id>:<reason>`, or `other:<reason>` for a reason without an issue. */
function concernKey(issueId: string | null, reason: ReviewUrgentReasonV3): string {
  return issueId === null ? `other:${reason}` : `issue:${issueId}:${reason}`
}

const TOPIC_SUFFIX = /^ \([^()]+\)$/u
const NUMBER_SUFFIX = /^ · [1-9]\d*$/u

/** An optional ` (Topic)`, then an optional ` · n`: how equal titles are told apart. */
function isTitleSuffix(suffix: string): boolean {
  const at = suffix.lastIndexOf(' · ')
  const numbered = at >= 0 && NUMBER_SUFFIX.test(suffix.slice(at))
  const rest = numbered ? suffix.slice(0, at) : suffix
  return rest === '' || TOPIC_SUFFIX.test(rest)
}

/** The fixed reason first, told apart only by a topic or a number: never a cause. */
export function isConcernTitle(title: string, reason: ReviewUrgentReasonV3): boolean {
  const lead = GUEST_VOICE_REASON_LABELS[reason]
  return (
    title.startsWith(lead) &&
    isTitleSuffix(title.slice(lead.length)) &&
    isApprovedAutomaticLabel(title)
  )
}

function isConcernSummary(summary: GuestVoiceConcernSummary): boolean {
  return (
    summary.key === concernKey(summary.issueId, summary.urgentReason) &&
    isConcernTitle(summary.title, summary.urgentReason) &&
    (summary.issueId !== null || (summary.topic === null && summary.issueName === null))
  )
}

const concernSummarySchema = z
  .strictObject({
    key: z.string(),
    issueId: itemId.nullable(),
    urgentReason: reasonSchema,
    topic: topicSchema.nullable(),
    title: z.string(),
    issueName: labelSchema.nullable(),
    reviewCount: positiveCount,
    lastReportedLocalDate: localDate,
  })
  .refine(isConcernSummary)

function reviewsOf(groups: readonly GuestVoiceConcernSummary[]): number {
  return groups.reduce((sum, group) => sum + group.reviewCount, 0)
}

/** Every group once, the first ten first; each review is in one group. */
function isBalancedReports(reports: GuestVoiceSeriousReports): boolean {
  const groups = [...reports.items, ...reports.additionalItems]
  return (
    (reports.additionalItems.length === 0 ||
      reports.items.length === FIRST_SERIOUS_GROUPS) &&
    reports.groupCount === groups.length &&
    reports.remainingGroupCount === reports.additionalItems.length &&
    reports.reviewCount === reviewsOf(groups) &&
    reports.remainingReviewCount === reviewsOf(reports.additionalItems) &&
    distinct(groups.map((group) => group.key)) &&
    distinct(groups.map((group) => group.title))
  )
}

const seriousSchema = z
  .strictObject({
    items: z.array(concernSummarySchema).max(FIRST_SERIOUS_GROUPS),
    additionalItems: z.array(concernSummarySchema),
    groupCount: count,
    reviewCount: count,
    remainingGroupCount: count,
    remainingReviewCount: count,
    coverage: z.enum(['complete', 'provisional', 'partial']),
  })
  .refine(isBalancedReports)

// ─── Page ────────────────────────────────────────────────────────────────────────────
const cardFields = {
  issueId: itemId,
  topic: topicSchema,
  answerName: z.string(),
  title: labelSchema,
  lastMentionedLocalDate: localDate,
}
const issueCardFields = {
  ...cardFields,
  statistics: statisticsSchema,
  causeRows: z.array(causeRowSchema).max(CARD_CAUSE_ROWS),
}
const periodReadFields = {
  dailyConcern: z
    .union([
      z.enum(['checking', 'unavailable']),
      z.strictObject({
        key: z.string(),
        openCount: positiveCount,
        lastLocalDate: localDate,
      }),
    ])
    .nullable()
    .optional(),
  contract: marker,
  window: windowSchema,
  coverage: coverageSchema,
  inboxSearch: inboxSearchSchema,
}
const recentFields = {
  allReviewCount: count,
  latestReviewCount: count,
  latestReviews: z
    .array(
      z.strictObject({
        inboxItemId: itemId,
        reviewedAt: localDate,
        rating: stars,
        text: z.null(),
      }),
    )
    .max(RECENT_LIMIT),
}
const sectionCountsSchema = z.strictObject({
  fixFirst: count,
  guestsLove: count,
  watch: count,
})

const fullPageSchema = z.strictObject({
  ...periodReadFields,
  status: z.literal('ready'),
  ratingTrend: ratingTrendSchema,
  seriousConcerns: seriousSchema,
  sectionTotals: sectionCountsSchema,
  remainingCounts: sectionCountsSchema,
  inShort: z
    .array(
      z.strictObject({
        kind: z.enum(['fix_first', 'protect', 'change']),
        issueId: itemId,
        topic: topicSchema,
        label: labelSchema,
        text: z.string(),
      }),
    )
    .max(IN_SHORT_LINES),
  fixFirst: z.array(
    z.strictObject({ ...issueCardFields, urgentReason: reasonSchema.nullable() }),
  ),
  guestsLove: z.array(z.strictObject(issueCardFields)),
  staffPraise: z
    .strictObject({ reviewCount: positiveCount, inboxHref: z.string().nullable() })
    .nullable(),
  watch: z.array(z.strictObject({ ...cardFields, reviewCount: z.literal([1, 2]) })),
  whatChanged: z.array(
    z.strictObject({
      ...cardFields,
      change: z.enum(['rising', 'falling']),
      evidenceLevel: z.literal('likely'),
      statistics: statisticsSchema,
      polarity: senseSchema,
    }),
  ),
  everyTopic: z.array(topicRowSchema).max(REVIEW_TOPICS_V3.length),
})

export const guestVoicePageSchema: z.ZodType<GuestVoicePageRead> = z.discriminatedUnion(
  'status',
  [
    z.strictObject({ contract: marker, status: z.literal('disabled') }),
    z.strictObject({
      contract: marker,
      status: z.literal('failed'),
      reason: failureSchema,
    }),
    z.strictObject({ contract: marker, status: z.literal('unknown_total') }),
    z.strictObject({
      ...periodReadFields,
      ...recentFields,
      status: z.literal('preparing'),
    }),
    z.strictObject({
      ...periodReadFields,
      ...recentFields,
      status: z.literal('coverage_only'),
      seriousConcerns: seriousSchema.nullable(),
    }),
    z.strictObject({
      ...periodReadFields,
      ...recentFields,
      status: z.literal('not_enough_reviews'),
      seriousConcerns: seriousSchema,
    }),
    fullPageSchema,
  ],
)

// ─── Detail ──────────────────────────────────────────────────────────────────────────
const concernTargetSchema = z.strictObject({
  openOnly: z.literal(true).optional(),
  kind: z.literal('concern'),
  issueId: itemId.nullable(),
  reason: reasonSchema,
})
const targetSchema: z.ZodType<GuestVoiceDetailTarget> = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('issue'), issueId: itemId, sense: senseSchema }),
  concernTargetSchema,
  z.strictObject({ kind: z.literal('topic'), topic: topicSchema }),
])
const supportMonthSchema = z.strictObject({
  month: monthLabel,
  startLocalDate: localDate,
  endLocalDate: localDate,
  partialStart: z.boolean(),
  partialEnd: z.boolean(),
  reviewCount: count,
  coverage: periodSchema,
})
/** The legacy quote list: always present, always empty. */
const noLiveEvidence = z.tuple([])

// In a URL, ~ separates the membership digest from an inline or saved selection.
export const reviewSetRevision = z.union([
  z.string().regex(/^[a-f0-9]{64}$/u),
  z.string().regex(/^[a-f0-9]{64}~[A-Za-z0-9_-]{2,1667}$/u),
])
const reviewSet = z
  .strictObject({
    pinned: z.literal(true).optional(),
    revision: reviewSetRevision,
    range: z.enum(GUEST_VOICE_RANGES).exclude(['all']),
  })
  .optional()

const issueDetailSchema = z.strictObject({
  reviewSet,
  kind: z.literal('issue'),
  issueId: itemId,
  sense: senseSchema,
  topic: topicSchema,
  title: labelSchema,
  definition: z.string(),
  hidden: z.boolean(),
  coverage: coverageSchema,
  lastMentionedLocalDate: localDate,
  statistics: statisticsSchema,
  commentComparison: z.strictObject({
    population: z.literal('current_analysed_comments'),
    mentionedCount: count,
    otherCount: count,
    mentionedAverage: average,
    othersAverage: average,
  }),
  causeRows: z.array(causeRowSchema),
  linkedConcerns: z.array(concernSummarySchema),
  historyCoverage: z.enum(['twelve_months', 'window_only']),
  twelveMonthSeries: z.array(supportMonthSchema),
  evidence: evidenceSchema,
  liveEvidence: noLiveEvidence,
})
const concernDetailSchema = z.strictObject({
  reviewSet,
  kind: z.literal('concern'),
  target: concernTargetSchema,
  title: z.string(),
  issueName: labelSchema.nullable(),
  topic: topicSchema.nullable(),
  reviewCount: positiveCount,
  lastReportedLocalDate: localDate,
  coverage: coverageSchema,
  monthlySeries: z.array(supportMonthSchema),
  evidence: evidenceSchema,
  liveEvidence: noLiveEvidence,
})
const topicIssueRowSchema = z.strictObject({
  issueId: itemId.nullable(),
  name: labelSchema,
  reviewCount: positiveCount,
  causeRows: z.array(causeRowSchema),
})
const topicDetailSchema = z.strictObject({
  reviewSet,
  kind: z.literal('topic'),
  topic: topicSchema,
  assessment: assessmentSchema,
  coverage: coverageSchema,
  likedCauses: z.array(topicIssueRowSchema),
  dislikedCauses: z.array(topicIssueRowSchema),
  linkedConcerns: z.array(concernSummarySchema),
})

/** A refusal of the reader's Inbox search: it can only withdraw, so `denied` is all it says. */
const detailSearch = { inboxSearch: z.literal('denied').optional() }

export const guestVoiceDetailSchema: z.ZodType<GuestVoiceDetailResult> =
  z.discriminatedUnion('status', [
    z.strictObject({
      contract: marker,
      ...detailSearch,
      status: z.literal('ready'),
      drawer: z.discriminatedUnion('kind', [
        issueDetailSchema,
        concernDetailSchema,
        topicDetailSchema,
      ]),
    }),
    z.strictObject({
      contract: marker,
      ...detailSearch,
      status: z.enum([
        'not_found',
        'refresh_required',
        'disabled',
        'preparing',
        'unknown_total',
      ]),
    }),
    z.strictObject({
      contract: marker,
      ...detailSearch,
      status: z.literal('failed'),
      reason: failureSchema,
    }),
  ])

// ─── Query keys ──────────────────────────────────────────────────────────────────────
// `guestVoicePageKey` and `guestVoiceDetailKey` (contracts.ts), as a cache or a stream
// holds them: area, feature, Property, contract, reader, Organization, range, then the
// read's own parts.
const keyPart = z.string().min(1)
const keyHead = [
  z.unknown(),
  z.unknown(),
  itemId,
  marker,
  keyPart,
  keyPart,
  z.enum(GUEST_VOICE_RANGES).exclude(['all']),
] as const

const pageHead = [...keyHead, z.literal('page')] as const
export const guestVoicePageKeySchema = z.union([
  z.tuple(pageHead),
  z.tuple([
    ...pageHead,
    z.strictObject({ startLocalDate: localDate, endLocalDate: localDate }),
  ]),
])

export const guestVoiceDetailKeySchema = z.tuple([
  ...keyHead,
  z.literal('detail'),
  positiveCount,
  localDate,
  localDate,
  targetSchema,
])
