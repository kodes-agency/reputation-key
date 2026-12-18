// The one interactive Guest Voice page read, shared by the Property Overview and the
// Guest Voice page: its versioned key, its validation before caching, its read numbers,
// its refresh timing and its handling of refusals (rules in
// `../guest-voice-reads.contracts.ts`, bookkeeping in `guest-voice-read-visits.ts`).
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  environmentManager,
  hashKey,
  QueryObserver,
  queryOptions,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryFunctionContext,
} from '@tanstack/react-query'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'
import type { TenantScope } from '#/shared/queries/tenant-scope'
import {
  GUEST_VOICE_CONTRACT,
  guestVoicePageKey,
  guestVoiceReadRange,
  type GuestVoiceContract,
  type GuestVoicePageRead,
  type GuestVoicePeriodPageRead,
  type GuestVoiceReaderScope,
  type GuestVoiceReadRange,
} from '../contracts'
import { checkGuestVoicePage } from '../guest-voice-interactive.contracts'
import type { GuestVoicePageEntry } from '../guest-voice-reads.contracts'
import {
  GuestVoiceReadRetired,
  guestVoiceRequestError,
  incompatibleGuestVoiceAnswer,
  isGuestVoiceOldRelease,
  isGuestVoiceRefusal,
} from './guest-voice-read-errors'
import {
  allocateGuestVoiceReadNumber,
  guestVoiceReadFence,
  guestVoiceVisibleFrom,
  guestVoiceVisitsVersion,
  isGuestVoiceStartStalled,
  isTrustedGuestVoiceData,
  joinGuestVoiceVisit,
  noteGuestVoiceLoaderRead,
  retireGuestVoiceEntries,
  watchGuestVoiceVisits,
  type GuestVoiceVisitEntry,
  type GuestVoiceVisitHandle,
} from './guest-voice-read-visits'
import {
  guestVoicePageSettlement,
  guestVoicePageWithin,
  isGuestVoiceSearchWithdrawn,
} from './guest-voice-read-withdrawals'

export {
  isGuestVoiceCacheEntry,
  nextGuestVoiceReadDelayMillis,
  type GuestVoicePageEntry,
} from '../guest-voice-reads.contracts'
export {
  GuestVoiceReadRetired,
  guestVoiceRequestError,
  incompatibleGuestVoiceAnswer,
  isGuestVoiceOldRelease,
  isGuestVoiceRefusal,
  isGuestVoiceSessionChange,
} from './guest-voice-read-errors'
export {
  guestVoicePageWithin,
  isGuestVoiceSearchWithdrawn,
  settleGuestVoiceDetail,
} from './guest-voice-read-withdrawals'
export {
  currentGuestVoiceReadNumber,
  guestVoiceReadFence,
  isTrustedGuestVoiceData,
} from './guest-voice-read-visits'

/** A manual recheck: the page's "Try again" (reload-aware in a stale tab). */
export type GuestVoiceRetry = Readonly<{ onRetry: () => void; retrying: boolean }>

/** The page server function, or anything answering like it. */
export type GuestVoicePageFetcher = (
  options: Readonly<{
    data: Readonly<{
      propertyId: string
      range: GuestVoiceReadRange
      contract: GuestVoiceContract
    }>
    signal?: AbortSignal
  }>,
) => Promise<unknown>

export type GuestVoicePageReadInput = Readonly<{
  scope: GuestVoiceReaderScope
  propertyId: string
  /** A historic `all` reads as `auto`. */
  range: GuestVoiceRange
  getPage: GuestVoicePageFetcher
}>

