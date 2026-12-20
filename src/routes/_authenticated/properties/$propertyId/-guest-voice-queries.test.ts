// The Guests route's Guest Voice queries against a real query client: one key for the
// Overview and Guests views, separation by everything an answer depends on, retirement
// of the old keys, invalidation under the property prefix, and a detail read bound to
// its page read (fenced when it finishes late, cleared after a refusal or an answer
// from another release).
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GUEST_VOICE_CONTRACT,
  guestVoiceDetailKey,
  guestVoicePageKey,
  type GuestVoiceDetailTarget,
} from '#/contexts/ai/guest-voice/contracts'
import { PROPERTY_ID } from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-build'
import {
  checkInDetail,
  HAMPTON_READ,
} from '#/contexts/ai/guest-voice/ui/guest-voice-fixtures-check-in'
import {
  GuestVoiceReadRetired,
  guestVoicePageQuery,
  isGuestVoiceOldRelease,
  isGuestVoiceRefusal,
} from '#/contexts/ai/guest-voice/ui/guest-voice-reads'
import { aiKeys, dashboardKeys } from '#/shared/queries/query-keys'
import {
  loadPropertyGuestVoicePage,
  propertyGuestVoiceDetailQuery,
  propertyGuestVoiceGoogleQuery,
  type GuestVoiceDetailRequest,
} from './-guest-voice-queries'

const fns = vi.hoisted(() => ({
  page: vi.fn<(call: unknown) => Promise<unknown>>(),
  detail: vi.fn<(call: unknown) => Promise<unknown>>(),
  google: vi.fn(async () => null),
}))

vi.mock('./-guest-voice-fns', () => ({
  guestVoiceFns: {
    getGuestVoicePage: fns.page,
    getGuestVoiceDetail: fns.detail,
    getGuestVoiceGoogle: fns.google,
  },
}))

const READER = { readerId: 'reader-1', organizationId: 'organization-1' }
const TENANT = { userId: READER.readerId, organizationId: READER.organizationId }
const OTHER_PROPERTY = '22222222-2222-4222-8222-222222222222'
const { startLocalDate, endLocalDate } = HAMPTON_READ.coverage.selected
const TOPIC: GuestVoiceDetailTarget = { kind: 'topic', topic: 'staff_service' }

/** What an older Start sends when its strict schema meets the contract marker. */
const MARKER_REFUSAL = JSON.stringify([
  {
    code: 'unrecognized_keys',
    keys: ['contract'],
    path: [],
    message: 'Unrecognized key: "contract"',
  },
])

function newClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function request(
  overrides: Partial<GuestVoiceDetailRequest> = {},
): GuestVoiceDetailRequest {
  return {
    scope: READER,
    propertyId: PROPERTY_ID,
    range: 'auto',
    readNumber: 1,
    startLocalDate,
    endLocalDate,
    target: TOPIC,
    ...overrides,
  }
}

const PAGE_KEY = guestVoicePageKey({ ...READER, propertyId: PROPERTY_ID, range: 'auto' })

