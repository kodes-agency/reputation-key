// Valid `coverage-v1` answers for the validator's tests: one of every page and detail
// variant around one 30-day selection (17 November to 16 December 2026), each keeping
// every rule, so that a test can break exactly one.
import {
  comparisonSupport,
  type AnnualEligibility,
  type CoverageUnknownReason,
  type GuestVoiceCoverage,
  type PeriodCoverage,
} from '../domain/guest-voice-coverage'
import {
  GUEST_VOICE_CONTRACT,
  type GuestVoiceConcernDetail,
  type GuestVoiceConcernSummary,
  type GuestVoiceCoverageOnlyRead,
  type GuestVoiceDetailExpectation,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceDisplayLabel,
  type GuestVoiceFixFirstCard,
  type GuestVoiceFullRead,
  type GuestVoiceIssueDetail,
  type GuestVoiceLowVolumeRead,
  type GuestVoicePageExpectation,
  type GuestVoicePageRead,
  type GuestVoicePreparingRead,
  type GuestVoiceRatingTrend,
  type GuestVoiceSeriousReports,
  type GuestVoiceSupportMonth,
  type GuestVoiceTopicAssessment,
  type GuestVoiceTopicDetail,
  type IssueStatistics,
} from './contracts'
import { GuestVoiceContractViolation } from './guest-voice-interactive.contracts'
import { addDays } from './local-date.contracts'

type Dates = Readonly<{ startLocalDate: string; endLocalDate: string }>
type ReadyDetail<D> = Readonly<{
  contract: typeof GUEST_VOICE_CONTRACT
  status: 'ready'
  drawer: D
}>

const MARK = { contract: GUEST_VOICE_CONTRACT } as const
const ID_PREFIX = '0b7e5a52-2f4d-4c1e-9a10-'

/** A distinct well-formed id for the `n`th issue or Inbox item of a fixture. */
export function fixtureId(n: number): string {
  return `${ID_PREFIX}${String(n).padStart(12, '0')}`
}

/** The rule an answer breaks, "problem (rule)" as the server's violation names it, or null. */
export function violationOf(assert: () => unknown): string | null {
  try {
    assert()
    return null
  } catch (error) {
    if (error instanceof GuestVoiceContractViolation)
      return `${error.problem} (${error.rule})`
    throw error
  }
}

export const PROPERTY_ID = fixtureId(1)
export const ISSUE_ID = fixtureId(101)
const PRAISE_ISSUE_ID = fixtureId(102)
const WATCH_ISSUE_ID = fixtureId(103)
export const ITEM_IDS = [fixtureId(201), fixtureId(202), fixtureId(203)] as const

export const SELECTED_DATES: Dates = {
  startLocalDate: '2026-11-17',
  endLocalDate: '2026-12-16',
}

export const PAGE_EXPECTATION: GuestVoicePageExpectation = {
  propertyId: PROPERTY_ID,
  range: '30d',
}

export const CLEANLINESS: GuestVoiceDisplayLabel = {
  text: 'Cleanliness',
  source: 'automatic',
}
const STAFF: GuestVoiceDisplayLabel = { text: 'Staff and service', source: 'automatic' }

type Gaps = Readonly<{ starOnly?: number; pending?: number; unavailable?: number }>

/** A known breakdown of `text` comments, all assessed unless `gaps` holds some back. */
export function knownPeriod(dates: Dates, text: number, gaps: Gaps = {}): PeriodCoverage {
  const { starOnly = 0, pending = 0, unavailable = 0 } = gaps
  return {
    ...dates,
    liveReviewCount: text + starOnly,
    textReviewCount: text,
    starOnlyCount: starOnly,
    breakdown: {
      status: 'known',
      analysedTextReviewCount: text - pending - unavailable,
      pendingTextReviewCount: pending,
      unavailableTextReviewCount: unavailable,
    },
  }
}

/** `text` comments and ten star-only ratings whose breakdown cannot be known. */
export function unknownPeriod(
  dates: Dates,
  text: number,
  reason: CoverageUnknownReason,
): PeriodCoverage {
  return {
    ...dates,
    liveReviewCount: text + 10,
    textReviewCount: text,
    starOnlyCount: 10,
    breakdown: { status: 'unknown', reason },
  }
}

