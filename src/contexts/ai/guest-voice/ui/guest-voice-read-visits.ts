// The bookkeeping behind the shared Guest Voice page reader, kept per query client:
// read numbers, the accepted read a loader (or the server render) left for the next
// visit, one visit with one timer per observed page key, the clearing of a property
// after a refusal or an answer from another release, and the retirement of a whole
// reader scope when the reader changes. No React here; `guest-voice-reads.ts` is the hook.
import {
  focusManager,
  hashKey,
  onlineManager,
  type Query,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query'
import { aiKeys } from '#/shared/queries/query-keys'
import type { GuestVoiceReaderScope } from '../contracts'
import {
  guestVoiceKeyParts,
  isGuestVoiceCacheEntry,
  isGuestVoiceReadNumber,
  isGuestVoiceStarting,
  nextGuestVoiceReadDelayMillis,
  type GuestVoicePageEntry,
} from '../guest-voice-reads.contracts'
import { isReadAccessRefusal as isGuestVoiceRefusal } from '#/shared/security/expected-refusal'
import { isGuestVoiceOldRelease } from './guest-voice-read-errors'

/** Every Guest Voice entry, current or legacy, of any property. */
const GUEST_VOICE_PREFIX = aiKeys.guestVoiceV2Property('').slice(0, 2)

/** How a visit starts: after the route loader's read, or with a read of its own. */
export type GuestVoiceVisitEntry = 'loader' | 'mount'

/** The page key a visit watches and how to read it (joining a read in flight). */
export type GuestVoiceVisitTarget = Readonly<{
  queryKey: QueryKey
  queryHash: string
  read: () => Promise<unknown>
}>

export type GuestVoiceVisitHandle = Readonly<{
  /** This observer leaves; the visit ends with its last observer. */
  leave: () => void
  /** A deliberate retry: read now (joining a read in flight) and start the schedule afresh. */
  retry: () => void
  /** Read now, joining a read in flight, keeping the schedule (a detail's page repair). */
  recheck: () => void
}>

type Visit = {
  /** The reader and Organization of the key. */
  readonly scope: string
  observers: number
  /** Accepted reads this visit has counted; a loader's read counts once. */
  completed: number
  lastCounted: number
  /** The oldest read this visit may show: an entry from an earlier visit is not enough. */
  readonly minimumReadNumber: number
  /** `denied` ignores returns; the others recheck on return, reconnection or retry. */
  stopped: 'no' | 'schedule' | 'failed' | 'denied'
  /** A read still starting has used its four rechecks: only a manual retry reads again. */
  stalled: boolean
  timer: ReturnType<typeof setTimeout> | undefined
  ending: ReturnType<typeof setTimeout> | undefined
  read: () => void
  close: () => void
}

type Ledger = {
  /** Highest read number given out or seen, per reader and Organization. Never lowered. */
  readonly sequences: Map<string, number>
  /** Numbers this client gave out; any other number in the cache came from the server render. */
  readonly allocated: Map<string, Set<number>>
  /** An accepted (or failed) loader read no visit has started from yet, by query hash. */
  readonly unclaimed: Map<string, number | 'failed'>
  /** The last read number a visit counted, by query hash: a server read counts once. */
  readonly claimed: Map<string, number>
  readonly visits: Map<string, Visit>
  /** Raised when a property is cleared; older work of the property then answers nothing. */
  readonly epochs: Map<string, number>
  /** Raised for a reader scope when the reader changes away from it. */
  readonly scopeEpochs: Map<string, number>
  /** The reader and Organization the views last entered with. */
  scope: string | null
  readonly watchers: Set<() => void>
  version: number
}

const ledgers = new WeakMap<QueryClient, Ledger>()

/** Data that passed the cache guard, with the hash of the key it passed for. */
const verified = new WeakMap<object, string>()
/**
 * Objects frozen here all the way down. `Object.isFrozen` alone proves nothing: a
 * frozen object may still hold mutable children.
 */
const sealed = new WeakSet<object>()

function scopeKeyOf(scope: GuestVoiceReaderScope): string {
  return JSON.stringify([scope.readerId, scope.organizationId])
}

function notify(ledger: Ledger): void {
  ledger.version += 1
  for (const watcher of ledger.watchers) watcher()
}

function ledgerOf(client: QueryClient): Ledger {
  const known = ledgers.get(client)
  if (known) return known
  const ledger: Ledger = {
    sequences: new Map(),
    allocated: new Map(),
    unclaimed: new Map(),
    claimed: new Map(),
    visits: new Map(),
    epochs: new Map(),
    scopeEpochs: new Map(),
    scope: null,
    watchers: new Set(),
    version: 0,
  }
  ledgers.set(client, ledger)
  // A refusal, or an answer from another release, of any page or detail clears the
  // property in both views, whoever asked.
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'error') return
    const { error } = event.action
    if (!isGuestVoiceRefusal(error) && !isGuestVoiceOldRelease(error)) return
    const parts = guestVoiceKeyParts(event.query.queryKey)
    if (parts) forgetGuestVoiceProperty(client, parts.propertyId, error)
  })
  return ledger
}