/** An accepted page read of number `readNumber`, as the reader keeps it. */
function seedPage(
  client: QueryClient,
  readNumber = 1,
  key: readonly unknown[] = PAGE_KEY,
) {
  client.setQueryData(key, { readNumber, page: structuredClone(HAMPTON_READ) })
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

async function flush(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
}

afterEach(() => {
  vi.useRealTimers()
  fns.page.mockReset()
  fns.detail.mockReset()
  fns.google.mockClear()
})

describe('Guest Voice keys', () => {
  it('gives the Overview and Guests views one page entry, a historic `all` included', async () => {
    fns.page.mockResolvedValue(structuredClone(HAMPTON_READ))
    const client = newClient()
    const overview = guestVoicePageQuery({
      scope: READER,
      propertyId: PROPERTY_ID,
      range: 'auto',
      getPage: fns.page,
    })
    expect(overview.queryKey).toEqual(
      guestVoicePageKey({ ...READER, propertyId: PROPERTY_ID, range: 'all' }),
    )

    await loadPropertyGuestVoicePage(client, {
      scope: TENANT,
      propertyId: PROPERTY_ID,
      range: 'all',
    })
    expect(fns.page).toHaveBeenCalledTimes(1)
    expect(fns.page).toHaveBeenCalledWith({
      data: { propertyId: PROPERTY_ID, range: 'auto', contract: GUEST_VOICE_CONTRACT },
      signal: expect.any(AbortSignal),
    })
    expect(client.getQueryData(overview.queryKey)).toMatchObject({ readNumber: 1 })
    // A detail opened from either view is the same entry.
    expect(propertyGuestVoiceDetailQuery(request({ range: 'all' })).queryKey).toEqual(
      propertyGuestVoiceDetailQuery(request()).queryKey,
    )
    client.clear()
  })

  it('separates property, range, reader, page read, dates and every part of the target', () => {
    const issue: GuestVoiceDetailTarget = {
      kind: 'issue',
      issueId: '10000000-0000-4000-8000-000000000001',
      sense: 'complaint',
    }
    const concern: GuestVoiceDetailTarget = {
      kind: 'concern',
      issueId: null,
      reason: 'safety',
    }
    const keys = [
      request(),
      request({ propertyId: OTHER_PROPERTY }),
      request({ range: '365d' }),
      request({ scope: { ...READER, readerId: 'reader-2' } }),
      request({ scope: { ...READER, organizationId: 'organization-2' } }),
      request({ readNumber: 2 }),
      request({ startLocalDate: '2025-01-01' }),
      request({ endLocalDate: '2026-12-31' }),
      request({ target: { kind: 'topic', topic: 'cleanliness' } }),
      request({ target: issue }),
      request({ target: { ...issue, sense: 'praise' } }),
      request({ target: { ...issue, issueId: '10000000-0000-4000-8000-000000000002' } }),
      request({ target: concern }),
      request({ target: { ...concern, issueId: issue.issueId } }),
      request({ target: { ...concern, reason: 'health' } }),
    ].map((each) => JSON.stringify(propertyGuestVoiceDetailQuery(each).queryKey))
    expect(new Set(keys).size).toBe(keys.length)

    const key = propertyGuestVoiceDetailQuery(request()).queryKey
    expect(key).toEqual(guestVoiceDetailKey({ ...READER, ...request() }))
    expect(key.slice(0, 3)).toEqual(aiKeys.guestVoiceV2Property(PROPERTY_ID))
    expect(key).toContain(GUEST_VOICE_CONTRACT)
    expect(key).not.toEqual(PAGE_KEY)
  })

  it('retires the old keys and other readers on entry, leaving unrelated queries alone', async () => {
    fns.page.mockResolvedValue(structuredClone(HAMPTON_READ))
    const client = newClient()
    const legacyPage = aiKeys.guestVoiceV2(PROPERTY_ID, 'auto')
    const legacyDetail = aiKeys.guestVoiceV2(
      PROPERTY_ID,
      'detail',
      'auto',
      startLocalDate,
      endLocalDate,
      'topic:staff_service',
    )
    const theirs = guestVoicePageKey({
      readerId: 'reader-2',
      organizationId: READER.organizationId,
      propertyId: PROPERTY_ID,
      range: 'auto',
    })
    const google = dashboardKeys.property({
      propertyId: PROPERTY_ID,
      view: 'google-numbers',
    })
    client.setQueryData(legacyPage, { quotes: ['legacy words'] })
    client.setQueryData(legacyDetail, { examples: [{ text: 'legacy words' }] })
    seedPage(client, 4, theirs)
    client.setQueryData(google, { rating: 4.6 })

    await loadPropertyGuestVoicePage(client, {
      scope: TENANT,
      propertyId: PROPERTY_ID,
      range: 'auto',
    })
    const cache = client.getQueryCache()
    expect(cache.find({ queryKey: legacyPage, exact: true })).toBeUndefined()
    expect(cache.find({ queryKey: legacyDetail, exact: true })).toBeUndefined()
    expect(cache.find({ queryKey: theirs, exact: true })).toBeUndefined()
    expect(client.getQueryData(google)).toEqual({ rating: 4.6 })
    // Numbers seen for another reader are never this reader's.
    expect(client.getQueryData(PAGE_KEY)).toMatchObject({ readNumber: 1 })
    client.clear()
  })

  it('invalidates every page and detail of the property under its existing prefix', async () => {
    const client = newClient()
    seedPage(client)
    const otherPage = guestVoicePageKey({
      ...READER,
      propertyId: OTHER_PROPERTY,
      range: 'auto',
    })
    seedPage(client, 2, otherPage)
    const detail = propertyGuestVoiceDetailQuery(request()).queryKey
    client.setQueryData(detail, structuredClone(checkInDetail(TOPIC)))

    await client.invalidateQueries({
      queryKey: aiKeys.guestVoiceV2Property(PROPERTY_ID),
      refetchType: 'none',
    })
    expect(client.getQueryState(PAGE_KEY)?.isInvalidated).toBe(true)
    expect(client.getQueryState(detail)?.isInvalidated).toBe(true)
    expect(client.getQueryState(otherPage)?.isInvalidated).toBe(false)
    client.clear()
  })
})

describe('Guest Voice detail reads', () => {
  it('sends the marker, exact bounds and the target, and keeps nothing once unobserved', async () => {
    vi.useFakeTimers()
    const client = newClient()
    seedPage(client)
    fns.detail.mockResolvedValue(structuredClone(checkInDetail(TOPIC)))
    const query = propertyGuestVoiceDetailQuery(request({ range: 'all' }))
    expect(query).toMatchObject({ staleTime: Infinity, gcTime: 0, retry: false })

    await expect(client.query(query)).resolves.toMatchObject({
      contract: GUEST_VOICE_CONTRACT,
    })
    expect(fns.detail).toHaveBeenCalledWith({
      data: {
        propertyId: PROPERTY_ID,
        range: 'auto',
        startLocalDate,
        endLocalDate,
        target: TOPIC,
        contract: GUEST_VOICE_CONTRACT,
      },
      signal: expect.any(AbortSignal),
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(client.getQueryCache().find({ queryKey: query.queryKey })).toBeUndefined()
    client.clear()
  })

  it('reaches the request on cancellation and keeps no late answer', async () => {
    const client = newClient()
    seedPage(client)
    const late = deferred()
    fns.detail.mockReturnValue(late.promise)
    const query = propertyGuestVoiceDetailQuery(request())
    const observer = new QueryObserver(client, query)
    const release = observer.subscribe(() => undefined)
    await flush()
    const [call] = fns.detail.mock.calls[0] as [{ signal: AbortSignal }]

    await client.cancelQueries({ queryKey: query.queryKey })
    expect(call.signal.aborted).toBe(true)
    late.resolve(structuredClone(checkInDetail(TOPIC)))
    await flush()
    expect(client.getQueryData(query.queryKey)).toBeUndefined()
    release()
    client.clear()
  })

  it('drops an answer that finishes after a newer page read was accepted', async () => {
    const client = newClient()
    seedPage(client, 1)
    const late = deferred()
    fns.detail.mockReturnValue(late.promise)
    const query = propertyGuestVoiceDetailQuery(request({ readNumber: 1 }))
    const reading = client.query(query)

    seedPage(client, 2)
    late.resolve(structuredClone(checkInDetail(TOPIC)))
    await expect(reading).rejects.toBeInstanceOf(GuestVoiceReadRetired)
    expect(client.getQueryData(query.queryKey)).toBeUndefined()
    client.clear()
  })

  it('drops an answer that finishes after the property was cleared', async () => {
    const client = newClient()
    seedPage(client)
    const late = deferred()
    fns.detail.mockReturnValueOnce(late.promise)
    const query = propertyGuestVoiceDetailQuery(request())
    const observer = new QueryObserver(client, query)
    const release = observer.subscribe(() => undefined)
    await flush()

    // Another read of the property is refused: both views are cleared.
    fns.detail.mockRejectedValueOnce(Object.assign(new Error('refused'), { status: 403 }))
    const other = propertyGuestVoiceDetailQuery(
      request({ target: { kind: 'topic', topic: 'cleanliness' } }),
    )
    await expect(client.query(other)).rejects.toSatisfy(isGuestVoiceRefusal)
    late.resolve(structuredClone(checkInDetail(TOPIC)))
    await flush()
    expect(client.getQueryData(query.queryKey)).toBeUndefined()
    expect(
      client.getQueryCache().find({ queryKey: PAGE_KEY, exact: true }),
    ).toBeUndefined()
    release()
    client.clear()
  })

  it.each([
    [
      'an older server refusing the marker',
      () => Promise.reject(new Error(MARKER_REFUSAL)),
    ],
    [
      'the same refusal as raw text',
      () => Promise.reject(`Error [ZodError]: ${MARKER_REFUSAL}`),
    ],
    [
      'a stale-client refusal',
      () =>
        Promise.reject(
          Object.assign(new Error('stale'), { code: 'stale_client', status: 409 }),
        ),
    ],
    [
      'an unmarked success',
      () => Promise.resolve({ ...checkInDetail(TOPIC), contract: undefined }),
    ],
    ['a malformed success', () => Promise.resolve({ status: 'ready' })],
  ])(
    'treats %s as an answer from another release and clears the property',
    async (_name, answer) => {
      const client = newClient()
      seedPage(client)
      fns.detail.mockImplementation(answer)
      const failure = await client.query(propertyGuestVoiceDetailQuery(request())).then(
        () => null,
        (error: unknown) => error,
      )

      expect(isGuestVoiceOldRelease(failure)).toBe(true)
      expect(failure).toMatchObject({ code: 'stale_client', status: 409 })
      expect(
        client.getQueryCache().find({ queryKey: PAGE_KEY, exact: true }),
      ).toBeUndefined()
      client.clear()
    },
  )

  it('keeps other failures ordinary and the page in place', async () => {
    const client = newClient()
    seedPage(client)
    const boom = new Error('detail source unavailable')
    fns.detail.mockRejectedValue(boom)
    await expect(client.query(propertyGuestVoiceDetailQuery(request()))).rejects.toBe(
      boom,
    )
    expect(isGuestVoiceOldRelease(boom)).toBe(false)
    expect(client.getQueryData(PAGE_KEY)).toMatchObject({ readNumber: 1 })
    client.clear()
  })
})

describe('Google figures', () => {
  it('stay an independent read, untouched by Guest Voice', async () => {
    const client = newClient()
    const query = propertyGuestVoiceGoogleQuery(PROPERTY_ID)
    expect(query.queryKey).toEqual(
      dashboardKeys.property({ propertyId: PROPERTY_ID, view: 'google-numbers' }),
    )
    await expect(client.query(query)).resolves.toBeNull()
    expect(fns.google).toHaveBeenCalledWith({ data: { propertyId: PROPERTY_ID } })
    await client.invalidateQueries({
      queryKey: aiKeys.guestVoiceV2Property(PROPERTY_ID),
      refetchType: 'none',
    })
    expect(client.getQueryState(query.queryKey)?.isInvalidated).toBe(false)
    client.clear()
  })
})
