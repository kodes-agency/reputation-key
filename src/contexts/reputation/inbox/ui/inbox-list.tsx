import { InboxActiveFilters } from '#/contexts/reputation/inbox/ui/page/inbox-active-filters'
import { InboxListHeader } from '#/contexts/reputation/inbox/ui/page/inbox-list-header'
import { INBOX_BULK_LIMIT } from '#/contexts/reputation/inbox/contracts'
import type {
  Cursor,
  InboxItem,
  InboxSort,
  InboxQueue,
} from '#/contexts/reputation/public-api'
import { InboxBulkActions } from '#/contexts/reputation/inbox/ui/page/inbox-bulk-actions'
import { InboxRowPlaceholders } from '#/components/layout/page-state-loading'
import { LoadMoreButton } from '#/components/ui/load-more-button'
import { PHONE_LIST_CARD } from '#/components/ui/phone-list-card'
import { cn } from '#/shared/class-names/utils'
import type { InboxServerFns } from '#/contexts/reputation/inbox/ui/page/types'
import type { InboxAssignmentOption } from '#/contexts/reputation/inbox/ui/page/inbox-owner-view'
import { useMemo, type ReactNode, type RefObject } from 'react'
import {
  countActiveInboxFilters,
  type InboxListFilterValues,
} from '#/contexts/reputation/inbox/ui/page/inbox-filters'
import {
  InboxListEmpty,
  InboxListError,
  InboxListOlderLine,
} from '#/contexts/reputation/inbox/ui/page/inbox-list-states'
import type { InboxCurrentUser } from '#/contexts/reputation/inbox/ui/inbox-case-toolbar-props'
import type { ReviewSetUnavailable } from './page/inbox-search-schema'
import { InboxListRow } from '#/contexts/reputation/inbox/ui/page/inbox-list-row'

export interface InboxListPanelProps {
  compactRows?: boolean
  onCompactRowsChange?: (compact: boolean) => void
  queue: InboxQueue
  /** Reply stages are available; without them the reply queue reads "Open". */
  hasReplyStages: boolean
  queueLabel: string
  finding?: ReactNode
  notice?: ReactNode
  /** At organization scope every row names its property. */
  showPropertyNames: boolean
  totalCount: number
  /** What the queue holds before any search or filter; null until its count has arrived. */
  queueTotal: number | null
  /** Older Reviews may be open outside this list, so an empty one speaks of new ones. */
  mayHaveOlder: boolean
  /** The Reviews this list leaves under Older; null until their count has arrived. */
  olderCount: number | null
  onShowOlder: () => void
  searchQ: string | undefined
  filters: InboxListFilterValues
  sort: InboxSort
  items: readonly InboxItem[]
  selectedIds: readonly string[]
  activeItemId: string | undefined
  isLoading: boolean
  /** The filters or the search just changed: the rows and the total are of those before. */
  isFilterPending?: boolean
  error: string | ReviewSetUnavailable | null
  onRetry: () => void
  /** Try again is reading; the error panel stays, its button busy. */
  isRetrying?: boolean
  nextCursor: Cursor | null
  loadAction: { isPending: boolean }
  listRef: RefObject<HTMLDivElement | null>
  onSearchChange: (q: string | undefined) => void
  onFiltersChange: (patch: Partial<InboxListFilterValues>) => void
  onSortChange: (sort: InboxSort) => void
  /** Drops the search and every filter in one navigation; the sort stays. */
  onClearFilters: () => void
  onToggleSelect: (id: string) => void
  onSelectAll: () => void
  onDeselectAll: () => void
  onRowClick: (item: InboxItem) => void
  onLoadMore: (cursor?: Cursor) => Promise<void>
  onBulkDone: () => void
  bulkUpdateFn: InboxServerFns['bulkUpdateInboxStatus']
  bulkAssignFn: InboxServerFns['bulkAssignInboxItems']
  assignmentOptions: ReadonlyArray<InboxAssignmentOption>
  currentUser?: InboxCurrentUser
  viewedUpTo: Date | null
  isCompactLayout: boolean
  selectionMode?: boolean
  onStartSelection?: () => void
  /** The compact layout's queue button, which leads the header's one bar. */
  queueControl?: ReactNode
  /** The way to the other kind's queue: the list's first row, which scrolls with it. */
  queueShortcut?: ReactNode
  /**
   * What the empty To handle queue offers beside its explanation (a way to set up
   * the page feedback comes from). Mounted only while that state shows, so what it
   * reads is read only then.
   */
  feedbackEmptyAction?: ReactNode
}

