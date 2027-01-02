// What a reply-time figure says when there is no typical time to show (pure).
//
// Replies written directly on Google count for the reply rate (owner decision,
// 2026-10-17), but a reply Google gave no time for is left out of the typical time:
// RepKey never stands in the time it read Google. So a period can have replied
// reviews and too few reply times, and "nothing replied to yet" beside a 40% reply
// rate would contradict the figure next to it.
import { MIN_EVENTS } from '#/shared/domain/period/period-change'
import type { DashboardData } from '#/contexts/reporting/public-api'

export type ReplyTimeMissing = 'no_reviews' | 'no_replies' | 'too_few_reply_times'

/** Why there is no typical reply time to show, as on Ratings; null when there is one. */
export function replyTimeMissing({
  reviews,
  replied,
  timedReplies,
}: DashboardData['replyPerformance']): ReplyTimeMissing | null {
  if (reviews === 0) return 'no_reviews'
  if (replied === 0) return 'no_replies'
  return timedReplies < MIN_EVENTS ? 'too_few_reply_times' : null
}
