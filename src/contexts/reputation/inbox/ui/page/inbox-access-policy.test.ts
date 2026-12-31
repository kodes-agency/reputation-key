import { InfiniteQueryObserver, QueryClient, QueryObserver } from '@tanstack/react-query'
import { expect, it, vi } from 'vitest'
import { resolveInboxQueue } from './inbox-queue-sections'
import { queueLabel } from './inbox-queues'
import { ReviewSetUnavailable } from './inbox-search-schema'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  canReadInbox,
  InboxAccessLost,
  onInboxScopeRetired,
  watchInboxAccess,
} from './inbox-access-policy'

const needsReply = inboxKeys.list({ queue: 'reply' })
const replied = inboxKeys.list({ queue: 'replied' })
const counts = inboxKeys.countsFor()
const voice = { detail: 'open:other:health', range: '30d' } as const
const row = {
  id: 'handled',
  propertyId: 'hotel',
  sourceId: 'review',
  sourceType: 'review',
  reviewSourceRevision: 4,
  snippet: 'old provider text',
}
const page = { pages: [{ items: [row] }] }
const empty = { pages: [{ items: [] }] }

function loadReplies(qc: QueryClient) {
  const late = Promise.withResolvers<typeof page>()
  const queryFn = () => late.promise
  return {
    pending: qc.prefetchQuery({ queryKey: replied, queryFn }),
    finish: late.resolve,
  }
}

function openNotification() {
  const qc = new QueryClient()
  qc.setQueryData(needsReply, empty)
  qc.setQueryData(counts, { open: 1 })
  const unavailable = vi.fn()
  const stop = watchInboxAccess(qc, needsReply, undefined, undefined, row.id, unavailable)
  return { qc, stop, unavailable }
}

function refuse(qc: QueryClient, queryKey: readonly unknown[]) {
  return qc.prefetchQuery({
    queryKey,
    queryFn: () => Promise.reject({ status: 403 }),
    retry: false,
  })
}

it('finds the notification property in Replied when notes refuse before detail', async () => {
  const { qc, stop } = openNotification()
  qc.setQueryData(replied, page)
  const propertyCounts = inboxKeys.countsFor(row.propertyId)
  qc.setQueryData(propertyCounts, { open: 2 })
  const other = inboxKeys.list({ queue: 'reply', propertyId: 'other' })
  qc.setQueryData(other, empty)
  await refuse(qc, inboxKeys.notes(row.id))
  expect(qc.getQueryData(needsReply)).toEqual(empty)
  for (const key of [replied, counts, propertyCounts])
    expect(qc.getQueryData(key)).toBeUndefined()
  expect(qc.getQueryData(other)).toBeDefined()
  stop()
})

it('retires a possibly overlapping pending reply page when the notification scope is unknown', async () => {
  const { qc, stop } = openNotification()
  const { pending, finish } = loadReplies(qc)
  await refuse(qc, inboxKeys.history(row.id))
  finish(page)
  await pending
  expect(qc.getQueryData(replied)).toBeUndefined()
  stop()
})

it('retires every Inbox read on refusal of the current all-properties count', async () => {
  const { qc, stop } = openNotification()
  qc.setQueryData(replied, page)
  qc.setQueryData(inboxKeys.detail(row.id), { item: row })
  qc.setQueryData(inboxKeys.notes(row.id), 'private')
  await refuse(qc, counts)
  expect(qc.getQueryState(needsReply)?.error).toBeInstanceOf(InboxAccessLost)
  for (const [, data] of qc.getQueriesData({ queryKey: inboxKeys.all }))
    expect(data).toBeUndefined()
  stop()
})

it('retires drafts by property, then by session, even with no cached item reads', async () => {
  const { qc, stop } = openNotification()
  const drafts = new Set([row.propertyId, 'another'])
  const unsubscribe = onInboxScopeRetired(qc, (propertyId) => {
    if (propertyId) drafts.delete(propertyId)
    else drafts.clear()
  })
  await refuse(qc, inboxKeys.countsFor(row.propertyId))
  expect([...drafts]).toEqual(['another'])
  await refuse(qc, counts)
  expect(drafts.size).toBe(0)
  unsubscribe()
  stop()
})