export type GuestVoicePageReadState =
  /** Nothing accepted for this visit yet. */
  | Readonly<{ status: 'loading' }>
  /** A property or session refusal: nothing is retained, the property is cleared. */
  | Readonly<{ status: 'denied'; error: unknown }>
  /**
   * A failed or incompatible read. `reload`: an answer from another release (a
   * stale-client refusal, an older server refusing the contract marker, an unmarked or
   * malformed success), whatever the tab knows of its own release: only a fresh page
   * load can help, so the view shows reload guidance; Try again reloads when that is
   * safe. The property's private entries are cleared and its timers stopped.
   */
  | Readonly<{
      status: 'failed'
      error: unknown
      reload: boolean
      retry: GuestVoiceRetry
    }>
  | Readonly<{
      status: 'ready'
      /**
       * What a view draws: the accepted answer, except that a read still starting
       * after its four rechecks shows its breakdown as unavailable (with Try again)
       * instead of a start that never ends.
       */
      page: GuestVoicePageRead
      /** The accepted answer exactly as read: detail reads are checked against it. */
      answer: GuestVoicePageRead
      /** The accepted page read shown; detail reads are bound to it. */
      readNumber: number
      /** The previous range is shown while `range` is read. */
      busy: boolean
      /** The range `page` answers. */
      shownRange: GuestVoiceReadRange
      /** A read of this key is in flight; no detail starts before it is accepted. */
      fetching: boolean
      retry: GuestVoiceRetry
      /** Read now (joining a read in flight) without restarting the schedule. */
      recheck: () => void
    }>

type Breakdown = GuestVoicePeriodPageRead['coverage']['selected']['breakdown']
/** A start that could not establish progress in 70 seconds: the breakdown is unavailable. */
const UNAVAILABLE_BREAKDOWN: Breakdown = { status: 'unknown', reason: 'check_failed' }

/**
 * A read still starting after its four rechecks, as a view draws it: the shared
 * counts-only answer then explains that the breakdown is unavailable and offers Try
 * again, and the proved counts and recent rows stay. Detail checks never see this.
 */
function withUnavailableBreakdown(page: GuestVoicePageRead): GuestVoicePageRead {
  if (!('coverage' in page)) return page
  const { coverage } = page
  const { breakdown } = coverage.selected
  if (breakdown.status !== 'unknown' || breakdown.reason !== 'starting') return page
  return {
    ...page,
    coverage: {
      ...coverage,
      selected: { ...coverage.selected, breakdown: UNAVAILABLE_BREAKDOWN },
    },
  }
}

async function readPage(
  client: QueryClient,
  signal: AbortSignal,
  input: GuestVoicePageReadInput,
): Promise<GuestVoicePageEntry> {
  const { propertyId, getPage, scope } = input
  const range = guestVoiceReadRange(input.range)
  const current = guestVoiceReadFence(client, propertyId, scope)
  // What the answer becomes, fixed now: whatever the property withdraws while this
  // read runs applies to it; otherwise its own answer withdraws or lifts.
  const settle = guestVoicePageSettlement(
    client,
    scope,
    propertyId,
    hashKey(guestVoicePageKey({ ...scope, propertyId, range })),
  )
  let answer: unknown
  try {
    answer = await getPage({
      data: { propertyId, range, contract: GUEST_VOICE_CONTRACT },
      signal,
    })
  } catch (error) {
    if (signal.aborted || !current()) throw new GuestVoiceReadRetired('Read retired')
    throw guestVoiceRequestError(error)
  }
  if (signal.aborted || !current()) throw new GuestVoiceReadRetired('Read retired')
  const check = checkGuestVoicePage(answer, { propertyId, range })
  if (!check.ok) throw incompatibleGuestVoiceAnswer()
  const page = settle(check.value)
  return { readNumber: allocateGuestVoiceReadNumber(client, scope), page }
}

/**
 * The shared page query. Only the visit (`useGuestVoicePageRead`), the loader, a
 * deliberate retry or an invalidation read it; mount, focus and reconnection never
 * refetch on their own.
 */
