// What a property's Guest Voice answers stop showing once an answer withdraws it, against
// a real query client and controlled time: a search refusal (from any detail or a page)
// strips every cached page and detail at once, lands on reads in flight and on reverted
// state, keeps read numbers and timers, and lifts only on a page read begun after it;
// disabled analysis evicts or hides everything and stops the timers. Also the explicit
// reads that ignore another clock, the server-rendered sequence and the server's
// placeholder for an ordinary failure.
import { act, createElement } from 'react'
import { renderToString } from 'react-dom/server'
import {
  environmentManager,
  focusManager,
  hashKey,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiKeys } from '#/shared/queries/query-keys'
import { setupHookRoot } from '#/shared/testing/hook-root'
import {
  GUEST_VOICE_CONTRACT,
  guestVoiceDetailKey,
  guestVoicePageKey,
  type GuestVoiceDetailResult,
  type GuestVoiceDetailTarget,
  type GuestVoiceReadRange,
} from '../contracts'
import { withoutInboxSearch } from '../guest-voice-interactive.contracts'
import type { GuestVoicePageEntry } from '../guest-voice-reads.contracts'
import { fixtureId, PROPERTY_ID } from './guest-voice-fixtures-build'
import {
  CHECK_IN_NO_SEARCH,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_SMALL,
  checkInDetail,
  HAMPTON_READ,
} from './guest-voice-fixtures-check-in'
import {
  currentGuestVoiceReadNumber,
  guestVoiceVisibleFrom,
  joinGuestVoiceVisit,
  type GuestVoiceVisitEntry,
} from './guest-voice-read-visits'
import {
  isGuestVoiceSearchWithdrawn,
  settleGuestVoiceDetail,
} from './guest-voice-read-withdrawals'
import {
  guestVoicePageQuery,
  loadGuestVoicePage,
  useGuestVoicePageRead,
  type GuestVoicePageFetcher,
  type GuestVoicePageReadState,
} from './guest-voice-reads'

const READER = { readerId: 'reader-1', organizationId: 'organization-1' }
const OTHER_READER = { readerId: 'reader-2', organizationId: 'organization-1' }
const TENANT = { userId: READER.readerId, organizationId: READER.organizationId }
const MINUTE = 60_000
const ISSUE: GuestVoiceDetailTarget = {
  kind: 'issue',
  issueId: fixtureId('a', 1),
  sense: 'complaint',
}
const DISABLED_PAGE = { contract: GUEST_VOICE_CONTRACT, status: 'disabled' }
const DISABLED_DETAIL: GuestVoiceDetailResult = DISABLED_PAGE as GuestVoiceDetailResult
/** A detail refusing Inbox search, as a reader refused meanwhile receives it. */
const REFUSING_DETAIL = withoutInboxSearch(checkInDetail(ISSUE))

type Call = Parameters<GuestVoicePageFetcher>[0]

