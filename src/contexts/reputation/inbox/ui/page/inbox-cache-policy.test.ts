// InboxCachePolicy tests — the invalidation topology and
// reply-poll predicate that useInboxDetail (and future inbox UI) no longer know.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { inboxCachePolicy, mergeInboxCommandItem } from './inbox-cache-policy'
import { dashboardKeys, inboxKeys } from '#/shared/queries/query-keys'
import { InboxAccessLost, watchInboxAccess } from './inbox-access-policy'
import { ReviewSetUnavailable } from './inbox-search-schema'
import type { InboxItem, InboxItemDetailResult } from '#/contexts/reputation/public-api'

// ── Fake QueryClient ────────────────────────────────────────────

const makeFakeQc = () => {
  const invalidated: Array<ReadonlyArray<unknown>> = []
  const setDataCalls: Array<{
    key: ReadonlyArray<unknown>
    updater: (old: unknown) => unknown
  }> = []
  const qc = {
    invalidateQueries: (filters: { queryKey: ReadonlyArray<unknown> }) => {
      invalidated.push(filters.queryKey)
      return Promise.resolve()
    },
    setQueryData: (key: ReadonlyArray<unknown>, updater: (old: unknown) => unknown) => {
      setDataCalls.push({ key, updater })
    },
    // No list is cached in this fake, so the row's command fence has nowhere
    // to go and `setDataCalls` stays "the detail writes". The list rows are
    // covered against a real client: below, and in `inbox-list-staleness.test.ts`.
    getQueryCache: () => ({ findAll: () => [], find: () => undefined }),
  } as unknown as QueryClient
  return { qc, invalidated, setDataCalls }
}

const ID = 'item-1'
/** Overview and the property list, marked old with the folders. */
const PROPERTY_PAGES = [dashboardKeys.properties(), dashboardKeys.fleets()]

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

// ── Key topology the policy relies on ───────────────────────────

describe('inbox key topology (pinned)', () => {
  // What matters is what an invalidation REACHES. The on-demand analysis poll
  // invalidates one `detail(id)` as a prefix every few seconds while it waits
  // for an analysis it requested (at most 90 s); with the item reads nested
  // under the detail, each tick refetched
  // that item's mounted notes and Handling History too, for a change to the
  // detail alone. The settings pages' `details()` invalidation runs with no
  // pane mounted, so under the nesting it only marked notes and history stale.
  // A key `details()` cannot reach, `detail(id)` cannot reach either.
  it('details() reaches every item detail and nothing else about the item', () => {
    const reaches = (key: readonly unknown[]) =>
      inboxKeys.details().every((part, index) => Object.is(part, key[index]))

    expect(reaches(inboxKeys.detail(ID))).toBe(true)
    for (const sibling of [inboxKeys.notes(ID), inboxKeys.history(ID)]) {
      expect(reaches(sibling)).toBe(false)
    }
  })
})

