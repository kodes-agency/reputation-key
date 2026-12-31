// Inbox state helpers — pure predicates + a navigation sub-hook, split from
// use-inbox-state.ts for line-count compliance. (Paging/error appliers removed —
// TanStack Query owns those now.)

import { useCallback, useSyncExternalStore } from 'react'
import { hashKey, type QueryClient, type QueryState } from '@tanstack/react-query'
import type { InboxSearchParams } from '#/contexts/reputation/inbox/ui/page/inbox-search-schema'
import { replyQueueStage } from '#/contexts/reputation/inbox/inbox-queues.contracts'
import type {
  InboxItem,
  InboxItemDetailResult,
  InboxQueue,
} from '#/contexts/reputation/public-api'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  httpStatus,
  isOrganizationSessionChange,
} from '#/shared/security/expected-refusal'
import { queueReplyStage } from './inbox-queues'

export type InboxNavigate = (opts: {
  to: '.'
  search: (prev: InboxSearchParams) => Partial<InboxSearchParams>
  /** Drop a refused selection or replace transient typeahead without adding history. */
  replace?: boolean
}) => void

export type SelectedItemPresenceAction =
  | 'keep'
  | 'remember'
  | 'close'
  | 'reset'
  | 'refresh'
  | 'verify'

/**
 * What an open item's departure from the loaded queue means, from its detail
 * read: `keep` (its own reply moved it), `refresh` (the detail is older than
 * the list read that dropped it), `verify` (an unsaved note needs a fresh
 * read after the departure) or `close`.
 */
export type SelectedItemDeparture = 'keep' | 'refresh' | 'verify' | 'close'

/**
 * Distinguish an item that left a queue from a direct link whose item was
 * never in that queue. The latter still has an independently authorized
 * detail read and must remain open while that read resolves. An item that left
 * a reply queue is kept or re-read first as `departure` says.
 */
export const selectedItemPresenceAction = (
  seenSelectedId: string | undefined,
  selectedId: string | undefined,
  isLoading: boolean,
  items: ReadonlyArray<InboxItem>,
  departure: SelectedItemDeparture = 'close',
): SelectedItemPresenceAction => {
  if (!selectedId) return 'reset'
  // While the list is not known (loading, or still showing the previous scope's
  // rows) nothing in `items` says anything about this one.
  if (isLoading) return 'keep'
  if (items.some((item) => item.id === selectedId)) return 'remember'
  if (seenSelectedId !== selectedId) return 'keep'
  return departure
}

type DetailReply = InboxItemDetailResult['reply']

function detailReplyStage(reply: DetailReply) {
  // The live Google observation alone has no pending RepKey publication.
  if (!reply || reply.kind === 'google_observation') return 'needs_reply'
  return replyQueueStage(reply)
}

/** Navigation and the pane must agree on whether a failed read can retain a draft. */
export function canRecoverDetail(error: unknown): boolean {
  const status = httpStatus(error)
  if (
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    ![408, 409, 429].includes(status)
  )
    return false
  if (error == null || isOrganizationSessionChange(error)) return false
  const code =
    typeof error === 'object' && 'code' in error
      ? error.code
      : error instanceof Error
        ? error.message
        : error
  return !['forbidden', 'unauthorized', 'scope_denied', 'not_found'].includes(
    String(code),
  )
}

export type SelectedItemDetailState = Readonly<{
  data: InboxItemDetailResult | undefined
  error?: unknown
  status: QueryState['status']
  fetchStatus: QueryState['fetchStatus']
  dataUpdatedAt: number
}>

/**
 * D8: approving, publishing or checking a reply from the open pane moves the
 * item between Needs reply, Awaiting approval and Waiting for Google, and the
 * pane must not close under the manager. But an item also leaves those queues
 * because it was closed, its Property was unassigned, or a filter changed —
 * and those must still close it. So the pane stays only on positive evidence
 * that the reply explains the move. A temporary failure on a later read
 * leaves that evidence intact. A refusal always closes the pane.
 * A detail that does not explain the move but is older than the list
 * read that dropped the item is re-read first, because the list can notice a
 * reply's move before the detail poll does.
 */
export function selectedItemDeparture(
  queue: InboxQueue,
  detail: SelectedItemDetailState | undefined,
  listUpdatedAt: number,
  hasReplyStages = true,
): SelectedItemDeparture {
  // Without reply stages `reply` is every open Review: no reply moves an item out of it.
  const queueStage = queueReplyStage(queue, hasReplyStages)
  if (queueStage === null || !detail?.data) return 'close'
  const { item, reply } = detail.data
  const moved =
    item.status === 'open' &&
    item.sourceType === 'review' &&
    detailReplyStage(reply) !== queueStage
  if (detail.status === 'error')
    return moved && canRecoverDetail(detail.error) ? 'keep' : 'close'
  if (moved) return 'keep'
  if (detail.fetchStatus === 'fetching') return 'keep'
  return detail.dataUpdatedAt < listUpdatedAt ? 'refresh' : 'close'
}

/**
 * `selectedItemDeparture` against the selected item's detail cache entry, which
 * both the detail poll and every command result write. Read by subscription
 * rather than a second `useQuery` observer: an observer shares the query's
 * options, and a query-function-less one would replace the detail query's
 * fetcher for later invalidations.
 */
export function useSelectedItemDeparture(
  qc: QueryClient,
  queue: InboxQueue,
  selectedId: string | undefined,
  listUpdatedAt: number,
  hasReplyStages = true,
  pendingNoteId?: string,
): SelectedItemDeparture {
  // Only updates to this item's detail entry: query-cache events also fire
  // while other components create their queries during render, and reacting to
  // those would update this component in the middle of another one's render.
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!selectedId) return () => {}
      const detailHash = hashKey(inboxKeys.detail(selectedId))
      return qc.getQueryCache().subscribe((event) => {
        if (event.type === 'updated' && event.query.queryHash === detailHash) onChange()
      })
    },
    [qc, selectedId],
  )
  return useSyncExternalStore(
    subscribe,
    () =>
      selectedItemDepartureInCache(
        qc,
        queue,
        selectedId,
        listUpdatedAt,
        hasReplyStages,
        pendingNoteId,
      ),
    () => 'close',
  )
}

export function selectedItemDepartureInCache(
  qc: QueryClient,
  queue: InboxQueue,
  selectedId: string | undefined,
  listUpdatedAt: number,
  hasReplyStages = true,
  pendingNoteId?: string,
): SelectedItemDeparture {
  if (!selectedId) return 'close'
  const state = qc.getQueryState<InboxItemDetailResult>(inboxKeys.detail(selectedId))
  // Completion time cannot tell us whether the read began before the
  // row disappeared. Verify a retained note against that change.
  if (selectedId === pendingNoteId && state?.data) {
    if (state.status === 'error' && !canRecoverDetail(state.error)) return 'close'
    return 'verify'
  }
  return selectedItemDeparture(queue, state, listUpdatedAt, hasReplyStages)
}

/** Stable row-click / close-detail callbacks derived from the navigate fn. */
export function useInboxNavigation(onNavigate: InboxNavigate) {
  const handleRowClick = useCallback(
    (item: InboxItem) =>
      onNavigate({ to: '.', search: (prev) => ({ ...prev, itemId: item.id }) }),
    [onNavigate],
  )
  const closeDetail = useCallback(
    () => onNavigate({ to: '.', search: (prev) => ({ ...prev, itemId: undefined }) }),
    [onNavigate],
  )
  return { handleRowClick, closeDetail }
}