it('keeps an expired review scrubbed if refresh completes after leaving Replied', async () => {
  const qc = new QueryClient()
  qc.setQueryData(replied, page)
  const stop = watchInboxAccess(qc, replied, undefined, undefined, row.id)
  const { pending, finish } = loadReplies(qc)
  qc.setQueryData(inboxKeys.detail(row.id), { item: row, reviewContentStatus: 'expired' })
  stop()
  const leave = watchInboxAccess(qc, needsReply, undefined)
  qc.removeQueries({ queryKey: inboxKeys.detail(row.id) })
  finish(page)
  await pending
  expect(qc.getQueryData(replied)).toMatchObject({
    pages: [{ items: [{ snippet: null }] }],
  })
  leave()
})

it.each([401, 403])(
  'a mounted count returning %i stays cleared across repeated renders',
  async (status) => {
    const { qc, stop } = openNotification()
    const read = vi.fn(() => Promise.reject({ status }))
    const options = {
      queryKey: counts,
      queryFn: read,
      retry: false,
      staleTime: Infinity,
      enabled: canReadInbox,
    }
    const observer = new QueryObserver(qc, options)
    const unmount = observer.subscribe(() => {})
    await observer.refetch()
    for (let render = 0; render < 8; render++) {
      observer.setOptions({ ...options })
      await Promise.resolve()
    }
    expect(read).toHaveBeenCalledTimes(1)
    expect(observer.getCurrentResult().data).toBeUndefined()
    expect(observer.getCurrentResult().isEnabled).toBe(false)
    expect(qc.getQueryData(counts)).toBeUndefined()
    expect(qc.getQueryState(needsReply)?.error).toBeInstanceOf(InboxAccessLost)
    unmount()
    stop()
  },
)

it.each(['denied', 'expired'])(
  'retires a late %s detail in the queue the manager left',
  async (outcome) => {
    const qc = new QueryClient()
    qc.setQueryData(replied, page)
    qc.setQueryData(needsReply, empty)
    qc.setQueryData(counts, { open: 1 })
    qc.setQueryData(inboxKeys.history(row.id), 'private')
    const leaveReplied = watchInboxAccess(qc, replied, undefined, undefined, row.id)
    const late = Promise.withResolvers<unknown>()
    const queryFn = () => late.promise
    const pending = qc.prefetchQuery({
      queryKey: inboxKeys.detail(row.id),
      queryFn,
      retry: false,
    })
    leaveReplied()
    const stop = watchInboxAccess(qc, needsReply, undefined)
    if (outcome === 'denied') late.reject({ status: 403 })
    else late.resolve({ item: row, reviewContentStatus: 'expired' })
    await pending
    expect(qc.getQueryData(replied)).toBeUndefined()
    expect(qc.getQueryData(needsReply)).toEqual(empty)
    if (outcome === 'denied') {
      expect(qc.getQueryData(counts)).toBeUndefined()
      expect(qc.getQueryData(inboxKeys.history(row.id))).toBeUndefined()
    } else {
      expect(qc.getQueryData(inboxKeys.history(row.id))).toBe('private')
      expect(qc.getQueryData(counts)).toBeDefined()
    }
    stop()
  },
)

it('withdraws cached reads when the current property picker refuses on reopen', async () => {
  const { qc, stop } = openNotification()
  qc.setQueryData(replied, page)
  const picker = inboxKeys.propertyCountsFor('reply')
  qc.setQueryData(picker, [{ propertyId: row.propertyId, count: 1 }])
  await refuse(qc, inboxKeys.propertyCountsFor('unrelated'))
  expect(qc.getQueryData(replied)).toBeDefined()
  await refuse(qc, picker)
  for (const key of [picker, needsReply, replied, counts])
    expect(qc.getQueryData(key)).toBeUndefined()
  stop()
})

