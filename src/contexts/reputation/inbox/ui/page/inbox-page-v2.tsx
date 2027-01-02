// Inbox workspace: fixed queue rail, resizable list, and the v2.1 detail pane.
import type { InboxCtx } from './inbox-types'
import {
  InboxListPanel,
  type InboxListPanelProps,
} from '#/contexts/reputation/inbox/ui/inbox-list'
import { showsEveryAge } from '#/contexts/reputation/inbox/inbox-queues.contracts'
import { queueKind } from './inbox-queues'
import { useInboxPage, type InboxPageNav } from './use-inbox-page'
import { moveToInboxQueue, replaceInboxSearch } from './inbox-navigation'
import type { InboxServerFns } from './types'
import { BackLink } from '#/components/ui/back-link'
import { Alert, AlertTitle } from '#/components/ui/alert'
import { useState, type ReactNode } from 'react'
import { usePermissions } from '#/shared/hooks/usePermissions'
import {
  InboxDetailPaneProvider,
  type InboxDetailPaneEnv,
} from '../inbox-detail-pane-context'
import { Group, Panel, useDefaultLayout } from 'react-resizable-panels'
import { useHydrated } from '#/components/hooks/use-hydrated'
import { useIsMobile } from '#/components/hooks/use-mobile'
import type { InboxSearchParams } from './inbox-search-schema'
import {
  ResizeHandle,
  InboxNoOrgState,
  InboxDetailPane,
  INBOX_PANEL_IDS,
  CLIP_PANEL_CONTENT,
  HYDRATING_LAYOUT_STORAGE,
  inboxLayoutStorage,
  inboxRowSpacingStorage,
} from './inbox-page-parts'
import { InboxDetailSheet } from '../inbox-detail-sheet'
import type { InboxAssignmentOption } from './inbox-owner-view'
import { CLEARED_INBOX_LIST_FILTERS, countActiveInboxFilters } from './inbox-filters'
import { InboxFeedbackSetup } from '../inbox-feedback-setup'
import { InboxQueueBar, InboxQueueShortcutRow } from './inbox-queue-bar'
import { InboxQueueRail } from './inbox-queue-rail'
import { InboxShortcutsDialog } from './inbox-shortcuts-dialog'
import { ANY_AGE_LABEL, queueCount, queueLabel } from './inbox-queues'
import { showsPropertyNames, type InboxPropertyScopeInput } from './inbox-property-scope'
import { InboxPropertySelect } from './inbox-property-select'
import { useInboxPropertyScope } from './use-inbox-property-scope'

type InboxPage = ReturnType<typeof useInboxPage>

function findingLink({ voice, propertyId }: InboxSearchParams, completed: boolean) {
  if (!voice || !propertyId) return undefined
  if (completed)
    return (
      <BackLink
        to="/properties/$propertyId"
        params={{ propertyId }}
        label="Back to Overview"
      />
    )
  return (
    <BackLink
      to="/properties/$propertyId/guests"
      params={{ propertyId }}
      search={{
        range: voice.range,
        dates: voice.pinned
          ? { startLocalDate: voice.startLocalDate, endLocalDate: voice.endLocalDate }
          : undefined,
        detail: voice.detail,
      }}
      label="Back to Customer voice"
    />
  )
}

function listStatus(page: InboxPage): Pick<InboxListPanelProps, 'finding' | 'notice'> {
  const answered = page.totalCount - (page.openReportCount ?? page.totalCount)
  const completed = answered > 0 && answered === page.totalCount
  let notice: string | null = null
  if (page.unavailableItem) notice = 'This review is no longer available to you.'
  else if (completed) notice = 'All reports have been answered.'
  else if (answered)
    notice = `${answered} of ${page.totalCount} reports answered. ${page.totalCount - answered} still open.`

  return {
    finding: findingLink(page.search, completed),
    notice: notice && (
      <Alert variant={page.unavailableItem ? 'info' : 'success'}>
        <AlertTitle wrap>{notice}</AlertTitle>
      </Alert>
    ),
  }
}

const openAtAnyAge = ({ queue, filters }: InboxPage): boolean =>
  showsEveryAge(queue, {
    from: filters.since,
    to: filters.until,
    issue: filters.issue,
  })

