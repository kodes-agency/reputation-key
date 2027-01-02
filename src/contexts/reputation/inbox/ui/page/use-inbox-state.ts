// Inbox list state — cursor-paginated list backed by TanStack Query.
// Receives the getInboxItems server fn as a param per src/components/CONTEXT.md "Server-function boundary".
// useInfiniteQuery owns fetch/cache/race-cancellation; filter changes are debounced
// into the query key (300ms) so typing doesn't refetch per keystroke. Optimistic
// status updates + bulk reload use data patches / invalidateQueries (targeted,
// never router.invalidate()). Navigation sub-hook lives in inbox-state-helpers.
import { hashKey, useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import type { InboxServerFns } from './types'
import type { getInboxItemsFn } from '#/contexts/reputation/server/inbox'
import { useEffect, useCallback, useMemo, useRef, useState } from 'react'
import type { InboxFilterValues } from '#/contexts/reputation/inbox/ui/page/inbox-filters'
import type { InboxItem, Cursor, InboxQueue } from '#/contexts/reputation/public-api'
import {
  INBOX_PAGE_SIZE,
  ReviewSetUnavailable,
} from '#/contexts/reputation/inbox/ui/page/inbox-search-schema'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  selectedItemPresenceAction,
  useInboxNavigation,
  useSelectedItemDeparture,
  type InboxNavigate,
  type SelectedItemDeparture,
} from './inbox-state-helpers'
import { reconcileInboxPageItems, removeInboxSelection } from './inbox-selection'
import { itemMatchesQueue } from './inbox-queues'
import { useDebouncedValue } from './use-debounced-value'
import { priorityFilterLevels } from './inbox-priority-filter'
import { useScopedInboxSelection } from './use-scoped-inbox-selection'
import {
  inboxCachePolicy,
  inboxListPagesRefetchInterval,
  isReplyPolled,
} from './inbox-cache-policy'
import {
  canReadInbox,
  deniesInboxItem,
  InboxAccessLost,
  keepsInboxDraft,
  watchInboxAccess,
} from './inbox-access-policy'
import { refreshAfterPendingReads } from './inbox-google-check-cache'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'

type InboxPage = {
  items: ReadonlyArray<InboxItem>
  nextCursor: Cursor | null
  totalCount: number | null
  openReportCount?: number
  responseCutoff: Date
  viewedUpTo: Date | null
}

type ReplyPollObservation = Readonly<{
  organizationId: string | undefined
  filters: InboxFilterValues
  polledItemIds: ReadonlySet<string>
}>

function useViewedUpToLatch(
  organizationId: string | undefined,
  pageViewedUpTo: Date | null | undefined,
): Date | null {
  const [latch, setLatch] = useState<{
    organizationId: string | undefined
    value: Date | null | undefined
  }>({ organizationId: undefined, value: undefined })

  useEffect(() => {
    // eslint-disable-next-line react-hooks-js/set-state-in-effect -- the first successful server page is an external watermark snapshot; latch it once so the visit mutation cannot erase row dots
    setLatch((current) => {
      if (current.organizationId !== organizationId) {
        return { organizationId, value: pageViewedUpTo }
      }
      if (current.value !== undefined || pageViewedUpTo === undefined) return current
      return { organizationId, value: pageViewedUpTo }
    })
  }, [organizationId, pageViewedUpTo])

  return latch.organizationId === organizationId ? (latch.value ?? null) : null
}

function useReplySettlementInvalidation(
  organizationId: string | undefined,
  filters: InboxFilterValues,
  items: ReadonlyArray<InboxItem>,
  queryClient: QueryClient,
): void {
  const observation = useRef<ReplyPollObservation | null>(null)

  useEffect(() => {
    const polledItemIds = new Set<string>()
    for (const item of items) {
      if (isReplyPolled(item.replyState)) polledItemIds.add(item.id)
    }
    const previous = observation.current
    const sameScope =
      previous !== null &&
      previous.organizationId === organizationId &&
      previous.filters === filters
    if (sameScope) {
      for (const id of previous.polledItemIds) {
        if (!polledItemIds.has(id)) {
          inboxCachePolicy.onListReplySettled(queryClient)
          break
        }
      }
    }
    observation.current = { organizationId, filters, polledItemIds }
  }, [filters, items, organizationId, queryClient])
}