it.each([401, 403])(
  'a pending queue and retry after %i never show the previous rows',
  async (status) => {
    const qc = new QueryClient()
    qc.setQueryData(replied, { ...page, pageParams: [null] })
    const options = {
      queryKey: replied,
      queryFn: () => Promise.withResolvers<(typeof page.pages)[number]>().promise,
      initialPageParam: null,
      getNextPageParam: () => undefined,
      staleTime: Infinity,
      enabled: canReadInbox,
      retry: false,
    }
    const observer = new InfiniteQueryObserver(qc, options)
    const unmount = observer.subscribe(() => {})
    observer.setOptions({ ...options, queryKey: needsReply })
    const stop = watchInboxAccess(qc, needsReply, undefined)
    expect(observer.getCurrentResult().isPending).toBe(true)
    expect(observer.getCurrentResult().data).toBeUndefined()
    const queryFn = () => Promise.reject({ status })
    await qc.prefetchQuery({
      queryKey: status === 401 ? counts : inboxKeys.propertyCountsFor('reply'),
      queryFn,
      retry: false,
    })
    expect(observer.getCurrentResult().isError).toBe(true)
    void observer.refetch()
    expect(observer.getCurrentResult().data).toBeUndefined()
    expect(observer.getCurrentResult().isPlaceholderData).toBe(false)
    unmount()
    stop()
    qc.clear()
  },
)

it.each(['list', 'counts'])(
  'keeps the incoming Property open after a late %s refusal elsewhere',
  async (kind) => {
    const qc = new QueryClient()
    const a = inboxKeys.list({ queue: 'reply', propertyId: row.propertyId })
    const b = inboxKeys.list({ queue: 'reply', propertyId: 'other' })
    const aCounts = inboxKeys.countsFor(row.propertyId)
    const bCounts = inboxKeys.countsFor('other')
    qc.setQueryData(a, page)
    qc.setQueryData(replied, page)
    qc.setQueryData(aCounts, { open: 1 })
    qc.setQueryData(bCounts, { open: 2 })
    qc.setQueryData(inboxKeys.notes(row.id), 'private')
    const leave = watchInboxAccess(qc, a, row.propertyId)
    const late = Promise.withResolvers<never>()
    const queryFn = () => late.promise
    const pending = qc.prefetchQuery({
      queryKey: kind === 'counts' ? aCounts : a,
      queryFn,
      retry: false,
    })
    leave()
    const { observer, unmount, finish } = loadFirstPage(qc, b)
    const stop = watchInboxAccess(qc, b, 'other')
    late.reject({ status: 403 })
    await pending
    for (const key of [a, replied, aCounts, inboxKeys.notes(row.id)])
      expect(qc.getQueryData(key)).toBeUndefined()
    expect(qc.getQueryData(bCounts)).toEqual({ open: 2 })
    expect(observer.getCurrentResult().isFetching).toBe(true)
    await finish(empty.pages[0]!)
    expect(observer.getCurrentResult().isSuccess).toBe(true)
    unmount()
    stop()
  },
)

function loadFirstPage(qc: QueryClient, queryKey: ReturnType<typeof inboxKeys.list>) {
  const late = Promise.withResolvers<(typeof page.pages)[number]>()
  const queryFn = () => late.promise
  const observer = new InfiniteQueryObserver(qc, {
    queryKey,
    queryFn,
    initialPageParam: null,
    getNextPageParam: () => undefined,
    enabled: canReadInbox,
    retry: false,
  })
  const unmount = observer.subscribe(() => {})
  const finish = async (data: (typeof page.pages)[number]) => {
    const pending = observer.refetch({ cancelRefetch: false })
    late.resolve(data)
    await pending
  }
  return { observer, unmount, finish }
}