function deferred() {
  let resolve!: (value: unknown) => void
  const promise = new Promise<unknown>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function createServer(respond: (call: Call, index: number) => unknown) {
  const calls: Call[] = []
  const getPage: GuestVoicePageFetcher = async (call) => {
    calls.push(call)
    return respond(call, calls.length - 1)
  }
  return { calls, getPage }
}

const newClient = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

function pageInput(
  getPage: GuestVoicePageFetcher,
  range: GuestVoiceReadRange = 'auto',
  scope = READER,
) {
  return { scope, propertyId: PROPERTY_ID, range, getPage }
}

const pageKeyOf = (range: GuestVoiceReadRange = 'auto', scope = READER) =>
  guestVoicePageKey({ ...scope, propertyId: PROPERTY_ID, range })

function detailKeyOf(readNumber: number, target = ISSUE) {
  const { startLocalDate, endLocalDate } = HAMPTON_READ.coverage.selected
  return guestVoiceDetailKey({
    ...READER,
    propertyId: PROPERTY_ID,
    range: 'auto',
    readNumber,
    startLocalDate,
    endLocalDate,
    target,
  })
}

/** A visit as the hook opens it, reading through the page query. */
function openVisit(
  client: QueryClient,
  input: ReturnType<typeof pageInput>,
  entry: GuestVoiceVisitEntry = 'mount',
) {
  const options = guestVoicePageQuery(input)
  return joinGuestVoiceVisit(
    client,
    {
      queryKey: options.queryKey,
      queryHash: hashKey(options.queryKey),
      read: () => client.query({ ...options, staleTime: 0 }),
    },
    entry,
  )
}

/** A mounted view of a key: an observer holding it, as `useQuery` does. */
function observe(client: QueryClient, input: ReturnType<typeof pageInput>) {
  const observer = new QueryObserver(client, {
    ...guestVoicePageQuery(input),
    enabled: false,
  })
  return observer.subscribe(() => undefined)
}

function seed(client: QueryClient, key: readonly unknown[], data: unknown) {
  client.setQueryData(key, structuredClone(data))
}

const entryOf = (client: QueryClient, range: GuestVoiceReadRange = 'auto') =>
  client.getQueryData<GuestVoicePageEntry>(pageKeyOf(range))

/** A detail's answer settling, as the detail query does with it. */
const answerDetail = (client: QueryClient, detail: GuestVoiceDetailResult) =>
  settleGuestVoiceDetail(client, READER, PROPERTY_ID, hashKey(detailKeyOf(9)), detail)

const flush = () => vi.advanceTimersByTimeAsync(0)
const root = setupHookRoot()

afterEach(() => {
  focusManager.setFocused(undefined)
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

describe('a search withdrawal', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('strips every page and detail of the property at once, keeping numbers and timers, until a newer page read permits search', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    const visit = openVisit(client, pageInput(server.getPage))
    await flush()
    seed(client, pageKeyOf('365d'), { readNumber: 2, page: CHECK_IN_SMALL })
    seed(client, detailKeyOf(1), checkInDetail(ISSUE))
    const updatedAt = client.getQueryState(pageKeyOf())?.dataUpdatedAt

    // A detail refuses search, whatever its agreement with the page.
    answerDetail(client, REFUSING_DETAIL)
    expect(isGuestVoiceSearchWithdrawn(client, READER, PROPERTY_ID)).toBe(true)
    expect(entryOf(client)).toMatchObject({
      readNumber: 1,
      page: { inboxSearch: 'denied', staffPraise: { inboxHref: null } },
    })
    expect(entryOf(client, '365d')).toMatchObject({
      readNumber: 2,
      page: { inboxSearch: 'denied', latestReviewCount: 0, latestReviews: [] },
    })
    expect(client.getQueryData(detailKeyOf(1))).toMatchObject({
      inboxSearch: 'denied',
      drawer: { evidence: { access: 'refused' } },
    })
    expect(client.getQueryState(pageKeyOf())?.dataUpdatedAt).toBe(updatedAt)
    expect(server.calls).toHaveLength(1)

    // The visit's timer is untouched: the read due at 10 seconds is begun after the
    // refusal, answers with search permitted and lifts it.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(server.calls).toHaveLength(2)
    expect(isGuestVoiceSearchWithdrawn(client, READER, PROPERTY_ID)).toBe(false)
    expect(entryOf(client)).toMatchObject({
      readNumber: 3,
      page: { inboxSearch: 'permitted' },
    })
    visit.leave()
  })

  it('lands a page read begun before the refusal stripped', async () => {
    const client = newClient()
    const late = deferred()
    const server = createServer((_, index) =>
      index === 0 ? CHECK_IN_PROVISIONAL : late.promise,
    )
    const visit = openVisit(client, pageInput(server.getPage))
    await flush()
    visit.recheck()
    await flush()
    expect(server.calls).toHaveLength(2)

    answerDetail(client, REFUSING_DETAIL)
    late.resolve(CHECK_IN_PROVISIONAL)
    await flush()
    expect(entryOf(client)).toMatchObject({
      readNumber: 2,
      page: { inboxSearch: 'denied' },
    })
    expect(isGuestVoiceSearchWithdrawn(client, READER, PROPERTY_ID)).toBe(true)
    visit.leave()
  })

  it('strips again what a read cancelled after the refusal reverts to, and any later write', async () => {
    const client = newClient()
    const hanging = deferred()
    const server = createServer((_, index) =>
      index === 0 ? CHECK_IN_PROVISIONAL : hanging.promise,
    )
    const options = guestVoicePageQuery(pageInput(server.getPage))
    await client.query({ ...options, staleTime: 0 })
    // Begun before the refusal: on cancellation it reverts to the unstripped answer.
    const reading = client.query({ ...options, staleTime: 0 }).catch(() => undefined)
    await flush()
    answerDetail(client, REFUSING_DETAIL)
    expect(entryOf(client)?.page).toMatchObject({ inboxSearch: 'denied' })
    await client.cancelQueries({ queryKey: pageKeyOf(), exact: true })
    await reading
    expect(client.getQueryState(pageKeyOf())?.fetchStatus).toBe('idle')
    expect(entryOf(client)).toMatchObject({
      readNumber: 1,
      page: { inboxSearch: 'denied', staffPraise: { inboxHref: null } },
    })
    // Any other write (a hydration, say) is held to the withdrawal as well.
    seed(client, pageKeyOf(), { readNumber: 1, page: CHECK_IN_PROVISIONAL })
    expect(entryOf(client)?.page).toMatchObject({ inboxSearch: 'denied' })
  })

  it('withdraws from cached details when a page read refuses search', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_NO_SEARCH)
    seed(client, detailKeyOf(1), checkInDetail(ISSUE))
    await client.query({
      ...guestVoicePageQuery(pageInput(server.getPage)),
      staleTime: 0,
    })
    expect(client.getQueryData(detailKeyOf(1))).toMatchObject({
      inboxSearch: 'denied',
      drawer: { evidence: { access: 'refused' } },
    })
    // A detail never lifts it, whatever it says.
    answerDetail(client, checkInDetail(ISSUE))
    expect(isGuestVoiceSearchWithdrawn(client, READER, PROPERTY_ID)).toBe(true)
  })

  it("leaves another reader's entries and decisions alone", async () => {
    const client = newClient()
    seed(client, pageKeyOf('auto', OTHER_READER), {
      readNumber: 1,
      page: CHECK_IN_PROVISIONAL,
    })
    seed(client, pageKeyOf(), { readNumber: 1, page: CHECK_IN_PROVISIONAL })
    answerDetail(client, REFUSING_DETAIL)
    expect(entryOf(client)?.page).toMatchObject({ inboxSearch: 'denied' })
    expect(
      client.getQueryData<GuestVoicePageEntry>(pageKeyOf('auto', OTHER_READER))?.page,
    ).toMatchObject({ inboxSearch: 'permitted' })
    expect(isGuestVoiceSearchWithdrawn(client, OTHER_READER, PROPERTY_ID)).toBe(false)
  })
})