describe('access to the selected finding', () => {
  const voice = { range: '30d', detail: 'topic:facilities_equipment' } as const
  const list = inboxKeys.list({ propertyId: 'property', voice })
  const previous = 'item-2'
  const outside = 'item-3'
  const reads = [inboxKeys.detail, inboxKeys.notes, inboxKeys.history]
  const normal = inboxKeys.list({ queue: 'open', propertyId: 'property' })
  const mixed = inboxKeys.list({ queue: 'open' })
  const other = inboxKeys.list({ queue: 'open', propertyId: 'other' })
  const aggregate = inboxKeys.countsFor()
  const counts = inboxKeys.countsFor('property')
  const otherCounts = inboxKeys.countsFor('other')
  const selector = inboxKeys.propertyCountsFor('open')
  const cached = {
    propertyId: 'property',
    id: ID,
    snippet: 'old review',
    reviewerName: 'Pat',
  }
  const kept = { propertyId: 'other', id: outside, snippet: 'untouched' }

  function denyRead(qc: QueryClient, queryKey: readonly unknown[]) {
    return qc.prefetchQuery({
      queryKey,
      queryFn: () => Promise.reject({ status: 403 }),
      retry: false,
    })
  }

  function warmQueues(qc: QueryClient) {
    qc.setQueryData(normal, { pages: [{ items: [cached] }] })
    qc.setQueryData(mixed, { pages: [{ items: [kept] }, { items: [cached] }] })
    qc.setQueryData(other, { pages: [{ items: [kept] }] })
    for (const key of [counts, otherCounts, aggregate, selector])
      qc.setQueryData(key, { open: 4 })
  }

  it.each([true, false])(
    'closes a notification outside the queue, detail loaded: %s',
    async (loaded) => {
      const qc = new QueryClient()
      warmQueues(qc)
      if (loaded)
        qc.setQueryData(inboxKeys.detail(previous), {
          item: { id: previous, propertyId: 'property' },
          replyEditor: { body: 'draft' },
        })
      qc.setQueryData(inboxKeys.history(previous), 'history')
      const stop = watchInboxAccess(qc, mixed, undefined, undefined, previous)
      await denyRead(qc, inboxKeys.notes(previous))
      if (loaded) expect(qc.getQueryState(mixed)?.error).toBeInstanceOf(InboxAccessLost)
      else expect(qc.getQueryData(mixed)).toBeDefined()
      for (const read of reads) expect(qc.getQueryData(read(previous))).toBeUndefined()
      if (loaded) {
        expect(qc.getQueryData(normal)).toBeUndefined()
        expect(qc.getQueryData(counts)).toBeUndefined()
      }
      expect(qc.getQueryData(other)).toBeDefined()
      stop()
    },
  )

  it('clears the whole Inbox on session loss from a notification link', async () => {
    const qc = new QueryClient()
    warmQueues(qc)
    qc.setQueryData(inboxKeys.detail(previous), {
      item: { id: previous, propertyId: 'property' },
    })
    qc.setQueryData(inboxKeys.notes(outside), 'old notes')
    const stop = watchInboxAccess(qc, mixed, undefined, undefined, previous)
    await qc.prefetchQuery({
      queryKey: inboxKeys.history(previous),
      queryFn: () =>
        Promise.reject({ status: 409, code: 'organization_membership_conflict' }),
      retry: false,
    })
    expect(qc.getQueryState(mixed)?.error).toBeInstanceOf(InboxAccessLost)
    for (const [, data] of qc.getQueriesData({ queryKey: inboxKeys.all }))
      expect(data).toBeUndefined()
    stop()
  })

  it.each([true, false])(
    'withdraws earlier pages immediately on a denied next page, finding: %s',
    async (finding) => {
      const qc = new QueryClient()
      warmQueues(qc)
      const queryKey = finding ? list : normal
      qc.setQueryData(queryKey, { pages: [{ items: [cached], nextCursor: 'later' }] })
      for (const read of reads) qc.setQueryData(read(ID), 'previous')
      const stop = watchInboxAccess(
        qc,
        queryKey,
        'property',
        finding ? voice : undefined,
        ID,
      )
      await denyRead(qc, queryKey)
      expect(qc.getQueryState(queryKey)?.error).toBeInstanceOf(
        finding ? ReviewSetUnavailable : InboxAccessLost,
      )
      for (const key of [
        queryKey,
        normal,
        mixed,
        aggregate,
        counts,
        ...reads.map((read) => read(ID)),
      ])
        expect(qc.getQueryData(key)).toBeUndefined()
      expect(qc.getQueryData(other)).toBeDefined()
      stop()
    },
  )

  it.each([true, false])(
    'accepts fresh work while an expired detail is in the queue: %s',
    async (inQueue) => {
      const qc = new QueryClient()
      const stop = watchInboxAccess(qc, normal, 'property', undefined, ID)
      qc.setQueryData(normal, { pages: [{ items: inQueue ? [cached] : [] }] })
      const late = Promise.withResolvers<unknown>()
      const pending = qc.prefetchQuery({ queryKey: normal, queryFn: () => late.promise })
      qc.setQueryData(inboxKeys.detail(ID), {
        item: cached,
        reviewContentStatus: 'expired',
      })
      if (inQueue)
        expect(qc.getQueryData(normal)).toMatchObject({
          pages: [{ items: [{ snippet: null }] }],
        })
      const fresh = { id: previous, propertyId: 'property', snippet: 'new work' }
      late.resolve({ pages: [{ items: inQueue ? [cached, fresh] : [fresh] }] })
      await pending
      expect(qc.getQueryData(normal)).toMatchObject({
        pages: [{ items: inQueue ? [{ snippet: null }, fresh] : [fresh] }],
      })
      stop()
    },
  )

  it('cancels the URL item even while its first detail is pending outside the queue', async () => {
    const qc = new QueryClient()
    warmQueues(qc)
    const selected = 'handled-example'
    const stop = watchInboxAccess(qc, normal, 'property', undefined, selected)
    const late = Promise.withResolvers<unknown>()
    const pending = reads.map((read) =>
      qc.prefetchQuery({ queryKey: read(selected), queryFn: () => late.promise }),
    )
    await denyRead(qc, counts)
    late.resolve({ item: { ...cached, id: selected } })
    await Promise.all(pending)
    for (const read of reads) expect(qc.getQueryData(read(selected))).toBeUndefined()
    expect(qc.getQueryData(other)).toBeDefined()
    stop()
  })

  it.each(reads.map((read) => [read(ID)] as const))(
    'does not leave snippets or counts behind when %o loses access',
    async (queryKey) => {
      const { qc, stop } = openFinding()
      warmQueues(qc)
      const late = Promise.withResolvers<unknown>()
      const pending = qc.prefetchQuery({ queryKey: counts, queryFn: () => late.promise })
      await denyRead(qc, queryKey)
      late.resolve({ open: 8 })
      await pending
      for (const key of [counts, aggregate, selector, normal, mixed])
        expect(qc.getQueryData(key)).toBeUndefined()
      expect(qc.getQueryData(otherCounts)).toBeDefined()
      expect(qc.getQueryData(other)).toBeDefined()
      stop()
    },
  )

  it.each(['expired', 'not_found'])(
    'clears only provider fields from the ordinary %s row',
    async (reviewContentStatus) => {
      const qc = new QueryClient()
      warmQueues(qc)
      const stop = watchInboxAccess(qc, normal, 'property', undefined, ID)
      const late = Promise.withResolvers<unknown>()
      const pending = qc.prefetchQuery({ queryKey: normal, queryFn: () => late.promise })
      qc.setQueryData(inboxKeys.history(ID), 'history')
      qc.setQueryData(inboxKeys.notes(ID), 'notes')
      const detail = { item: { id: ID, propertyId: 'property' }, reviewContentStatus }
      await qc.fetchQuery({ queryKey: inboxKeys.detail(ID), queryFn: async () => detail })
      late.resolve({ pages: [{ items: [cached] }] })
      await pending
      expect(qc.getQueryData(normal)).toMatchObject({
        pages: [
          {
            items: [
              {
                id: ID,
                snippet: null,
                reviewerName: null,
                rating: null,
                reviewLanguageCode: null,
                attention: null,
                contentAvailability: 'unavailable',
              },
            ],
          },
        ],
      })
      expect(qc.getQueryData(mixed)).toBeUndefined()
      expect(qc.getQueryData(inboxKeys.detail(ID))).toEqual(detail)
      expect(qc.getQueryData(inboxKeys.history(ID))).toBe('history')
      expect(qc.getQueryData(inboxKeys.notes(ID))).toBe('notes')
      expect(qc.getQueryData(other)).toBeDefined()
      stop()
    },
  )

  it('clears counts and snippets even when the ordinary queue is already open', async () => {
    const qc = new QueryClient()
    warmQueues(qc)
    const stop = watchInboxAccess(qc, normal, 'property')
    await denyRead(qc, counts)
    expect(qc.getQueryData(normal)).toBeUndefined()
    expect(qc.getQueryData(counts)).toBeUndefined()
    expect(qc.getQueryData(other)).toBeDefined()
    stop()
  })

  function openFinding(detail: string = voice.detail) {
    const search = { ...voice, detail }
    const list = inboxKeys.list({ propertyId: 'property', voice: search })
    const qc = new QueryClient()
    const items = [ID, previous].map((id) => ({
      id,
      reviewSourceRevision: 4,
      status: 'open',
      commandRevision: 1,
    }))
    qc.setQueryData(list, { pages: [{ items }], pageParams: [null] })
    for (const id of [ID, previous, outside]) {
      for (const read of reads) qc.setQueryData(read(id), 'loaded')
    }
    const stop = watchInboxAccess(qc, list, 'property', search)
    return { qc, stop, list }
  }

  it('withdraws fresh rows when just their property counts refuse on refocus', async () => {
    const { qc, stop } = openFinding()
    await denyRead(qc, inboxKeys.countsFor('property'))
    expect(qc.getQueryState(list)?.error).toBeInstanceOf(ReviewSetUnavailable)
    expect(qc.getQueryData(list)).toBeUndefined()
    for (const read of reads) {
      expect(qc.getQueryData(read(ID))).toBeUndefined()
      expect(qc.getQueryData(read(previous))).toBeUndefined()
      expect(qc.getQueryData(read(outside))).toBe('loaded')
    }
    stop()
  })

  it('cancels the first page when counts refuse before it arrives', async () => {
    const qc = new QueryClient()
    const stop = watchInboxAccess(qc, list, 'property', voice)
    const late = Promise.withResolvers<unknown>()
    const first = qc.prefetchQuery({ queryKey: list, queryFn: () => late.promise })
    await denyRead(qc, inboxKeys.countsFor('property'))
    late.resolve({ pages: [{ items: [{ id: ID }] }], pageParams: [null] })
    await first
    expect(qc.getQueryState(list)?.error).toBeInstanceOf(ReviewSetUnavailable)
    expect(qc.getQueryData(list)).toBeUndefined()
    stop()
  })

  it('retires all caches exposing denied property rows or counts, even during rechecks', async () => {
    const { qc, stop } = openFinding()
    warmQueues(qc)
    const late = Promise.withResolvers<unknown>()
    const loading = inboxKeys.list({ queue: 'closed' })
    const pending = [normal, mixed, loading, selector].map((queryKey) =>
      qc.prefetchQuery({ queryKey, queryFn: () => late.promise }),
    )
    await denyRead(qc, counts)
    late.resolve({ pages: [{ items: [cached] }] })
    await Promise.all(pending)
    for (const key of [normal, mixed, loading, aggregate, selector, counts])
      expect(qc.getQueryData(key)).toBeUndefined()
    expect(qc.getQueryData(otherCounts)).toEqual({ open: 4 })
    expect(qc.getQueryData(other)).toEqual({ pages: [{ items: [kept] }] })
    expect(qc.getQueryData(inboxKeys.detail(outside))).toBe('loaded')
    stop()
  })

  it.each([
    ['expired', 'open:other:health'],
    ['not_found', 'open:other:health'],
    ['expired', 'topic:facilities_equipment'],
    ['not_found', 'topic:facilities_equipment'],
  ])(
    'withdraws a still-open %s source in %s, including its queued snippets',
    async (reviewContentStatus, detail) => {
      const { qc, stop, list } = openFinding(detail)
      warmQueues(qc)
      await qc.fetchQuery({
        queryKey: inboxKeys.detail(ID),
        queryFn: async () => ({ item: { id: ID, status: 'open' }, reviewContentStatus }),
      })
      expect(qc.getQueryState(list)?.error).toBeInstanceOf(ReviewSetUnavailable)
      for (const key of [list, normal, mixed, ...reads.map((read) => read(ID))])
        expect(qc.getQueryData(key)).toBeUndefined()
      expect(qc.getQueryData(counts)).toBeDefined()
      expect(qc.getQueryData(other)).toBeDefined()
      stop()
    },
  )

  it('clears rows retained by a background list refusal when property access is lost', async () => {
    const { qc, stop } = openFinding()
    await qc.prefetchQuery({
      queryKey: list,
      queryFn: () => Promise.reject(new ReviewSetUnavailable('property', voice)),
      retry: false,
    })
    await denyRead(qc, inboxKeys.countsFor('property'))
    expect(qc.getQueryData(list)).toBeUndefined()
    expect(qc.getQueryData(inboxKeys.detail(ID))).toBeUndefined()
    stop()
  })

  it('keeps the reports and the other draft through a confirmed reply and a reopen', async () => {
    const { qc, stop, list } = openFinding('open:other:health')
    qc.setQueryData(inboxKeys.detail(previous), {
      item: { id: previous, reviewSourceRevision: 4 },
      reviewContentStatus: 'available',
      reply: { text: 'Draft in progress' },
    })
    const read = (id: string, status = 'closed', commandRevision = 2) =>
      qc.fetchQuery({
        queryKey: inboxKeys.detail(id),
        queryFn: async () => ({
          item: { id, status, reviewSourceRevision: 4, commandRevision },
          reviewContentStatus: 'available',
        }),
      })
    await read(outside)
    expect(qc.getQueryData(list)).toBeDefined()
    await read(ID)
    const other = { id: previous, status: 'open' }
    expect(qc.getQueryData(list)).toMatchObject({
      pages: [{ items: [{ id: ID, status: 'closed' }, other] }],
    })
    await read(ID, 'open', 3)
    await read(ID) // The earlier closure arrives again after the reopen.
    expect(qc.getQueryData(list)).toMatchObject({
      pages: [{ items: [{ id: ID, status: 'open', commandRevision: 3 }, other] }],
    })
    expect(qc.getQueryData(inboxKeys.detail(previous))).toMatchObject({
      reply: { text: 'Draft in progress' },
    })
    stop()
  })

  it('keeps closed reports in a finding that includes handled reviews', () => {
    const { qc, stop, list } = openFinding('concern:other:health')
    qc.setQueryData(inboxKeys.detail(ID), {
      item: { id: ID, status: 'closed', reviewSourceRevision: 4 },
      reviewContentStatus: 'available',
    })
    expect(qc.getQueryData(list)).toBeDefined()
    stop()
  })

  it('discards all three reads for every member, cancels late results and leaves unrelated items alone', async () => {
    const { qc, stop } = openFinding()
    const late = Promise.withResolvers<string>()
    const pending = qc.prefetchQuery({
      queryKey: inboxKeys.notes(ID),
      queryFn: () => late.promise,
    })
    await denyRead(qc, inboxKeys.history(previous))
    late.resolve('late notes')
    await pending
    expect(qc.getQueryState(list)?.error).toBeInstanceOf(ReviewSetUnavailable)
    expect(qc.getQueryData(list)).toBeUndefined()
    for (const read of reads) {
      expect(qc.getQueryData(read(ID))).toBeUndefined()
      expect(qc.getQueryData(read(previous))).toBeUndefined()
      expect(qc.getQueryData(read(outside))).toBe('loaded')
    }
    stop()
  })

  it('keeps verified rows on an unrelated refusal, ordinary conflict or temporary outage', async () => {
    const { qc, stop } = openFinding()
    for (const [queryKey, error] of [
      [inboxKeys.detail(outside), { status: 403 }],
      [inboxKeys.countsFor('other'), { status: 403 }],
      [inboxKeys.countsFor(), { status: 403 }],
      [inboxKeys.countsFor('property'), { status: 503 }],
      [inboxKeys.notes(ID), { status: 409, code: 'stale_client' }],
      [inboxKeys.history(ID), { status: 503, code: 'authorization_unavailable' }],
    ] as const) {
      await qc.prefetchQuery({
        queryKey,
        queryFn: () => Promise.reject(error),
        retry: false,
      })
      expect(qc.getQueryData(list)).toBeDefined()
    }
    stop()
  })
})

