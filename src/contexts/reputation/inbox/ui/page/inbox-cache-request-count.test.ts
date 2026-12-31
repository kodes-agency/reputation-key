import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver, environmentManager } from '@tanstack/react-query'
import { inboxKeys } from '#/shared/queries/query-keys'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { inboxCachePolicy } from './inbox-cache-policy'
import { selectedItemDepartureInCache } from './inbox-state-helpers'

let client: QueryClient
const subscriptions: Array<() => void> = []

beforeEach(() => {
  vi.useFakeTimers()
  environmentManager.setIsServer(() => false)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.mount()
})

afterEach(() => {
  subscriptions.splice(0).forEach((unsubscribe) => unsubscribe())
  client.unmount()
  client.clear()
  environmentManager.setIsServer(() => typeof window === 'undefined')
  vi.useRealTimers()
})

function detail(id: string): InboxItemDetailResult {
  return {
    item: { id, sourceId: `review-of-${id}` },
    reply: null,
  } as unknown as InboxItemDetailResult
}

describe('Inbox selected-item request scope', () => {
  it('requests detail and notes once for each selected item transition', async () => {
    const detailRequests: string[] = []
    const noteRequests: string[] = []
    const detailOptions = (id: string) => ({
      queryKey: inboxKeys.detail(id),
      queryFn: async () => {
        detailRequests.push(id)
        return detail(id)
      },
      staleTime: 0,
    })
    const noteOptions = (id: string) => ({
      queryKey: inboxKeys.notes(id),
      queryFn: async () => {
        noteRequests.push(id)
        return []
      },
      staleTime: 0,
    })
    const detailObserver = new QueryObserver(client, detailOptions('item-a'))
    const noteObserver = new QueryObserver(client, noteOptions('item-a'))
    subscriptions.push(
      detailObserver.subscribe(() => {}),
      noteObserver.subscribe(() => {}),
    )

    await vi.advanceTimersByTimeAsync(0)
    detailObserver.setOptions(detailOptions('item-b'))
    noteObserver.setOptions(noteOptions('item-b'))
    await vi.advanceTimersByTimeAsync(0)
    detailObserver.setOptions(detailOptions('item-a'))
    noteObserver.setOptions(noteOptions('item-a'))
    await vi.advanceTimersByTimeAsync(0)

    expect(detailRequests).toEqual(['item-a', 'item-b', 'item-a'])
    expect(noteRequests).toEqual(['item-a', 'item-b', 'item-a'])
    expect(detailObserver.getCurrentResult().data?.item.id).toBe('item-a')
  })

  it.each([false, true])(
    'reads back the restarted draft once after deleting a failed edit (reviewed: %s)',
    async (reviewed) => {
      const key = inboxKeys.detail('item-a')
      const liveGoogleReply = {
        kind: 'google_observation',
        status: 'published',
        text: 'Still live',
      }
      const original = {
        ...detail('item-a'),
        item: { ...detail('item-a').item, status: 'open', sourceType: 'review' },
        reply: {
          id: 'reply-a',
          status: 'publish_failed',
          text: 'Failed replacement',
          liveGoogleReply,
        },
        ...(reviewed && { replyEditor: { status: 'current' } }),
      }
      const restarted = {
        ...original,
        reply: { ...original.reply, status: 'draft', text: '', stateRevision: 8 },
      }
      const read = vi.fn(async () => restarted)
      const observer = new QueryObserver<typeof original>(client, {
        queryKey: key,
        initialData: original,
        staleTime: Infinity,
        queryFn: read,
      })
      subscriptions.push(observer.subscribe(() => {}))
      const departures: string[] = []
      subscriptions.push(
        client.getQueryCache().subscribe((event) => {
          // The first synchronous cache write precedes the refresh request.
          if (event.type === 'updated' && event.action.type === 'success')
            departures.push(selectedItemDepartureInCache(client, 'waiting', 'item-a', 0))
        }),
      )
      inboxCachePolicy.onReplyChanged(client, {
        kind: 'state_changed',
        reply: null,
        reviewId: 'review-of-item-a',
      })
      expect(client.getQueryData(key)).toMatchObject({ reply: liveGoogleReply })
      expect(departures).toEqual(['keep'])
      await vi.advanceTimersByTimeAsync(0)
      expect(read).toHaveBeenCalledTimes(1)
      expect(client.getQueryData(key)).toEqual(restarted)
      expect(departures).toEqual(['keep', 'keep'])
    },
  )

  it.each([
    { id: 'reply-a', stateRevision: 3 },
    { id: 'recreated', stateRevision: 1 },
  ])('keeps a newer read of $id when an earlier draft save arrives late', (latest) => {
    const key = inboxKeys.detail('item-a')
    const reply = {
      id: 'reply-a',
      status: 'draft',
      source: 'internal',
      stateRevision: 2,
      text: 'My draft',
    } as unknown as NonNullable<InboxItemDetailResult['reply']>
    const newer = { ...reply, ...latest, text: 'Another editor’s draft' }
    client.setQueryData(key, { ...detail('item-a'), reply: newer })
    inboxCachePolicy.onReplyChanged(client, {
      kind: 'draft_saved',
      reply,
      reviewId: 'review-of-item-a',
    })
    expect(client.getQueryData(key)).toMatchObject({ reply: newer })
  })

  it('retains the live Google answer when autosaving a replacement without a new read', () => {
    const key = inboxKeys.detail('item-a')
    const reply = {
      id: 'reply-a',
      status: 'draft',
      source: 'internal',
      text: 'New wording',
    } as unknown as NonNullable<InboxItemDetailResult['reply']>
    const liveGoogleReply = { kind: 'google_observation', text: 'Still live' }
    client.setQueryData(key, {
      ...detail('item-a'),
      reply: { ...reply, text: 'Previous draft', liveGoogleReply },
    })
    inboxCachePolicy.onReplyChanged(client, {
      kind: 'draft_saved',
      reply,
      reviewId: 'review-of-item-a',
    })
    expect(client.getQueryData(key)).toMatchObject({
      reply: { ...reply, liveGoogleReply },
    })
    expect(client.getQueryState(key)?.isInvalidated).toBe(false)
  })

  it('autosaves a draft without requesting detail, notes, activity, or folders', async () => {
    const requests = new Map<string, number>()
    const observe = (label: string, queryKey: readonly unknown[], data: unknown) => {
      const observer = new QueryObserver(client, {
        queryKey,
        queryFn: async () => {
          requests.set(label, (requests.get(label) ?? 0) + 1)
          return data
        },
      })
      subscriptions.push(observer.subscribe(() => {}))
      return observer
    }
    const detailObserver = observe('detail', inboxKeys.detail('item-a'), detail('item-a'))
    observe('notes', inboxKeys.notes('item-a'), [])
    observe('list', inboxKeys.list({ status: 'open' }), [])
    observe('counts', inboxKeys.countsFor(), {})
    observe('lastVisit', inboxKeys.lastVisitCount(), 0)
    await vi.advanceTimersByTimeAsync(0)

    const reply = { id: 'reply-a', status: 'draft' } as unknown as NonNullable<
      InboxItemDetailResult['reply']
    >
    inboxCachePolicy.onReplyChanged(client, {
      kind: 'draft_saved',
      reply,
      reviewId: 'review-of-item-a',
    })
    await vi.advanceTimersByTimeAsync(0)

    expect(Object.fromEntries(requests)).toEqual({
      detail: 1,
      notes: 1,
      list: 1,
      counts: 1,
      lastVisit: 1,
    })
    expect((detailObserver.getCurrentResult().data as InboxItemDetailResult).reply).toBe(
      reply,
    )
  })
})

describe('Inbox property section counts', () => {
  it('refetch with the queue counts after a command moves items between folders', async () => {
    const requests = new Map<string, number>()
    const observe = (label: string, queryKey: readonly unknown[]) => {
      const observer = new QueryObserver(client, {
        queryKey,
        queryFn: async () => {
          requests.set(label, (requests.get(label) ?? 0) + 1)
          return {}
        },
      })
      subscriptions.push(observer.subscribe(() => {}))
    }
    observe('queues', inboxKeys.countsFor())
    observe('properties', inboxKeys.propertyCountsFor('reply'))
    await vi.advanceTimersByTimeAsync(0)

    inboxCachePolicy.onBulkCommandSettled(client)
    await vi.advanceTimersByTimeAsync(0)

    expect(Object.fromEntries(requests)).toEqual({ queues: 2, properties: 2 })
  })
})