function isNarrowed(props: InboxListPanelProps): boolean {
  return !!props.searchQ || countActiveInboxFilters(props.filters) > 0
}

/** The whole list is on screen, and the Reviews somebody misses in it may be under Older. */
function endsWithOlderLine(props: InboxListPanelProps): boolean {
  const { olderCount } = props
  if (props.error || props.isLoading || props.nextCursor || olderCount === 0) return false
  // A search or filter that found something needs no second place to look.
  return isNarrowed(props) ? props.items.length === 0 : olderCount !== null
}

function renderListContent(props: InboxListPanelProps): ReactNode {
  // The failure comes first: a retry resets the query to pending, and the panel
  // must stay, its button busy, rather than give way to the skeleton.
  if (props.error) {
    return (
      <InboxListError
        error={props.error}
        onRetry={props.onRetry}
        isRetrying={props.isRetrying ?? false}
      />
    )
  }
  if (props.isLoading) {
    return <InboxRowPlaceholders compact={props.compactRows} />
  }
  if (props.items.length === 0) {
    return (
      <InboxListEmpty
        queue={props.queue}
        hasReplyStages={props.hasReplyStages}
        mayHaveOlder={props.mayHaveOlder}
        isFiltered={isNarrowed(props)}
        searching={!!props.searchQ}
        onClearFilters={props.onClearFilters}
        feedbackAction={props.feedbackEmptyAction}
      />
    )
  }
  return (
    <InboxList
      finding={!!props.finding}
      compactRows={props.compactRows ?? false}
      items={props.items}
      selectedIds={props.selectedIds}
      activeItemId={props.activeItemId}
      onToggleSelect={props.onToggleSelect}
      onRowClick={props.onRowClick}
      selectionMode={props.selectionMode}
      allProperties={props.showPropertyNames}
      assignmentOptions={props.assignmentOptions}
      currentUser={props.currentUser}
      viewedUpTo={props.viewedUpTo}
    />
  )
}

/**
 * What the chips row says the filters left. The list's title says it beside the queue
 * rail, and an open search in its own bar: then the row does not say it again.
 */
function chipsCount({
  isCompactLayout,
  searchQ,
  totalCount,
  queueTotal,
}: InboxListPanelProps) {
  if (!isCompactLayout || searchQ) return null
  return { shown: totalCount, total: queueTotal }
}

/** Renders nothing until there is a next page and the initial load is done. */
function InboxLoadMore({
  nextCursor,
  loadedCount,
  totalCount,
  isLoading,
  loadAction,
  onLoadMore,
}: {
  nextCursor: Cursor | null
  loadedCount: number
  totalCount: number
  isLoading: boolean
  loadAction: { isPending: boolean }
  onLoadMore: (cursor?: Cursor) => Promise<void>
}) {
  if (!nextCursor || isLoading) return null
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-4">
      <span className="text-xs tabular-nums text-muted-foreground">
        {loadedCount} of {totalCount}
      </span>
      <LoadMoreButton
        variant="raised"
        loading={loadAction.isPending}
        onLoadMore={() => void onLoadMore(nextCursor)}
      />
    </div>
  )
}