// ── onStatusChanged ─────────────────────────────────────────────

describe('inboxCachePolicy.onItemStatusChanged', () => {
  const updated = {
    id: ID,
    status: 'closed',
    commandRevision: 3,
    rating: null,
    snippet: null,
    reviewerName: null,
    propertyName: null,
    contentAvailability: undefined,
    reviewLanguageCode: undefined,
    attention: undefined,
  } as unknown as InboxItem

  it('keeps cached header enrichments while applying a command patch', () => {
    const cached = {
      id: ID,
      status: 'open',
      commandRevision: 2,
      propertyName: 'Acme Hotel',
      reviewerName: 'Dana',
      unavailableReason: 'copy_expired',
    } as unknown as InboxItem
    const command = {
      id: ID,
      status: 'closed',
      commandRevision: 3,
      unavailableReason: undefined,
    } as unknown as InboxItem

    expect(mergeInboxCommandItem(cached, command)).toMatchObject({
      propertyName: 'Acme Hotel',
      reviewerName: 'Dana',
      unavailableReason: 'copy_expired',
      status: 'closed',
      commandRevision: 3,
    })
  })

  it('patches the selected detail and invalidates only folder data immediately', () => {
    const { qc, invalidated, setDataCalls } = makeFakeQc()

    inboxCachePolicy.onItemStatusChanged(qc, updated)

    expect(setDataCalls).toHaveLength(1)
    expect(setDataCalls[0].key).toEqual(inboxKeys.detail(ID))
    const old = {
      item: {
        id: ID,
        status: 'open',
        commandRevision: 2,
        rating: 5,
        snippet: 'Wonderful stay',
        reviewerName: 'Dana',
        propertyName: 'Acme Hotel',
        contentAvailability: 'text',
        reviewLanguageCode: 'en',
        attention: 'high',
      },
      reply: null,
    } as unknown as InboxItemDetailResult
    expect(setDataCalls[0].updater(old)).toEqual({
      ...old,
      item: {
        ...old.item,
        ...updated,
        rating: 5,
        snippet: 'Wonderful stay',
        reviewerName: 'Dana',
        propertyName: 'Acme Hotel',
        contentAvailability: 'text',
        reviewLanguageCode: 'en',
        attention: 'high',
      },
    })
    expect(invalidated).not.toContainEqual(inboxKeys.detail(ID))
    expect(invalidated).not.toContainEqual(inboxKeys.notes(ID))
    expect(invalidated).toContainEqual(inboxKeys.lists())
    expect(invalidated).toContainEqual(inboxKeys.counts())
    expect(invalidated).toContainEqual(inboxKeys.lastVisitCount())
  })

  // Close, reopen, assign, escalate and resolve-escalation all resolve through
  // this handler and all append a Handling History row in the command's own
  // transaction, so the detail thread must refetch immediately.
  it('invalidates handling history immediately', () => {
    const { qc, invalidated } = makeFakeQc()

    inboxCachePolicy.onItemStatusChanged(qc, updated)

    expect(invalidated).toContainEqual(inboxKeys.history(ID))
  })
})

