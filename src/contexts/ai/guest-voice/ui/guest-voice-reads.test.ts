// The shared Guest Voice page reader against a real query client and controlled time:
// what the cache guard trusts, the approved schedule, one visit per key, the loader
// counted once, warm and recreated entries, every stop state, clearing after a
// refusal or an answer from another release, and the reader scope's retirement.
import { act, createElement } from 'react'
import {
  focusManager,
  hashKey,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiKeys } from '#/shared/queries/query-keys'
import { staleTab } from '#/shared/stale-tab/stale-tab'
import { setupHookRoot } from '#/shared/testing/hook-root'
import {
  GUEST_VOICE_CONTRACT,
  guestVoiceDetailKey,
  guestVoicePageKey,
  type GuestVoicePageRead,
  type GuestVoiceReadRange,
} from '../contracts'
import {
  isGuestVoiceCacheEntry,
  nextGuestVoiceReadDelayMillis,
} from '../guest-voice-reads.contracts'
import { countsAnswer, type GuestVoiceCountsRead } from './guest-voice-coverage'
import { PROPERTY_ID } from './guest-voice-fixtures-build'
import {
  CHECK_IN_COMPARISON_PROVISIONAL,
  CHECK_IN_PREPARING,
  CHECK_IN_PROVISIONAL,
  CHECK_IN_UNKNOWN_BREAKDOWN,
  checkInDetail,
  HAMPTON_READ,
} from './guest-voice-fixtures-check-in'
import {
  isGuestVoiceOldRelease,
  refusesGuestVoiceContract,
} from './guest-voice-read-errors'
import {
  currentGuestVoiceReadNumber,
  guestVoiceVisibleFrom,
  isGuestVoiceStartStalled,
  isTrustedGuestVoiceData,
  joinGuestVoiceVisit,
  retireGuestVoiceEntries,
  type GuestVoiceVisitEntry,
} from './guest-voice-read-visits'
import type {
  GuestVoicePageFetcher,
  GuestVoicePageReadState,
  useGuestVoicePageRead as UseGuestVoicePageRead,
} from './guest-voice-reads'
import {
  guestVoicePageQuery,
  isGuestVoiceRefusal,
  loadGuestVoicePage,
} from './guest-voice-reads'

const READER = { readerId: 'reader-1', organizationId: 'organization-1' }
const OTHER_READER = { readerId: 'reader-2', organizationId: 'organization-1' }
const TENANT = { userId: READER.readerId, organizationId: READER.organizationId }
const OTHER_PROPERTY = '22222222-2222-4222-8222-222222222222'
const MINUTE = 60_000

const DISABLED = { contract: GUEST_VOICE_CONTRACT, status: 'disabled' }
const FAILED = { contract: GUEST_VOICE_CONTRACT, status: 'failed', reason: 'source' }
const UNKNOWN_TOTAL = { contract: GUEST_VOICE_CONTRACT, status: 'unknown_total' }

/** What an older Start sends when its strict schema meets the contract marker. */
const MARKER_REFUSAL = JSON.stringify(
  [
    {
      code: 'unrecognized_keys',
      keys: ['contract'],
      path: [],
      message: 'Unrecognized key: "contract"',
    },
  ],
  null,
  2,
)

type Call = Parameters<GuestVoicePageFetcher>[0]

function status(code: number, extra: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(`refused ${code}`), { status: code, ...extra })
}

