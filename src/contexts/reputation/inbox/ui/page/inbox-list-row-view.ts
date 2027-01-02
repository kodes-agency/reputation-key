import { effectiveInboxPriority } from '#/contexts/reputation/inbox/contracts'
import type { InboxItem } from '#/contexts/reputation/public-api'
import type { InboxCurrentUser } from '../inbox-case-toolbar-props'
import { resolveInboxOwner, type InboxAssignmentOption } from './inbox-owner-view'
import { replyStateRowLabel } from '../../../replies/ui/message/reply-state-copy'
import { formatCompactAge, formatDayOrMonth } from './utils'

export type InboxRowSignal = 'Escalated' | 'Urgent' | 'High priority' | string

const UNAVAILABLE_REVIEW_SENTENCE: Readonly<
  Record<NonNullable<InboxItem['unavailableReason']>, string>
> = {
  gone_from_google: 'This review is no longer on Google',
  copy_expired: 'Our saved copy of this review has expired',
}

/** What the row can show of the guest's words; null when it has none to show. */
function inboxRowText(item: InboxItem): string | null {
  if (item.contentAvailability === 'rating_only') {
    return 'Rating only — the guest left no text'
  }
  if (item.contentAvailability === 'unavailable') return null
  return item.snippet?.trim() || null
}

/** Why a review has no words to show, in the words of its row and of the open item. */
export function unavailableReviewSentence(
  reason: InboxItem['unavailableReason'],
): string {
  return reason ? UNAVAILABLE_REVIEW_SENTENCE[reason] : 'Review text is not available'
}

function unavailableSentence(item: InboxItem): string {
  if (item.sourceType === 'feedback') return 'The feedback text is not available'
  return unavailableReviewSentence(item.unavailableReason)
}

/**
 * The guest's name, or what stands for it. A review whose content we no longer
 * hold lost its name with it, so its guest is not called anonymous.
 */
function inboxRowName(item: InboxItem, text: string | null): string {
  if (item.reviewerName != null) return item.reviewerName
  if (item.sourceType === 'feedback') return 'Guest feedback'
  return text === null ? 'Review' : 'Anonymous'
}

/**
 * The priority a row prints (ADR 0071): the EFFECTIVE level — a person's,
 * else the AI suggestion the list read (`urgent` or `high` only) — so a
 * manager's Low takes the red off a review the AI calls Urgent, and a
 * manager's Urgent puts it on feedback. Medium and Low are silent here. The
 * list does not tell set from suggested; the toolbar does. A closed row draws
 * none: nothing on it is still waiting.
 */
function inboxRowPriority(item: InboxItem): 'Urgent' | 'High priority' | null {
  if (item.status === 'closed') return null
  const level = effectiveInboxPriority(item.managerPriority, item.attention)?.level
  if (level === 'urgent') return 'Urgent'
  return level === 'high' ? 'High priority' : null
}

/**
 * Where the reply stands. A closed Review also says when it was first replied
 * to; in the finding view that outranks the reply's own state.
 */
function inboxRowReply(item: InboxItem, finding: boolean, now?: Date): string | null {
  const isClosed = item.status === 'closed'
  const repliedAt =
    isClosed && item.sourceType === 'review' ? item.firstReplyPublishedAt : null
  const replied = repliedAt ? `Replied ${formatDayOrMonth(repliedAt, now)}` : null
  if (finding && isClosed) return replied ?? 'Replied'
  return replyStateRowLabel(item.replyState) ?? replied
}

function inboxRowSignals(
  item: InboxItem,
  finding: boolean,
  now?: Date,
): ReadonlyArray<InboxRowSignal> {
  const signals: string[] = []
  const reply = inboxRowReply(item, finding, now)
  if (reply) signals.push(reply)
  if (item.isEscalated && item.escalationResolvedAt === null) signals.push('Escalated')
  const priority = inboxRowPriority(item)
  if (priority) signals.push(priority)
  return signals
}

function isInboxRowNew(item: InboxItem, viewedUpTo: Date | null): boolean {
  return viewedUpTo !== null && new Date(item.createdAt).getTime() > viewedUpTo.getTime()
}

export function inboxRowView(
  item: InboxItem,
  options: Readonly<{
    finding?: boolean
    assignmentOptions: ReadonlyArray<InboxAssignmentOption>
    currentUser?: InboxCurrentUser
    viewedUpTo: Date | null
    now?: Date
  }>,
) {
  const text = inboxRowText(item)
  const name = inboxRowName(item, text)
  const signals = inboxRowSignals(item, !!options.finding, options.now)
  const isNew = isInboxRowNew(item, options.viewedUpTo)
  const suffix = [...signals, ...(isNew ? ['new'] : [])]
  return {
    name,
    content: text ?? unavailableSentence(item),
    signals,
    // The row's tint follows the same test as its "Urgent" label, so the two
    // can never disagree.
    isUrgent: inboxRowPriority(item) === 'Urgent',
    isNew,
    age: formatCompactAge(item.sourceDate, options.now),
    owner: resolveInboxOwner(
      item.assignedTo,
      options.assignmentOptions,
      options.currentUser,
    ),
    accessibleName: `Open ${item.sourceType} from ${name}${suffix.length ? `, ${suffix.join(', ')}` : ''}`,
  }
}