describe('inboxCachePolicy.onFeedbackHandlingChanged', () => {
  it('patches item and outcome history, moving folders only when status changed', () => {
    const { qc, invalidated, setDataCalls } = makeFakeQc()
    const result = {
      item: {
        id: ID,
        status: 'closed',
        commandRevision: 2,
        rating: null,
        snippet: null,
        reviewerName: null,
        propertyName: null,
        contentAvailability: undefined,
        reviewLanguageCode: undefined,
        attention: undefined,
      },
      feedbackHandling: {
        cycleNumber: 1,
        sourceRevision: 1,
        stateRevision: 2,
        status: 'closed',
        currentOutcome: { id: 'outcome-1', outcomeRevision: 1 },
        history: [{ id: 'outcome-1', outcomeRevision: 1 }],
      },
    } as unknown as Parameters<typeof inboxCachePolicy.onFeedbackHandlingChanged>[1]

    inboxCachePolicy.onFeedbackHandlingChanged(qc, result, true)

    expect(setDataCalls).toHaveLength(1)
    const old = {
      item: {
        id: ID,
        status: 'open',
        rating: 4,
        snippet: 'Helpful feedback',
        reviewerName: 'Dana',
        propertyName: 'Acme Hotel',
        contentAvailability: 'text',
        reviewLanguageCode: 'en',
        attention: 'medium',
      },
      feedbackHandling: null,
    } as unknown as InboxItemDetailResult
    expect(setDataCalls[0]!.updater(old)).toEqual({
      ...old,
      item: {
        ...old.item,
        ...result.item,
        rating: 4,
        snippet: 'Helpful feedback',
        reviewerName: 'Dana',
        propertyName: 'Acme Hotel',
        contentAvailability: 'text',
        reviewLanguageCode: 'en',
        attention: 'medium',
      },
      feedbackHandling: result.feedbackHandling,
    })
    expect(invalidated).toContainEqual(inboxKeys.lists())
    expect(invalidated).toContainEqual(inboxKeys.counts())
    expect(invalidated).toContainEqual(inboxKeys.lastVisitCount())
  })

  it('keeps folder caches stable for a history-only correction', () => {
    const { qc, invalidated } = makeFakeQc()
    const result = {
      item: { id: ID, status: 'closed', commandRevision: 3 },
      feedbackHandling: { history: [{ id: 'outcome-2', outcomeRevision: 2 }] },
    } as unknown as Parameters<typeof inboxCachePolicy.onFeedbackHandlingChanged>[1]

    inboxCachePolicy.onFeedbackHandlingChanged(qc, result, false)

    expect(invalidated).not.toContainEqual(inboxKeys.lists())
    expect(invalidated).not.toContainEqual(inboxKeys.counts())
    expect(invalidated).not.toContainEqual(inboxKeys.lastVisitCount())
    // The correction is exactly what the thread has to show: a second outcome
    // revision on a row that never moved folders. History is stale even though
    // nothing else is, so it must be invalidated before the early return.
    expect(invalidated).toContainEqual(inboxKeys.history(ID))
  })
})