/** The open list's name, and what its queue holds before any search or filter. */
function listHeading(
  page: InboxPage,
): Pick<InboxListPanelProps, 'queueLabel' | 'queueTotal'> {
  const queueTotal = queueCount(page.queueCounts, page.queue)
  if (page.search.voice) return { queueLabel: 'Matching reviews', queueTotal }
  // The queue's own number leaves older Reviews out; this list does not.
  if (openAtAnyAge(page)) return { queueLabel: ANY_AGE_LABEL, queueTotal: null }
  return { queueLabel: queueLabel(page.queue, page.canManageReplies), queueTotal }
}

/** Needs reply and All open, unless the list shows every age or no Review at all. */
function leavesOlderOut(page: InboxPage): boolean {
  if (page.search.voice) return false
  if (page.queue === 'reply') return true
  return (
    page.queue === 'open' && !openAtAnyAge(page) && page.filters.sourceType !== 'feedback'
  )
}

/** What a list knows about the older Reviews it leaves out. */
function listOlderReviews(
  page: InboxPage,
): Pick<InboxListPanelProps, 'mayHaveOlder' | 'olderCount'> {
  if (!leavesOlderOut(page)) return { mayHaveOlder: false, olderCount: 0 }
  const olderCount = queueCount(page.queueCounts, 'older')
  // With a reply on its way an older Review is under neither All open nor Older.
  const repliesOnTheirWay =
    page.queue === 'open' &&
    (['approval', 'waiting'] as const).some(
      (stage) => (queueCount(page.queueCounts, stage) ?? 0) > 0,
    )
  // A count that has not arrived is not zero: nothing is claimed before it is known.
  return { mayHaveOlder: olderCount !== 0 || repliesOnTheirWay, olderCount }
}

function listNavigation(
  onNavigate: InboxPageNav,
): Pick<
  InboxListPanelProps,
  'onSearchChange' | 'onFiltersChange' | 'onSortChange' | 'onClearFilters'
> {
  return {
    onSearchChange: (q) => onNavigate(replaceInboxSearch(q)),
    onFiltersChange: (patch) =>
      onNavigate({
        to: '.',
        search: (p) => ({ ...p, ...patch, itemId: undefined }),
      }),
    onSortChange: (sort) =>
      onNavigate({ to: '.', search: (p) => ({ ...p, sort, itemId: undefined }) }),
    // One navigation, so one history entry. The search and the filters go; the
    // sort stays, as it does on every list: it is an order, not a cut.
    onClearFilters: () =>
      onNavigate({
        to: '.',
        search: (p) => ({
          ...p,
          ...CLEARED_INBOX_LIST_FILTERS,
          q: undefined,
          itemId: undefined,
        }),
      }),
  }
}

/** The remembered row spacing. A phone always draws roomy rows and keeps the choice. */
function useRowSpacing(): Required<
  Pick<InboxListPanelProps, 'compactRows' | 'onCompactRowsChange'>
> {
  const isMobile = useIsMobile()
  // The server has no storage: its rows are roomy until the page has hydrated.
  const hydrated = useHydrated()
  const [chosen, setChosen] = useState<boolean>()
  const compact = chosen ?? (hydrated && inboxRowSpacingStorage.readCompact())
  return {
    compactRows: compact && !isMobile,
    onCompactRowsChange: (next) => {
      setChosen(next)
      inboxRowSpacingStorage.write(next)
    },
  }
}

// A finding starts a fresh list and selection. Its rows must never become
// placeholder data for a queue, another Property or a different finding.
export function InboxPageV2(props: Parameters<typeof InboxWorkspace>[0]) {
  const { voice, propertyId } = props.search
  const key = voice
    ? JSON.stringify([props.activePropertyId ?? propertyId, voice])
    : 'queues'
  return <InboxWorkspace key={key} {...props} />
}