function deferred() {
  let resolve!: (value: unknown) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<unknown>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

/** A page server function answering through `respond`; every call is kept. */
function createServer(respond: (call: Call, index: number) => unknown) {
  const calls: Call[] = []
  const getPage: GuestVoicePageFetcher = async (call) => {
    calls.push(call)
    return respond(call, calls.length - 1)
  }
  return { calls, getPage }
}

function newClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function pageInput(
  getPage: GuestVoicePageFetcher,
  overrides: Readonly<{
    scope?: typeof READER
    propertyId?: string
    range?: GuestVoiceReadRange
  }> = {},
) {
  return {
    scope: overrides.scope ?? READER,
    propertyId: overrides.propertyId ?? PROPERTY_ID,
    range: overrides.range ?? ('auto' as const),
    getPage,
  }
}

/** A visit as the hook opens it. */
function openVisit(
  client: QueryClient,
  input: ReturnType<typeof pageInput>,
  entry: GuestVoiceVisitEntry = 'mount',
) {
  const options = guestVoicePageQuery(input)
  const queryHash = hashKey(options.queryKey)
  const handle = joinGuestVoiceVisit(
    client,
    {
      queryKey: options.queryKey,
      queryHash,
      read: () => client.query({ ...options, staleTime: 0 }),
    },
    entry,
  )
  return { handle, options, queryHash }
}

/** A mounted view of a key: an observer holding it, as `useQuery` does. */
function observe(client: QueryClient, input: ReturnType<typeof pageInput>) {
  const observer = new QueryObserver(client, {
    ...guestVoicePageQuery(input),
    enabled: false,
  })
  return observer.subscribe(() => undefined)
}

const flush = () => vi.advanceTimersByTimeAsync(0)

function pageKeyOf(scope = READER, propertyId = PROPERTY_ID, range = 'auto' as const) {
  return guestVoicePageKey({ ...scope, propertyId, range })
}

function wrapped<T>(page: T, readNumber = 1): Readonly<{ readNumber: number; page: T }> {
  return { readNumber, page: structuredClone(page) }
}

function detailKeyOf(readNumber: number, propertyId = PROPERTY_ID) {
  const { startLocalDate, endLocalDate } = HAMPTON_READ.coverage.selected
  return guestVoiceDetailKey({
    ...READER,
    propertyId,
    range: 'auto',
    readNumber,
    startLocalDate,
    endLocalDate,
    target: { kind: 'topic', topic: 'staff_service' },
  })
}

const root = setupHookRoot()

afterEach(() => {
  focusManager.setFocused(undefined)
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

describe('the cache guard', () => {
  it('accepts a wrapped page for its page key and a detail for its detail key', () => {
    const detail = checkInDetail({ kind: 'topic', topic: 'staff_service' })
    expect(isGuestVoiceCacheEntry(pageKeyOf(), wrapped(HAMPTON_READ))).toBe(true)
    expect(isGuestVoiceCacheEntry(detailKeyOf(1), structuredClone(detail))).toBe(true)
  })

  it('refuses legacy keys, raw or foreign shapes and extra fields at any depth', () => {
    const extraTop = { ...wrapped(HAMPTON_READ), quotes: [] }
    const extraNested = wrapped(HAMPTON_READ)
    Object.assign(extraNested.page.coverage.selected, { quote: 'legacy words' })
    const legacyKey = [...aiKeys.guestVoiceV2Property(PROPERTY_ID), 'auto']
    expect(isGuestVoiceCacheEntry(pageKeyOf(), structuredClone(HAMPTON_READ))).toBe(false)
    expect(isGuestVoiceCacheEntry(pageKeyOf(), extraTop)).toBe(false)
    expect(isGuestVoiceCacheEntry(pageKeyOf(), extraNested)).toBe(false)
    expect(isGuestVoiceCacheEntry(pageKeyOf(), wrapped(HAMPTON_READ, 0))).toBe(false)
    expect(isGuestVoiceCacheEntry(legacyKey, wrapped(HAMPTON_READ))).toBe(false)
    expect(isGuestVoiceCacheEntry(detailKeyOf(1), wrapped(HAMPTON_READ))).toBe(false)
  })

  it('remembers a pass only for data frozen all the way down, and only for its key', () => {
    const entry = wrapped(HAMPTON_READ)
    expect(isTrustedGuestVoiceData(pageKeyOf(), entry)).toBe(true)
    expect(() =>
      Object.assign(entry.page.coverage.selected, { quote: 'legacy words' }),
    ).toThrow(TypeError)
    expect(() => (entry.page.fixFirst as unknown[]).push({})).toThrow(TypeError)
    expect(isTrustedGuestVoiceData(pageKeyOf(), entry)).toBe(true)
    expect(JSON.stringify(entry)).not.toContain('legacy words')
    // The same object under a key it was not checked for is checked again.
    expect(isTrustedGuestVoiceData(detailKeyOf(1), entry)).toBe(false)
  })

  it('checks a frozen outer object whose children can still change, and refuses getters', () => {
    const page = structuredClone(HAMPTON_READ)
    const entry = Object.freeze({ readNumber: 1, page })
    Object.assign(page.coverage.selected, { quote: 'legacy words' })
    expect(isTrustedGuestVoiceData(pageKeyOf(), entry)).toBe(false)
    delete (page.coverage.selected as Record<string, unknown>).quote
    expect(isTrustedGuestVoiceData(pageKeyOf(), entry)).toBe(true)
    expect(Object.isFrozen(page.coverage.selected)).toBe(true)

    const withGetter = { readNumber: 1 }
    Object.defineProperty(withGetter, 'page', {
      enumerable: true,
      get: () => structuredClone(HAMPTON_READ),
    })
    expect(isTrustedGuestVoiceData(pageKeyOf(), withGetter)).toBe(false)
  })
})

describe('nextGuestVoiceReadDelayMillis', () => {
  it('waits 10, 10, 20 and 30 seconds, then a minute while the period has work', () => {
    const delays = [1, 2, 3, 4, 5, 9, 60].map((reads) =>
      nextGuestVoiceReadDelayMillis(CHECK_IN_PROVISIONAL, reads),
    )
    expect(delays).toEqual([10_000, 10_000, 20_000, 30_000, MINUTE, MINUTE, MINUTE])
    expect(nextGuestVoiceReadDelayMillis(CHECK_IN_PROVISIONAL, 0)).toBeNull()
  })

  it('gives a start four rechecks and stops every other state at once', () => {
    const starting = [1, 2, 3, 4, 5].map((reads) =>
      nextGuestVoiceReadDelayMillis(CHECK_IN_PREPARING, reads),
    )
    expect(starting).toEqual([10_000, 10_000, 20_000, 30_000, null])
    for (const page of [
      HAMPTON_READ,
      CHECK_IN_COMPARISON_PROVISIONAL,
      CHECK_IN_UNKNOWN_BREAKDOWN,
      DISABLED,
      FAILED,
      UNKNOWN_TOTAL,
    ] as GuestVoicePageRead[]) {
      expect(nextGuestVoiceReadDelayMillis(page, 1), page.status).toBeNull()
    }
  })
})

describe('a page visit', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('reads on entry, at 10, 20, 40 and 70 seconds, then every minute while work remains', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    const { handle } = openVisit(client, pageInput(server.getPage))
    await flush()
    expect(server.calls).toHaveLength(1)
    let reads = 1
    for (const wait of [10_000, 10_000, 20_000, 30_000, MINUTE, MINUTE]) {
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(server.calls).toHaveLength(reads)
      await vi.advanceTimersByTimeAsync(1)
      reads += 1
      expect(server.calls).toHaveLength(reads)
    }
    // Never stopped by the clock: five minutes on, still once a minute.
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    expect(server.calls).toHaveLength(reads + 5)
    handle.leave()
  })

  it('stops a start after its four rechecks, stalled until a deliberate retry', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PREPARING)
    const { handle, queryHash } = openVisit(client, pageInput(server.getPage))
    await flush()
    for (const wait of [10_000, 10_000, 20_000, 30_000]) {
      expect(isGuestVoiceStartStalled(client, queryHash)).toBe(false)
      await vi.advanceTimersByTimeAsync(wait)
    }
    expect(server.calls).toHaveLength(5)
    expect(isGuestVoiceStartStalled(client, queryHash)).toBe(true)
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(server.calls).toHaveLength(5)

    // A return rechecks once and stays stalled; it does not restart the rechecks.
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await flush()
    expect(server.calls).toHaveLength(6)
    expect(isGuestVoiceStartStalled(client, queryHash)).toBe(true)
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(server.calls).toHaveLength(6)

    // Try again reads now and gives the start its four rechecks again.
    handle.retry()
    await flush()
    expect(server.calls).toHaveLength(7)
    expect(isGuestVoiceStartStalled(client, queryHash)).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(server.calls).toHaveLength(8)
    handle.leave()
  })

  it('stops at once for every settled, unknown, disabled, failed or refused state', async () => {
    const answers: readonly (() => unknown)[] = [
      () => HAMPTON_READ,
      () => CHECK_IN_COMPARISON_PROVISIONAL,
      () => CHECK_IN_UNKNOWN_BREAKDOWN,
      () => DISABLED,
      () => FAILED,
      () => UNKNOWN_TOTAL,
      () => {
        throw status(500)
      },
      () => {
        throw status(403)
      },
      () => {
        throw new Error(MARKER_REFUSAL)
      },
    ]
    for (const answer of answers) {
      const client = newClient()
      const server = createServer(answer)
      const { handle } = openVisit(client, pageInput(server.getPage))
      await flush()
      await vi.advanceTimersByTimeAsync(10 * MINUTE)
      expect(server.calls).toHaveLength(1)
      handle.leave()
    }
  })

  it('shares one read and one timer between two observers and ends with the last', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    const first = openVisit(client, pageInput(server.getPage))
    const second = openVisit(client, pageInput(server.getPage))
    await flush()
    expect(server.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(server.calls).toHaveLength(2)
    first.handle.leave()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(server.calls).toHaveLength(3)
    second.handle.leave()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(server.calls).toHaveLength(3)
  })

  it('keeps one request through a long stall and schedules from its completion', async () => {
    const client = newClient()
    const stall = deferred()
    const server = createServer((_, index) =>
      index === 0 ? stall.promise : CHECK_IN_PROVISIONAL,
    )
    const { handle } = openVisit(client, pageInput(server.getPage))
    await flush()
    await vi.advanceTimersByTimeAsync(5 * MINUTE)
    // A return, a recheck and a retry join the request in flight.
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    handle.recheck()
    handle.retry()
    await flush()
    expect(server.calls).toHaveLength(1)
    expect(server.calls[0]?.signal?.aborted).toBe(false)
    stall.resolve(CHECK_IN_PROVISIONAL)
    await flush()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(server.calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(server.calls).toHaveLength(2)
    handle.leave()
  })

  it('pauses while hidden or offline and rechecks on return', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    const { handle } = openVisit(client, pageInput(server.getPage))
    await flush()
    focusManager.setFocused(false)
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(server.calls).toHaveLength(1)
    focusManager.setFocused(true)
    await flush()
    expect(server.calls).toHaveLength(2)
    onlineManager.setOnline(false)
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(server.calls).toHaveLength(2)
    onlineManager.setOnline(true)
    await flush()
    expect(server.calls).toHaveLength(3)
    handle.leave()
  })

  it('counts the loader read once; a later visit reads before a warm entry shows', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    await loadGuestVoicePage(client, {
      scope: TENANT,
      propertyId: PROPERTY_ID,
      range: 'auto',
      getPage: server.getPage,
    })
    const first = openVisit(client, pageInput(server.getPage), 'loader')
    await flush()
    expect(server.calls).toHaveLength(1)
    const { queryKey } = first.options
    expect(guestVoiceVisibleFrom(client, queryKey, first.queryHash, 'loader')).toBe(1)
    // The loader's read was the visit's first: the next is due 10 seconds on.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(server.calls).toHaveLength(2)
    first.handle.leave()
    await flush()

    // The warm entry (read 2) is not enough for the next visit.
    expect(guestVoiceVisibleFrom(client, queryKey, first.queryHash, 'loader')).toBe(3)
    const second = openVisit(client, pageInput(server.getPage), 'loader')
    await flush()
    expect(server.calls).toHaveLength(3)
    expect(currentGuestVoiceReadNumber(client, queryKey)).toBe(3)
    second.handle.leave()
  })

  it('counts a server-rendered read once and seeds the sequence from it', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    client.setQueryData(pageKeyOf(), wrapped(CHECK_IN_PROVISIONAL, 7))
    const first = openVisit(client, pageInput(server.getPage), 'loader')
    await flush()
    expect(server.calls).toHaveLength(0)
    expect(guestVoiceVisibleFrom(client, pageKeyOf(), first.queryHash, 'loader')).toBe(7)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(currentGuestVoiceReadNumber(client, pageKeyOf())).toBe(8)
    first.handle.leave()
    await flush()
    const second = openVisit(client, pageInput(server.getPage), 'loader')
    await flush()
    expect(server.calls).toHaveLength(2)
    second.handle.leave()
  })

  it('numbers every accepted read, equal answers at one instant included, never recycling one', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PROVISIONAL)
    const { handle, options } = openVisit(client, pageInput(server.getPage))
    await flush()
    // Two more equal answers at the same instant: each is a read of its own and counts.
    handle.recheck()
    await flush()
    handle.recheck()
    await flush()
    expect(currentGuestVoiceReadNumber(client, options.queryKey)).toBe(3)
    // Three reads counted: the next is due 20 seconds on, not 10.
    await vi.advanceTimersByTimeAsync(19_999)
    expect(server.calls).toHaveLength(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(server.calls).toHaveLength(4)
    handle.leave()
    await flush()

    const cache = client.getQueryCache()
    cache.remove(cache.find({ queryKey: options.queryKey, exact: true })!)
    await client.query({ ...options, staleTime: 0 })
    expect(currentGuestVoiceReadNumber(client, options.queryKey)).toBe(5)
    const otherRange = guestVoicePageQuery(pageInput(server.getPage, { range: '365d' }))
    await client.query({ ...otherRange, staleTime: 0 })
    expect(currentGuestVoiceReadNumber(client, otherRange.queryKey)).toBe(6)
  })
})