// ── onReplyChanged / onReplyCommandFailed: reply-result-routing.test.ts ──

// ── onNoteAdded ─────────────────────────────────────────────────

describe('inboxCachePolicy.onNoteAdded', () => {
  it('advances the fence of a cached list row, and keeps a newer one', () => {
    const qc = new QueryClient()
    const list = (revision: number) => ({
      pages: [
        {
          items: [
            { id: ID, commandRevision: revision, snippet: 'Late check-in' },
            { id: 'item-2', commandRevision: 1 },
          ],
          nextCursor: null,
          totalCount: 2,
        },
      ],
      pageParams: [undefined],
    })
    const behind = inboxKeys.list({ queue: 'open' })
    const ahead = inboxKeys.list({ queue: 'mine' })
    const aheadRead = list(7)
    qc.setQueryData(behind, list(4))
    qc.setQueryData(ahead, aheadRead)

    inboxCachePolicy.onNoteAdded(qc, ID, 5)

    expect(qc.getQueryData(behind)).toEqual(list(5))
    // Keep the newer row unchanged. Neither command patch counts as a fresh read.
    expect(qc.getQueryData(ahead)).toBe(aheadRead)
    expect({
      behind: qc.getQueryState(behind)?.dataUpdateCount,
      ahead: qc.getQueryState(ahead)?.dataUpdateCount,
    }).toEqual({ behind: 1, ahead: 1 })
    // A list key nothing was read into yet stays empty.
    expect(qc.getQueryData(inboxKeys.list({ queue: 'closed' }))).toBeUndefined()
  })

  it('keeps refused evidence withdrawn when a note returns after the refusal', async () => {
    const qc = new QueryClient()
    const voice = { range: '30d', detail: 'topic:facilities_equipment' } as const
    const queryKey = inboxKeys.list({ propertyId: 'property', voice })
    const old = {
      pages: [{ items: [{ id: ID, commandRevision: 1 }] }],
      pageParams: [null],
    }
    qc.setQueryData(queryKey, old)
    const refusal = new ReviewSetUnavailable('property', voice)
    await expect(
      qc.fetchQuery({
        queryKey,
        queryFn: async () => {
          throw refusal
        },
      }),
    ).rejects.toBe(refusal)

    inboxCachePolicy.onNoteAdded(qc, ID, 2)

    expect(qc.getQueryState(queryKey)).toMatchObject({
      status: 'error',
      error: refusal,
      data: old,
    })
    qc.clear()
  })

  it('advances the cached command fence, invalidates notes, and retains a newer fence', () => {
    const { qc, invalidated, setDataCalls } = makeFakeQc()

    inboxCachePolicy.onNoteAdded(qc, ID, 5)

    expect(invalidated).toContainEqual(inboxKeys.notes(ID))
    expect(invalidated).not.toContainEqual(inboxKeys.detail(ID))
    expect(setDataCalls).toHaveLength(1)
    const old = {
      item: { id: ID, commandRevision: 4 },
      reply: null,
    } as unknown as InboxItemDetailResult
    const advanced = setDataCalls[0]!.updater(old) as InboxItemDetailResult
    expect(advanced.item.commandRevision).toBe(5)

    const newer = {
      ...old,
      item: { ...old.item, commandRevision: 7 },
    }
    const retained = setDataCalls[0]!.updater(newer) as InboxItemDetailResult
    expect(retained.item.commandRevision).toBe(7)

    expect(invalidated).not.toContainEqual(inboxKeys.detail(ID))
  })
})

