// Serious reports: every review assessed as urgent, once, under its reported reason and
// the primary complaint that survives in the issue groups (or none). The groups, their
// order and their members are the same for the Monday check-in and the interactive
// views; only their names differ. The weekly read keeps its issue titles; an
// interactive summary leads with the fixed reason, never a cause, and carries nothing
// but the group's own counts and latest day.
import { MAX_URGENT } from './guest-voice-v2-limits'
import type { ReviewUrgentReasonV3 } from '#/shared/analysis/review-analysis-v3'
import {
  hasPendingWork,
  isFullyAssessed,
  type PeriodCoverage,
} from '../../domain/guest-voice-coverage'
import type {
  GuestVoiceConcernCoverage,
  GuestVoiceConcernSummary,
  GuestVoiceDisplayLabel,
  GuestVoiceSeriousConcerns,
  GuestVoiceSeriousReports,
  UrgentConcernItem,
} from '../../guest-voice/contracts'
import type {
  GuestVoiceIssueGroup,
  GuestVoiceReview,
} from '../../guest-voice/guest-voice-v2-facts.contracts'
import { REVIEW_TOPIC_LABELS_V3 } from '#/shared/analysis/review-topic-taxonomy'
import { primaryComplaint } from './guest-voice-v2-selection'
import { lastMentionedLocalDate } from './guest-voice-v2-recency'
import { issueTitles, type InteractiveIssueLabel } from './guest-voice-v2-titles'
import { issueSenseKey, tallyIssues } from './guest-voice-v2-tally'

const OTHER_TITLES: Readonly<Record<ReviewUrgentReasonV3, string>> = {
  health: 'Reported health concerns',
  safety: 'Reported safety concerns',
  discrimination: 'Reported discrimination',
  legal_threat: 'Reported legal threats',
}
export type ConcernGroup = Readonly<{
  item: UrgentConcernItem
  reviews: readonly GuestVoiceReview[]
}>

/** The weekly titles of the complaint issues these reviews name. */
function complaintTitles(
  reviews: readonly GuestVoiceReview[],
  groups: ReadonlyMap<string, GuestVoiceIssueGroup>,
): ReadonlyMap<string, string> {
  return issueTitles(
    [...tallyIssues(reviews).values()].filter((t) => t.sense === 'complaint'),
    groups,
  )
}

/**
 * One review, one primary surviving issue + reason. Hidden issues remain visible.
 * `titles` are the weekly complaint titles of the same reviews, when the caller has
 * already worked them out.
 */
export function groupSeriousConcerns(
  reviews: readonly GuestVoiceReview[],
  groups: ReadonlyMap<string, GuestVoiceIssueGroup>,
  titles: ReadonlyMap<string, string> = complaintTitles(reviews, groups),
): readonly ConcernGroup[] {
  const buckets = new Map<
    string,
    { issueId: string | null; reason: ReviewUrgentReasonV3; reviews: GuestVoiceReview[] }
  >()
  for (const review of new Map(reviews.map((r) => [r.reviewId, r])).values()) {
    if (review.urgentReason === null) continue
    const surviving = {
      ...review,
      mentions: review.mentions.filter(
        (m) => m.issueGroupId !== null && groups.has(m.issueGroupId),
      ),
    }
    const issueId = primaryComplaint(surviving)?.issueGroupId ?? null
    const key =
      issueId === null
        ? `other:${review.urgentReason}`
        : `issue:${issueId}:${review.urgentReason}`
    const bucket = buckets.get(key) ?? {
      issueId,
      reason: review.urgentReason,
      reviews: [],
    }
    bucket.reviews.push(review)
    buckets.set(key, bucket)
  }
  return [...buckets]
    .map(([key, bucket]) => {
      const group = bucket.issueId === null ? undefined : groups.get(bucket.issueId)
      return {
        reviews: bucket.reviews,
        item: {
          key,
          issueId: bucket.issueId,
          urgentReason: bucket.reason,
          topic: group?.topic ?? null,
          title: group
            ? (titles.get(group.id) ?? OTHER_TITLES[bucket.reason])
            : OTHER_TITLES[bucket.reason],
          reviewCount: bucket.reviews.length,
          lastReportedLocalDate: lastMentionedLocalDate(bucket.reviews) ?? '',
        },
      }
    })
    .sort(
      (a, b) =>
        b.item.reviewCount - a.item.reviewCount ||
        b.item.lastReportedLocalDate.localeCompare(a.item.lastReportedLocalDate) ||
        a.item.key.localeCompare(b.item.key),
    )
}

export function seriousConcerns(
  groups: readonly ConcernGroup[],
  windowProvisional: boolean,
): GuestVoiceSeriousConcerns {
  return {
    items: groups.slice(0, MAX_URGENT).map((g) => g.item),
    groupCount: groups.length,
    reviewCount: groups.reduce((n, g) => n + g.item.reviewCount, 0),
    remainingGroupCount: Math.max(0, groups.length - MAX_URGENT),
    remainingReviewCount: groups
      .slice(MAX_URGENT)
      .reduce((n, g) => n + g.item.reviewCount, 0),
    coverage: windowProvisional ? 'provisional' : 'complete',
  }
}

/**
 * The name of a group's issue on an interactive view: the same label the issue has
 * everywhere in the read, or none for a reason-only group.
 */
export function concernIssueName(
  context: Readonly<{ issueLabels: ReadonlyMap<string, InteractiveIssueLabel> }>,
  item: Pick<UrgentConcernItem, 'issueId' | 'topic'>,
): GuestVoiceDisplayLabel | null {
  if (item.issueId === null) return null
  const label = context.issueLabels.get(issueSenseKey(item.issueId, 'complaint'))
  if (label !== undefined) return label.name
  return item.topic === null
    ? null
    : { text: REVIEW_TOPIC_LABELS_V3[item.topic], source: 'automatic' }
}

/** A group as an interactive view names it: built field by field, so no member leaks. */
export function concernSummary(
  group: ConcernGroup,
  title: string,
  issueName: GuestVoiceDisplayLabel | null,
): GuestVoiceConcernSummary {
  const { item } = group
  return {
    key: item.key,
    issueId: item.issueId,
    urgentReason: item.urgentReason,
    topic: item.topic,
    title,
    issueName,
    reviewCount: item.reviewCount,
    lastReportedLocalDate: item.lastReportedLocalDate,
  }
}

/**
 * Whether the reports can be all of them: every selected comment assessed, work still
 * owed, or settled with comments that will never be assessed (or an unknown breakdown).
 */
export function concernCoverage(selected: PeriodCoverage): GuestVoiceConcernCoverage {
  if (isFullyAssessed(selected)) return 'complete'
  return hasPendingWork(selected) ? 'provisional' : 'partial'
}

function reviewsIn(summaries: readonly GuestVoiceConcernSummary[]): number {
  return summaries.reduce((n, summary) => n + summary.reviewCount, 0)
}

/**
 * Every group in order: the first ten as `items`, every other one as `additionalItems`,
 * so a page can reveal the rest without another read. Each review is in one group, so
 * the totals are distinct reviews.
 */
export function seriousReports(
  summaries: readonly GuestVoiceConcernSummary[],
  coverage: GuestVoiceConcernCoverage,
): GuestVoiceSeriousReports {
  const additionalItems = summaries.slice(MAX_URGENT)
  return {
    items: summaries.slice(0, MAX_URGENT),
    additionalItems,
    groupCount: summaries.length,
    reviewCount: reviewsIn(summaries),
    remainingGroupCount: additionalItems.length,
    remainingReviewCount: reviewsIn(additionalItems),
    coverage,
  }
}
