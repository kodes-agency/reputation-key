import { useCallback, useRef, useState } from 'react'
import { useIsMobile } from '#/components/hooks/use-mobile'
import { useInboxCompactLayout } from '#/contexts/reputation/inbox/ui/page/use-inbox-compact-layout'
import { useInboxDetail } from '#/contexts/reputation/inbox/ui/use-inbox-detail'
import { useInboxState } from '#/contexts/reputation/inbox/ui/page/use-inbox-state'
import { useInboxKeyboardShortcuts } from '#/contexts/reputation/inbox/ui/page/use-inbox-keyboard-shortcuts'
import { useInboxVisitStamp } from '#/contexts/reputation/inbox/ui/page/use-inbox-visit-stamp'
import { useInboxEscalationShortcut } from '#/contexts/reputation/inbox/ui/page/use-inbox-escalation-shortcut'
import { useInboxPriorityShortcut } from '#/contexts/reputation/inbox/ui/page/use-inbox-priority-shortcut'
import { useInboxSelectionActions } from '#/contexts/reputation/inbox/ui/page/use-inbox-selection-actions'
import { usePermissions } from '#/shared/hooks/usePermissions'
import type { ComposerFocusBox } from '#/contexts/reputation/inbox/ui/inbox-detail-content'
import type { InboxSearchParams } from './inbox-search-schema'
import type { InboxServerFns } from './types'
import type { InboxItem } from '#/contexts/reputation/public-api'
import { mergeInboxCommandItem } from './inbox-cache-policy'
import { useInboxQueueState } from './use-inbox-queue-state'
import { useRowsLoading } from './use-rows-loading'
import type { InboxNavigate } from './inbox-state-helpers'

export type InboxPageNav = InboxNavigate

export function useInboxPage(
  orgId: string | undefined,
  viewerId: string | undefined,
  search: InboxSearchParams,
  onNavigate: InboxPageNav,
  inboxFns: InboxServerFns,
  recordInboxVisit: boolean,
) {
  const { can } = usePermissions()
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const composerFocusRef = useRef<ComposerFocusBox['current']>(null)
  const isMobile = useIsMobile()
  const isCompactLayout = useInboxCompactLayout()
  const {
    queue,
    canManageReplies,
    queueViewer,
    queueCounts,
    areCountsComing,
    mayHaveShortcut,
    filters,
  } = useInboxQueueState(orgId, search, inboxFns.getInboxQueueCounts)

  const {
    selectedItem,
    selectedItemId,
    setPendingNoteId,
    unavailableItem,
    items,
    nextCursor,
    hasLoadedSuccessfully,
    responseCutoff,
    viewedUpTo,
    totalCount,
    openReportCount,
    isLoading,
    isFilterPending,
    error,
    isRetrying,
    selectedIds,
    setSelectedIds,
    loadAction,
    loadMore,
    refetch,
    patchItem,
    handleRowClick,
    closeDetail,
    handleBulkDone,
  } = useInboxState(
    orgId,
    queue,
    viewerId,
    filters,
    search.itemId,
    onNavigate,
    inboxFns.getInboxItems,
    canManageReplies,
    inboxFns.getMatchingReviews,
  )

  const areRowsLoading = useRowsLoading({
    isListLoading: isLoading,
    areCountsComing,
    mayHaveShortcut,
    isCompactLayout,
  })

  useInboxVisitStamp({
    organizationId: orgId,
    // The reviews behind a Customer voice finding are not the Inbox: reading them
    // must not mark every new item in the organization as seen.
    enabled: recordInboxVisit && !search.voice,
    hasLoadedSuccessfully,
    responseCutoff,
    stampLastInboxView: inboxFns.stampLastInboxView,
  })

  // Optimistic list sync after a detail status change (mark-read / escalate /
  // archive): delegates to useInboxState.patchItem, which patches the cached
  // infinite-query pages (update status in-place, or drop if it leaves the filter).
  const handleItemStatusChanged = useCallback(
    (commandItem: InboxItem) =>
      patchItem(
        selectedItem?.id === commandItem.id
          ? mergeInboxCommandItem(selectedItem, commandItem)
          : commandItem,
      ),
    [patchItem, selectedItem],
  )

  const detailState = useInboxDetail(selectedItem, !!selectedItemId, inboxFns, {
    selectedItemId,
    finding: !!search.voice,
    onItemStatusChanged: handleItemStatusChanged,
  })
  const resolvedSelectedItem = detailState.currentItem ?? selectedItem

  const focusReplyComposer = useCallback(() => composerFocusRef.current?.('reply'), [])
  const focusNoteComposer = useCallback(() => composerFocusRef.current?.('note'), [])
  const escalation = useInboxEscalationShortcut(resolvedSelectedItem, detailState, can)
  const priority = useInboxPriorityShortcut(resolvedSelectedItem, detailState, can)
  const selectionActions = useInboxSelectionActions(
    items,
    resolvedSelectedItem,
    setSelectedIds,
  )

  const { dismissDetail, openDetail, listRef } = useInboxKeyboardShortcuts({
    items,
    queue,
    routeItemId: search.itemId,
    isMobile,
    selectedItem: resolvedSelectedItem,
    handleRowClick,
    closeDetail,
    focusReplyComposer,
    focusNoteComposer,
    escalation,
    priority,
    toggleSelect: selectionActions.toggleSelectedItem,
    openShortcuts: () => setShortcutsOpen(true),
  })

  return {
    isMobile,
    isCompactLayout,
    queue,
    canManageReplies,
    queueViewer,
    queueCounts,
    shortcutsOpen,
    setShortcutsOpen,
    search,
    unavailableItem,
    filters,
    items,
    nextCursor,
    totalCount,
    openReportCount,
    viewedUpTo,
    isLoading: areRowsLoading,
    isFilterPending,
    error,
    isRetrying,
    selectedIds,
    setSelectedIds,
    loadAction,
    loadMore,
    refetch,
    listRef,
    handleRowClick: openDetail,
    closeDetail: dismissDetail,
    handleBulkDone,
    selectedItem: resolvedSelectedItem,
    detailState,
    setPendingNoteId,
    composerFocusRef,
    handleToggleSelect: selectionActions.toggleItem,
    handleSelectAll: selectionActions.selectAll,
    handleDeselectAll: selectionActions.deselectAll,
  }
}