const QUALIFIED: AnnualEligibility = { status: 'qualified', textReviewCount: 120 }

/**
 * `selected` with the fully assessed year before it (ninety comments), the support both
 * give and `annual`.
 */
export function coverageOf(
  selected: PeriodCoverage,
  annual: AnnualEligibility = QUALIFIED,
): GuestVoiceCoverage {
  const yearBefore: Dates = {
    startLocalDate: addDays(selected.startLocalDate, -365),
    endLocalDate: addDays(selected.startLocalDate, -1),
  }
  const comparison = { status: 'covered', coverage: knownPeriod(yearBefore, 90) } as const
  return {
    selected,
    comparison,
    comparisonSupport: comparisonSupport(selected, comparison),
    annual,
  }
}

/** Thirty comments, all assessed, and ten star-only ratings. */
export const COVERAGE = coverageOf(knownPeriod(SELECTED_DATES, 30, { starOnly: 10 }))

export function statistics(
  reviewCount: number,
  change: IssueStatistics['change'] = 'steady',
): IssueStatistics {
  return {
    reviewCount,
    textReviewCount: 30,
    allReviewCount: 40,
    shareText: `${reviewCount} of 30`,
    sharePercent: Math.round((reviewCount / 30) * 100),
    mentionedAverage: 3,
    othersAverage: 4.5,
    gap: -1.5,
    upTo: 0.25,
    change,
    evidenceLevel: 'likely',
  }
}

export const SERIOUS_GROUP: GuestVoiceConcernSummary = {
  key: `issue:${ISSUE_ID}:health`,
  issueId: ISSUE_ID,
  urgentReason: 'health',
  topic: 'cleanliness',
  title: 'Reported health concern',
  issueName: CLEANLINESS,
  reviewCount: 2,
  lastReportedLocalDate: '2026-12-10',
}

/** Every group, the first ten shown, at the coverage of a fully assessed selection. */
export function seriousReports(
  groups: readonly GuestVoiceConcernSummary[],
): GuestVoiceSeriousReports {
  const additionalItems = groups.slice(10)
  const reviews = (list: readonly GuestVoiceConcernSummary[]) =>
    list.reduce((sum, group) => sum + group.reviewCount, 0)
  return {
    items: groups.slice(0, 10),
    additionalItems,
    groupCount: groups.length,
    reviewCount: reviews(groups),
    remainingGroupCount: additionalItems.length,
    remainingReviewCount: reviews(additionalItems),
    coverage: 'complete',
  }
}

export const ASSESSMENT: GuestVoiceTopicAssessment = {
  status: 'needs_attention',
  mentionedReviewCount: 8,
  happyReviewCount: 1,
  mixedReviewCount: 1,
  unhappyReviewCount: 6,
  neutralOnlyReviewCount: 0,
  happyShare: 0.125,
}

const CLEANLINESS_ROWS = [
  { label: 'Dirty', reviewCount: 4 },
  { label: 'Other details', reviewCount: 2 },
] as const

export const FIX_CARD: GuestVoiceFixFirstCard = {
  issueId: ISSUE_ID,
  topic: 'cleanliness',
  answerName: 'Cleanliness',
  title: CLEANLINESS,
  lastMentionedLocalDate: '2026-12-12',
  statistics: statistics(6, 'rising'),
  causeRows: CLEANLINESS_ROWS,
  urgentReason: 'health',
}

