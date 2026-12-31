import {
  matchQuery,
  type InfiniteData,
  type Query,
  type QueryClient,
  type QueryFilters,
} from '@tanstack/react-query'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  httpStatus,
  isReadAccessRefusal,
  isOrganizationSessionChange,
} from '#/shared/security/expected-refusal'
import { ReviewSetUnavailable } from './inbox-search-schema'
import { isContentGone } from '../guest-message-view'

export class InboxAccessLost extends Error {
  constructor(
    message: string,
    readonly itemId?: string,
  ) {
    super(message)
  }
}
class InboxSessionLost extends InboxAccessLost {}

type InboxListCache = InfiniteData<
  Readonly<{
    items: ReadonlyArray<InboxItem>
    totalCount?: number | null
    openReportCount?: number
  }>
>

// The pane starts these reads together. Success on one cannot overrule
// a refusal on another, even if the manager has since opened another row.
function itemReadId(query: Query) {
  const id = query.queryKey.at(-1)
  if (typeof id !== 'string') return
  const reads = [inboxKeys.detail(id), inboxKeys.notes(id), inboxKeys.history(id)]
  if (reads.some((queryKey) => matchQuery({ queryKey, exact: true }, query))) return id
}

// A late list or count refusal belongs to the Property that requested it.
function requestedProperty(query: Query) {
  const filter = query.queryKey.at(-1)
  if (matchQuery({ queryKey: inboxKeys.lists() }, query))
    return (filter as { propertyId?: string }).propertyId
  if (
    typeof filter === 'string' &&
    filter !== 'all' &&
    matchQuery({ queryKey: inboxKeys.countsFor(filter), exact: true }, query)
  )
    return filter
}

function detailRead(query: Query) {
  const id = query.queryKey.at(-1)
  if (
    typeof id !== 'string' ||
    !matchQuery({ queryKey: inboxKeys.detail(id), exact: true }, query)
  )
    return
  const detail = query.state.data as InboxItemDetailResult | undefined
  if (detail) return { id, detail, gone: isContentGone(detail.reviewContentStatus) }
}

function retireRead(query: Query, error: Error) {
  // Cancel before changing state. A late reply cannot restore private data.
  void query.cancel({ silent: true })
  query.setState({
    data: undefined,
    error,
    errorUpdateCount: query.state.errorUpdateCount + 1,
    fetchStatus: 'idle',
    status: 'error',
  })
}

// Clear the data for mounted observers as well as removing unused reads.
function retireQueries(
  qc: QueryClient,
  filters: QueryFilters,
  error: Error,
  keep?: Query,
) {
  const cache = qc.getQueryCache()
  for (const read of cache.findAll(filters)) {
    retireRead(read, error)
    if (read !== keep && !read.getObserversCount()) cache.remove(read)
  }
}

function listRows(query: Query) {
  const list = query.state.data as InboxListCache | undefined
  return list?.pages.flatMap((page) => page.items) ?? []
}

// A notification need not name its Property. A previous queue may have
// returned the row even if the manager never opened its detail.
function cachedProperty(qc: QueryClient, id: string) {
  const detail = qc.getQueryData<InboxItemDetailResult>(inboxKeys.detail(id))
  if (detail?.item?.propertyId) return detail.item.propertyId
  for (const list of qc.getQueryCache().findAll({ queryKey: inboxKeys.lists() })) {
    const row = listRows(list).find((row) => row.id === id)
    if (row?.propertyId) return row.propertyId
  }
}

// Other folders and the all-properties Inbox can hold the same snippets.
// In-flight pages without rows yet must also be retired if they can overlap.
function overlaps(
  list: Query,
  propertyId: string | undefined,
  ids: Set<string>,
  expiredId?: string,
) {
  const pending = list.state.fetchStatus !== 'idle'
  if (!propertyId) return pending || listRows(list).some((row) => ids.has(row.id))
  const filter = list.queryKey.at(-1) as { propertyId?: string }
  const affected = listRows(list).filter((row) =>
    expiredId
      ? row.id === expiredId
      : (row.propertyId ?? filter.propertyId) === propertyId,
  )
  for (const row of affected) ids.add(row.id)
  if (affected.length > 0) return true
  if (filter.propertyId && filter.propertyId !== propertyId) return false
  return (!expiredId && filter.propertyId === propertyId) || pending
}