it.each([
  ['topic:facilities_equipment', 'expired', true],
  ['open:other:health', 'closed', false],
  ['open:other:health', 'not_found', true],
  ['topic:facilities_equipment', 'closed', false],
  ['open:other:health', 'other', false],
] as const)(
  'checks a pending %s first page against a %s detail',
  async (detail, status, withdraw) => {
    const qc = new QueryClient()
    const voice = { detail, range: '30d' } as const
    const key = inboxKeys.list({ propertyId: row.propertyId, voice })
    const { observer, unmount, finish } = loadFirstPage(qc, key)
    const stop = watchInboxAccess(qc, key, row.propertyId, voice)
    const id = status === 'other' ? 'unrelated' : row.id
    qc.setQueryData(inboxKeys.detail(id), {
      item: { ...row, id, status: status === 'closed' ? 'closed' : 'open' },
      reviewContentStatus:
        status === 'closed' ? 'available' : status === 'not_found' ? status : 'expired',
    })
    // The finding must keep its own withdrawal until the page arrives.
    qc.removeQueries({ queryKey: inboxKeys.detail(id) })
    expect(observer.getCurrentResult().isFetching).toBe(true)
    await finish(page.pages[0]!)
    if (withdraw) {
      expect(observer.getCurrentResult().error).toBeInstanceOf(ReviewSetUnavailable)
      expect(qc.getQueryData(key)).toBeUndefined()
    } else expect(observer.getCurrentResult().isSuccess).toBe(true)
    stop()
    unmount()
  },
)

it.each([
  ['waiting', undefined, true],
  ['approval', undefined, false],
  ['waiting', row.propertyId, true],
] as const)(
  'uses the count answer when %s is switched off for scope %s',
  async (queue, propertyId, reading) => {
    const qc = new QueryClient()
    const list = inboxKeys.list({ queue, propertyId })
    const queryKey = inboxKeys.countsFor(propertyId)
    qc.setQueryData(list, page)
    qc.setQueryData(queryKey, { replyStages: true })
    qc.setQueryData(inboxKeys.detail(row.id), { item: row })
    const stop = watchInboxAccess(qc, list, propertyId)
    const late = Promise.withResolvers<{ replyStages: boolean }>()
    const queryFn = vi.fn(() => late.promise)
    const observer = new QueryObserver(qc, {
      queryKey,
      queryFn,
      enabled: canReadInbox,
      retry: false,
      staleTime: Infinity,
    })
    const unmount = observer.subscribe(() => {})
    if (reading) void observer.refetch()
    await refuse(qc, list)
    expect(qc.getQueryData(list)).toBeUndefined()
    expect(qc.getQueryData(inboxKeys.detail(row.id))).toBeUndefined()
    expect(observer.getCurrentResult().isFetching).toBe(true)
    late.resolve({ replyStages: false })
    await observer.getCurrentQuery().promise
    const canManageReplies = observer.getCurrentResult().data?.replyStages ?? true
    const fallback = resolveInboxQueue(queue, {
      canManageReplies,
      canReadReviews: true,
      canReadFeedback: true,
    })
    expect(queueLabel(fallback, canManageReplies)).toBe('Open')
    expect(queryFn).toHaveBeenCalledTimes(1)
    unmount()
    stop()
  },
)

it.each([
  ['open', 'closed', 'closed'],
  ['closed', 'open', 'open'],
  ['open', 'closed', 'open'],
])(
  'rechecks an active %s detail once when its row becomes %s and the pane returns %s',
  async (before, status, received) => {
    const qc = new QueryClient()
    const key = inboxKeys.list({ propertyId: row.propertyId, voice })
    const stop = watchInboxAccess(qc, key, row.propertyId, voice, row.id)
    const previous = { ...row, status: before, commandRevision: 2 }
    const current = { ...row, status, commandRevision: 3 }
    const other = { ...previous, id: 'another', sourceId: 'another-review' }
    const draft = {
      item: other,
      reviewContentStatus: 'available',
      reply: { text: 'My draft' },
    }
    qc.setQueryData(inboxKeys.detail(other.id), draft)
    qc.setQueryData(key, { pages: [{ items: [previous, other] }] })
    const initialData = { item: previous, reviewContentStatus: 'available' }
    const result = received === before ? initialData : { ...initialData, item: current }
    const next = Promise.withResolvers<typeof initialData>()
    const read = vi.fn(() => next.promise)
    const observer = new QueryObserver(qc, {
      queryKey: inboxKeys.detail(row.id),
      queryFn: read,
      initialData,
      staleTime: Infinity,
    })
    const unmount = observer.subscribe(() => {})
    qc.setQueryData(key, { pages: [{ items: [current, other] }] })
    expect(observer.getCurrentResult().data).toEqual(initialData)
    expect(observer.getCurrentResult().isFetching).toBe(true)
    next.resolve(result)
    await observer.getCurrentQuery().promise
    expect(observer.getCurrentResult().data).toEqual(result)
    expect(read).toHaveBeenCalledTimes(1)
    expect(qc.getQueryData(inboxKeys.detail(other.id))).toEqual(draft)
    unmount()
    stop()
  },
)

