import { INBOX_BULK_LIMIT } from '#/contexts/reputation/inbox/contracts'
import type { InboxItem } from '#/contexts/reputation/public-api'

export function visibleInboxSelection(
  ids: readonly string[],
  visible: ReadonlySet<string>,
) {
  const kept = ids.filter((id) => visible.has(id))
  return kept.length === ids.length ? ids : kept
}

export function toggleInboxSelection(
  previous: ReadonlyArray<string>,
  id: string,
): ReadonlyArray<string> {
  if (previous.includes(id)) return previous.filter((selected) => selected !== id)
  if (previous.length >= INBOX_BULK_LIMIT) return previous
  return [...previous, id]
}

export function removeInboxSelection(
  previous: ReadonlyArray<string>,
  id: string,
): ReadonlyArray<string> {
  return previous.includes(id) ? previous.filter((selected) => selected !== id) : previous
}

export function reconcileInboxPageItems(
  items: ReadonlyArray<InboxItem>,
  updated: InboxItem,
  visible: boolean,
): ReadonlyArray<InboxItem> {
  if (!visible) return items.filter((item) => item.id !== updated.id)
  return items.map((item) =>
    item.id === updated.id
      ? {
          ...item,
          status: updated.status,
          isEscalated: updated.isEscalated,
          escalatedAt: updated.escalatedAt,
          escalatedBy: updated.escalatedBy,
          escalationResolvedAt: updated.escalationResolvedAt,
          escalationResolvedBy: updated.escalationResolvedBy,
          assignedTo: updated.assignedTo,
          // A person's level (ADR 0071): the row's Urgent tint and High cue
          // follow a priority command at once. The suggestion (`attention`)
          // stays the list's own until the folder re-read.
          managerPriority: updated.managerPriority,
          managerPrioritySetBy: updated.managerPrioritySetBy,
          managerPrioritySetAt: updated.managerPrioritySetAt,
          replyState: updated.replyState,
          updatedAt: updated.updatedAt,
        }
      : item,
  )
}