describe('clearing a property', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('a refusal clears both views and no retired answer brings anything back', async () => {
    const client = newClient()
    const late = deferred()
    let refuse = false
    const server = createServer((call, index) => {
      if (call.data.range === '365d' && refuse) throw status(403)
      return index === 1 ? late.promise : CHECK_IN_PROVISIONAL
    })
    const input = pageInput(server.getPage)
    const release = observe(client, input)
    const { handle, options } = openVisit(client, input)
    await flush()
    client.setQueryData(
      detailKeyOf(1),
      structuredClone(checkInDetail({ kind: 'topic', topic: 'staff_service' })),
    )
    client.setQueryData(pageKeyOf(READER, OTHER_PROPERTY), wrapped(CHECK_IN_PREPARING))
    handle.recheck()
    await flush()
    expect(server.calls[1]?.signal?.aborted).toBe(false)

    refuse = true
    const otherRange = guestVoicePageQuery(pageInput(server.getPage, { range: '365d' }))
    await expect(client.query({ ...otherRange, staleTime: 0 })).rejects.toMatchObject({
      status: 403,
    })
    const cache = client.getQueryCache()
    const shown = cache.find({ queryKey: options.queryKey, exact: true })
    expect(shown?.state).toMatchObject({ status: 'error', data: undefined })
    expect(server.calls[1]?.signal?.aborted).toBe(true)
    expect(cache.find({ queryKey: detailKeyOf(1), exact: true })).toBeUndefined()
    expect(cache.find({ queryKey: otherRange.queryKey, exact: true })).toBeUndefined()
    // Another property is untouched.
    expect(client.getQueryData(pageKeyOf(READER, OTHER_PROPERTY))).toBeDefined()

    late.resolve(HAMPTON_READ)
    await flush()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(shown?.state.data).toBeUndefined()
    expect(currentGuestVoiceReadNumber(client, options.queryKey)).toBeNull()
    expect(server.calls).toHaveLength(3)
    // After a refusal neither a return nor a recheck reads.
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    handle.recheck()
    await flush()
    expect(server.calls).toHaveLength(3)
    handle.leave()
    release()
  })

  it.each([
    ['an older server refusing the marker', () => new Error(MARKER_REFUSAL)],
    ['the same refusal as raw text', () => `Error [ZodError]: ${MARKER_REFUSAL}`],
    [
      'a stale-client refusal',
      () => status(409, { code: 'stale_client', message: 'Reload to continue.' }),
    ],
  ])(
    '%s clears the property and asks for a reload without a release',
    async (_, error) => {
      const client = newClient()
      let old = false
      const server = createServer(() => {
        if (old) throw error()
        return CHECK_IN_PROVISIONAL
      })
      const input = pageInput(server.getPage)
      const release = observe(client, input)
      const { handle, options } = openVisit(client, input)
      await flush()
      client.setQueryData(
        detailKeyOf(1),
        structuredClone(checkInDetail({ kind: 'topic', topic: 'staff_service' })),
      )
      old = true
      await vi.advanceTimersByTimeAsync(10_000)
      const shown = client
        .getQueryCache()
        .find({ queryKey: options.queryKey, exact: true })
      expect(shown?.state).toMatchObject({ status: 'error', data: undefined })
      expect(isGuestVoiceOldRelease(shown?.state.error)).toBe(true)
      expect(shown?.state.error).toMatchObject({ status: 409, code: 'stale_client' })
      expect(isGuestVoiceRefusal(shown?.state.error)).toBe(false)
      expect(staleTab.isStale()).toBe(false)
      expect(client.getQueryData(detailKeyOf(1))).toBeUndefined()
      // Polling stops; nothing reads until a return or a deliberate retry.
      await vi.advanceTimersByTimeAsync(10 * MINUTE)
      expect(server.calls).toHaveLength(2)
      handle.leave()
      release()
    },
  )

  it('an unmarked or malformed success is incompatible, not data', async () => {
    const { contract: _marker, ...unmarked } = HAMPTON_READ
    for (const answer of [unmarked, { ...HAMPTON_READ, quotes: ['legacy words'] }]) {
      const client = newClient()
      const server = createServer(() => answer)
      const options = guestVoicePageQuery(pageInput(server.getPage))
      await expect(client.query({ ...options, staleTime: 0 })).rejects.toMatchObject({
        status: 409,
        code: 'stale_client',
      })
      expect(client.getQueryData(options.queryKey)).toBeUndefined()
    }
  })

  it('another validation failure or a server failure is an ordinary failure', async () => {
    const otherIssue = JSON.stringify([
      { code: 'invalid_value', values: ['auto'], path: ['range'], message: 'Invalid' },
    ])
    expect(refusesGuestVoiceContract(new Error(otherIssue))).toBe(false)
    expect(refusesGuestVoiceContract(new Error('[not json'))).toBe(false)
    expect(isGuestVoiceOldRelease(status(500))).toBe(false)
    expect(isGuestVoiceOldRelease(status(409, { code: 'conflict' }))).toBe(false)

    const client = newClient()
    const server = createServer(() => {
      throw new Error(otherIssue)
    })
    client.setQueryData(
      detailKeyOf(1),
      structuredClone(checkInDetail({ kind: 'topic', topic: 'staff_service' })),
    )
    const options = guestVoicePageQuery(pageInput(server.getPage))
    await expect(client.query({ ...options, staleTime: 0 })).rejects.toThrow(otherIssue)
    expect(client.getQueryData(detailKeyOf(1))).toBeDefined()
  })

  it('treats a changed session Organization as a refusal', () => {
    expect(isGuestVoiceRefusal(status(400, { code: 'no_active_org' }))).toBe(true)
    expect(
      isGuestVoiceRefusal(status(409, { code: 'organization_membership_conflict' })),
    ).toBe(true)
    expect(
      isGuestVoiceOldRelease(status(409, { code: 'organization_membership_conflict' })),
    ).toBe(false)
  })

  it('a reader change retires the whole previous scope', async () => {
    const client = newClient()
    const late = deferred()
    const server = createServer((_call, index) =>
      index === 1 ? late.promise : CHECK_IN_PROVISIONAL,
    )
    retireGuestVoiceEntries(client, READER)
    const { handle, options } = openVisit(client, pageInput(server.getPage))
    await flush()
    const elsewhere = guestVoicePageQuery(
      pageInput(server.getPage, { propertyId: OTHER_PROPERTY }),
    )
    handle.recheck()
    await flush()
    client.setQueryData(elsewhere.queryKey, wrapped(CHECK_IN_PREPARING, 9))

    retireGuestVoiceEntries(client, OTHER_READER)
    const cache = client.getQueryCache()
    expect(cache.find({ queryKey: options.queryKey, exact: true })).toBeUndefined()
    expect(cache.find({ queryKey: elsewhere.queryKey, exact: true })).toBeUndefined()
    late.resolve(CHECK_IN_PROVISIONAL)
    await flush()
    await vi.advanceTimersByTimeAsync(10 * MINUTE)
    expect(cache.find({ queryKey: options.queryKey, exact: true })).toBeUndefined()
    expect(server.calls).toHaveLength(2)

    // The new reader's numbers are its own; the old reader's are never reused.
    const theirs = guestVoicePageQuery(pageInput(server.getPage, { scope: OTHER_READER }))
    await client.query({ ...theirs, staleTime: 0 })
    expect(currentGuestVoiceReadNumber(client, theirs.queryKey)).toBe(1)
    retireGuestVoiceEntries(client, READER)
    await client.query({ ...options, staleTime: 0 })
    expect(currentGuestVoiceReadNumber(client, options.queryKey)).toBeGreaterThan(1)
    handle.leave()
  })
})