export const READY_PAGE: GuestVoiceFullRead = {
  ...MARK,
  status: 'ready',
  window: '30d',
  coverage: COVERAGE,
  inboxSearch: 'permitted',
  ratingTrend: {
    methodVersion: 'guest-voice-rating-trend-v1',
    population: 'current_reviews_with_text',
    months: [
      {
        month: '2026-11',
        startLocalDate: '2026-11-17',
        endLocalDate: '2026-11-30',
        partialStart: true,
        partialEnd: false,
        reviewCount: 14,
        averageStars: 4.1,
        happyReviewCount: 10,
      },
      {
        month: '2026-12',
        startLocalDate: '2026-12-01',
        endLocalDate: '2026-12-16',
        partialStart: false,
        partialEnd: true,
        reviewCount: 16,
        averageStars: 4.4,
        happyReviewCount: 12,
      },
    ],
    // Thirty days: the last seven are recent, and the verdict's 20 and 10 are met.
    before: {
      startLocalDate: '2026-11-17',
      endLocalDate: '2026-12-09',
      reviewCount: 20,
      averageStars: 4.1,
      happyReviewCount: 14,
    },
    recent: {
      startLocalDate: '2026-12-10',
      endLocalDate: '2026-12-16',
      reviewCount: 10,
      averageStars: 4.4,
      happyReviewCount: 8,
    },
    verdict: 'improving',
    reason: 'assessed',
  },
  seriousConcerns: seriousReports([SERIOUS_GROUP]),
  sectionTotals: { fixFirst: 1, guestsLove: 1, watch: 2 },
  remainingCounts: { fixFirst: 0, guestsLove: 0, watch: 1 },
  inShort: [
    {
      kind: 'fix_first',
      issueId: ISSUE_ID,
      topic: 'cleanliness',
      label: CLEANLINESS,
      text: 'Cleanliness is the top problem: 6 of 30 assessed reviews.',
    },
    {
      kind: 'protect',
      issueId: PRAISE_ISSUE_ID,
      topic: 'staff_service',
      label: STAFF,
      text: 'Staff and service is what customers praise most: 12 of 30 assessed reviews.',
    },
    {
      kind: 'change',
      issueId: ISSUE_ID,
      topic: 'cleanliness',
      label: CLEANLINESS,
      text: 'Cleanliness complaints are rising: 6 of 30 assessed reviews now, more often than in the 12 months before.',
    },
  ],
  fixFirst: [FIX_CARD],
  guestsLove: [
    {
      issueId: PRAISE_ISSUE_ID,
      topic: 'staff_service',
      answerName: 'Staff and service',
      title: STAFF,
      lastMentionedLocalDate: '2026-12-14',
      statistics: statistics(12),
      causeRows: [{ label: 'Friendly', reviewCount: 8 }],
    },
  ],
  staffPraise: {
    reviewCount: 3,
    inboxHref: `/inbox?propertyId=${PROPERTY_ID}&since=2026-11-17&until=2026-12-16`,
  },
  watch: [
    {
      issueId: WATCH_ISSUE_ID,
      topic: 'safety',
      answerName: 'Safety',
      title: { text: 'Safety', source: 'automatic' },
      lastMentionedLocalDate: '2026-12-01',
      reviewCount: 1,
    },
  ],
  whatChanged: [
    {
      issueId: ISSUE_ID,
      topic: 'cleanliness',
      answerName: 'Cleanliness',
      title: CLEANLINESS,
      lastMentionedLocalDate: '2026-12-12',
      change: 'rising',
      evidenceLevel: 'likely',
      statistics: statistics(6, 'rising'),
      polarity: 'complaint',
    },
  ],
  everyTopic: [
    {
      assessment: ASSESSMENT,
      topic: 'cleanliness',
      praiseReviews: 2,
      complaintReviews: 6,
      neutralReviews: 0,
      statistics: statistics(6, 'rising'),
    },
  ],
}

/** Four comments in a year of six: assessed, with two permitted recent links. */
export const LOW_PAGE: GuestVoiceLowVolumeRead = {
  ...MARK,
  status: 'not_enough_reviews',
  window: '30d',
  coverage: coverageOf(knownPeriod(SELECTED_DATES, 4, { starOnly: 2 }), {
    status: 'below_ten',
    textReviewCount: 6,
  }),
  inboxSearch: 'permitted',
  allReviewCount: 6,
  latestReviewCount: 2,
  latestReviews: [
    { inboxItemId: ITEM_IDS[0], reviewedAt: '2026-12-15', rating: 5, text: null },
    { inboxItemId: ITEM_IDS[1], reviewedAt: '2026-12-02', rating: 3, text: null },
  ],
  seriousConcerns: seriousReports([]),
}

