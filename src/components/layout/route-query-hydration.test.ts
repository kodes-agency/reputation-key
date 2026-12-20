import {
  dehydrate,
  hydrate,
  QueryClient,
  type DehydratedState,
} from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { aiKeys } from '#/shared/queries/query-keys'
import {
  guestVoiceDetailKey,
  guestVoicePageKey,
} from '#/contexts/ai/guest-voice/contracts'
import { checkedRouteQueries } from './route-query-hydration'

type Batch = DehydratedState['queries']

function transfer(initial: Batch, ...later: Batch[]) {
  const stream = new ReadableStream<Batch>({
    start(controller) {
      for (const batch of later) controller.enqueue(batch)
      controller.close()
    },
  })
  return { query: { initial, stream }, shell: 'unaffected' }
}

async function receive(value: ReturnType<typeof transfer>) {
  const client = new QueryClient()
  const { query } = value
  hydrate(client, { queries: query.initial })
  const reader = query.stream.getReader()
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) return client
    hydrate(client, { queries: chunk.value })
  }
}

describe('the Router query hand-off', () => {
  const keyOf = (propertyId: string) =>
    guestVoicePageKey({
      propertyId,
      readerId: 'reader',
      organizationId: 'org',
      range: 'auto',
    })

  it('carries current answers once and drops malformed, invalidated and superseded entries', async () => {
    const client = new QueryClient()
    const answer = {
      readNumber: 1,
      page: { contract: 'coverage-v1', status: 'disabled' },
    }
    const safe = keyOf('10000000-0000-4000-8000-000000000001')
    const stale = keyOf('10000000-0000-4000-8000-000000000002')
    const extra = keyOf('10000000-0000-4000-8000-000000000003')
    const later = keyOf('10000000-0000-4000-8000-000000000004')
    client.setQueryData(safe, answer)
    client.setQueryData(stale, answer)
    await client.invalidateQueries({ queryKey: stale })
    client.setQueryData(extra, {
      ...answer,
      page: { ...answer.page, review: { text: 'Private' } },
    })
    const initial = dehydrate(client).queries
    client.clear()
    client.setQueryData(later, answer)
    client.setQueryData(extra, { status: 'disabled' })

    const server = await checkedRouteQueries(transfer(initial, dehydrate(client).queries))
    expect(server.query.initial.map((query) => query.queryKey)).toEqual([safe])
    const hydrated = await receive(await checkedRouteQueries(server))
    expect(hydrated.getQueryData(safe)).toEqual(answer)
    expect(hydrated.getQueryData(later)).toEqual(answer)
    expect(hydrated.getQueryData(stale)).toBeUndefined()
    expect(hydrated.getQueryData(extra)).toBeUndefined()
  })

  it('only transfers a page with a read number and a detail bound to a read', async () => {
    const client = new QueryClient()
    const propertyId = '10000000-0000-4000-8000-000000000001'
    const page = keyOf(propertyId)
    const detail = guestVoiceDetailKey({
      propertyId,
      readerId: 'reader',
      organizationId: 'org',
      range: 'auto',
      readNumber: 2,
      startLocalDate: '2026-03-01',
      endLocalDate: '2026-03-30',
      target: { kind: 'topic', topic: 'food_drink' },
    })
    const answer = { contract: 'coverage-v1', status: 'disabled' }
    client.setQueryData(page, answer)
    client.setQueryData(detail, answer)
    const { queries } = dehydrate(client)
    const guarded = await checkedRouteQueries({ query: { initial: queries } })
    expect(guarded.query.initial.map((q) => q.queryKey)).toEqual([detail])
  })

  it('does not ship extra words beside a valid answer', async () => {
    const client = new QueryClient()
    const page = keyOf('10000000-0000-4000-8000-000000000001')
    client.setQueryData(page, {
      readNumber: 1,
      page: { contract: 'coverage-v1', status: 'disabled' },
    })
    const { queries } = dehydrate(client)
    const extra = { text: 'Private words' }
    const dirty = queries.flatMap((query) => [
      { ...query, meta: extra },
      { ...query, ...extra },
      { ...query, state: { ...query.state, ...extra } },
      { ...query, state: { ...query.state, fetchFailureReason: new Error(extra.text) } },
    ])
    const guarded = await checkedRouteQueries(transfer(dirty, dirty))
    expect(guarded.query.initial).toEqual([])
    expect((await receive(guarded)).getQueryData(page)).toBeUndefined()
  })

  it('refuses private words in both the first snapshot and later batches and keeps other reads', async () => {
    const client = new QueryClient()
    const key = aiKeys.guestVoiceV2('p', 'auto')
    client.setQueryData(key, { latestReviews: [{ text: 'Old private words' }] })
    const initial = dehydrate(client).queries
    client.clear()
    client.setQueryData(aiKeys.guestVoiceV2('p', 'coverage-v1', 'auto'), {
      contract: 'coverage-v1',
      status: 'disabled',
      extra: { text: 'New private words' },
    })
    client.setQueryData(['settings'], { language: 'en' })
    const checked = await checkedRouteQueries(
      transfer(initial, dehydrate(client).queries),
    )
    expect(checked.query.initial).toEqual([])
    expect(checked.shell).toBe('unaffected')
    const hydrated = await receive(checked)
    expect(hydrated.getQueryData(['settings'])).toEqual({ language: 'en' })
    expect(hydrated.getQueriesData({ queryKey: aiKeys.all })).toEqual([])
  })

  it('does not resume a pending private read or let an unrelated key overwrite a private hash', async () => {
    const client = new QueryClient()
    const key = aiKeys.guestVoiceV2('p', 'auto')
    const pending = client.prefetchQuery({
      queryKey: key,
      queryFn: () => ({ text: 'Protected' }),
    })
    const queries = dehydrate(client, { shouldDehydrateQuery: () => true }).queries
    expect(queries[0]?.promise).toBeDefined()
    await pending
    const mismatched = dehydrate(client).queries.map((entry) => ({
      ...entry,
      queryKey: ['settings'],
    }))
    const guarded = await checkedRouteQueries(transfer(queries, mismatched))
    const hydrated = await receive(guarded)
    expect(hydrated.getQueryData(key)).toBeUndefined()
    expect(hydrated.getQueryData(['settings'])).toBeUndefined()
  })

  it('does not change other payloads or consume a different query’s pending result', async () => {
    const shell = { user: 'signed in' }
    expect(await checkedRouteQueries(shell)).toBe(shell)
    const client = new QueryClient()
    const promise = client.prefetchQuery({
      queryKey: ['settings'],
      queryFn: () => ({ language: 'bg' }),
    })
    const queries = dehydrate(client, { shouldDehydrateQuery: () => true }).queries
    const guarded = await checkedRouteQueries(transfer(queries))
    expect(guarded.query.initial).toBe(queries)
    await promise
    await expect(guarded.query.initial[0]?.promise).resolves.toEqual({ language: 'bg' })
  })
})
