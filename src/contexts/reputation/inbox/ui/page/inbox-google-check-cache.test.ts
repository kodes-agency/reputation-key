import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  InfiniteQueryObserver,
  onlineManager,
  QueryObserver,
  type QueryClient,
} from '@tanstack/react-query'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  inboxCachePolicy,
  type InboxReplyCacheChange,
  observeReplyPublication,
  polledReplyPublicationChanged,
} from './inbox-cache-policy'
import { installInboxCacheHarness } from './inbox-cache-test-harness'
import { createInboxItemStatusObserver } from '../inbox-item-status-observer'
import { savedReply } from '../../../replies/ui/composer/reviewed-editor-fixtures'
import {
  BULLMQ_ACTIVITY_LAG_MS,
  GOOGLE_REPLY_CLOSE_REREAD_DELAYS_MS,
  rereadAfterGoogleReplyFound,
} from './inbox-google-check-cache'

const ID = 'item-1'

function recordingClient() {
  const calls: Array<{ queryKey: ReadonlyArray<unknown>; exact?: boolean }> = []
  const qc = {
    getQueryCache: () => ({ findAll: () => [] }),
    invalidateQueries: (filters: {
      queryKey: ReadonlyArray<unknown>
      exact?: boolean
    }) => {
      calls.push(filters)
      return Promise.resolve()
    },
  } as unknown as QueryClient
  const reads = (key: ReadonlyArray<unknown>) =>
    calls.filter((call) => JSON.stringify(call.queryKey) === JSON.stringify(key))
  return { qc, calls, reads }
}

describe('rereadAfterGoogleReplyFound', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('re-reads the item at once and after the worker lag, and nothing else yet', () => {
    const { qc, calls, reads } = recordingClient()

    rereadAfterGoogleReplyFound(qc, ID)
    vi.advanceTimersByTime(0)
    expect(reads(inboxKeys.detail(ID))).toHaveLength(1)

    vi.advanceTimersByTime(BULLMQ_ACTIVITY_LAG_MS)
    expect(reads(inboxKeys.detail(ID))).toHaveLength(2)
    expect(calls).toHaveLength(2)
  })

  it('re-reads the thread and the folders with the last read of the item', () => {
    const { qc, reads } = recordingClient()

    rereadAfterGoogleReplyFound(qc, ID)
    vi.advanceTimersByTime(Math.max(...GOOGLE_REPLY_CLOSE_REREAD_DELAYS_MS))

    expect(reads(inboxKeys.detail(ID))).toHaveLength(3)
    expect(reads(inboxKeys.history(ID))).toHaveLength(1)
    expect(reads(inboxKeys.lists())).toHaveLength(1)
    expect(reads(inboxKeys.counts())).toHaveLength(1)
    expect(reads(inboxKeys.lastVisitCount())).toHaveLength(1)
  })

  it('reads the item exactly, so its notes and history are not dragged along', () => {
    const { qc, reads } = recordingClient()

    rereadAfterGoogleReplyFound(qc, ID)
    vi.advanceTimersByTime(Math.max(...GOOGLE_REPLY_CLOSE_REREAD_DELAYS_MS))

    expect(reads(inboxKeys.detail(ID)).every((call) => call.exact === true)).toBe(true)
  })
})