export const PREPARING_PAGE: GuestVoicePreparingRead = {
  ...MARK,
  status: 'preparing',
  window: '30d',
  coverage: coverageOf(unknownPeriod(SELECTED_DATES, 30, 'starting')),
  inboxSearch: 'permitted',
  allReviewCount: 40,
  latestReviewCount: 0,
  latestReviews: [],
}

/** Nothing assessed yet: counts only. */
export const UNASSESSED_PAGE: GuestVoiceCoverageOnlyRead = {
  ...MARK,
  status: 'coverage_only',
  window: '30d',
  coverage: coverageOf(knownPeriod(SELECTED_DATES, 30, { starOnly: 10, pending: 30 })),
  inboxSearch: 'permitted',
  allReviewCount: 40,
  latestReviewCount: 0,
  latestReviews: [],
  seriousConcerns: null,
}

/** A breakdown that cannot be known, with the serious reports still proved. */
const UNPROVED_PAGE: GuestVoiceCoverageOnlyRead = {
  ...UNASSESSED_PAGE,
  coverage: coverageOf(unknownPeriod(SELECTED_DATES, 30, 'check_failed')),
  seriousConcerns: { ...seriousReports([SERIOUS_GROUP]), coverage: 'partial' },
}

export const PAGES: readonly (readonly [string, GuestVoicePageRead])[] = [
  ['disabled', { ...MARK, status: 'disabled' }],
  ['failed', { ...MARK, status: 'failed', reason: 'source' }],
  ['unknown_total', { ...MARK, status: 'unknown_total' }],
  ['preparing', PREPARING_PAGE],
  ['coverage_only, nothing assessed', UNASSESSED_PAGE],
  ['coverage_only, breakdown unknown', UNPROVED_PAGE],
  ['not_enough_reviews', LOW_PAGE],
  ['ready', READY_PAGE],
]

// ─── Details ─────────────────────────────────────────────────────────────────────────
export const ISSUE_TARGET: GuestVoiceDetailTarget = {
  kind: 'issue',
  issueId: ISSUE_ID,
  sense: 'complaint',
}
export const CONCERN_TARGET = {
  kind: 'concern',
  issueId: ISSUE_ID,
  reason: 'health',
} as const satisfies GuestVoiceDetailTarget
export const TOPIC_TARGET: GuestVoiceDetailTarget = {
  kind: 'topic',
  topic: 'cleanliness',
}

export function detailExpectation(
  target: GuestVoiceDetailTarget,
): GuestVoiceDetailExpectation {
  return { propertyId: PROPERTY_ID, ...SELECTED_DATES, target }
}