function InboxWorkspace({
  ctx,
  search,
  onNavigate,
  inboxFns,
  recordInboxVisit = false,
  activePropertyId,
  assignmentOptions = [],
  scopeLabel = activePropertyId ? 'Property' : 'All properties',
  propertyScope,
}: {
  ctx: InboxCtx
  search: InboxSearchParams
  onNavigate: InboxPageNav
  inboxFns: InboxServerFns
  /** True only for the Organization-wide /inbox route. */
  recordInboxVisit?: boolean
  /** Active property — from route param on /reviews, from search on /inbox. */
  activePropertyId?: string
  assignmentOptions?: ReadonlyArray<InboxAssignmentOption>
  scopeLabel?: string
  /** The properties this viewer can move the Inbox between. */
  propertyScope?: InboxPropertyScopeInput
}) {
  const s = useInboxPage(
    ctx.activeOrganization?.id,
    ctx.user?.id,
    { ...search, propertyId: activePropertyId ?? search.propertyId },
    onNavigate,
    inboxFns,
    recordInboxVisit,
  )
  const scope = useInboxPropertyScope(propertyScope)
  const { can } = usePermissions()
  const [selectionMode, setSelectionMode] = useState(false)
  const rowSpacing = useRowSpacing()
  // Replaces the v2 `autoSaveId` prop, which v4 dropped in favour of an
  // explicit hook. Must run before the no-org early return below. The saved
  // layout is read only after hydration (see `inboxLayoutStorage`); the Group
  // is keyed on it because `defaultLayout` is consumed at mount.
  const hydrated = useHydrated()
  const layout = useDefaultLayout({
    id: 'inbox-layout-v2',
    storage: hydrated ? inboxLayoutStorage : HYDRATING_LAYOUT_STORAGE,
  })

  if (!ctx.activeOrganization?.id) return <InboxNoOrgState />

  const changeQueue = (queue: typeof s.queue) => {
    setSelectionMode(false)
    s.handleDeselectAll()
    onNavigate(moveToInboxQueue(queue))
  }

  /** From the line at the end of a list, which goes away with that list. */
  const showOlder = () => {
    changeQueue('older')
    s.listRef.current?.scrollTo({ top: 0 })
    s.listRef.current?.focus({ preventScroll: true })
  }

  const showPropertyNames = showsPropertyNames(propertyScope, s.search.propertyId)

  const listPanelProps: InboxListPanelProps = {
    ...rowSpacing,
    ...listStatus(s),
    ...listHeading(s),
    ...listOlderReviews(s),
    onShowOlder: showOlder,
    queue: s.queue,
    hasReplyStages: s.canManageReplies,
    showPropertyNames,
    totalCount: s.totalCount,
    searchQ: search.q,
    // Those the queue offers: what it does not offer is not applied (see `s.filters`).
    filters: {
      sourceType: s.filters.sourceType,
      ratingMin: s.filters.ratingMin,
      ratingMax: s.filters.ratingMax,
      attention: s.filters.attention,
      aspect: s.filters.aspect,
      polarity: s.filters.polarity,
      issue: s.filters.issue,
      since: s.filters.since,
      until: s.filters.until,
    },
    sort: search.sort ?? 'newest',
    items: s.items,
    selectedIds: s.selectedIds,
    activeItemId: search.itemId,
    isLoading: s.isLoading,
    isFilterPending: s.isFilterPending,
    error: s.error,
    onRetry: s.refetch,
    isRetrying: s.isRetrying,
    nextCursor: s.nextCursor,
    loadAction: s.loadAction,
    listRef: s.listRef,
    ...listNavigation(onNavigate),
    onToggleSelect: s.handleToggleSelect,
    onSelectAll: s.handleSelectAll,
    onDeselectAll: () => {
      setSelectionMode(false)
      s.handleDeselectAll()
    },
    onRowClick: s.handleRowClick,
    onLoadMore: s.loadMore,
    onBulkDone: s.handleBulkDone,
    bulkUpdateFn: inboxFns.bulkUpdateInboxStatus,
    bulkAssignFn: inboxFns.bulkAssignInboxItems,
    assignmentOptions,
    currentUser: ctx.user,
    viewedUpTo: s.viewedUpTo,
    isCompactLayout: s.isCompactLayout,
    selectionMode,
    onStartSelection: () => setSelectionMode(true),
    // Mounted only while the empty To handle queue shows, so what it asks is asked only then.
    feedbackEmptyAction: (
      <InboxFeedbackSetup
        scopePropertyId={s.search.propertyId}
        propertyChoices={propertyScope?.properties}
        getPortalPresence={inboxFns.getPortalPresence}
      />
    ),
  }

  const propertySelect = (onChosen?: () => void) =>
    scope && (
      <InboxPropertySelect
        scope={scope}
        scopeLabel={scopeLabel}
        queue={s.queue}
        hasReplyStages={s.canManageReplies}
        getInboxPropertyCounts={inboxFns.getInboxPropertyCounts}
        onChosen={onChosen}
      />
    )

  const paneEnv: InboxDetailPaneEnv = {
    detailFns: inboxFns,
    currentUser: ctx.user,
    assignmentOptions,
    composerFocusRef: s.composerFocusRef,
    setPendingNoteId: s.setPendingNoteId,
  }

  return (
    <InboxDetailPaneProvider
      key={JSON.stringify([ctx.activeOrganization.id, ctx.user?.id, can('inbox.write')])}
      value={paneEnv}
    >
      <InboxLayout
        page={s}
        listPanelProps={listPanelProps}
        layout={layout}
        propertySelect={propertySelect}
        changeQueue={changeQueue}
        showPropertyName={showPropertyNames}
      />
    </InboxDetailPaneProvider>
  )
}

