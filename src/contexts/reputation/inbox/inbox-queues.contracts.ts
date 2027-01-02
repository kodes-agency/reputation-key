// A contract may not import a server port, so the filter shape comes through
// the public API, as a type.
import type { InboxFilters } from '#/contexts/reputation/public-api'
import type { ReviewId, UserId } from '#/shared/domain/ids'
import { inboxError } from '../domain/inbox-errors'
import {
  replyQueueStage,
  type ReplyQueueStage as InboxReplyStage,
} from '#/shared/domain/reply-queue-stage'

// `replied` and `handled` are the closed folders of the two kinds (ADR 0057,
// amended 2026-10-28). `closed`, every closed item whatever its kind, stays a
// valid key for API compatibility; the rail no longer lists it, and the client
// reads an old `queue=closed` address as `replied`.
export const INBOX_QUEUES = [
  'reply',
  'approval',
  'waiting',
  'older',
  'replied',
  'feedback',
  'handled',
  'escalated',
  'mine',
  'closed',
  'open',
] as const

export type InboxQueue = (typeof INBOX_QUEUES)[number]

// One reply-stage rule for the server stage lookup and the browser queue
// matcher; see its module header for why it lives in shared/domain.
export { replyQueueStage, type InboxReplyStage }

export type InboxReplyStages = Readonly<{
  awaiting: ReadonlyArray<ReviewId>
  waiting: ReadonlyArray<ReviewId>
}>

export type InboxQueueFilterContext = Readonly<{
  viewerId: UserId
  canManageReplies: boolean
  replyStages: InboxReplyStages
}>

export const REPLY_STAGE_QUEUES: ReadonlySet<InboxQueue> = new Set([
  'reply',
  'approval',
  'waiting',
  'older',
])

/** The queues that exist only with reply stages: `reply` and `older` are also read without them. */
export const STAGE_ONLY_QUEUES: ReadonlySet<InboxQueue> = new Set(['approval', 'waiting'])

/**
 * Whether a list shows open Reviews of any age: All open, opened for a named
 * period or topic, as a number counted over that period was. `reply` and `older`
 * always split, so together they hold every Review of the period that needs a reply.
 */
export function showsEveryAge(
  queue: InboxQueue | undefined,
  named: Readonly<{ from?: Date | string; to?: Date | string; issue?: string }>,
): boolean {
  return (
    queue === 'open' &&
    (named.from !== undefined || named.to !== undefined || named.issue !== undefined)
  )
}

/** Open Reviews that need a reply, on one side of the Older rule (shared/db/older-reviews.ts). */
function needsReplyFilters(
  ctx: InboxQueueFilterContext,
  olderReviews: NonNullable<InboxFilters['olderReviews']>,
): InboxFilters {
  // Without reply stages (the rail's reply row then reads "Open") no stage decides
  // the queue, so no stage is withheld.
  if (!ctx.canManageReplies) return { status: 'open', sourceType: 'review', olderReviews }
  return {
    status: 'open',
    sourceType: 'review',
    replyStage: {
      match: 'exclude',
      reviewIds: [...ctx.replyStages.awaiting, ...ctx.replyStages.waiting],
    },
    olderReviews,
  }
}

export function queueToFilters(
  queue: InboxQueue,
  ctx: InboxQueueFilterContext,
): InboxFilters {
  if (STAGE_ONLY_QUEUES.has(queue) && !ctx.canManageReplies) {
    throw inboxError('forbidden', 'Reply queues require reply.manage')
  }

  switch (queue) {
    case 'reply':
      return needsReplyFilters(ctx, 'exclude')
    case 'older':
      return needsReplyFilters(ctx, 'only')
    case 'approval':
      return {
        status: 'open',
        sourceType: 'review',
        replyStage: { match: 'include', reviewIds: ctx.replyStages.awaiting },
      }
    case 'waiting':
      return {
        status: 'open',
        sourceType: 'review',
        replyStage: { match: 'include', reviewIds: ctx.replyStages.waiting },
      }
    case 'replied':
      return { status: 'closed', sourceType: 'review' }
    case 'feedback':
      return { status: 'open', sourceType: 'feedback' }
    case 'handled':
      return { status: 'closed', sourceType: 'feedback' }
    case 'escalated':
      return { isEscalated: true }
    case 'mine':
      // Not split by age: somebody chose to hand these items over.
      return { status: 'open', assignedTo: ctx.viewerId }
    case 'closed':
      return { status: 'closed' }
    case 'open':
      return { status: 'open', olderReviews: 'exclude' }
  }
}