describe('useGuestVoicePageRead', () => {
  let useGuestVoicePageRead: typeof UseGuestVoicePageRead
  let latest: GuestVoicePageReadState | undefined

  beforeAll(async () => {
    ;({ useGuestVoicePageRead } = await import('./guest-voice-reads'))
  })

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    latest = undefined
  })

  type ProbeProps = Readonly<{
    getPage: GuestVoicePageFetcher
    range?: GuestVoiceReadRange
    keepPreviousRange?: boolean
  }>

  function Probe({ getPage, range = 'auto', keepPreviousRange }: ProbeProps) {
    latest = useGuestVoicePageRead({
      scope: TENANT,
      propertyId: PROPERTY_ID,
      range,
      getPage,
      keepPreviousRange,
    })
    return null
  }

  const show = (client: QueryClient, props: ProbeProps) =>
    root.render(
      createElement(QueryClientProvider, {
        client,
        children: createElement(Probe, props),
      }),
    )

  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms)
    })

  function ready(): Extract<GuestVoicePageReadState, { status: 'ready' }> {
    if (latest?.status !== 'ready') throw new Error(`not ready: ${latest?.status}`)
    return latest
  }

  it('shows a warm entry only after this visit has read it again', async () => {
    const client = newClient()
    const again = deferred()
    const server = createServer((_, index) =>
      index === 0 ? HAMPTON_READ : again.promise,
    )
    await show(client, { getPage: server.getPage })
    expect(ready().readNumber).toBe(1)
    await root.unmount()
    await advance(0)

    await show(client, { getPage: server.getPage })
    expect(latest?.status).toBe('loading')
    again.resolve(HAMPTON_READ)
    await root.flush()
    expect(ready().readNumber).toBe(2)
  })

  it('asks for a reload on an answer from another release, in a tab without a release', async () => {
    const client = newClient()
    const server = createServer(() => {
      throw new Error(MARKER_REFUSAL)
    })
    await show(client, { getPage: server.getPage })
    expect(staleTab.isStale()).toBe(false)
    expect(latest).toMatchObject({ status: 'failed', reload: true })

    const failing = createServer(() => {
      throw status(500)
    })
    await root.unmount()
    await show(newClient(), { getPage: failing.getPage })
    expect(latest).toMatchObject({ status: 'failed', reload: false })
  })

  it.each([
    ['a refusal', status(403)],
    ['no active Organization', status(400, { code: 'no_active_org' })],
    ['a membership conflict', status(409, { code: 'organization_membership_conflict' })],
  ])('is denied on %s during a refresh, retaining nothing', async (_, error) => {
    const client = newClient()
    let refused = false
    const server = createServer(() => {
      if (refused) throw error
      return CHECK_IN_PROVISIONAL
    })
    await show(client, { getPage: server.getPage })
    expect(ready().readNumber).toBe(1)
    refused = true
    await advance(10_000)
    await root.flush()
    expect(latest).toMatchObject({ status: 'denied' })
    expect(client.getQueryData(pageKeyOf())).toBeUndefined()
  })

  it('shows a start past its rechecks as an unavailable breakdown with Try again', async () => {
    const client = newClient()
    const server = createServer(() => CHECK_IN_PREPARING)
    await show(client, { getPage: server.getPage })
    const starting = { status: 'unknown', reason: 'starting' }
    expect(ready().page).toMatchObject({
      coverage: { selected: { breakdown: starting } },
    })
    for (const wait of [10_000, 10_000, 20_000, 30_000]) await advance(wait)
    await root.flush()
    expect(server.calls).toHaveLength(5)
    const stalled = ready()
    expect(stalled.page).toMatchObject({
      coverage: {
        selected: { breakdown: { status: 'unknown', reason: 'check_failed' } },
      },
    })
    // Details are still checked against the answer exactly as read.
    expect(stalled.answer).toMatchObject({
      coverage: { selected: { breakdown: starting } },
    })
    expect(countsAnswer(stalled.page as GuestVoiceCountsRead)).toMatchObject({
      answer: 'Assessment can’t be confirmed',
      offerRetry: true,
    })
    await advance(10 * MINUTE)
    expect(server.calls).toHaveLength(5)

    await act(async () => stalled.retry.onRetry())
    await root.flush()
    expect(server.calls).toHaveLength(6)
    expect(ready().page).toMatchObject({
      coverage: { selected: { breakdown: starting } },
    })
  })

  it('keeps the previous range while another is read, and drops it on a failure', async () => {
    const client = newClient()
    const pending = deferred()
    const server = createServer((call) =>
      call.data.range === 'auto' ? HAMPTON_READ : pending.promise,
    )
    await show(client, { getPage: server.getPage, keepPreviousRange: true })
    expect(ready()).toMatchObject({ busy: false, shownRange: 'auto' })
    await show(client, {
      getPage: server.getPage,
      range: '365d',
      keepPreviousRange: true,
    })
    expect(ready()).toMatchObject({ busy: true, shownRange: 'auto', readNumber: 1 })
    pending.reject(status(500))
    await root.flush()
    expect(latest).toMatchObject({ status: 'failed', reload: false })
  })
})