function InboxLayout({
  page: s,
  listPanelProps,
  layout: { defaultLayout, onLayoutChanged },
  propertySelect,
  changeQueue,
  showPropertyName,
}: Readonly<{
  page: InboxPage
  listPanelProps: InboxListPanelProps
  layout: ReturnType<typeof useDefaultLayout>
  propertySelect: (onChosen?: () => void) => ReactNode
  changeQueue: (queue: InboxPage['queue']) => void
  showPropertyName: boolean
}>) {
  const voice = s.search.voice
  if (s.isCompactLayout) {
    const queueProps = {
      queue: s.queue,
      counts: s.queueCounts,
      viewer: s.queueViewer,
      onQueueChange: changeQueue,
    }
    return (
      <div className="flex h-full w-full flex-col overflow-hidden max-md:bg-background">
        {/* One list, no wider than a line of a review reads well on a tablet or a sideways phone. */}
        <div className="mx-auto flex h-full w-full max-w-[42.5rem] flex-col md:border-l">
          <InboxListPanel
            {...listPanelProps}
            queueControl={
              !voice && (
                <InboxQueueBar
                  {...queueProps}
                  showsEveryAge={openAtAnyAge(s)}
                  filtered={countActiveInboxFilters(listPanelProps.filters) > 0}
                  scopeControl={propertySelect}
                />
              )
            }
            queueShortcut={!voice && <InboxQueueShortcutRow {...queueProps} />}
          />
        </div>
        <InboxDetailSheet
          open={!!s.selectedItem}
          onOpenChange={(o) => {
            if (!o) s.closeDetail()
          }}
          item={s.selectedItem}
          detailState={s.detailState}
          showPropertyName={showPropertyName}
        />
        <InboxShortcutsDialog open={s.shortcutsOpen} onOpenChange={s.setShortcutsOpen} />
      </div>
    )
  }
  return (
    <div className="flex h-full min-w-0">
      <InboxQueueRail
        queue={voice ? undefined : s.queue}
        counts={s.queueCounts}
        viewer={s.queueViewer}
        scopeControl={voice ? undefined : propertySelect()}
        onQueueChange={changeQueue}
        onOpenShortcuts={() => s.setShortcutsOpen(true)}
      />
      <Group
        key={defaultLayout ? 'saved-layout' : 'default-layout'}
        orientation="horizontal"
        defaultLayout={defaultLayout}
        onLayoutChanged={onLayoutChanged}
        className="h-full min-w-0 flex-1"
      >
        <Panel
          id={INBOX_PANEL_IDS.list}
          defaultSize={400}
          minSize={320}
          maxSize="50%"
          style={CLIP_PANEL_CONTENT}
        >
          <InboxListPanel {...listPanelProps} />
        </Panel>
        <ResizeHandle />
        <InboxDetailPane
          kind={voice ? 'review' : queueKind(s.queue)}
          selectedItem={s.selectedItem}
          detailState={s.detailState}
          onClose={s.closeDetail}
          showPropertyName={showPropertyName}
        />
      </Group>
      <InboxShortcutsDialog open={s.shortcutsOpen} onOpenChange={s.setShortcutsOpen} />
    </div>
  )
}