/** Subscribe to visit changes (the hook re-reads which entry it may show). */
export function watchGuestVoiceVisits(
  client: QueryClient,
  watcher: () => void,
): () => void {
  const ledger = ledgerOf(client)
  ledger.watchers.add(watcher)
  return () => void ledger.watchers.delete(watcher)
}

export function guestVoiceVisitsVersion(client: QueryClient): number {
  return ledgerOf(client).version
}

/** Something a view draws from changed outside a read (a withdrawal): views look again. */
export function touchGuestVoiceVisits(client: QueryClient): void {
  notify(ledgerOf(client))
}

/** Never below a number already seen: an entry evicted before the next read keeps its number. */
function raiseSequence(ledger: Ledger, scopeKey: string, readNumber: number): void {
  if ((ledger.sequences.get(scopeKey) ?? 0) < readNumber) {
    ledger.sequences.set(scopeKey, readNumber)
  }
}

/**
 * Freeze validated data all the way down, each object once: plain objects and arrays
 * of plain values only, every property an enumerable value (no getter can change an
 * answer later). False, and not trusted, for anything else.
 */
function freezeDeep(value: unknown): boolean {
  if (typeof value === 'function' || typeof value === 'symbol') return false
  if (typeof value !== 'object' || value === null) return true
  if (sealed.has(value)) return true
  const isArray = Array.isArray(value)
  const prototype: unknown = Object.getPrototypeOf(value)
  const plain = isArray
    ? prototype === Array.prototype
    : prototype === Object.prototype || prototype === null
  if (!plain) return false
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key === 'symbol') return false
    const property = Object.getOwnPropertyDescriptor(value, key)
    if (!property || !('value' in property)) return false
    if (isArray && key === 'length') continue
    if (!property.enumerable || !freezeDeep(property.value)) return false
  }
  Object.freeze(value)
  sealed.add(value)
  return true
}

/**
 * Whether data passed the cache guard for this very key. A pass is remembered only
 * for data frozen all the way down at that moment, under the hash of the key it was
 * checked for, so nothing written into it later, at any depth, can ride on the pass.
 */
export function isTrustedGuestVoiceData(queryKey: QueryKey, data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false
  const queryHash = hashKey(queryKey)
  if (verified.get(data) === queryHash && sealed.has(data)) return true
  if (!isGuestVoiceCacheEntry(queryKey, data) || !freezeDeep(data)) return false
  verified.set(data, queryHash)
  return true
}

function trustedEntry(query: Query | undefined): GuestVoicePageEntry | undefined {
  if (!query || query.state.status !== 'success') return undefined
  const { data } = query.state
  return isTrustedGuestVoiceData(query.queryKey, data)
    ? (data as GuestVoicePageEntry)
    : undefined
}

/**
 * The next read number of this reader and Organization: once per accepted page read,
 * above every number given out or present in the cache (a server-rendered read seeds
 * the sequence once). Removing an entry, or retiring a scope, never recycles a number.
 */
export function allocateGuestVoiceReadNumber(
  client: QueryClient,
  scope: GuestVoiceReaderScope,
): number {
  const ledger = ledgerOf(client)
  const scopeKey = scopeKeyOf(scope)
  let highest = ledger.sequences.get(scopeKey) ?? 0
  for (const query of client.getQueryCache().findAll({ queryKey: GUEST_VOICE_PREFIX })) {
    const parts = guestVoiceKeyParts(query.queryKey)
    if (parts?.kind !== 'page' || scopeKeyOf(parts) !== scopeKey) continue
    const readNumber = (query.state.data as { readNumber?: unknown } | undefined)
      ?.readNumber
    if (isGuestVoiceReadNumber(readNumber)) highest = Math.max(highest, readNumber)
  }
  const next = highest + 1
  ledger.sequences.set(scopeKey, next)
  const given = ledger.allocated.get(scopeKey) ?? new Set<number>()
  ledger.allocated.set(scopeKey, given.add(next))
  return next
}