function pagedReports(open: number) {
  const qc = new QueryClient()
  const queryKey = inboxKeys.list({ propertyId: row.propertyId, voice })
  const stop = watchInboxAccess(qc, queryKey, row.propertyId, voice)
  let openCount = open
  const read = vi.fn(async ({ pageParam }: { pageParam: number }) => ({
    items: Array.from({ length: Math.min(50, 51 - pageParam) }, (_, i) => ({
      ...row,
      id: String(pageParam + i),
      status: pageParam + i < openCount ? 'open' : 'closed',
      commandRevision: openCount === open ? 2 : 3,
    })),
    totalCount: pageParam === 0 ? 51 : null,
    nextCursor: pageParam === 0 ? 50 : null,
    openReportCount: openCount,
  }))
  const observer = new InfiniteQueryObserver(qc, {
    queryKey,
    queryFn: read,
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextCursor,
    retry: false,
  })
  const unmount = observer.subscribe(() => {})
  return {
    qc,
    observer,
    read,
    change(count: number) {
      openCount = count
    },
    close() {
      unmount()
      stop()
    },
  }
}

it.each([0, 1])(
  'refreshes 51 reports when the first detail changes %i open',
  async (open) => {
    const { observer, qc, read, change, close } = pagedReports(open)
    await observer.getCurrentQuery().promise
    await observer.fetchNextPage()
    const count = 1 - open
    change(count)
    qc.setQueryData(inboxKeys.detail('0'), {
      item: { ...row, id: '0', status: count ? 'open' : 'closed', commandRevision: 3 },
      reviewContentStatus: 'available',
    })
    expect(observer.getCurrentResult().data?.pages.at(-1)?.openReportCount).toBe(count)
    await observer.getCurrentQuery().promise
    expect(observer.getCurrentResult().data?.pages.at(-1)?.openReportCount).toBe(count)
    expect(read).toHaveBeenCalledTimes(4)
    close()
  },
)

it('clears completion on a confirmed reopen with only 50 of 51 reports loaded', async () => {
  const { observer, qc, read, close } = pagedReports(0)
  await observer.getCurrentQuery().promise
  qc.setQueryData(inboxKeys.detail('0'), {
    item: { ...row, id: '0', status: 'open', commandRevision: 3 },
    reviewContentStatus: 'available',
  })
  expect(observer.getCurrentResult().isFetching).toBe(true)
  expect(observer.getCurrentResult().data?.pages[0]?.openReportCount).toBe(1)
  await observer.getCurrentQuery().promise
  expect(observer.getCurrentResult().data?.pages[0]?.openReportCount).toBe(1)
  expect(read).toHaveBeenCalledTimes(2)
  close()
})

it('keeps a confirmed reopen when the list is still behind after one recheck', async () => {
  const { observer, qc, read, close } = pagedReports(0)
  await observer.getCurrentQuery().promise
  await observer.fetchNextPage()
  qc.setQueryData(inboxKeys.detail('0'), {
    item: { ...row, id: '0', status: 'open', commandRevision: 3 },
    reviewContentStatus: 'available',
  })
  await observer.getCurrentQuery().promise
  const pages = observer.getCurrentResult().data?.pages
  expect(pages?.[0]?.items[0]?.status).toBe('open')
  expect(pages?.at(-1)?.openReportCount).toBe(1)
  expect(read).toHaveBeenCalledTimes(4)
  close()
})

it.each([0, 51])(
  'rechecks the first page when the next one reports %i open',
  async (open) => {
    const { observer, read, change, close } = pagedReports(51 - open)
    await observer.getCurrentQuery().promise
    change(open)
    await observer.fetchNextPage()
    await observer.getCurrentQuery().promise
    const rows = observer.getCurrentResult().data?.pages.flatMap((page) => page.items)
    expect(rows?.filter((item) => item.status === 'open')).toHaveLength(open)
    expect(read).toHaveBeenCalledTimes(4)
    close()
  },
)

