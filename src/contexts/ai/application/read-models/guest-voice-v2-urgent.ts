// The Urgent strip of the Guest voice 2.0 check-in. An Urgent review is one where a
// guest reported a risk to safety or health, discrimination or a legal threat (the AI's
// attention, with its reason). The strip lists them by the problem they report so each
// has a drawer to open, one card per issue however many reviews report it.
//
// A manager hiding an issue does not hide its Urgent reviews: the strip is a safety
// signal, not a ranking, and the alert has already gone out for each.
//
// The strip is the weekly reader's alone. Interactive views state a serious report only
// through the concern groups themselves (`concernReasonsByIssue`, and the summaries in
// `guest-voice-v2-concerns`): these cards' titles, counts and causes never reach them,
// and nothing here picks a review to quote.
import type { ReviewUrgentReasonV3 } from '#/shared/analysis/review-analysis-v3'
import { groupSeriousConcerns, type ConcernGroup } from './guest-voice-v2-concerns'
import { issueAnswerName, issueDisplayTitle } from './guest-voice-v2-titles'
import { lastMentionedLocalDate } from './guest-voice-v2-recency'
import type { FixFirstItem } from '../../guest-voice/contracts'
import type { GuestVoiceReview } from '../../guest-voice/guest-voice-v2-facts.contracts'
import {
  MAX_CAUSES,
  URGENT_REASON_SEVERITY,
  mostSevereUrgentReason,
  statisticsOfIssue,
  topCauses,
  type CountedReviews,
  type SectionInput,
} from './guest-voice-v2-sections'
import { issueSenseKey } from './guest-voice-v2-tally'

import { MAX_URGENT } from './guest-voice-v2-limits'

export type UrgentSection = Readonly<{
  items: readonly FixFirstItem[]
  /** Urgent reviews no card stands for: they name no problem, or the cards are full. */
  otherCount: number
}>

function latestDay(reviews: readonly GuestVoiceReview[]): string {
  return reviews.reduce(
    (latest, review) => (review.localDate > latest ? review.localDate : latest),
    '',
  )
}

export function urgentSection(
  input: SectionInput,
  counted: CountedReviews,
  concerns: readonly ConcernGroup[] = groupSeriousConcerns(input.current, input.groups),
): UrgentSection {
  const byIssue = new Map<string, GuestVoiceReview[]>()
  let otherCount = 0
  for (const concern of concerns) {
    const groupId = concern.item.issueId
    if (groupId === null) {
      otherCount += concern.reviews.length
      continue
    }
    const reviews = byIssue.get(groupId)
    if (reviews === undefined) byIssue.set(groupId, [...concern.reviews])
    else reviews.push(...concern.reviews)
  }

  const built: Array<Readonly<{ item: FixFirstItem; count: number; day: string }>> = []
  for (const [groupId, reviews] of byIssue) {
    const group = input.groups.get(groupId)
    const tally = counted.issues.get(issueSenseKey(groupId, 'complaint'))
    if (group === undefined || tally === undefined) {
      otherCount += reviews.length
      continue
    }
    built.push({
      count: reviews.length,
      day: latestDay(reviews),
      item: {
        issueId: groupId,
        title:
          counted.titles.get('complaint')?.get(groupId) ??
          issueDisplayTitle(group, tally),
        answerName: issueAnswerName(group, tally),
        lastMentionedLocalDate: lastMentionedLocalDate(reviews) ?? '',
        topic: group.topic,
        causes: topCauses(tally, MAX_CAUSES),
        urgentReason: mostSevereUrgentReason(reviews),
        statistics: statisticsOfIssue(input, counted, tally),
      },
    })
  }
  built.sort(
    (left, right) =>
      right.count - left.count ||
      right.day.localeCompare(left.day) ||
      left.item.issueId.localeCompare(right.item.issueId),
  )
  return {
    items: built.slice(0, MAX_URGENT).map(({ item }) => item),
    otherCount:
      otherCount + built.slice(MAX_URGENT).reduce((sum, { count }) => sum + count, 0),
  }
}

/**
 * The serious reason an interactive card may show for its issue: the most severe reason
 * among the concern groups that issue leads. A review whose primary complaint is another
 * issue adds nothing here, whatever else it names.
 */
export function concernReasonsByIssue(
  concerns: readonly ConcernGroup[],
): ReadonlyMap<string, ReviewUrgentReasonV3> {
  const severity = (reason: ReviewUrgentReasonV3) =>
    URGENT_REASON_SEVERITY.indexOf(reason)
  const reasons = new Map<string, ReviewUrgentReasonV3>()
  for (const { item } of concerns) {
    if (item.issueId === null) continue
    const known = reasons.get(item.issueId)
    if (known === undefined || severity(item.urgentReason) < severity(known))
      reasons.set(item.issueId, item.urgentReason)
  }
  return reasons
}
