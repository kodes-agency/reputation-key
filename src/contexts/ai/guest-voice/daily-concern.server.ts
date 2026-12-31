import type { ConcernGroup } from '../application/read-models/guest-voice-v2-concerns'
import { lastMentionedLocalDate } from '../application/read-models/guest-voice-v2-recency'
import {
  coverageWithin,
  hasPendingWork,
  isFullyAssessed,
} from '../domain/guest-voice-coverage'
import type { DailyConcern } from './contracts'
import { dailyReportWindow } from './local-date.contracts'
import {
  expectedSource,
  GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT,
} from './guest-voice-v2-resolve.server'
import type {
  GuestVoiceLinkAccess,
  GuestVoiceReadContext,
} from './get-read-context.server'

/**
 * Start with the same ordered groups as Customer voice. Work is more selective
 * than history. Only a current review in an open handling cycle qualifies during
 * the first fourteen local calendar days. Neither an urgent queue nor an example
 * of a group establishes that it still needs attention.
 */
export async function dailyConcern(
  context: GuestVoiceReadContext,
  groups: readonly ConcernGroup[],
  links: GuestVoiceLinkAccess,
): Promise<DailyConcern> {
  const open = groups.length ? await openDailyReports(context, links) : new Set<string>()
  if (!open || open === 'read_failed') return 'unavailable'
  for (const { item, reviews } of groups) {
    const active = reviews.filter((review) => open.has(review.reviewId))
    const lastLocalDate = lastMentionedLocalDate(active)
    if (lastLocalDate) {
      return {
        key: item.key,
        openCount: active.length,
        lastLocalDate,
      }
    }
  }
  // The automatic Customer voice selection always contains the entire daily
  // window. Its older comments still count on that page, even when unassessed.
  const recent = coverageWithin(
    context.period.selected.reviews,
    dailyReportWindow(context.today),
  )
  if (recent.textReviewCount === 0 || isFullyAssessed(recent)) return null
  if (recent.breakdown.status === 'unknown')
    return recent.breakdown.reason === 'starting' ? 'checking' : 'unavailable'
  return hasPendingWork(recent) ? 'checking' : 'unavailable'
}

/** The brief, its detail and each Inbox page use the same live membership.
 * A pinned historical window cannot extend a report's time on the brief. */
export async function openDailyReports(
  { source, today, period }: GuestVoiceReadContext,
  { openItemIds, readers }: Pick<GuestVoiceLinkAccess, 'openItemIds' | 'readers'>,
  original?: ReadonlySet<string>,
): Promise<ReadonlySet<string> | 'read_failed' | null> {
  if (!openItemIds) return null
  const { startLocalDate, endLocalDate } = dailyReportWindow(today)
  const candidates = period.build.current.filter(
    (r) =>
      r.urgentReason !== null &&
      (r.localDate >= startLocalDate || original?.has(r.reviewId)) &&
      r.localDate <= endLocalDate,
  )
  const ids = new Set<string>()
  try {
    for (let i = 0; i < candidates.length; i += GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT) {
      const batch = candidates.slice(i, i + GUEST_VOICE_EXAMPLE_LOOKUP_LIMIT)
      const open = await openItemIds(batch.map((review) => review.reviewId))
      const current = batch.filter((review) => open.has(review.reviewId))
      if (current.length === 0) continue
      const checked = await readers.currentSourceMembers({
        sourceEpoch: source.sourceEpoch,
        timezone: source.timezone,
        candidates: current.map(expectedSource),
      })
      if (checked.status !== 'checked') return 'read_failed'
      for (const review of current) {
        if (!checked.members.has(review.reviewId)) return null
        ids.add(review.reviewId)
      }
    }
    return ids
  } catch {
    return 'read_failed'
  }
}