describe('Check Google again while the worker closes the review', () => {
  const pane = installInboxCacheHarness()
  const lastDelay = Math.max(...GOOGLE_REPLY_CLOSE_REREAD_DELAYS_MS)

  async function openReview() {
    const failed = savedReply({ status: 'publish_failed', publicationState: 'ambiguous' })
    const item = { id: ID, sourceId: failed.reviewId, sourceType: 'review' }
    let status = 'open'
    let reply: InboxReplyCacheChange['reply'] = failed
    const snapshot = () => ({ item: { ...item, status }, reply })
    const detail = vi.fn(async () => snapshot())
    const list = vi.fn(async () => (status === 'open' ? [ID] : []))
    const history = vi.fn(async () => [status])
    const counts = vi.fn(async () => Number(status === 'open'))
    const visits = vi.fn(async () => Number(status === 'open'))
    const notes = vi.fn(async () => [])
    pane.mount({ queryKey: inboxKeys.detail(ID), queryFn: detail })
    pane.mount({ queryKey: inboxKeys.list({ queue: 'open' }), queryFn: list })
    pane.mount({ queryKey: inboxKeys.history(ID), queryFn: history })
    pane.mount({ queryKey: inboxKeys.countsFor(), queryFn: counts })
    pane.mount({ queryKey: inboxKeys.lastVisitCount(), queryFn: visits })
    pane.mount({ queryKey: inboxKeys.notes(ID), queryFn: notes })
    await pane.settle()
    const check = (
      googleCheckOutcome: NonNullable<InboxReplyCacheChange['googleCheckOutcome']>,
    ) => {
      if (googleCheckOutcome === 'live_on_google')
        reply = savedReply({ status: 'published', publicationState: 'published' })
      if (googleCheckOutcome === 'different_reply_on_google')
        reply = {
          kind: 'google_observation',
          id: 'public',
          reviewId: failed.reviewId,
          organizationId: failed.organizationId,
          status: 'published',
          source: 'google_sync',
          text: 'The answer on Google',
          publishedAt: new Date(),
          updatedAt: new Date(),
        }
      inboxCachePolicy.onReplyChanged(pane.client, {
        kind: 'state_changed',
        reviewId: item.sourceId,
        googleCheckOutcome,
        reply:
          googleCheckOutcome === 'different_reply_on_google'
            ? savedReply({ publicationState: 'cancelled' })
            : reply,
      })
    }
    return {
      check,
      detail,
      list,
      history,
      counts,
      visits,
      notes,
      snapshot,
      close: () => {
        status = 'closed'
      },
    }
  }

  it.each(['different_reply_on_google', 'live_on_google'] as const)(
    'picks up a delayed closure after %s without polling indefinitely',
    async (outcome) => {
      const { check, detail, list, history, counts, visits, notes, close } =
        await openReview()
      check(outcome)
      await pane.settle()
      // Initial mount plus the check's exact read.
      expect(detail).toHaveBeenCalledTimes(2)
      expect(list).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(BULLMQ_ACTIVITY_LAG_MS)
      expect(detail).toHaveBeenCalledTimes(3)
      expect(pane.detail(ID)?.item.status).toBe('open')
      expect(history).toHaveBeenCalledTimes(1)
      close()
      await vi.advanceTimersByTimeAsync(lastDelay - BULLMQ_ACTIVITY_LAG_MS)
      expect(pane.detail(ID)?.item.status).toBe('closed')
      expect(pane.client.getQueryData(inboxKeys.list({ queue: 'open' }))).toEqual([])
      expect(pane.client.getQueryData(inboxKeys.history(ID))).toEqual(['closed'])
      await vi.advanceTimersByTimeAsync(60_000)
      expect(detail).toHaveBeenCalledTimes(4)
      expect(list).toHaveBeenCalledTimes(3)
      expect(counts).toHaveBeenCalledTimes(3)
      expect(visits).toHaveBeenCalledTimes(2)
      expect(history).toHaveBeenCalledTimes(2)
      expect(notes).toHaveBeenCalledTimes(1)
    },
  )

  it('lets a slow Retry finish and reads once more if it captured the open item', async () => {
    const { check, detail, close, snapshot } = await openReview()
    detail.mockRejectedValueOnce({ status: 503 })
    check('different_reply_on_google')
    await pane.settle()
    const retry = Promise.withResolvers<Awaited<ReturnType<typeof detail>>>()
    detail.mockReturnValueOnce(retry.promise)
    const queryKey = inboxKeys.detail(ID)
    const request = pane.client.refetchQueries({ queryKey, exact: true })
    const stale = snapshot()
    await vi.advanceTimersByTimeAsync(4000)
    close()
    await vi.advanceTimersByTimeAsync(lastDelay - 4000)
    expect(detail).toHaveBeenCalledTimes(3)
    retry.resolve(stale)
    await request
    await pane.settle()
    expect(pane.detail(ID)?.item.status).toBe('closed')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(detail).toHaveBeenCalledTimes(4)
  })

  it.each(['schedule', 'started', 'load_before_check'] as const)(
    'refreshes only the queue whose Load more overlapped the final pass (%s)',
    async (mode) => {
      const { check, close, list, snapshot } = await openReview()
      const more = Promise.withResolvers<string[]>()
      const first = vi.fn(() => (snapshot().item.status === 'open' ? [ID] : []))
      const queryKey = inboxKeys.list({ queue: 'reply' })
      const queue = new InfiniteQueryObserver(pane.client, {
        queryKey,
        initialPageParam: 0,
        queryFn: async ({ pageParam }) => (pageParam === 0 ? first() : more.promise),
        getNextPageParam: (page, pages) =>
          pages.length === 1 && page.length ? 1 : undefined,
      })
      const stop = queue.subscribe(() => {})
      try {
        await pane.settle()
        if (mode === 'started') check('live_on_google')
        if (mode === 'schedule') rereadAfterGoogleReplyFound(pane.client, ID)
        await pane.settle()
        const before = mode === 'started' ? 2 : 1
        expect(first).toHaveBeenCalledTimes(before)
        const request = queue.fetchNextPage()
        if (mode === 'load_before_check') check('live_on_google')
        await vi.advanceTimersByTimeAsync(4000)
        expect(queue.getCurrentResult().isFetchingNextPage).toBe(true)
        close()
        await vi.advanceTimersByTimeAsync(lastDelay - 4000)
        expect(queue.getCurrentResult().isFetchingNextPage).toBe(true)
        expect(first).toHaveBeenCalledTimes(before)
        expect(pane.client.getQueryData(inboxKeys.countsFor())).toBe(0)
        more.resolve(['another'])
        await request
        await pane.settle()
        expect(queue.getCurrentResult().data?.pages).toEqual([[]])
        await vi.advanceTimersByTimeAsync(60_000)
        expect(first).toHaveBeenCalledTimes(before + 1)
        expect(list).toHaveBeenCalledTimes(mode === 'schedule' ? 2 : 3)
      } finally {
        stop()
      }
    },
  )

  it('does not repeat a refused read that overlapped the final pass', async () => {
    const { check, detail } = await openReview()
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof detail>>>()
    detail.mockReturnValueOnce(pending.promise)
    check('different_reply_on_google')
    await vi.advanceTimersByTimeAsync(lastDelay)
    pending.reject({ status: 403 })
    await pane.settle()
    expect(pane.client.getQueryState(inboxKeys.detail(ID))?.error).toEqual({
      status: 403,
    })
    expect(detail).toHaveBeenCalledTimes(2)
  })

  it('refreshes both pages after Load more resumes offline work with the pane closed', async () => {
    const wasOnline = onlineManager.isOnline()
    const pages: number[] = []
    let open = [1, 2, 3, 4]
    const queryKey = inboxKeys.list({ queue: 'open' })
    const queue = new InfiniteQueryObserver(pane.client, {
      queryKey,
      initialPageParam: 0,
      queryFn: async ({ pageParam }: { pageParam: number }) => {
        pages.push(pageParam)
        return open.filter((id) => id > pageParam).slice(0, 2)
      },
      getNextPageParam: (last) => (last.length === 2 ? last.at(-1) : undefined),
    })
    const stop = queue.subscribe(() => {})
    pane.mount({ queryKey: inboxKeys.countsFor(), queryFn: async () => open.length })
    try {
      await pane.settle()
      // The manager leaves the detail pane. Only the list and counts remain mounted.
      rereadAfterGoogleReplyFound(pane.client, ID)
      onlineManager.setOnline(false)
      const append = queue.fetchNextPage()
      open = [2, 3, 4]
      await vi.advanceTimersByTimeAsync(lastDelay)
      expect(queue.getCurrentResult().fetchStatus).toBe('paused')
      expect(pages).toEqual([0])
      onlineManager.setOnline(true)
      await append
      await pane.settle()
      expect(pane.client.getQueryData(inboxKeys.countsFor())).toBe(3)
      expect(queue.getCurrentResult().data?.pages).toEqual([[2, 3], [4]])
      await vi.advanceTimersByTimeAsync(60_000)
      expect(pages).toEqual([0, 2, 0, 3])
    } finally {
      stop()
      onlineManager.setOnline(wasOnline)
    }
  })

  it('follows a Retry paused between attempts once after reconnecting', async () => {
    const wasOnline = onlineManager.isOnline()
    const { check, detail, close, snapshot } = await openReview()
    const queryKey = inboxKeys.detail(ID)
    try {
      detail.mockRejectedValueOnce({ status: 503 })
      check('different_reply_on_google')
      await pane.settle()
      // Retry has started. Its second attempt will still return the old snapshot.
      const first = Promise.withResolvers<Awaited<ReturnType<typeof detail>>>()
      detail.mockReturnValueOnce(first.promise).mockResolvedValueOnce(snapshot())
      const retry = new QueryObserver(pane.client, {
        queryKey,
        queryFn: detail,
        retry: 1,
        retryDelay: 100,
      }).refetch()
      expect(detail).toHaveBeenCalledTimes(3)
      onlineManager.setOnline(false)
      first.reject({ status: 503 })
      close()
      await vi.advanceTimersByTimeAsync(lastDelay)
      expect(pane.client.getQueryState(queryKey)?.fetchStatus).toBe('paused')
      onlineManager.setOnline(true)
      await retry
      await pane.settle()
      expect(pane.detail(ID)?.item.status).toBe('closed')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(detail).toHaveBeenCalledTimes(5)
    } finally {
      onlineManager.setOnline(wasOnline)
    }
  })

  // Both observers run in this order on the same detail read in useInboxDetail.
  function watchPublication() {
    let published = false
    const detail = new QueryObserver(pane.client, {
      queryKey: inboxKeys.detail(ID),
      queryFn: async () => ({
        item: { status: published ? 'closed' : 'open' },
        reply: savedReply(
          published
            ? { status: 'published', publicationState: 'published' }
            : { status: 'approved', publicationState: 'pending_observation' },
        ),
      }),
    })
    const observer = createInboxItemStatusObserver()
    let previous: ReturnType<typeof observeReplyPublication> | null = null
    const stop = detail.subscribe(({ data }) => {
      if (observer.observe({ itemId: ID, status: data?.item.status }))
        inboxCachePolicy.onItemFolderChanged(pane.client, ID)
      if (!data) return
      const current = observeReplyPublication(ID, data.reply)
      if (polledReplyPublicationChanged(previous, current))
        inboxCachePolicy.onPolledReplyChanged(pane.client)
      previous = current
    })
    return {
      stop,
      publish: () => {
        published = true
        return detail.refetch()
      },
    }
  }

  it('refreshes the idle queue and its counts only once when both observers see publication', async () => {
    const detail = watchPublication()
    const list = vi.fn(async () => [])
    const counts = vi.fn(async () => 0)
    pane.mount({ queryKey: inboxKeys.list({ queue: 'open' }), queryFn: list })
    pane.mount({ queryKey: inboxKeys.countsFor(), queryFn: counts })
    try {
      await pane.settle()
      await detail.publish()
      await pane.settle()
      expect([list.mock.calls.length, counts.mock.calls.length]).toEqual([2, 2])
    } finally {
      detail.stop()
    }
  })

  it.each([false, true])(
    'keeps Load more running when the mounted review closes (refused: %s)',
    async (refused) => {
      let closed = false
      const pages: number[] = []
      const pending = Promise.withResolvers<string[]>()
      const queue = new InfiniteQueryObserver(pane.client, {
        queryKey: inboxKeys.list({ queue: 'open' }),
        initialPageParam: 0,
        queryFn: async ({ pageParam }: { pageParam: number }) => {
          pages.push(pageParam)
          if (!closed) return pageParam === 0 ? [ID] : pending.promise
          return pageParam === 0 ? ['second'] : ['third']
        },
        getNextPageParam: (_page, loaded) => (loaded.length === 1 ? 1 : undefined),
      })
      const detail = watchPublication()
      const stopQueue = queue.subscribe(() => {})
      try {
        await pane.settle()
        const request = queue.fetchNextPage()
        closed = true
        await detail.publish()
        if (refused) pending.reject({ status: 403 })
        else pending.resolve(['second'])
        await request
        await pane.settle()
        if (refused) {
          expect(pages).toEqual([0, 1])
          expect(queue.getCurrentResult().error).toMatchObject({ status: 403 })
        } else {
          expect(pages).toEqual([0, 1, 0, 1])
          expect(queue.getCurrentResult().data?.pages).toEqual([['second'], ['third']])
        }
      } finally {
        detail.stop()
        stopQueue()
      }
    },
  )

  it('lets an active queue read finish when the reply check fails', async () => {
    const { list, snapshot } = await openReview()
    const pending = Promise.withResolvers<string[]>()
    list.mockReturnValueOnce(pending.promise)
    const request = pane.client.refetchQueries({ queryKey: inboxKeys.lists() })
    inboxCachePolicy.onReplyCommandFailed(pane.client, snapshot().item.sourceId)
    await pane.settle()
    expect(list).toHaveBeenCalledTimes(2)
    pending.resolve([ID])
    await request
    await pane.settle()
    expect(list).toHaveBeenCalledTimes(3)
  })

  it('never schedules closure reads after a negative check', async () => {
    const { check, detail, history } = await openReview()
    check('not_on_google')
    await vi.advanceTimersByTimeAsync(lastDelay)
    expect(detail).toHaveBeenCalledTimes(2)
    expect(history).toHaveBeenCalledTimes(1)
  })
})