function monthEnd(day: string): string {
  const year = Number(day.slice(0, 4))
  const month = Number(day.slice(5, 7))
  const next =
    month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`
  return addDays(`${next}-01`, -1)
}

function monthsOf(dates: Dates): readonly Dates[] {
  const last = monthEnd(dates.startLocalDate)
  const end = last < dates.endLocalDate ? last : dates.endLocalDate
  const month = { startLocalDate: dates.startLocalDate, endLocalDate: end }
  if (end === dates.endLocalDate) return [month]
  return [month, ...monthsOf({ ...dates, startLocalDate: addDays(end, 1) })]
}

/** The month key and whether either end of a month clipped to the dates is cut short. */
function monthMarks(month: Dates) {
  return {
    month: month.startLocalDate.slice(0, 7),
    partialStart: !month.startLocalDate.endsWith('-01'),
    partialEnd: month.endLocalDate !== monthEnd(month.startLocalDate),
  }
}

/** Calendar months clipped to `dates`, each with ten assessed comments and its support. */
export function supportMonths(
  dates: Dates,
  support: readonly number[],
): readonly GuestVoiceSupportMonth[] {
  return monthsOf(dates).map((month, index) => ({
    ...month,
    ...monthMarks(month),
    reviewCount: support[index] ?? 0,
    coverage: knownPeriod(month, 10),
  }))
}

const NO_COMMENTS = { reviewCount: 0, averageStars: null, happyReviewCount: 0 } as const
const LATE_COMMENTS = {
  reviewCount: 30,
  averageStars: 4.3,
  happyReviewCount: 22,
} as const

/**
 * The star trend of `dates` split at `recentStart`, all thirty comments in its last month
 * and recent part: too few earlier ones for a verdict.
 */
export function lateTrend(dates: Dates, recentStart: string): GuestVoiceRatingTrend {
  const months = monthsOf(dates)
  return {
    methodVersion: 'guest-voice-rating-trend-v1',
    population: 'current_reviews_with_text',
    months: months.map((month, index) => ({
      ...month,
      ...monthMarks(month),
      ...(index === months.length - 1 ? LATE_COMMENTS : NO_COMMENTS),
    })),
    before: {
      startLocalDate: dates.startLocalDate,
      endLocalDate: addDays(recentStart, -1),
      ...NO_COMMENTS,
    },
    recent: {
      startLocalDate: recentStart,
      endLocalDate: dates.endLocalDate,
      ...LATE_COMMENTS,
    },
    verdict: 'not_enough',
    reason: 'too_few_reviews',
  }
}

const COMPLAINT_SEARCH = {
  ...SELECTED_DATES,
  issueId: ISSUE_ID,
  sense: 'complaint',
} as const

export const ISSUE_DETAIL: ReadyDetail<GuestVoiceIssueDetail> = {
  ...MARK,
  status: 'ready',
  drawer: {
    kind: 'issue',
    issueId: ISSUE_ID,
    sense: 'complaint',
    topic: 'cleanliness',
    title: CLEANLINESS,
    definition: 'Cleanliness',
    hidden: false,
    coverage: COVERAGE,
    lastMentionedLocalDate: '2026-12-12',
    statistics: statistics(6, 'rising'),
    commentComparison: {
      population: 'current_analysed_comments',
      mentionedCount: 6,
      otherCount: 24,
      mentionedAverage: 3,
      othersAverage: 4.5,
    },
    causeRows: CLEANLINESS_ROWS,
    linkedConcerns: [SERIOUS_GROUP],
    historyCoverage: 'twelve_months',
    twelveMonthSeries: supportMonths(
      { startLocalDate: '2026-01-01', endLocalDate: '2026-12-16' },
      [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 4],
    ),
    evidence: {
      access: 'permitted',
      examples: [{ inboxItemId: ITEM_IDS[2], localDate: '2026-12-12', rating: 2 }],
      search: COMPLAINT_SEARCH,
    },
    liveEvidence: [],
  },
}

export const CONCERN_DETAIL: ReadyDetail<GuestVoiceConcernDetail> = {
  ...MARK,
  status: 'ready',
  drawer: {
    kind: 'concern',
    target: CONCERN_TARGET,
    title: 'Reported health concern',
    issueName: CLEANLINESS,
    topic: 'cleanliness',
    reviewCount: 2,
    lastReportedLocalDate: '2026-12-10',
    coverage: COVERAGE,
    monthlySeries: supportMonths(SELECTED_DATES, [0, 2]),
    evidence: {
      access: 'permitted',
      examples: [{ inboxItemId: ITEM_IDS[1], localDate: '2026-12-10', rating: 1 }],
      search: COMPLAINT_SEARCH,
    },
    liveEvidence: [],
  },
}

export const TOPIC_DETAIL: ReadyDetail<GuestVoiceTopicDetail> = {
  ...MARK,
  status: 'ready',
  drawer: {
    kind: 'topic',
    topic: 'cleanliness',
    assessment: ASSESSMENT,
    coverage: COVERAGE,
    likedCauses: [
      {
        issueId: null,
        name: CLEANLINESS,
        reviewCount: 2,
        causeRows: [{ label: 'Clean', reviewCount: 2 }],
      },
    ],
    dislikedCauses: [
      {
        issueId: ISSUE_ID,
        name: CLEANLINESS,
        reviewCount: 6,
        causeRows: CLEANLINESS_ROWS,
      },
    ],
    linkedConcerns: [SERIOUS_GROUP],
  },
}

export const STATUS_DETAILS: readonly GuestVoiceDetailResult[] = [
  { ...MARK, status: 'not_found' },
  { ...MARK, status: 'refresh_required' },
  { ...MARK, status: 'disabled' },
  { ...MARK, status: 'preparing' },
  { ...MARK, status: 'unknown_total' },
  { ...MARK, status: 'failed', reason: 'scope_changed' },
]