describe('disabled analysis', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('evicts what no view shows, hides the rest, stops the timers, and holds over a read in flight until a newer read', async () => {
    const client = newClient()
    const late = deferred()
    const server = createServer((_, index) =>
      index === 1 ? late.promise : CHECK_IN_PROVISIONAL,
    )
    const input = pageInput(server.getPage)
    const leaveView = observe(client, input)
    const visit = openVisit(client, input)
    await flush()
    seed(client, pageKeyOf('365d'), { readNumber: 2, page: CHECK_IN_SMALL })
    seed(client, detailKeyOf(1), checkInDetail(ISSUE))
    visit.recheck()
    await flush()
    expect(server.calls).toHaveLength(2)

    answerDetail(client, DISABLED_DETAIL)
    expect(entryOf(client)).toEqual({ readNumber: 1, page: DISABLED_PAGE })
    expect(client.getQueryCache().find({ queryKey: pageKeyOf('365d') })).toBeUndefined()
    expect(client.getQueryCache().find({ queryKey: detailKeyOf(1) })).toBeUndefined()

    // The read in flight lands hidden too, and no timer reads again.
    late.resolve(CHECK_IN_PROVISIONAL)
    await flush()
    expect(entryOf(client)).toEqual({ readNumber: 2, page: DISABLED_PAGE })
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(server.calls).toHaveLength(2)
    expect(isGuestVoiceSearchWithdrawn(client, READER, PROPERTY_ID)).toBe(true)

    // A return still rechecks: a read begun now that answers otherwise lifts it.
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await flush()
    expect(server.calls).toHaveLength(3)
    expect(entryOf(client)).toMatchObject({ readNumber: 3, page: { status: 'ready' } })
    expect(isGuestVoiceSearchWithdrawn(client, READER, PROPERTY_ID)).toBe(false)
    visit.leave()
    leaveView()
  })
})

