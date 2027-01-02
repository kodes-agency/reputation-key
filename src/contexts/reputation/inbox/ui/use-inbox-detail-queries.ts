// The reads behind the Inbox detail pane, and what the pane derives from them: the
// item with its detail, the notes, the error, and the retry. The handling history
// starts with them rather than when the thread mounts after them, so it is not a
// third read in a chain; the thread shows it (`inbox-thread.tsx`).
import { queryOptions, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { ReviewSetUnavailable } from './page/inbox-search-schema'
import { inboxKeys } from '#/shared/queries/query-keys'
import { inboxHistoryQueryOptions } from './inbox-history-query'
import { InboxAccessLost, matchesFindingSource } from './page/inbox-access-policy'
import { canRecoverDetail } from './page/inbox-state-helpers'
import {
  awaitingGoogleReply,
  replyRefetchInterval,
} from '#/contexts/reputation/inbox/ui/page/inbox-cache-policy'
import { useTargetDeadlineRefresh } from '#/contexts/reputation/response-targets/ui/response-target-deadline-refresh'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'

export const inboxDetailQueryOptions = (
  id: string,
  getInboxItemDetail: InboxServerFns['getInboxItemDetail'],
) =>
  queryOptions({
    queryKey: inboxKeys.detail(id),
    queryFn: () => getInboxItemDetail({ data: { inboxItemId: id } }),
    staleTime: 0,
  })

// Keep a mounted draft through a failed refresh, without giving a stale
// detail any authority. Losing access must still unmount the entire pane.
function displayDetail(
  detail: InboxItemDetailResult | undefined,
  failed: boolean,
  error: unknown,
) {
  if (!detail || (failed && !canRecoverDetail(error))) return null
  if (awaitingGoogleReply(detail)) return 'note_only' as const
  if (!failed) return detail
  // A deleted edit can leave its live answer beside a stale editor. The
  // server marks a genuine Google-only answer's editor unavailable.
  if (
    !detail.replyEditor ||
    (detail.reply?.kind === 'google_observation' &&
      detail.replyEditor.status !== 'unavailable')
  )
    return 'note_only' as const
  const { replyInputVersion: _input, replyBodyFrame: _frame, ...rest } = detail
  return {
    ...rest,
    replyDraftingAvailable: false,
    replyEditor: { status: 'unavailable' as const },
  }
}

// Only an ordinary draft can offer a local copy. Never recover one from
// a refused read, a changed source or an outstanding Google lookup.
function pausedReply(
  data: InboxItemDetailResult | undefined,
  display: ReturnType<typeof displayDetail>,
) {
  if (display !== 'note_only' || !data || awaitingGoogleReply(data)) return null
  if (data.item.sourceType !== 'review' || data.replyEditor) return null
  const { reply } = data
  if (reply && (reply.kind === 'google_observation' || reply.status !== 'draft'))
    return null
  return data
}

function detailReadState(
  data: InboxItemDetailResult | undefined,
  display: ReturnType<typeof displayDetail>,
  failed: boolean,
  detailQuery: Pick<UseQueryResult, 'isFetching' | 'errorUpdateCount'>,
) {
  const detail = display === 'note_only' ? null : display
  // An item patch can clear the error without reading Google's answer.
  // Keep Retry busy only after a failure of this particular lookup.
  const lookup = awaitingGoogleReply(data)
  const retryingLookup =
    !!lookup &&
    detailQuery.isFetching &&
    detailQuery.errorUpdateCount > lookup.previousErrors
  const interrupted =
    failed || retryingLookup || (display === 'note_only' && !detailQuery.isFetching)
  // Keep the item's status under observation while its reply is hidden.
  const item = display === 'note_only' ? data?.item : detail?.item
  return { detail, item, retryingLookup, interrupted }
}

/**
 * The item as the detail read gives it. That read does not say why a Review's words
 * are missing; the list row it was opened from does, so the reason comes from there.
 */
function withReasonOfRow(item: InboxItem | undefined, row: InboxItem | null) {
  if (!item || item.id !== row?.id || !row.unavailableReason) return item ?? row
  return { ...item, unavailableReason: row.unavailableReason }
}

function notesRefresh(query: UseQueryResult) {
  if (hasFailed(query)) return 'failed' as const
  return query.fetchStatus !== 'idle' ? ('reading' as const) : undefined
}

// Any read in this tab can discover a deploy before Try again. Keep the
// manager's own draft copyable through recoverable failures and cold retries,
// even if a different read first signalled the reload.
function useCopyableNote(
  id: string,
  query: UseQueryResult,
  display: ReturnType<typeof displayDetail>,
  interrupted: boolean,
) {
  const [failedId, setFailedId] = useState<string>()
  const { error } = query
  const failed =
    query.isError &&
    !(error instanceof InboxAccessLost || error instanceof ReviewSetUnavailable) &&
    canRecoverDetail(error)
  const copyable =
    failed || (failedId === id && query.isPending && query.errorUpdateCount > 0)
  const next = copyable ? id : undefined
  if (next !== failedId) setFailedId(next)
  // A replacement lookup paused offline still has its previous successful
  // cache entry. Try again can reload the tab in this state too.
  return copyable || (display === 'note_only' && interrupted)
}

export function useInboxDetailQueries(
  inboxFns: Pick<
    InboxServerFns,
    'getInboxItemDetail' | 'getInboxNotes' | 'getInboxItemHistory'
  >,
  id: string,
  enabled: boolean,
  fallbackItem: InboxItem | null,
  finding = false,
) {
  const detailQuery = useQuery({
    ...inboxDetailQueryOptions(id, inboxFns.getInboxItemDetail),
    enabled,
    refetchInterval: (query) => replyRefetchInterval(query.state.data?.reply),
  })
  const notesQuery = useQuery({
    queryKey: inboxKeys.notes(id),
    queryFn: () => inboxFns.getInboxNotes({ data: { inboxItemId: id } }),
    enabled,
    staleTime: 0,
  })
  // Nothing here reads it: the thread does, from the same query.
  useQuery({
    ...inboxHistoryQueryOptions(id, inboxFns.getInboxItemHistory),
    enabled,
  })
  useTargetDeadlineRefresh(enabled, detailQuery.data?.responseTarget, detailQuery.refetch)

  const failed = hasFailed(detailQuery)
  // Query observers can render a cached detail before a refresh settles,
  // or before the list observer processes a withdrawal.
  const data =
    finding &&
    detailQuery.data &&
    (!fallbackItem || !matchesFindingSource(fallbackItem, detailQuery.data))
      ? undefined
      : detailQuery.data
  const display = useMemo(
    () => displayDetail(data, failed, detailQuery.error),
    [data, detailQuery.error, failed],
  )
  const { detail, item, retryingLookup, interrupted } = detailReadState(
    data,
    display,
    failed,
    detailQuery,
  )
  const currentItem = useMemo(
    () => withReasonOfRow(item, fallbackItem),
    [item, fallbackItem],
  )
  const canCopyNote = useCopyableNote(id, detailQuery, display, interrupted)
  return {
    detail,
    pausedReply: pausedReply(data, display),
    // Both reads retry together. The detail can recover first while the
    // notes query still has no data and keeps the pane on its skeleton.
    keepNoteOnRetry:
      canCopyNote ||
      display === 'note_only' ||
      (!!detail && notesQuery.isPending && notesQuery.errorUpdateCount > 0),
    canCopyNote,
    notes: notesQuery.data ?? [],
    notesRefresh: notesRefresh(notesQuery),
    // Unavailable means there is nothing to show. A background refetch that
    // fails after an earlier success leaves the notes on screen, and saying
    // they are unavailable beneath them would contradict what the rail shows.
    notesUnavailable: notesQuery.isError && notesQuery.data === undefined,
    isLoading:
      // A cold read paused offline is pending without fetching. A list
      // row alone cannot unlock an editor or its retained draft.
      detailQuery.isPending ||
      notesQuery.isPending ||
      (display === 'note_only' && !interrupted),
    currentItem,
    error:
      (interrupted || canCopyNote) && !detail ? 'This item couldn’t be loaded.' : null,
    retrying: retryingLookup || isRetrying(detailQuery, notesQuery),
    refetch: () => {
      void detailQuery.refetch()
      void notesQuery.refetch()
    },
    polledStatus: item?.status,
    polledReply: detail?.reply,
  }
}