/**
 * True while neither the property has been cleared nor the reader has changed away
 * from this scope since the check was taken: a late answer of retired work is dropped.
 */
export function guestVoiceReadFence(
  client: QueryClient,
  propertyId: string,
  scope: GuestVoiceReaderScope,
): () => boolean {
  const ledger = ledgerOf(client)
  const scopeKey = scopeKeyOf(scope)
  const epoch = ledger.epochs.get(propertyId) ?? 0
  const scopeEpoch = ledger.scopeEpochs.get(scopeKey) ?? 0
  return () =>
    (ledger.epochs.get(propertyId) ?? 0) === epoch &&
    (ledger.scopeEpochs.get(scopeKey) ?? 0) === scopeEpoch
}

/** The read number of the accepted page entry under `pageKey`, if any. */
export function currentGuestVoiceReadNumber(
  client: QueryClient,
  pageKey: QueryKey,
): number | null {
  const query = client.getQueryCache().find({ queryKey: pageKey, exact: true })
  return trustedEntry(query)?.readNumber ?? null
}

/**
 * A refusal, or an answer from another release: hide everything of the property at
 * once and stop its timers. Unobserved entries go; observed ones keep the error and
 * lose their data, after their reads are cancelled, so a late or reverted answer
 * cannot bring anything back. Only after a refusal do returns stop rechecking.
 */
function forgetGuestVoiceProperty(
  client: QueryClient,
  propertyId: string,
  error: unknown,
): void {
  const ledger = ledgerOf(client)
  const stop = isGuestVoiceRefusal(error) ? 'denied' : 'failed'
  ledger.epochs.set(propertyId, (ledger.epochs.get(propertyId) ?? 0) + 1)
  const cache = client.getQueryCache()
  for (const query of cache.findAll({
    queryKey: aiKeys.guestVoiceV2Property(propertyId),
  })) {
    ledger.unclaimed.delete(query.queryHash)
    const visit = ledger.visits.get(query.queryHash)
    if (visit) stopVisit(visit, stop)
    if (query.getObserversCount() === 0) {
      cache.remove(query)
      continue
    }
    void query.cancel({ silent: true })
    query.setState({
      ...query.state,
      data: undefined,
      dataUpdatedAt: 0,
      error: error as Error,
      errorUpdatedAt: Date.now(),
      fetchFailureReason: error as Error,
      fetchStatus: 'idle',
      isInvalidated: false,
      status: 'error',
    })
  }
  notify(ledger)
}

/**
 * The reader or Organization changed: work of the scope left answers nothing, its
 * visits read no more and every loader mark goes (all of them belong to it). Read
 * numbers are never reused.
 */
function retireReader(ledger: Ledger, scopeKey: string): void {
  const previous = ledger.scope
  ledger.scope = scopeKey
  if (previous === null) return
  ledger.scopeEpochs.set(previous, (ledger.scopeEpochs.get(previous) ?? 0) + 1)
  ledger.unclaimed.clear()
  ledger.claimed.clear()
  for (const visit of ledger.visits.values()) {
    if (visit.scope !== scopeKey) stopVisit(visit, 'denied')
  }
  notify(ledger)
}

/**
 * On entry: retire the whole previous scope when the reader or Organization changed,
 * then drop legacy or unversioned Guest Voice entries (they could hold guest text),
 * every entry of another reader or Organization, and any entry of this scope whose
 * data fails the cache guard. Unrelated queries are left alone.
 */
export function retireGuestVoiceEntries(
  client: QueryClient,
  scope: GuestVoiceReaderScope,
): void {
  const ledger = ledgerOf(client)
  const scopeKey = scopeKeyOf(scope)
  if (ledger.scope !== scopeKey) retireReader(ledger, scopeKey)
  const cache = client.getQueryCache()
  for (const query of cache.findAll({ queryKey: GUEST_VOICE_PREFIX })) {
    const parts = guestVoiceKeyParts(query.queryKey)
    const { data } = query.state
    const keep =
      parts !== null &&
      scopeKeyOf(parts) === scopeKey &&
      (data === undefined || isTrustedGuestVoiceData(query.queryKey, data))
    if (!keep) cache.remove(query)
  }
}