function removeOverlappingLists(
  qc: QueryClient,
  current: Query,
  propertyId: string | undefined,
  ids: Set<string>,
  expiredId?: string,
) {
  retireQueries(
    qc,
    {
      queryKey: inboxKeys.lists(),
      predicate: (list) => list !== current && overlaps(list, propertyId, ids, expiredId),
    },
    new InboxAccessLost('Inbox source unavailable'),
  )
}

// A draft can outlive every cached read for its item. Notify the mounted
// panes directly when a Property (or the entire Inbox) is retired.
type ScopeListener = (propertyId?: string) => void
const retirementListeners = new WeakMap<QueryClient, Set<ScopeListener>>()

export function onInboxScopeRetired(qc: QueryClient, listener: ScopeListener) {
  const listeners = retirementListeners.get(qc) ?? new Set<ScopeListener>()
  retirementListeners.set(qc, listeners)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function isSourceFailure(error: unknown) {
  return (
    httpStatus(error) === 503 &&
    (error as { code?: unknown }).code === 'source_unavailable'
  )
}

// A failed lookup or a disabled reply stage withdraws the reads.
// Neither establishes that the manager lost access to internal notes.
export function keepsInboxDraft(error: unknown) {
  const refusal =
    error instanceof InboxAccessLost || error instanceof ReviewSetUnavailable
      ? error.cause
      : error
  if (isSourceFailure(refusal)) return true
  if (httpStatus(refusal) !== 403) return false
  const code = (refusal as { code?: unknown }).code
  return code === 'policy_unavailable' || code === 'capability_disabled'
}

function retireScope(qc: QueryClient, error: Error, propertyId?: string) {
  if (keepsInboxDraft(error)) return
  for (const listener of retirementListeners.get(qc) ?? []) listener(propertyId)
}

function retireProperty(
  qc: QueryClient,
  error: Error,
  current: Query,
  propertyId: string,
  ids: Set<string>,
  keepScopeCounts = false,
) {
  retireScope(qc, error, propertyId)
  const counts = qc.getQueryCache().find({ queryKey: inboxKeys.countsFor(propertyId) })
  if (counts && !keepScopeCounts) retireRead(counts, error)
  // The aggregate and property switcher include the denied Property too.
  const aggregate = inboxKeys.countsFor()
  retireQueries(
    qc,
    {
      queryKey: inboxKeys.counts(),
      predicate: (query) =>
        query !== counts &&
        (query.queryKey.length > aggregate.length ||
          matchQuery({ queryKey: aggregate, exact: true }, query)),
    },
    error,
  )
  // A mounted aggregate must be rebuilt from the remaining Properties.
  // Its own refusal retires the session, so it cannot start another read.
  void qc.refetchQueries({ queryKey: aggregate, exact: true, type: 'active' })
  removeOverlappingLists(qc, current, propertyId, ids)
  for (const [, detail] of qc.getQueriesData<InboxItemDetailResult>({
    queryKey: inboxKeys.details(),
  })) {
    if (detail?.item?.propertyId === propertyId) ids.add(detail.item.id)
  }
}

// Keep the queue's refresh or pagination running. A response started before
// expiry can still bring new work alongside the withdrawn source.
function scrubRows(qc: QueryClient, list: Query, expiredId?: string) {
  const snapshot = list.state.data as InboxListCache | undefined
  if (!snapshot) return
  let changed = false
  const pages = snapshot.pages.map((page) => ({
    ...page,
    items: page.items.map((row) => {
      const detail = qc.getQueryData<InboxItemDetailResult>(inboxKeys.detail(row.id))
      if (row.id !== expiredId && !isContentGone(detail?.reviewContentStatus ?? null))
        return row
      changed = true
      return {
        ...row,
        rating: null,
        reviewSourceRevision: null,
        reviewerName: null,
        snippet: null,
        reviewLanguageCode: null,
        attention: null,
        contentAvailability: 'unavailable',
      }
    }),
  }))
  if (changed) list.setState({ data: { ...snapshot, pages } })
}

function expireRow(qc: QueryClient, list: Query, id: string) {
  scrubRows(qc, list)
  // Follow this specific refresh, even if the manager leaves the queue
  // before it settles. A cancelled read can also restore its old snapshot.
  if (list.state.fetchStatus === 'idle') return
  const settle = () => scrubRows(qc, list, id)
  void list.promise?.then(settle, settle)
}

function retireSession(qc: QueryClient, list: Query, error: Error) {
  retireScope(qc, error)
  const reason =
    error instanceof ReviewSetUnavailable ? error : new InboxSessionLost(error.message)
  reason.cause = error.cause
  retireQueries(qc, { queryKey: inboxKeys.all }, reason, list)
}

export function deniesInboxItem(error: unknown, itemId: string | undefined) {
  return (
    error instanceof InboxSessionLost ||
    (error instanceof InboxAccessLost && error.itemId === itemId)
  )
}

export function canReadInbox(query: { state: { error: unknown } }) {
  const { error } = query.state
  return !(error instanceof InboxSessionLost || error instanceof ReviewSetUnavailable)
}

function withdrawList(
  qc: QueryClient,
  list: Query | undefined,
  ids: Set<string>,
  error: Error,
) {
  if (list) retireRead(list, error)
  retireQueries(
    qc,
    {
      queryKey: inboxKeys.all,
      predicate: (read) => {
        const itemId = itemReadId(read)
        return itemId !== undefined && ids.has(itemId)
      },
    },
    error,
  )
}

// A detail can finish before the page containing it. Remember only its
// revision, even if the cached text has since been evicted.
const observations = new WeakMap<Query, Map<string, number | null>>()

function servedRevision(detail: InboxItemDetailResult) {
  return detail.reviewContentStatus === 'available'
    ? (detail.item?.reviewSourceRevision ?? null)
    : null
}

function findingRevision(row: InboxItem, detail: InboxItemDetailResult) {
  if (
    row.id !== detail.item?.id ||
    row.sourceId !== detail.item.sourceId ||
    row.propertyId !== detail.item.propertyId
  )
    return null
  return servedRevision(detail)
}

export function matchesFindingSource(row: InboxItem, detail: InboxItemDetailResult) {
  return (
    row.reviewSourceRevision != null &&
    row.reviewSourceRevision === findingRevision(row, detail)
  )
}

// A recheck may itself return the same disagreement. Never start a chain of
// rechecks, and let an existing read finish with its own access decision.
const rechecking = new WeakMap<Query, Promise<void>>()

function recheckOnce(qc: QueryClient, query: Query) {
  if (!query.isActive() || query.state.fetchStatus !== 'idle' || rechecking.has(query))
    return
  const check = qc
    .refetchQueries(
      { queryKey: query.queryKey, exact: true, type: 'active' },
      { cancelRefetch: false },
    )
    .finally(() => rechecking.delete(query))
  rechecking.set(query, check)
}

function discardOlderDetail(qc: QueryClient, id: string) {
  const read = qc.getQueryCache().find({ queryKey: inboxKeys.detail(id) })
  if (!read) return
  if (rechecking.has(read) && read.state.fetchStatus === 'idle')
    return retireRead(read, new Error('Review detail is still out of date'))
  read.setState({ data: undefined, status: 'pending' })
  recheckOnce(qc, read)
}

/** A missing source or a newer revision invalidates the finding. A detail
 * that predates the finding can be discarded without losing the list. */
function invalidatesFinding(
  current: InboxItem['reviewSourceRevision'],
  ...revisions: (number | null | undefined)[]
) {
  return revisions.some(
    (revision) =>
      revision !== undefined &&
      (revision === null || current == null || revision > current),
  )
}

// Either read can see an answer or a reopen first. Keep the pane mounted
// while it reads the reply and editor state that the row cannot supply.
function newerReportStatus(qc: QueryClient, row: InboxItem, item?: InboxItem) {
  if (!item || item.status === row.status) return
  if (item.commandRevision > row.commandRevision) return item
  if (row.commandRevision > item.commandRevision) {
    const read = qc.getQueryCache().find({ queryKey: inboxKeys.detail(row.id) })
    if (read) recheckOnce(qc, read)
  }
}

function verifyFinding(
  qc: QueryClient,
  list: Query,
  rejection: () => Error,
  observed?: { id: string; detail: InboxItemDetailResult },
) {
  let seen = observations.get(list)
  if (observed) {
    seen ??= new Map()
    seen.set(observed.id, servedRevision(observed.detail))
    observations.set(list, seen)
  }
  const rows = listRows(list)
  const changes = new Map<string, InboxItem>()
  for (const row of rows) {
    if (observed && row.id !== observed.id) continue
    const queryKey = inboxKeys.detail(row.id)
    const detail = qc.getQueryData<InboxItemDetailResult>(queryKey)
    const cached = detail && findingRevision(row, detail)
    const current = row.reviewSourceRevision
    if (invalidatesFinding(current, seen?.get(row.id), cached)) {
      return withdrawList(qc, list, new Set(rows.map((item) => item.id)), rejection())
    }
    // The ordinary Inbox may have started this read before the guest's edit.
    if (cached !== undefined && cached !== current) {
      discardOlderDetail(qc, row.id)
      continue
    }
    const change = newerReportStatus(qc, row, detail?.item)
    if (change) changes.set(row.id, change)
  }
  // A new detail may match the cached row but supersede the page in flight.
  if (!observed || changes.size || rechecking.has(list))
    reconcileReports(qc, list, rows, changes, !!observed)
}

function countOpen(rows: readonly InboxItem[]) {
  return rows.filter((item) => item.status === 'open').length
}

function reconcileReports(
  qc: QueryClient,
  list: Query,
  rows: readonly InboxItem[],
  changes: ReadonlyMap<string, InboxItem>,
  fromDetail: boolean,
) {
  const data = list.state.data as InboxListCache | undefined
  if (!data) return
  const total = data.pages[0]?.totalCount
  const open = data.pages.at(-1)?.openReportCount
  const loadedOpen = countOpen(rows)
  if (changes.size) {
    const pages = data.pages.map((page) => ({
      ...page,
      items: page.items.map((row) => {
        const item = changes.get(row.id)
        if (!item) return row
        const { status, closedAt, commandRevision } = item
        return { ...row, status, closedAt, commandRevision }
      }),
    }))
    // Two pages can count different open reports even when the totals agree.
    // A cached closure may already be included in the newest page's count.
    // A confirmed reopen can always disprove zero, even on a partial page.
    const latest = pages.at(-1)
    if (
      latest &&
      loadedOpen === open &&
      (open === 0 || (fromDetail && rows.length === total))
    )
      latest.openReportCount = countOpen(pages.flatMap((page) => page.items))
    list.setState({ data: { ...data, pages } })
  }
  if (
    total == null ||
    open === undefined ||
    (data.pages.length === 1 && total === rows.length)
  )
    return
  // A detail can change after the recheck reads its page. Only that new event
  // can request a follow-up, and only if the complete list still disagrees.
  if (fromDetail && rows.length === total) {
    void rechecking.get(list)?.then(() => {
      if (list.state.status !== 'success') return
      const current = list.state.data as InboxListCache
      const remaining = current.pages.at(-1)?.openReportCount
      if (remaining !== undefined && countOpen(listRows(list)) !== remaining)
        recheckOnce(qc, list)
    })
  }
  // Only a new list read can identify which reports on earlier pages changed.
  // The pane's first detail read has no previous status to trigger its own refresh.
  if (
    changes.size ||
    loadedOpen > open ||
    rows.length - loadedOpen > total - open ||
    data.pages.some((page) => page.openReportCount !== open)
  )
    recheckOnce(qc, list)
}

// A failed attempt can be retried by Query. Withdraw on the first refusal.
export function watchInboxAccess(
  qc: QueryClient,
  queryKey: ReturnType<typeof inboxKeys.list>,
  propertyId: string | undefined,
  voice?: ReviewSetUnavailable['search'],
  selectedId?: string,
  onUnavailable?: (id: string) => void,
) {
  const cache = qc.getQueryCache()
  const counts = { queryKey: inboxKeys.countsFor(propertyId), exact: true }
  const { queue } = queryKey[2]
  const stageOnly = queue === 'approval' || queue === 'waiting'
  const picker = typeof queue === 'string' && {
    queryKey: inboxKeys.propertyCountsFor(queue),
    exact: true,
  }

  function rejection(itemId = selectedId, cause?: Error) {
    const reason =
      voice && propertyId
        ? new ReviewSetUnavailable(propertyId, {
            range: voice.range,
            detail: voice.detail,
          })
        : new InboxAccessLost('Inbox access refused', itemId)
    reason.cause = cause
    return reason
  }

  function affectedSelection(query: Query, list: Query) {
    const deniedCounts = matchQuery(counts, query)
    const id = itemReadId(query)
    // The manager can change queues before an item's reads come back.
    // Resolve the original Property before checking the current selection.
    const origin = id ? cachedProperty(qc, id) : requestedProperty(query)
    const scope = origin ?? propertyId
    const ids = new Set<string>()
    const overlapping = overlaps(list, scope, ids)
    const current =
      query === list ||
      deniedCounts ||
      (id && (id === selectedId || listRows(list).some((row) => row.id === id)))
    if (!current && !origin) return
    if (id) ids.add(id)
    if (current && selectedId && !id) ids.add(selectedId)
    return { scope, ids, deniedCounts, active: current || overlapping, overlapping }
  }

  // The list can be forbidden while counts are still authorized. In
  // particular, counts select Open when reply publication is switched off.
  function recheckQueues(list: Query, error: Error) {
    const reason = rejection(selectedId, error)
    if (propertyId) {
      const ids = new Set<string>(listRows(list).map((row) => row.id))
      if (selectedId) ids.add(selectedId)
      retireProperty(qc, reason, list, propertyId, ids, true)
      withdrawList(qc, list, ids, reason)
    } else {
      retireScope(qc, error)
      retireQueries(
        qc,
        {
          queryKey: inboxKeys.all,
          predicate: (read) => !matchQuery(counts, read),
        },
        reason,
        list,
      )
    }
    void qc.invalidateQueries(counts, { cancelRefetch: false })
  }

  function refuse(query: Query, error: Error, list: Query) {
    if (!matchQuery({ queryKey: inboxKeys.all }, query)) return
    if (httpStatus(error) === 401 || isOrganizationSessionChange(error))
      return retireSession(qc, list, rejection())

    if (query === list && voice && isSourceFailure(error))
      return withdrawList(
        qc,
        list,
        new Set(listRows(list).map((row) => row.id)),
        rejection(selectedId, error),
      )
    if (query === list && error instanceof ReviewSetUnavailable)
      return withdrawList(qc, list, new Set(listRows(list).map((row) => row.id)), error)

    const denied = isReadAccessRefusal(error)
    if (!denied && httpStatus(error) !== 404) return
    if (picker && matchQuery(picker, query))
      return stageOnly
        ? recheckQueues(list, error)
        : retireSession(qc, list, rejection(selectedId, error))
    if (query === list && !voice && (stageOnly || !propertyId))
      return recheckQueues(list, error)
    refuseSelection(query, error, list, denied)
  }

  function refuseSelection(query: Query, error: Error, list: Query, denied: boolean) {
    const selection = affectedSelection(query, list)
    if (!selection) return
    const { scope, ids, deniedCounts } = selection
    const id = itemReadId(query)
    if (!denied && !deniedCounts && !voice && !id) return
    if (!scope && deniedCounts)
      return retireSession(qc, list, rejection(selectedId, error))
    if (!scope) removeOverlappingLists(qc, list, scope, ids)
    else if (deniedCounts || denied) retireProperty(qc, error, list, scope, ids)
    // Notification URLs often carry only an item ID. A settled queue from
    // unrelated Properties stays visible. Cancel a potentially overlapping
    // read, then rebuild it once without needing a focus change.
    const itemOnly = id && !voice
    const retire = itemOnly ? selection.overlapping : selection.active
    if (itemOnly && id === selectedId) onUnavailable?.(id)
    withdrawList(qc, retire ? list : undefined, ids, rejection(id, error))
    if (itemOnly && retire && list.isActive()) {
      // reset() would restore initialData, including the refused row.
      list.setState({ status: 'pending', error: null, errorUpdateCount: 0 })
      void qc.refetchQueries(
        { queryKey, exact: true, type: 'active' },
        { cancelRefetch: false },
      )
    }
  }

  return cache.subscribe((event) => {
    if (event.type !== 'updated') return
    const { action, query } = event
    if (action.type === 'error' || action.type === 'failed') {
      const list = cache.find({ queryKey })
      if (list) refuse(query, action.error, list)
      return
    }
    if (action.type !== 'success') return
    if (matchQuery({ queryKey, exact: true }, query))
      return voice ? verifyFinding(qc, query, rejection) : scrubRows(qc, query)
    const read = detailRead(query)
    if (!read || (!voice && !read.gone)) return
    const list = cache.find({ queryKey })
    const scope =
      read.detail.item?.propertyId ?? cachedProperty(qc, read.id) ?? propertyId
    if (!scope || !list) return
    if (read.gone) removeOverlappingLists(qc, list, scope, new Set(), read.id)
    if (propertyId && propertyId !== scope) return
    if (!voice) return expireRow(qc, list, read.id)
    verifyFinding(qc, list, rejection, read)
  })
}