it.each([
  { total: 101, reopened: 101, initiallyClosed: false },
  { total: 51, reopened: null, initiallyClosed: false },
  { total: 51, reopened: 2, initiallyClosed: false },
  { total: 51, reopened: null, initiallyClosed: true },
])(
  'reconciles a closure during recheck of $total reports (reopened ID $reopened, initially closed $initiallyClosed)',
  async ({ total, reopened, initiallyClosed }) => {
    const qc = new QueryClient()
    const queryKey = inboxKeys.list({ propertyId: row.propertyId, voice })
    const stop = watchInboxAccess(qc, queryKey, row.propertyId, voice)
    const pending = Promise.withResolvers<void>()
    const last = Promise.withResolvers<void>()
    let requests = 0
    let open = new Set(initiallyClosed ? [] : [1, 2])
    const read = async ({ pageParam }: { pageParam: number }) => {
      let snapshot = open
      if (++requests === 4) {
        pending.resolve()
        await last.promise
        // The response can predate the closure, or already count another reopen.
        if (reopened) snapshot = open
      }
      const length = Math.min(50, total - pageParam + 1)
      return {
        items: Array.from({ length }, (_, index) => ({
          ...row,
          id: String(pageParam + index),
          status: snapshot.has(pageParam + index) ? 'open' : 'closed',
          commandRevision: requests === 1 ? 1 : requests > 4 ? 3 : 2,
        })),
        totalCount: pageParam === 1 ? total : null,
        nextCursor: pageParam + length > total ? null : pageParam + length,
        openReportCount: snapshot.size,
      }
    }
    const observer = new InfiniteQueryObserver(qc, {
      queryKey,
      queryFn: read,
      initialPageParam: 1,
      getNextPageParam: (page) => page.nextCursor,
      retry: false,
    })
    const unmount = observer.subscribe(() => {})
    await observer.getCurrentQuery().promise
    open = new Set([1])
    await observer.fetchNextPage()
    await pending.promise
    open = new Set(reopened ? [reopened] : [])
    qc.setQueryData(inboxKeys.detail('1'), {
      item: { ...row, id: '1', status: 'closed', commandRevision: 3 },
      reviewContentStatus: 'available',
    })
    last.resolve()
    await vi.waitFor(() => {
      const { fetchStatus, data } = observer.getCurrentResult()
      expect(fetchStatus).toBe('idle')
      expect(data?.pages.at(-1)?.openReportCount).toBe(open.size)
      const loaded = data?.pages.flatMap((page) => page.items) ?? []
      const remaining = loaded.filter((item) => item.status === 'open')
      expect(remaining.map((item) => item.id)).toEqual(reopened === 2 ? ['2'] : [])
    })
    expect(requests).toBe(total === 101 ? 4 : 6)
    unmount()
    stop()
  },
)

it.each(['before', 'during'])(
  'discards an older detail cached %s the finding read and keeps the verified list',
  async (when) => {
    const qc = new QueryClient()
    const voice = { detail: 'topic:facilities_equipment', range: '30d' } as const
    const key = inboxKeys.list({ propertyId: row.propertyId, voice })
    const detailKey = inboxKeys.detail(row.id)
    const cacheOlder = () =>
      qc.setQueryData(detailKey, {
        item: { ...row, reviewSourceRevision: 3 },
        reviewContentStatus: 'available',
        reviewText: 'Previous words',
      })
    if (when === 'before') cacheOlder()
    const { observer, unmount, finish } = loadFirstPage(qc, key)
    const stop = watchInboxAccess(qc, key, row.propertyId, voice)
    if (when === 'during') cacheOlder()
    await finish(page.pages[0]!)
    expect(observer.getCurrentResult().data?.pages).toEqual(page.pages)
    expect(qc.getQueryData(detailKey)).toBeUndefined()
    qc.setQueryData(detailKey, { item: row, reviewContentStatus: 'available' })
    expect(observer.getCurrentResult().isSuccess).toBe(true)
    unmount()
    stop()
  },
)