function useSelectedItemPresence(
  qc: QueryClient,
  selectedId: string | undefined,
  items: ReadonlyArray<InboxItem>,
  isPending: boolean,
  onNavigate: InboxNavigate,
  departure: SelectedItemDeparture,
  listUpdatedAt: number,
): void {
  const checkedAt = useRef<number | null>(null)
  const seenSelectedId = useRef<string | undefined>(undefined)
  useEffect(() => {
    const action = selectedItemPresenceAction(
      seenSelectedId.current,
      selectedId,
      isPending,
      items,
      departure,
    )
    if (action === 'reset') seenSelectedId.current = undefined
    if (action === 'remember') seenSelectedId.current = selectedId
    if (action !== 'verify') checkedAt.current = null
    if (action === 'verify' && selectedId && checkedAt.current !== listUpdatedAt) {
      checkedAt.current = listUpdatedAt
      refreshAfterPendingReads(qc, {
        queryKey: inboxKeys.detail(selectedId),
        exact: true,
      })
    }
    // The re-read's own cache update re-runs this effect with a fresh answer:
    // `fetching` keeps the pane meanwhile, so it is issued once.
    if (action === 'refresh' && selectedId) {
      void qc.refetchQueries({ queryKey: inboxKeys.detail(selectedId), exact: true })
    }
    if (action === 'close') {
      seenSelectedId.current = undefined
      onNavigate({ to: '.', search: (previous) => ({ ...previous, itemId: undefined }) })
    }
  }, [qc, selectedId, items, isPending, onNavigate, departure, listUpdatedAt])
}

function useInboxListQuery(
  orgId: string | undefined,
  queue: InboxQueue,
  filters: InboxFilterValues,
  getInboxItems: typeof getInboxItemsFn,
  getMatchingReviews: NonNullable<InboxServerFns['getMatchingReviews']>,
  selectedId: string | undefined,
) {
  // Debounce the filters used for BOTH the query key and the fetch args, so the
  // list refetches once 300ms after the user stops typing — not per keystroke.
  const voice = filters.voice
  const delayed = useDebouncedValue(filters, 300)
  // Switch Property and evidence immediately. Never show the previous
  // Property's interactive rows while a new authorization is outstanding.
  const debouncedFilters =
    voice || delayed.voice || filters.propertyId !== delayed.propertyId
      ? filters
      : delayed
  const qc = useQueryClient()
  const queryKey = inboxKeys.list({ queue, ...debouncedFilters })
  const scope = hashKey(queryKey)
  const [unavailable, setUnavailable] = useState<{ scope: string; id?: string }>()
  if (unavailable && (scope !== unavailable.scope || selectedId !== unavailable.id)) {
    // Keep an explanation after replacing the URL. A later selection,
    // including the same link opened again, gets a fresh access check.
    setUnavailable(scope === unavailable.scope && !selectedId ? { scope } : undefined)
  }
  useEffect(() => {
    const { voice, propertyId } = debouncedFilters
    return watchInboxAccess(
      qc,
      inboxKeys.list({ queue, ...debouncedFilters }),
      propertyId,
      voice,
      selectedId,
      (id) => setUnavailable({ scope, id }),
    )
  }, [qc, queue, debouncedFilters, selectedId, scope])

  const query = useInfiniteQuery({
    queryKey,
    // Preserve a cached refusal long enough to drop the URL item before
    // trying the queue again.
    retryOnMount: !(
      selectedId && deniesInboxItem(qc.getQueryState(queryKey)?.error, selectedId)
    ),
    queryFn: ({ pageParam }): Promise<InboxPage> => {
      if (debouncedFilters.voice) {
        if (!debouncedFilters.propertyId) throw new Error('Missing Customer voice scope')
        return getMatchingReviews(
          debouncedFilters.propertyId,
          debouncedFilters.voice,
          pageParam,
        )
      }
      return getInboxItems({
        data: {
          ...debouncedFilters,
          attention: priorityFilterLevels(debouncedFilters.attention),
          queue,
          cursor: pageParam ? btoa(JSON.stringify(pageParam)) : undefined,
          limit: INBOX_PAGE_SIZE,
        },
      })
    },
    initialPageParam: undefined as Cursor | undefined,
    ...(voice && { gcTime: 0, retry: false, refetchOnMount: 'always' as const }),
    getNextPageParam: (last: InboxPage) => last.nextCursor ?? undefined,
    enabled: (activeQuery) => !!orgId && canReadInbox(activeQuery),
    refetchInterval: (activeQuery) =>
      // A waiting reply on an earlier page must not keep polling a refused set.
      activeQuery.state.error instanceof ReviewSetUnavailable
        ? false
        : inboxListPagesRefetchInterval(activeQuery.state.data?.pages),
  })

  return {
    query,
    scope,
    debouncedFilters,
    isFilterPending: hashKey(inboxKeys.list({ queue, ...filters })) !== scope,
    unavailableItem: !!unavailable,
  }
}