// ── onItemFolderChanged ─────────────────────────────────────────

describe('inboxCachePolicy.onItemFolderChanged', () => {
  it('invalidates the thread history alongside the list/count caches', () => {
    const { qc, invalidated } = makeFakeQc()

    inboxCachePolicy.onItemFolderChanged(qc, ID)

    // The server-side close (a reply confirmed on Google) appends its
    // `cycle_transition` row in the same transaction as the status flip, and
    // polling stops once the reply settles — so if the thread is not
    // invalidated here, nothing ever refetches it.
    expect(invalidated).toContainEqual(inboxKeys.history(ID))
    expect(invalidated).toContainEqual(inboxKeys.lists())
    expect(invalidated).toContainEqual(inboxKeys.counts())
    expect(invalidated).toContainEqual(inboxKeys.lastVisitCount())
    // And the two pages that name open work, `inbox-property-pages-staleness.test.ts`.
    expect(invalidated).toHaveLength(4 + PROPERTY_PAGES.length)
  })

  it('does not invalidate the detail query it only ever write-through patches', () => {
    const { qc, invalidated } = makeFakeQc()

    inboxCachePolicy.onItemFolderChanged(qc, ID)

    expect(invalidated).not.toContainEqual(inboxKeys.detail(ID))
  })
})

describe('inboxCachePolicy.onListReplySettled', () => {
  it('invalidates counts and last-visit without invalidating the polling list', () => {
    const { qc, invalidated } = makeFakeQc()

    inboxCachePolicy.onListReplySettled(qc)

    expect(invalidated).toEqual([
      inboxKeys.counts(),
      inboxKeys.lastVisitCount(),
      ...PROPERTY_PAGES,
    ])
    expect(invalidated).not.toContainEqual(inboxKeys.lists())
  })
})

describe('inboxCachePolicy.onBulkCommandSettled', () => {
  it('refreshes every folder projection after complete or partial results', () => {
    const { qc, invalidated } = makeFakeQc()

    inboxCachePolicy.onBulkCommandSettled(qc)

    expect(invalidated).toEqual([
      inboxKeys.lists(),
      inboxKeys.counts(),
      inboxKeys.lastVisitCount(),
      ...PROPERTY_PAGES,
    ])
  })
})