export function InboxListPanel(props: InboxListPanelProps) {
  const {
    queueLabel,
    totalCount,
    queueTotal,
    searchQ,
    filters,
    sort,
    items,
    selectedIds,
    isLoading,
    nextCursor,
    loadAction,
    listRef,
    onSearchChange,
    onFiltersChange,
    onSortChange,
    onClearFilters,
    onSelectAll,
    onDeselectAll,
    onBulkDone,
    bulkUpdateFn,
    bulkAssignFn,
    assignmentOptions,
    isCompactLayout,
    onLoadMore,
    onStartSelection,
    queue,
  } = props
  // After a failure the total is 0, which would read as nothing left.
  const isTotalUnknown = isLoading || !!props.isFilterPending || !!props.error
  return (
    // The panel is the whole screen on a phone: a right border would be a 1px
    // line at the screen edge that makes every bar 1px narrower. There it has the
    // page's ground, which the card of rows stands out from.
    <div
      data-inbox-list-panel
      className="flex h-full flex-col overflow-hidden border-r max-md:border-r-0 max-md:bg-background"
    >
      <InboxListHeader
        compactRows={props.compactRows ?? false}
        onCompactRowsChange={props.onCompactRowsChange}
        finding={props.finding}
        queueLabel={queueLabel}
        queueControl={props.queueControl}
        totalCount={totalCount}
        queueTotal={queueTotal}
        searchQ={searchQ}
        onSearchChange={onSearchChange}
        queue={queue}
        filters={filters}
        onFiltersChange={onFiltersChange}
        sort={sort}
        isLoading={isTotalUnknown}
        onSortChange={onSortChange}
        onClearFilters={onClearFilters}
        onStartSelection={onStartSelection}
        isCompactLayout={isCompactLayout}
        selectionToolbar={
          selectedIds.length > 0 ? (
            <InboxBulkActions
              selectedIds={selectedIds}
              items={items}
              onDone={onBulkDone}
              bulkUpdateFn={bulkUpdateFn}
              bulkAssignFn={bulkAssignFn}
              assignmentOptions={assignmentOptions}
              onSelectAll={onSelectAll}
              onClearSelection={onDeselectAll}
            />
          ) : undefined
        }
      />
      <InboxActiveFilters
        filters={filters}
        // Beside the queue rail the header's own select says the order.
        sort={isCompactLayout ? sort : 'newest'}
        count={isTotalUnknown ? null : chipsCount(props)}
        onFiltersChange={onFiltersChange}
        onSortChange={onSortChange}
        searching={searchQ !== undefined}
        onClearFilters={onClearFilters}
      />
      <div
        ref={listRef}
        tabIndex={-1}
        aria-busy={isLoading}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {props.queueShortcut}
        {/* On a phone what stands above brings its own air. */}
        {props.notice && <div className="p-3 max-md:pt-0">{props.notice}</div>}
        {renderListContent(props)}
        <InboxLoadMore
          nextCursor={nextCursor}
          loadedCount={items.length}
          totalCount={totalCount}
          isLoading={isLoading}
          loadAction={loadAction}
          onLoadMore={onLoadMore}
        />
        {endsWithOlderLine(props) && (
          <InboxListOlderLine onShowOlder={props.onShowOlder} />
        )}
      </div>
    </div>
  )
}

export function InboxList({
  finding,
  items,
  selectedIds,
  activeItemId,
  selectionMode = false,
  compactRows = false,
  allProperties = false,
  assignmentOptions = [],
  currentUser,
  viewedUpTo = null,
  onToggleSelect,
  onRowClick,
}: Readonly<{
  finding?: boolean
  items: ReadonlyArray<InboxItem>
  selectedIds: ReadonlyArray<string>
  activeItemId: string | undefined
  selectionMode?: boolean
  compactRows?: boolean
  allProperties?: boolean
  assignmentOptions?: ReadonlyArray<InboxAssignmentOption>
  currentUser?: InboxCurrentUser
  viewedUpTo?: Date | null
  onToggleSelect: (id: string) => void
  onRowClick: (item: InboxItem) => void
}>) {
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectionAtLimit = selectedIds.length >= INBOX_BULK_LIMIT
  return (
    <div
      role="list"
      aria-label="Inbox items"
      className={cn('flex flex-col', PHONE_LIST_CARD)}
    >
      {items.map((item) => (
        <InboxListRow
          key={item.id}
          finding={finding}
          compactRows={compactRows}
          item={item}
          isChecked={selectedSet.has(item.id)}
          isActive={activeItemId === item.id}
          selectionAtLimit={selectionAtLimit}
          selectionMode={selectionMode || selectedIds.length > 0}
          allProperties={allProperties}
          assignmentOptions={assignmentOptions}
          currentUser={currentUser}
          viewedUpTo={viewedUpTo}
          onToggleSelect={onToggleSelect}
          onOpen={onRowClick}
        />
      ))}
    </div>
  )
}