function inboxListError(
  query: ReturnType<typeof useInboxListQuery>['query'],
  voice: InboxFilterValues['voice'],
) {
  // A failed policy lookup can retry this exact set in place. Leaving
  // for Customer voice would discard the manager's unsaved note.
  if (
    voice &&
    query.error instanceof ReviewSetUnavailable &&
    !keepsInboxDraft(query.error)
  )
    return query.error
  if (!hasFailed(query)) return null
  return voice ? 'These reviews couldn’t be loaded.' : 'The inbox couldn’t be loaded.'
}

function countOpenReports(
  pages: readonly InboxPage[] | undefined,
  items: readonly InboxItem[],
) {
  const latest = pages?.at(-1)
  // A complete single page can incorporate a newer detail. Across pages,
  // withhold completion while any loaded row still contradicts it.
  if (
    latest?.openReportCount === 0 ||
    (latest &&
      pages?.length === 1 &&
      !latest.nextCursor &&
      latest.items.length === latest.totalCount)
  )
    return items.filter((item) => item.status === 'open').length
  return latest?.openReportCount
}

function useInboxRows(
  orgId: string | undefined,
  qc: QueryClient,
  voice: InboxFilterValues['voice'],
  query: ReturnType<typeof useInboxListQuery>['query'],
  debouncedFilters: InboxFilterValues,
) {
  const pages =
    voice && (!query.isFetchedAfterMount || query.isError) ? undefined : query.data?.pages
  const items = useMemo(() => pages?.flatMap((page) => page.items) ?? [], [pages])
  const pageViewedUpTo = pages?.[0]?.viewedUpTo
  const viewedUpTo = useViewedUpToLatch(orgId, pageViewedUpTo)

  // A polled row can disappear because provider confirmation closed it, or it
  // can remain in the folder with a terminal outcome. Either transition makes
  // the summary badges stale. Scope identity prevents filter/org changes from
  // being mistaken for settlement.
  useReplySettlementInvalidation(orgId, debouncedFilters, items, qc)
  // A failed append can leave earlier pages stale. Retry the queue before
  // offering that cursor again, so an append cannot clear the error.
  const nextCursor = query.isError ? null : (pages?.at(-1)?.nextCursor ?? null)
  const totalCount = pages?.[0]?.totalCount ?? 0
  const openReportCount = voice?.detail.startsWith('open:')
    ? countOpenReports(pages, items)
    : undefined
  const responseCutoff = pages?.[0]?.responseCutoff ?? null

  return {
    pages,
    items,
    viewedUpTo,
    nextCursor,
    totalCount,
    openReportCount,
    responseCutoff,
  }
}

function useRestoreSelection(
  query: ReturnType<typeof useInboxListQuery>['query'],
  restoring: boolean,
  hasPages: boolean,
  onNavigate: InboxNavigate,
  unavailableItem: boolean,
) {
  // A reload starts with page one. Follow only the verified set's cursors,
  // stopping on a match, exhaustion or refusal. Never open an arbitrary URL id.
  const { fetchNextPage, isFetching, hasNextPage, isFetchedAfterMount, error } = query
  const denied =
    unavailableItem ||
    error instanceof InboxAccessLost ||
    error instanceof ReviewSetUnavailable
  useEffect(() => {
    if (!restoring || (!denied && (!isFetchedAfterMount || isFetching))) return
    if (!denied && hasPages && hasNextPage) {
      void fetchNextPage({ cancelRefetch: false })
    } else if (denied || hasPages) {
      // An exhausted set or refusal is definitive. Keep the link intact on a transport error.
      onNavigate({
        to: '.',
        replace: true,
        search: (previous) => ({ ...previous, itemId: undefined }),
      })
    }
  }, [
    restoring,
    denied,
    isFetchedAfterMount,
    isFetching,
    hasPages,
    hasNextPage,
    fetchNextPage,
    onNavigate,
  ])
}

// A failed refresh hides the rows and counts. Keep only the pane opened
// from this exact finding. A refusal clears the cached pages and a new
// selection must wait for a successful read of its own.
function useSelectedInboxRow(
  query: ReturnType<typeof useInboxListQuery>['query'],
  items: readonly InboxItem[],
  selectedId: string | undefined,
  finding: string | undefined,
) {
  const [verified, setVerified] = useState<string>()
  const retained =
    query.isError && finding && finding === verified ? query.data?.pages : undefined
  const selectionRows = useMemo(
    () => retained?.flatMap((page) => page.items) ?? items,
    [retained, items],
  )
  const selectedItem = useMemo(
    () =>
      selectedId ? (selectionRows.find((item) => item.id === selectedId) ?? null) : null,
    [selectionRows, selectedId],
  )
  const current = selectedItem ? finding : undefined
  if (verified !== current) setVerified(current)
  return { selectedItem, selectionRows }
}

