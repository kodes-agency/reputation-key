// The reads behind the Inbox detail pane, and what the pane derives from them: the
// item with its detail, the notes, the error, and the retry. The handling history
// starts with them rather than when the thread mounts after them, so it is not a
// third read in a chain; the thread shows it (`inbox-thread.tsx`).
import { queryOptions, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { inboxKeys } from '#/shared/queries/query-keys'
import { inboxHistoryQueryOptions } from './inbox-history-query'
import { replyRefetchInterval } from '#/contexts/reputation/inbox/ui/page/inbox-cache-policy'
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
function interruptedDraft(detail: InboxItemDetailResult | undefined, error: unknown) {
  if (!detail?.replyEditor || detail.item.sourceType !== 'review') return null
  if (error && typeof error === 'object') {
    if (
      'status' in error &&
      typeof error.status === 'number' &&
      error.status >= 400 &&
      error.status < 500 &&
      ![408, 409, 429].includes(error.status)
    )
      return null
    if (
      'code' in error &&
      ['forbidden', 'unauthorized', 'scope_denied', 'not_found'].includes(
        String(error.code),
      )
    )
      return null
  }
  const { replyInputVersion: _input, replyBodyFrame: _frame, ...rest } = detail
  return {
    ...rest,
    replyDraftingAvailable: false,
    replyEditor: { status: 'unavailable' as const },
  }
}

export function useInboxDetailQueries(
  inboxFns: Pick<
    InboxServerFns,
    'getInboxItemDetail' | 'getInboxNotes' | 'getInboxItemHistory'
  >,
  id: string,
  enabled: boolean,
  fallbackItem: InboxItem | null,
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
  const detail = useMemo(
    () =>
      failed
        ? interruptedDraft(detailQuery.data, detailQuery.error)
        : (detailQuery.data ?? null),
    [detailQuery.data, detailQuery.error, failed],
  )
  return {
    detail,
    notes: notesQuery.data ?? [],
    // Unavailable means there is nothing to show. A background refetch that
    // fails after an earlier success leaves the notes on screen, and saying
    // they are unavailable beneath them would contradict what the rail shows.
    notesUnavailable: notesQuery.isError && notesQuery.data === undefined,
    isLoading: detailQuery.isLoading || notesQuery.isLoading,
    currentItem: detail?.item ?? fallbackItem,
    error: failed && !detail ? 'This item couldn’t be loaded.' : null,
    retrying: isRetrying(detailQuery, notesQuery),
    refetch: () => {
      void detailQuery.refetch()
      void notesQuery.refetch()
    },
    polledStatus: detail?.item.status,
    polledReply: detail?.reply,
  }
}
