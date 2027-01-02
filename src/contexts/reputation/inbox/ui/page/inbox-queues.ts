import {
  Archive,
  CircleCheck,
  CircleUserRound,
  Flag,
  History,
  Inbox,
  Layers,
  MessageSquareLock,
  MessageSquareText,
  Reply,
  Send,
  ShieldCheck,
  Star,
} from 'lucide-react'
import { replyQueueStage } from '#/contexts/reputation/inbox/inbox-queues.contracts'
import type {
  InboxItem,
  InboxQueue,
  InboxQueueCounts,
} from '#/contexts/reputation/public-api'
import type { ReplyQueueStage } from '#/shared/domain/reply-queue-stage'
import type { LucideIcon } from 'lucide-react'
import { STAR_FILLED_CLASS } from '../inbox-detail-helpers'

export type InboxQueueItem = Readonly<{
  key: InboxQueue
  label: string
  icon: LucideIcon
}>

/** The two kinds of work the Inbox holds, which the rail names and the rows mark. */
export type InboxKind = 'review' | 'feedback'

/**
 * The glyph that stands for a kind wherever the Inbox names it: the rail's
 * headings, a feedback row's "Private" badge and the detail header. A Review is
 * the rating star in the rating token; private feedback is the locked message
 * in the quiet ink, so a colour never carries the kind alone (the words always
 * do).
 */
export const KIND_GLYPH: Readonly<
  Record<InboxKind, Readonly<{ icon: LucideIcon; className: string }>>
> = {
  review: { icon: Star, className: STAR_FILLED_CLASS },
  feedback: { icon: MessageSquareLock, className: 'text-muted-foreground' },
}

const QUEUE_ITEMS: Readonly<Record<InboxQueue, InboxQueueItem>> = {
  reply: { key: 'reply', label: 'Needs reply', icon: Inbox },
  approval: { key: 'approval', label: 'Awaiting approval', icon: ShieldCheck },
  waiting: { key: 'waiting', label: 'Waiting for Google', icon: Send },
  older: { key: 'older', label: 'Older', icon: History },
  replied: { key: 'replied', label: 'Replied', icon: Reply },
  feedback: { key: 'feedback', label: 'To handle', icon: MessageSquareText },
  handled: { key: 'handled', label: 'Handled', icon: CircleCheck },
  escalated: { key: 'escalated', label: 'Escalated', icon: Flag },
  mine: { key: 'mine', label: 'Mine', icon: CircleUserRound },
  // Kept as a key for compatibility; the rail lists Replied and Handled instead,
  // and an old `queue=closed` address is read as Replied at the URL boundary.
  closed: { key: 'closed', label: 'Closed', icon: Archive },
  // Every open item of both kinds: its own glyph, since the shared views sit
  // below the two sections and it is the one that contains them.
  open: { key: 'open', label: 'All open', icon: Layers },
}

/** Without reply stages the one reply row holds every open Review and reads "Open". */
const REPLY_WITHOUT_STAGES_LABEL = 'Open'

/** The name of All open while it holds older Reviews too (`showsEveryAge`). */
export const ANY_AGE_LABEL = 'All open, any age'

/** Which kind a queue holds, or null for a queue that mixes both. */
const QUEUE_KIND: Readonly<Record<InboxQueue, InboxKind | null>> = {
  reply: 'review',
  approval: 'review',
  waiting: 'review',
  older: 'review',
  replied: 'review',
  feedback: 'feedback',
  handled: 'feedback',
  escalated: null,
  mine: null,
  closed: null,
  open: null,
}

/**
 * What the browser can tell about reply stages from its own permission and
 * capability set. Only a guess: it is the organization's capability set as the
 * page loaded, and a set that failed to load reads as no capabilities at all.
 */
export function canUseReplyQueues(
  canManageReplies: boolean,
  canPublishReplies: boolean,
): boolean {
  return canManageReplies && canPublishReplies
}

/**
 * Whether the Inbox draws reply stages. The server decides, for the scope in
 * view, and says so with the queue counts (`replyStages`): the answer `reply` and
 * the stage counts were decided with, so a label cannot disagree with what it
 * holds. `guess` (see `canUseReplyQueues`) is what a first paint draws until the
 * counts arrive, and the fallback while they cannot (failed, or from a server
 * that predates the answer).
 */
export function resolveReplyStages(
  counts: InboxQueueCounts | undefined,
  guess: boolean,
): boolean {
  return counts?.replyStages ?? guess
}

export function queueKind(queue: InboxQueue): InboxKind | null {
  return QUEUE_KIND[queue]
}

/**
 * The queue as the rail draws it. Without reply stages `reply` is the section's
 * one row of open Reviews, so only its label changes: the key, the icon and the
 * address stay.
 */
export function queueItem(queue: InboxQueue, hasReplyStages = true): InboxQueueItem {
  const item = QUEUE_ITEMS[queue]
  return queue === 'reply' && !hasReplyStages
    ? { ...item, label: REPLY_WITHOUT_STAGES_LABEL }
    : item
}

export function queueLabel(queue: InboxQueue, hasReplyStages = true): string {
  return queueItem(queue, hasReplyStages).label
}