export function guestVoicePageQuery(input: GuestVoicePageReadInput) {
  // Every value the answer depends on is in the key; `getPage` is the same server
  // function for every key.
  const queryFn = ({ signal, client }: QueryFunctionContext) =>
    readPage(client, signal, input)
  return queryOptions({
    queryKey: guestVoicePageKey({
      ...input.scope,
      propertyId: input.propertyId,
      range: input.range,
    }),
    queryFn,
    staleTime: Infinity,
    retry: false,
    retryOnMount: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

type GuestVoicePageQueryOptions = ReturnType<typeof guestVoicePageQuery>

/**
 * Read now, or join the read in flight, whatever the entry's update time says: it may
 * come from another clock (a server rendering ahead of this one), and an explicit
 * read (the loader's, a timer's, a return's, a retry's) must still reach the server.
 */
function readNow(
  client: QueryClient,
  options: GuestVoicePageQueryOptions,
): Promise<GuestVoicePageEntry> {
  const defaulted = client.defaultQueryOptions(options)
  return client.getQueryCache().build(client, defaulted).fetch(defaulted)
}

/**
 * Inbox search is withdrawn from the property (a newer page or any detail refused it,
 * or analysis is off) until a page read begun after that permits it again.
 */
export function useGuestVoiceSearchWithdrawn(
  scope: GuestVoiceReaderScope,
  propertyId: string,
): boolean {
  const client = useQueryClient()
  const watch = useCallback(
    (watcher: () => void) => watchGuestVoiceVisits(client, watcher),
    [client],
  )
  const withdrawn = useCallback(
    () => isGuestVoiceSearchWithdrawn(client, scope, propertyId),
    [client, scope, propertyId],
  )
  return useSyncExternalStore(watch, withdrawn, () => false)
}

/** The reader and Organization of a tenant scope; none outside an Organization. */
export function guestVoiceReaderScope(scope: TenantScope): GuestVoiceReaderScope | null {
  return scope.organizationId === null
    ? null
    : { readerId: scope.userId, organizationId: scope.organizationId }
}

/**
 * The route loader's read (also on the server and when preloading): retire old
 * entries, read afresh (joining a read in flight) and leave the outcome for the next
 * visit, which counts it once. A refusal of access is thrown to the route. Every other
 * failure stays on the query for the page to show, an answer from another release
 * included: its reload guidance is the page's, and the stale tab has already reloaded
 * if that was safe (a route error would reload over the person's work).
 */
export async function loadGuestVoicePage(
  client: QueryClient,
  input: Omit<GuestVoicePageReadInput, 'scope'> & Readonly<{ scope: TenantScope }>,
): Promise<void> {
  const scope = guestVoiceReaderScope(input.scope)
  if (!scope) return
  retireGuestVoiceEntries(client, scope)
  const options = guestVoicePageQuery({ ...input, scope })
  const queryHash = hashKey(options.queryKey)
  // An observer holds the read while another view of the key unmounts.
  const holder = new QueryObserver(client, { ...options, enabled: false })
  const release = holder.subscribe(() => undefined)
  try {
    const entry = await readNow(client, options)
    noteGuestVoiceLoaderRead(client, queryHash, entry.readNumber)
  } catch (error) {
    if (isGuestVoiceRefusal(error)) throw error
    if (!(error instanceof GuestVoiceReadRetired)) {
      noteGuestVoiceLoaderRead(client, queryHash, 'failed')
    }
  } finally {
    release()
  }
}

type ShownRead = Readonly<{
  scopeKey: string
  page: GuestVoicePageRead
  readNumber: number
  range: GuestVoiceReadRange
}>

/**
 * The shared page reader: one entry per reader, Organization, property and range;
 * one read in flight; reads at 10, 20, 40 and 70 seconds then every minute while the
 * selected period has work; paused while hidden or offline; rechecked on return,
 * reconnection and retry; stopped on unmount. Refusals and failures come before any
 * retained data. A warm entry from an earlier visit is shown only after this visit's
 * own read (or the route loader's, counted once).
 */
export function useGuestVoicePageRead(
  input: Readonly<{
    scope: TenantScope
    propertyId: string
    range: GuestVoiceRange
    getPage: GuestVoicePageFetcher
    /** `loader`: the route loader read for this visit. Default `mount`: read on entry. */
    entry?: GuestVoiceVisitEntry
    /** Show the same reader's previous range of this property while `range` is read. */
    keepPreviousRange?: boolean
  }>,
): GuestVoicePageReadState {
  const client = useQueryClient()
  const { userId, organizationId } = input.scope
  const { propertyId, getPage } = input
  const entry = input.entry ?? 'mount'
  const range = guestVoiceReadRange(input.range)
  const scope = useMemo(
    () => guestVoiceReaderScope({ userId, organizationId }),
    [userId, organizationId],
  )
  const options = useMemo(
    () =>
      guestVoicePageQuery({
        scope: scope ?? { readerId: userId, organizationId: '' },
        propertyId,
        range,
        getPage,
      }),
    [scope, userId, propertyId, range, getPage],
  )
  const queryHash = hashKey(options.queryKey)
  const result = useQuery({ ...options, enabled: scope !== null })
  const watchVisits = useCallback(
    (watcher: () => void) => watchGuestVoiceVisits(client, watcher),
    [client],
  )
  const visitsVersion = useCallback(() => guestVoiceVisitsVersion(client), [client])
  // A visit opening or ending, or a start running out of rechecks, changes what this
  // view may show.
  useSyncExternalStore(watchVisits, visitsVersion, visitsVersion)

  const visit = useRef<GuestVoiceVisitHandle | null>(null)
  useEffect(() => {
    if (!scope) return
    retireGuestVoiceEntries(client, scope)
    const joined = joinGuestVoiceVisit(
      client,
      {
        queryKey: options.queryKey,
        queryHash: hashKey(options.queryKey),
        read: () => readNow(client, options),
      },
      entry,
    )
    visit.current = joined
    return () => {
      if (visit.current === joined) visit.current = null
      joined.leave()
    }
  }, [client, scope, options, entry])
  const { tryAgain, reloading } = useReadRetry(() => visit.current?.retry())
  const fetching = result.fetchStatus === 'fetching'
  const retry: GuestVoiceRetry = { onRetry: tryAgain, retrying: reloading || fetching }
  const recheck = useCallback(() => visit.current?.recheck(), [])

  const [shown, setShown] = useState<ShownRead | null>(null)
  const scopeKey = `${userId}\n${organizationId ?? ''}\n${propertyId}`
  const accepted =
    result.status !== 'error' &&
    result.data !== undefined &&
    isTrustedGuestVoiceData(options.queryKey, result.data) &&
    result.data.readNumber >=
      guestVoiceVisibleFrom(client, options.queryKey, queryHash, entry)
      ? result.data
      : null
  // Remember the last read drawn for this reader and property (the previous range while
  // another loads), as it is now: an entry stripped of search, or hidden as disabled,
  // keeps its number but is a new answer. A refusal or failure forgets it.
  if (accepted) {
    if (
      shown?.readNumber !== accepted.readNumber ||
      shown.page !== accepted.page ||
      shown.scopeKey !== scopeKey
    ) {
      setShown({ scopeKey, page: accepted.page, readNumber: accepted.readNumber, range })
    }
  } else if (result.status === 'error' && shown !== null) {
    setShown(null)
  }

  let state: GuestVoicePageReadState = { status: 'loading' }
  if (result.status === 'error') {
    if (isGuestVoiceRefusal(result.error)) {
      state = { status: 'denied', error: result.error }
    } else if (!environmentManager.isServer()) {
      state = {
        status: 'failed',
        error: result.error,
        reload: isGuestVoiceOldRelease(result.error),
        retry,
      }
    }
    // On the server a failed read stays loading: errors are never sent to the browser
    // (only completed answers are), which starts loading and reads for itself, so both
    // render the same placeholder.
  } else if (accepted) {
    const { page, readNumber } = accepted
    state = {
      status: 'ready',
      page: isGuestVoiceStartStalled(client, queryHash)
        ? withUnavailableBreakdown(page)
        : page,
      answer: page,
      readNumber,
      busy: false,
      shownRange: range,
      fetching,
      retry,
      recheck,
    }
  } else if (
    input.keepPreviousRange &&
    shown?.scopeKey === scopeKey &&
    shown.range !== range
  ) {
    const { readNumber, range: shownRange } = shown
    // Held outside the cache: drawn within whatever the property withdrew since.
    const page = scope
      ? guestVoicePageWithin(client, scope, propertyId, shown.page)
      : shown.page
    state = {
      status: 'ready',
      page,
      answer: page,
      readNumber,
      busy: true,
      shownRange,
      fetching,
      retry,
      recheck,
    }
  }
  return state
}