it.each([4, 3, 5])(
  'rechecks a late older read once for a mounted detail, then receives revision %i',
  async (revision) => {
    const qc = new QueryClient()
    const key = inboxKeys.list({ propertyId: row.propertyId, voice })
    const queryKey = inboxKeys.detail(row.id)
    const late = Promise.withResolvers<unknown>()
    const queryFn = () => late.promise
    const pending = qc.prefetchQuery({ queryKey, queryFn })
    const stop = watchInboxAccess(qc, key, row.propertyId, voice, row.id)
    qc.setQueryData(key, page)
    const read = vi.fn().mockRejectedValue(new Error('Unexpected extra request'))
    read.mockResolvedValueOnce({
      item: { ...row, reviewSourceRevision: revision },
      reviewContentStatus: 'available',
    })
    const observer = new QueryObserver(qc, { queryKey, queryFn: read, retry: false })
    const unmount = observer.subscribe(() => {})
    late.resolve({
      item: { ...row, reviewSourceRevision: 3 },
      reviewContentStatus: 'available',
    })
    await pending
    await observer.getCurrentQuery().promise?.catch(() => undefined)
    expect(read).toHaveBeenCalledTimes(1)
    const result = observer.getCurrentResult()
    expect(result.fetchStatus).toBe('idle')
    if (revision === 4) expect(result.data).toMatchObject({ item: row })
    else {
      expect(result.isError).toBe(true)
      expect(result.data).toBeUndefined()
    }
    if (revision === 5)
      expect(qc.getQueryState(key)?.error).toBeInstanceOf(ReviewSetUnavailable)
    else expect(qc.getQueryData(key)).toEqual(page)
    if (revision === 3) {
      read.mockResolvedValueOnce({ item: row, reviewContentStatus: 'available' })
      expect((await observer.refetch()).data).toMatchObject({ item: row })
    }
    unmount()
    stop()
  },
)

it('drops an older copy without cancelling a pending read of a newer source', async () => {
  const qc = new QueryClient()
  const key = inboxKeys.list({ propertyId: row.propertyId, voice })
  const detail = inboxKeys.detail(row.id)
  qc.setQueryData(detail, {
    item: { ...row, reviewSourceRevision: 3 },
    reviewContentStatus: 'available',
  })
  const late = Promise.withResolvers<unknown>()
  const queryFn = () => late.promise
  const pending = qc.prefetchQuery({ queryKey: detail, queryFn })
  const stop = watchInboxAccess(qc, key, row.propertyId, voice)
  qc.setQueryData(key, page)
  expect(qc.getQueryData(key)).toEqual(page)
  expect(qc.getQueryData(detail)).toBeUndefined()
  late.resolve({
    item: { ...row, reviewSourceRevision: 5 },
    reviewContentStatus: 'available',
  })
  await pending
  expect(qc.getQueryState(key)?.error).toBeInstanceOf(ReviewSetUnavailable)
  stop()
})

it.each([
  { reviewContentStatus: 'expired', item: row },
  { reviewContentStatus: 'available', item: { ...row, sourceId: 'other' } },
  { reviewContentStatus: 'available', item: { ...row, propertyId: 'other' } },
])(
  'withdraws an unavailable or different source despite its lower revision (%o)',
  (detail) => {
    const qc = new QueryClient()
    const key = inboxKeys.list({ propertyId: row.propertyId, voice })
    qc.setQueryData(inboxKeys.detail(row.id), {
      ...detail,
      item: { ...detail.item, reviewSourceRevision: 3 },
    })
    const stop = watchInboxAccess(qc, key, row.propertyId, voice)
    qc.setQueryData(key, page)
    expect(qc.getQueryState(key)?.error).toBeInstanceOf(ReviewSetUnavailable)
    stop()
  },
)