describe('explicit reads and the read sequence', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('the loader reads even when the entry is dated ahead of this clock', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    client.setQueryData(
      pageKeyOf(),
      { readNumber: 1, page: structuredClone(CHECK_IN_PROVISIONAL) },
      { updatedAt: Date.now() + MINUTE },
    )
    await loadGuestVoicePage(client, {
      scope: TENANT,
      propertyId: PROPERTY_ID,
      range: 'auto',
      getPage: server.getPage,
    })
    expect(server.calls).toHaveLength(1)
    expect(currentGuestVoiceReadNumber(client, pageKeyOf())).toBe(2)
  })

  it('never gives out again a server-rendered number counted and then evicted', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    seed(client, pageKeyOf(), { readNumber: 7, page: CHECK_IN_PROVISIONAL })
    const visit = openVisit(client, pageInput(server.getPage), 'loader')
    await flush()
    expect(server.calls).toHaveLength(0)
    visit.leave()
    await flush()
    const cache = client.getQueryCache()
    cache.remove(cache.find({ queryKey: pageKeyOf(), exact: true })!)
    await client.query({
      ...guestVoicePageQuery(pageInput(server.getPage)),
      staleTime: 0,
    })
    expect(currentGuestVoiceReadNumber(client, pageKeyOf())).toBe(8)
  })

  it('reads afresh on entry after a preload was invalidated, never counting it', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    await loadGuestVoicePage(client, {
      scope: TENANT,
      propertyId: PROPERTY_ID,
      range: 'auto',
      getPage: server.getPage,
    })
    // A correction saved after the preload: the inactive entry is only marked.
    await client.invalidateQueries({ queryKey: aiKeys.guestVoiceV2Property(PROPERTY_ID) })
    expect(server.calls).toHaveLength(1)
    const { queryKey } = guestVoicePageQuery(pageInput(server.getPage))
    expect(guestVoiceVisibleFrom(client, queryKey, hashKey(queryKey), 'loader')).toBe(2)
    const visit = openVisit(client, pageInput(server.getPage), 'loader')
    await flush()
    expect(server.calls).toHaveLength(2)
    expect(currentGuestVoiceReadNumber(client, queryKey)).toBe(2)
    // Counted once, as the visit's first read: the next is due 10 seconds on.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(server.calls).toHaveLength(3)
    visit.leave()
  })
})

