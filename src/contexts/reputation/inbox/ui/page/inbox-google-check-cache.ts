// Both Google checks can find a reply before the Inbox worker closes the item.

import type { QueryClient, QueryFilters } from '@tanstack/react-query'
import { inboxKeys } from '#/shared/queries/query-keys'

/** Delay before re-reading data a background job writes shortly after a command. */
export const BULLMQ_ACTIVITY_LAG_MS = 2500

/**
 * When the item is re-read after a check found the reply on Google. The reply
 * is recorded, an outbox fact is queued and the Inbox consumer closes the item,
 * which takes a few seconds. Re-read at once (it may already be closed), then
 * after the usual worker lag, then once more with the thread and the folders,
 * which also covers a slow queue.
 */
export const GOOGLE_REPLY_CLOSE_REREAD_DELAYS_MS: ReadonlyArray<number> = [
  0,
  BULLMQ_ACTIVITY_LAG_MS,
  8000,
]

// A non-cancelling invalidation joins an existing Retry or Load more. Its
// response can predate the closure, so give only that query one fresh read.
// A removed or refused query must stay gone.
export function refreshAfterPendingReads(qc: QueryClient, filters: QueryFilters) {
  for (const read of qc.getQueryCache().findAll(filters)) {
    // An offline append or retry still owns the request it will resume.
    if (read.state.fetchStatus === 'idle') continue
    void read.promise?.then(
      () => {
        // The immediate and final passes can join the same Load more.
        if (read.state.status !== 'success' || read.state.fetchStatus !== 'idle') return
        return qc.invalidateQueries(
          { predicate: (query) => query === read },
          { cancelRefetch: false },
        )
      },
      () => undefined,
    )
  }
  void qc.invalidateQueries(filters, { cancelRefetch: false })
}

/**
 * The item is closing through the event path: re-read it a few times while that
 * lands. The detail read that sees the status change also reaches
 * `inboxCachePolicy.onItemFolderChanged`; the last read's thread and folder
 * invalidation is for the pane that is no longer observing.
 */
export function rereadAfterGoogleReplyFound(
  qc: QueryClient,
  itemId: string,
  immediateRead: 'schedule' | 'started' = 'schedule',
): void {
  // The publication check already started its own exact read. Later passes
  // must not cancel that read or a manager's explicit retry.
  const lastDelay = GOOGLE_REPLY_CLOSE_REREAD_DELAYS_MS.at(-1)
  for (const delay of GOOGLE_REPLY_CLOSE_REREAD_DELAYS_MS) {
    if (delay === 0 && immediateRead === 'started') continue
    setTimeout(() => {
      const refresh = (filters: QueryFilters) => {
        if (immediateRead === 'schedule') {
          void qc.invalidateQueries(filters)
          return
        }
        if (delay === lastDelay) refreshAfterPendingReads(qc, filters)
        else void qc.invalidateQueries(filters, { cancelRefetch: false })
      }
      refresh({ queryKey: inboxKeys.detail(itemId), exact: true })
      if (delay !== lastDelay) return
      refresh({ queryKey: inboxKeys.history(itemId) })
      refreshAfterPendingReads(qc, { queryKey: inboxKeys.lists() })
      refresh({ queryKey: inboxKeys.counts() })
      refresh({ queryKey: inboxKeys.lastVisitCount() })
    }, delay)
  }
}