/** The route loader's read: counted once by the next visit of the key. */
export function noteGuestVoiceLoaderRead(
  client: QueryClient,
  queryHash: string,
  outcome: number | 'failed',
): void {
  const ledger = ledgerOf(client)
  // A visit already open counted the read itself.
  if (ledger.visits.has(queryHash)) return
  ledger.unclaimed.set(queryHash, outcome)
}

type EntryDecision =
  | Readonly<{ kind: 'counted'; entry: GuestVoicePageEntry }>
  | Readonly<{ kind: 'failed'; minimumReadNumber: number }>
  | Readonly<{ kind: 'read'; minimumReadNumber: number }>

function decideEntry(
  client: QueryClient,
  queryKey: QueryKey,
  queryHash: string,
  entry: GuestVoiceVisitEntry,
): EntryDecision {
  const ledger = ledgerOf(client)
  const query = client.getQueryCache().get(queryHash)
  const current = trustedEntry(query)
  const nextRead = (current?.readNumber ?? 0) + 1
  // An entry invalidated since it was read (a correction saved after a preload, say)
  // is never fresh enough to count, whoever read it.
  if (entry === 'mount' || query?.state.isInvalidated) {
    return { kind: 'read', minimumReadNumber: nextRead }
  }
  const loader = ledger.unclaimed.get(queryHash)
  if (loader === 'failed' && query?.state.status === 'error') {
    return { kind: 'failed', minimumReadNumber: nextRead }
  }
  if (!current) return { kind: 'read', minimumReadNumber: nextRead }
  const parts = guestVoiceKeyParts(queryKey)
  const given = parts ? ledger.allocated.get(scopeKeyOf(parts)) : undefined
  const fromServer =
    !given?.has(current.readNumber) &&
    ledger.claimed.get(queryHash) !== current.readNumber
  return loader === current.readNumber || fromServer
    ? { kind: 'counted', entry: current }
    : { kind: 'read', minimumReadNumber: nextRead }
}

/**
 * The oldest read number a view of this key may show now: from the open visit, or
 * what a visit starting now would decide. A warm entry alone is never enough.
 */
export function guestVoiceVisibleFrom(
  client: QueryClient,
  queryKey: QueryKey,
  queryHash: string,
  entry: GuestVoiceVisitEntry,
): number {
  const visit = ledgerOf(client).visits.get(queryHash)
  if (visit) return visit.minimumReadNumber
  const decision = decideEntry(client, queryKey, queryHash, entry)
  return decision.kind === 'counted'
    ? decision.entry.readNumber
    : decision.minimumReadNumber
}

/** A read still starting has used its four rechecks: show the breakdown as unavailable. */
export function isGuestVoiceStartStalled(
  client: QueryClient,
  queryHash: string,
): boolean {
  const visit = ledgerOf(client).visits.get(queryHash)
  return visit?.stalled === true && visit.stopped === 'schedule'
}

function stopVisit(visit: Visit, reason: Visit['stopped']): void {
  clearTimeout(visit.timer)
  visit.timer = undefined
  visit.stopped = reason
}

/**
 * Analysis is off for the property: no visit of it, for this reader and Organization,
 * reads on a timer any more. A return, a reconnection or a retry still rechecks.
 */
export function stopGuestVoiceSchedules(
  client: QueryClient,
  scope: GuestVoiceReaderScope,
  propertyId: string,
): void {
  const ledger = ledgerOf(client)
  const scopeKey = scopeKeyOf(scope)
  for (const query of client.getQueryCache().findAll({
    queryKey: aiKeys.guestVoiceV2Property(propertyId),
  })) {
    const parts = guestVoiceKeyParts(query.queryKey)
    const visit = ledger.visits.get(query.queryHash)
    if (parts && scopeKeyOf(parts) === scopeKey && visit?.stopped === 'no') {
      stopVisit(visit, 'schedule')
    }
  }
}

function isActiveTab(): boolean {
  return focusManager.isFocused() && onlineManager.isOnline()
}