it.each(['before', 'during', 'after'])(
  'withdraws a newer source revision observed %s the finding read',
  async (when) => {
    const qc = new QueryClient()
    const voice = { detail: 'topic:facilities_equipment', range: '30d' } as const
    const key = inboxKeys.list({ propertyId: row.propertyId, voice })
    const changed = () =>
      qc.setQueryData(inboxKeys.detail(row.id), {
        item: { ...row, reviewSourceRevision: 5 },
        reviewContentStatus: 'available',
        reviewText: 'New words',
      })
    if (when === 'before') changed()
    const { observer, unmount, finish } = loadFirstPage(qc, key)
    const stop = watchInboxAccess(qc, key, row.propertyId, voice)
    if (when === 'during') {
      changed()
      qc.removeQueries({ queryKey: inboxKeys.detail(row.id) })
    }
    await finish(page.pages[0]!)
    if (when === 'after') changed()
    expect(observer.getCurrentResult().error).toBeInstanceOf(ReviewSetUnavailable)
    expect(qc.getQueryData(key)).toBeUndefined()
    expect(qc.getQueryData(inboxKeys.detail(row.id))).toBeUndefined()
    unmount()
    stop()
  },
)

it.each([403, 404])(
  'keeps a verified unrelated queue when an unknown notification returns %i',
  async (status) => {
    const { qc, stop, unavailable } = openNotification()
    const healthy = {
      pages: [
        {
          items: [
            { ...row, id: 'one' },
            { ...row, id: 'two' },
          ],
        },
      ],
    }
    qc.setQueryData(needsReply, healthy)
    const queryFn = () => Promise.reject({ status })
    await qc.prefetchQuery({ queryKey: inboxKeys.detail(row.id), queryFn, retry: false })
    expect(qc.getQueryData(needsReply)).toEqual(healthy)
    expect(unavailable).toHaveBeenCalledExactlyOnceWith(row.id)
    expect(qc.getQueryData(inboxKeys.detail(row.id))).toBeUndefined()
    stop()
  },
)

it('reads the remaining properties once without focus after one item loses access', async () => {
  const { qc, stop } = openNotification()
  qc.removeQueries({ queryKey: needsReply })
  const fresh = { ...row, id: 'other', propertyId: 'other', snippet: 'allowed' }
  const refresh = Promise.withResolvers<(typeof page.pages)[number]>()
  const queryFn = vi.fn(() => refresh.promise)
  const observer = new InfiniteQueryObserver(qc, {
    queryKey: needsReply,
    queryFn,
    initialData: { ...page, pageParams: [null] },
    initialPageParam: null,
    getNextPageParam: () => undefined,
    enabled: canReadInbox,
    staleTime: Infinity,
    retry: false,
  })
  const unmount = observer.subscribe(() => {})
  await refuse(qc, inboxKeys.notes(row.id))
  expect(queryFn).toHaveBeenCalledTimes(1)
  expect(observer.getCurrentResult().data).toBeUndefined()
  expect(observer.getCurrentResult().isPending).toBe(true)
  refresh.resolve({ items: [fresh] })
  await observer.getCurrentQuery().promise
  expect(observer.getCurrentResult().data?.pages).toEqual([{ items: [fresh] }])
  unmount()
  stop()
})

it.each(['active', 'late', 'aggregate refused'])(
  'refreshes mounted totals once after losing a Property (%s)',
  async (scenario) => {
    const qc = new QueryClient()
    qc.setQueryData(replied, page)
    qc.setQueryData(needsReply, scenario === 'late' ? empty : page)
    qc.setQueryData(counts, { open: 2 })
    const stop = watchInboxAccess(qc, needsReply, undefined)
    const read = vi.fn(async () => {
      if (scenario === 'aggregate refused')
        throw Object.assign(new Error('Denied'), { status: 403 })
      return { open: 1 }
    })
    const observer = new QueryObserver(qc, {
      queryKey: counts,
      queryFn: read,
      enabled: canReadInbox,
      retry: false,
      staleTime: Infinity,
    })
    const unmount = observer.subscribe(() => {})
    await refuse(qc, inboxKeys.notes(row.id))
    await observer.getCurrentQuery().promise?.catch(() => undefined)
    expect(read).toHaveBeenCalledTimes(1)
    if (scenario === 'aggregate refused') {
      expect(observer.getCurrentResult().data).toBeUndefined()
      expect(observer.getCurrentResult().isEnabled).toBe(false)
    } else {
      expect(observer.getCurrentResult().data).toEqual({ open: 1 })
      if (scenario === 'late') expect(qc.getQueryData(needsReply)).toEqual(empty)
    }
    unmount()
    stop()
  },
)
