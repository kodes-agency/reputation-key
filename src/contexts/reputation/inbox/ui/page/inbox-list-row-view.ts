import { effectiveInboxPriority } from '#/contexts/reputation/inbox/contracts'
import type { InboxItem } from '#/contexts/reputation/public-api'
import type { InboxCurrentUser } from '../inbox-case-toolbar-props'
import { resolveInboxOwner, type InboxAssignmentOption } from './inbox-owner-view'
import { replyStateRowLabel } from '../../../replies/ui/message/reply-state-copy'
import { formatCompactAge } from './utils'

export type InboxRowSignal = 'Escalated' | 'Urgent' | 'High' | string

function inboxRowName(item: InboxItem): string {
  return (
    item.reviewerName ?? (item.sourceType === 'feedback' ? 'Guest feedback' : 'Anonymous')
  )
}

function inboxRowContent(item: InboxItem): string {
  if (item.contentAvailability === 'rating_only') {
    return 'Rating only — the guest left no text'
  }
  if (item.contentAvailability === 'unavailable') return 'Content unavailable'
  return item.snippet?.trim() || 'Content unavailable'
}

/**
 * The priority a row prints (ADR 0071): the EFFECTIVE level — a person's,
 * else the AI suggestion the list read (`urgent` or `high` only) — so a
 * manager's Low takes the red off a review the AI calls Urgent, and a
 * manager's Urgent puts it on feedback. Medium and Low are silent here. The
 * list does not tell set from suggested; the toolbar does.
 */
function inboxRowPriority(item: InboxItem): 'Urgent' | 'High' | null {
  const level = effectiveInboxPriority(item.managerPriority, item.attention)?.level
  if (level === 'urgent') return 'Urgent'
  return level === 'high' ? 'High' : null
}

function inboxRowSignals(
  item: InboxItem,
  finding: boolean,
): ReadonlyArray<InboxRowSignal> {
  const signals: string[] = []
  const reply =
    finding && item.status === 'closed' ? 'Replied' : replyStateRowLabel(item.replyState)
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
  const name = inboxRowName(item)
  const signals = inboxRowSignals(item, !!options.finding)
  const isNew = isInboxRowNew(item, options.viewedUpTo)
  const suffix = [...signals, ...(isNew ? ['new'] : [])]
  return {
    name,
    content: inboxRowContent(item),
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