export function useInboxState(
  orgId: string | undefined,
  queue: InboxQueue,
  viewerId: string | undefined,
  filters: InboxFilterValues,
  selectedId: string | undefined,
  onNavigate: InboxNavigate,
  getInboxItems: typeof getInboxItemsFn,
  /** Reply stages are available; without them `reply` is every open Review. */
  hasReplyStages = true,
  getMatchingReviews: InboxServerFns['getMatchingReviews'] = () => {
    throw new Error('Customer voice lookup unavailable')
  },
) {
  const qc = useQueryClient()
  const { handleRowClick, closeDetail } = useInboxNavigation(onNavigate)

  const voice = filters.voice
  const { query, scope, debouncedFilters, isFilterPending, unavailableItem } =
    useInboxListQuery(
      orgId,
      queue,
      filters,
      getInboxItems,
      getMatchingReviews,
      selectedId,
    )

  const {
    pages,
    items,
    viewedUpTo,
    nextCursor,
    totalCount,
    openReportCount,
    responseCutoff,
  } = useInboxRows(orgId, qc, voice, query, debouncedFilters)
  const { selectedIds, setSelectedIds } = useScopedInboxSelection(
    orgId,
    queue,
    filters,
    items,
  )

  // Close only an item that was visible and then left this queue. A direct
  // itemId may legitimately name an item outside the queue and loads detail
  // through its independently authorized query. An open item whose own reply
  // moved it to another reply queue stays open (D8, `selectedItemDeparture`).
  const { selectedItem, selectionRows } = useSelectedInboxRow(
    query,
    items,
    selectedId,
    voice ? hashKey([orgId, scope, selectedId]) : undefined,
  )
  const denied = unavailableItem || deniesInboxItem(query.error, selectedId)
  const presentId = denied || (voice && !selectedItem) ? undefined : selectedId
  useRestoreSelection(
    query,
    Boolean(selectedId && !presentId),
    !!pages,
    onNavigate,
    unavailableItem,
  )
  const [pendingNoteId, setPendingNoteId] = useState<string>()
  const departure = useSelectedItemDeparture(
    qc,
    queue,
    presentId,
    query.dataUpdatedAt,
    hasReplyStages,
    pendingNoteId,
  )
  useSelectedItemPresence(
    qc,
    presentId,
    selectionRows,
    query.isPending,
    onNavigate,
    departure,
    query.dataUpdatedAt,
  )

  // Optimistic in-place patch after a detail status change (mark-read / escalate /
  // archive): update the item across all loaded pages, or drop it if its new
  // status no longer matches the active filter. Replaces the old setItems callback.
  const patchItem = useCallback(
    (u: InboxItem) => {
      const visible =
        debouncedFilters.voice !== undefined ||
        itemMatchesQueue(u, queue, viewerId, hasReplyStages)
      if (!visible) {
        setSelectedIds((previous) => removeInboxSelection(previous, u.id))
      }
      // Like a note, a late status response cannot authorize a refused list.
      const cached = qc.getQueryCache().find<InfiniteData<InboxPage>>({
        queryKey: inboxKeys.list({ queue, ...debouncedFilters }),
      })
      if (cached?.state.status !== 'success' || !cached.state.data) return
      const data = cached.state.data
      const pages = data.pages.map((p) => ({
        ...p,
        items: reconcileInboxPageItems(p.items, u, visible),
      }))
      cached.setState({ data: { ...data, pages } })
    },
    [qc, queue, viewerId, hasReplyStages, debouncedFilters, setSelectedIds],
  )

  // Bulk update → clear selection, refetch the list (targeted), close detail.
  const handleBulkDone = useCallback(() => {
    setSelectedIds([])
    inboxCachePolicy.onBulkCommandSettled(qc)
    if (selectedId) closeDetail()
  }, [selectedId, qc, closeDetail, setSelectedIds])

  return {
    selectedItem: presentId ? selectedItem : null,
    selectedItemId: presentId,
    setPendingNoteId,
    unavailableItem,
    items,
    totalCount,
    openReportCount,
    nextCursor,
    hasLoadedSuccessfully: query.isSuccess && query.isFetchedAfterMount,
    responseCutoff,
    viewedUpTo,
    isLoading: query.isPending,
    /** The filters have changed, and the list and its total still answer the ones before. */
    isFilterPending,
    error: inboxListError(query, voice),
    // The error panel stays while Try again reads (`hasFailed` above), its button busy.
    isRetrying: isRetrying(query),
    selectedIds,
    setSelectedIds,
    // A background refresh must finish rebuilding the loaded pages before
    // we append another. A click before the busy state renders joins it.
    loadAction: { isPending: query.fetchStatus !== 'idle' },
    loadMore: async () => {
      await query.fetchNextPage({ cancelRefetch: false })
    },
    refetch: () => {
      void query.refetch()
    },
    patchItem,
    handleRowClick,
    closeDetail,
    handleBulkDone,
  }
}