export function queueCount(counts: InboxQueueCounts | undefined, queue: InboxQueue) {
  return counts?.[queue] ?? null
}

const QUEUES_WITHOUT_BADGE: ReadonlySet<InboxQueue> = new Set([
  'older',
  'replied',
  'handled',
  'closed',
])

/**
 * Whether the rail and the queue sheet show the queue's number. Older and the closed
 * lists are not work that waits, so they show none; the title of the open list does.
 */
export function hasQueueBadge(queue: InboxQueue): boolean {
  return !QUEUES_WITHOUT_BADGE.has(queue)
}

type EmptyCopy = Readonly<{ title: string; description?: string }>

/** `newTitle` is for a list that leaves older Reviews out, while some may still be open. */
type QueueEmptyCopy = EmptyCopy & Readonly<{ newTitle?: string }>

const EMPTY_COPY: Readonly<Record<InboxQueue, QueueEmptyCopy>> = {
  reply: {
    title: 'Nothing needs a reply',
    newTitle: 'No new review needs a reply',
    description:
      'New reviews land here as Google delivers them — usually within the hour.',
  },
  approval: {
    title: 'No approvals waiting',
    description: 'Drafts your team sends for approval appear here for you to confirm.',
  },
  waiting: {
    title: 'Nothing in flight',
    description: 'Replies you approve wait here until Google confirms them live.',
  },
  older: {
    title: 'No older reviews',
    description:
      'Reviews from before the day a property’s Inbox starts wait here while they need a reply.',
  },
  replied: {
    title: 'Nothing replied yet',
    description: 'Reviews move here once their reply is live on Google.',
  },
  feedback: {
    title: 'No feedback to handle',
    description:
      'Customers who rate low can send a private note from your customer page. It arrives here, never on Google.',
  },
  handled: {
    title: 'Nothing handled yet',
    description: 'Feedback you mark handled moves here.',
  },
  escalated: { title: 'Nothing escalated' },
  mine: { title: 'Nothing assigned to you' },
  closed: { title: 'Nothing closed yet' },
  open: { title: 'No open items', newTitle: 'No new open items' },
}

const EMPTY_COPY_WITHOUT_STAGES: QueueEmptyCopy = {
  title: 'No open reviews',
  newTitle: 'No new open reviews',
  description: 'New reviews land here as Google delivers them — usually within the hour.',
}

export function inboxEmptyCopy(
  queue: InboxQueue,
  isFiltered: boolean,
  hasReplyStages = true,
  mayHaveOlder = false,
): EmptyCopy {
  if (isFiltered) {
    return {
      title: 'No matches',
      description: 'Try another search or clear the filters.',
    }
  }
  const { newTitle, ...copy } =
    queue === 'reply' && !hasReplyStages ? EMPTY_COPY_WITHOUT_STAGES : EMPTY_COPY[queue]
  return mayHaveOlder && newTitle ? { ...copy, title: newTitle } : copy
}

// The browser mirror of the server stage lookup: both apply the shared
// `replyQueueStage` rule, so an optimistic patch keeps a row exactly where the
// next list read will put it. A review without a reply needs one.
function replyStage(item: InboxItem) {
  return item.replyState ? replyQueueStage(item.replyState) : 'needs_reply'
}

const REPLY_QUEUE_STAGE = {
  reply: 'needs_reply',
  approval: 'awaiting',
  waiting: 'waiting',
  older: 'needs_reply',
} as const

/**
 * The reply stage a reply-stage queue admits, or null for any other queue and
 * for `reply` and `older` without stages, which admit open Reviews at any stage.
 */
export function queueReplyStage(
  queue: InboxQueue,
  hasReplyStages = true,
): ReplyQueueStage | null {
  if (queue === 'reply' || queue === 'older') {
    return hasReplyStages ? REPLY_QUEUE_STAGE[queue] : null
  }
  return queue === 'approval' || queue === 'waiting' ? REPLY_QUEUE_STAGE[queue] : null
}

export function itemMatchesQueue(
  item: InboxItem,
  queue: InboxQueue,
  viewerId: string | undefined,
  hasReplyStages = true,
): boolean {
  switch (queue) {
    // Which open Reviews are older only the server knows: `reply` and `older` admit
    // the same rows here, and the next list read moves a row that changed sides.
    case 'reply':
    case 'approval':
    case 'waiting':
    case 'older': {
      const stage = queueReplyStage(queue, hasReplyStages)
      return (
        item.status === 'open' &&
        item.sourceType === 'review' &&
        (stage === null || replyStage(item) === stage)
      )
    }
    case 'replied':
      return item.status === 'closed' && item.sourceType === 'review'
    case 'feedback':
      return item.status === 'open' && item.sourceType === 'feedback'
    case 'handled':
      return item.status === 'closed' && item.sourceType === 'feedback'
    case 'escalated':
      return item.isEscalated && item.escalationResolvedAt === null
    case 'mine':
      return item.status === 'open' && !!viewerId && item.assignedTo === viewerId
    case 'closed':
      return item.status === 'closed'
    case 'open':
      return item.status === 'open'
  }
}