function startVisit(
  client: QueryClient,
  target: GuestVoiceVisitTarget,
  entry: GuestVoiceVisitEntry,
): Visit {
  const ledger = ledgerOf(client)
  const { queryKey, queryHash } = target
  const decision = decideEntry(client, queryKey, queryHash, entry)
  const parts = guestVoiceKeyParts(queryKey)
  ledger.unclaimed.delete(queryHash)
  const visit: Visit = {
    scope: parts ? scopeKeyOf(parts) : '',
    observers: 1,
    completed: 0,
    lastCounted: 0,
    minimumReadNumber:
      decision.kind === 'counted'
        ? decision.entry.readNumber
        : decision.minimumReadNumber,
    stopped: 'no',
    stalled: false,
    timer: undefined,
    ending: undefined,
    // One read in flight per key: a read already running is joined, never cancelled.
    // A joined read cancelled by its last observer leaving rejects; nothing to do then.
    read: () => void target.read().catch(() => undefined),
    close: () => undefined,
  }

  const count = (counted: GuestVoicePageEntry): void => {
    visit.completed += 1
    visit.lastCounted = counted.readNumber
    // A server-rendered number now belongs to this client's sequence too.
    raiseSequence(ledger, visit.scope, counted.readNumber)
    ledger.claimed.set(queryHash, counted.readNumber)
    ledger.unclaimed.delete(queryHash)
    stopVisit(visit, 'no')
    const delay = nextGuestVoiceReadDelayMillis(counted.page, visit.completed)
    const stalled = delay === null && isGuestVoiceStarting(counted.page)
    if (stalled !== visit.stalled) {
      visit.stalled = stalled
      notify(ledger)
    }
    if (delay === null) {
      visit.stopped = 'schedule'
      return
    }
    // Due while hidden or offline: the return below reads instead.
    visit.timer = setTimeout(() => {
      visit.timer = undefined
      if (isActiveTab()) visit.read()
    }, delay)
  }

  const onReturn = (back: boolean): void => {
    if (!back || visit.stopped === 'denied' || !isActiveTab()) return
    stopVisit(visit, visit.stopped)
    visit.read()
  }

  const unsubscribeCache = client.getQueryCache().subscribe((event) => {
    if (event.query.queryHash !== queryHash) return
    if (event.type === 'removed') return stopVisit(visit, visit.stopped)
    if (event.type !== 'updated') return
    if (event.action.type === 'error') {
      return stopVisit(
        visit,
        isGuestVoiceRefusal(event.action.error) ? 'denied' : 'failed',
      )
    }
    const counted = trustedEntry(event.query)
    if (
      counted &&
      !event.query.state.isInvalidated &&
      counted.readNumber > visit.lastCounted
    ) {
      count(counted)
    }
  })
  const unsubscribeFocus = focusManager.subscribe(onReturn)
  const unsubscribeOnline = onlineManager.subscribe(onReturn)
  visit.close = () => {
    stopVisit(visit, visit.stopped)
    unsubscribeCache()
    unsubscribeFocus()
    unsubscribeOnline()
  }

  if (decision.kind === 'counted') count(decision.entry)
  else if (decision.kind === 'failed') visit.stopped = 'failed'
  else visit.read()
  return visit
}

/**
 * Join the visit of a page key, starting it when it is the first observer: count the
 * loader's read once or read on entry, then one timer for the key, paused while the
 * tab is hidden or offline, rechecking on return. The visit ends one task after its
 * last observer leaves; the read in flight is then cancelled with the observer.
 */
export function joinGuestVoiceVisit(
  client: QueryClient,
  target: GuestVoiceVisitTarget,
  entry: GuestVoiceVisitEntry,
): GuestVoiceVisitHandle {
  const ledger = ledgerOf(client)
  const { queryHash } = target
  let visit = ledger.visits.get(queryHash)
  if (visit) {
    clearTimeout(visit.ending)
    visit.ending = undefined
    visit.observers += 1
    ledger.unclaimed.delete(queryHash)
  } else {
    visit = startVisit(client, target, entry)
    ledger.visits.set(queryHash, visit)
    notify(ledger)
  }
  const joined = visit
  let left = false
  return {
    leave: () => {
      if (left) return
      left = true
      joined.observers -= 1
      if (joined.observers > 0) return
      joined.ending = setTimeout(() => {
        if (joined.observers > 0 || ledger.visits.get(queryHash) !== joined) return
        ledger.visits.delete(queryHash)
        joined.close()
        notify(ledger)
      }, 0)
    },
    retry: () => {
      if (joined.stopped === 'denied') return
      joined.completed = 0
      stopVisit(joined, 'no')
      if (joined.stalled) {
        joined.stalled = false
        notify(ledger)
      }
      joined.read()
    },
    recheck: () => {
      if (joined.stopped !== 'denied') joined.read()
    },
  }
}