describe('useGuestVoicePageRead', () => {
  let latest: GuestVoicePageReadState | undefined

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    latest = undefined
  })

  type ProbeProps = Readonly<{
    getPage: GuestVoicePageFetcher
    range?: GuestVoiceReadRange
    entry?: GuestVoiceVisitEntry
  }>

  function Probe({ getPage, range = 'auto', entry }: ProbeProps) {
    latest = useGuestVoicePageRead({
      scope: TENANT,
      propertyId: PROPERTY_ID,
      range,
      getPage,
      entry,
      keepPreviousRange: true,
    })
    return null
  }

  const provide = (client: QueryClient, props: ProbeProps) =>
    createElement(QueryClientProvider, { client, children: createElement(Probe, props) })

  function ready(): Extract<GuestVoicePageReadState, { status: 'ready' }> {
    if (latest?.status !== 'ready') throw new Error(`not ready: ${latest?.status}`)
    return latest
  }

  it('reads at 10 seconds after a server-rendered page dated ahead of this clock', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    client.setQueryData(
      pageKeyOf(),
      { readNumber: 1, page: structuredClone(CHECK_IN_PROVISIONAL) },
      { updatedAt: Date.now() + MINUTE },
    )
    await root.render(provide(client, { getPage: server.getPage, entry: 'loader' }))
    expect(ready().readNumber).toBe(1)
    expect(server.calls).toHaveLength(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    await root.flush()
    expect(server.calls).toHaveLength(1)
    expect(ready().readNumber).toBe(2)
  })

  it('draws a stripped answer at its read number and keeps it stripped as the previous range', async () => {
    const client = newClient()
    const pending = deferred()
    const server = createServer((call) =>
      call.data.range === 'auto' ? CHECK_IN_PROVISIONAL : pending.promise,
    )
    await root.render(provide(client, { getPage: server.getPage }))
    expect(ready().page).toMatchObject({ inboxSearch: 'permitted' })

    await act(async () => {
      answerDetail(client, REFUSING_DETAIL)
    })
    expect(ready()).toMatchObject({
      readNumber: 1,
      page: { inboxSearch: 'denied', staffPraise: { inboxHref: null } },
    })

    await root.render(provide(client, { getPage: server.getPage, range: '365d' }))
    expect(ready()).toMatchObject({
      busy: true,
      shownRange: 'auto',
      readNumber: 1,
      page: { inboxSearch: 'denied', staffPraise: { inboxHref: null } },
    })
  })

  it('renders the loading placeholder on the server for an ordinary failure, and still denies a refusal', async () => {
    const failing = createServer(() => {
      throw Object.assign(new Error('timed out'), { status: 500 })
    })
    const refusing = createServer(() => {
      throw Object.assign(new Error('refused'), { status: 403 })
    })
    const failed = newClient()
    const refused = newClient()
    const load = (client: QueryClient, getPage: GuestVoicePageFetcher) =>
      loadGuestVoicePage(client, {
        scope: TENANT,
        propertyId: PROPERTY_ID,
        range: 'auto',
        getPage,
      })
    await load(failed, failing.getPage)
    await expect(load(refused, refusing.getPage)).rejects.toMatchObject({ status: 403 })

    environmentManager.setIsServer(() => true)
    try {
      renderToString(provide(failed, { getPage: failing.getPage, entry: 'loader' }))
      expect(latest).toEqual({ status: 'loading' })
      renderToString(provide(refused, { getPage: refusing.getPage, entry: 'loader' }))
      expect(latest?.status).toBe('denied')
    } finally {
      environmentManager.setIsServer(() => false)
    }

    // The browser never receives the failure (only completed answers are sent): it
    // draws the same placeholder first, then reads for itself and recovers.
    const browser = newClient()
    const recovered = createServer(() => CHECK_IN_PROVISIONAL)
    const first = renderToString(
      provide(browser, { getPage: recovered.getPage, entry: 'loader' }),
    )
    expect(first).toBe('')
    expect(latest).toEqual({ status: 'loading' })
    await root.render(provide(browser, { getPage: recovered.getPage, entry: 'loader' }))
    expect(recovered.calls).toHaveLength(1)
    expect(ready().readNumber).toBe(1)
  })
})
